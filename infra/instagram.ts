import {
  extractPageData, findMediaObject, mergeUserBlocks, storyContent, timelineConnection,
  toMediaDetail, toPage, toProfile, type Obj,
} from "../domain/normalize.js";
import type { MediaDetailDTO, PageDTO, ProfileDTO, StoryContent } from "../shared/types.js";
import { isDenied, transportError, UpstreamError } from "./errors.js";
import { MAX_INLINE_WAIT_MS, RateGate, RateGateFullError } from "./scheduler.js";

function diagnostic(stage: string, values: Record<string, number | boolean | string>): void {
  if (process.env["ANONYVIEW_DEBUG_PAGE"] === "1") console.error(JSON.stringify({stage, ...values}));
}

const HOST = "https://www.instagram.com";
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
// Only fixed display preferences are shared by document and continuation requests.
const DISPLAY_PREFERENCES = "ig_pr=1; ig_vw=1920";
const DOCUMENT_HEADERS = {
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  Cookie: DISPLAY_PREFERENCES,
};
const HTML_CAP_BYTES = 25 * 1024 * 1024;
const JSON_CAP_BYTES = 10 * 1024 * 1024;
const deadlines = new WeakMap<AbortSignal,number>();
const TOKEN_TTL = 10 * 60 * 1000;
export const ACTION_MS = 18000;

export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export interface Bundle { profile: ProfileDTO; first: PageDTO }
export interface Metadata {
  profile(username: string, signal: AbortSignal): Promise<Bundle>;
  page(profile: ProfileDTO, tab: "posts" | "reels", after: string | null, signal: AbortSignal): Promise<PageDTO>;
  story(profile: ProfileDTO, highlight: string | null, signal: AbortSignal): Promise<StoryContent>;
  post(code: string, profile: ProfileDTO | null, signal: AbortSignal): Promise<MediaDetailDTO>;
}

export function actionSignal(signal: AbortSignal): AbortSignal {
  const action = AbortSignal.any([signal, AbortSignal.timeout(ACTION_MS)]);
  deadlines.set(action, performance.now() + ACTION_MS);
  return action;
}

const record = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const discard = (res: Response) => { void res.body?.cancel().catch(() => undefined); };

async function readBody(res: Response, cap: number, signal: AbortSignal): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) throw new UpstreamError("bad_response");
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const decoder = new TextDecoder();
    let text = "";
    let bytes = 0;
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > cap) {
        abort();
        throw new UpstreamError("bad_response");
      }
      text += decoder.decode(value, {stream: true});
    }
  } catch (error) {
    transportError(error, signal);
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

export function retryAfterMs(raw: string | null, now: number): number | null {
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Math.min(Number(raw) * 1000, Number.MAX_SAFE_INTEGER);
  if (!/^[a-z]{3,9}[, ]/i.test(raw)) return null;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

function redirect(location: string | null, base: string): string {
  if (!location) throw new UpstreamError("bad_response");
  let next: URL;
  try { next = new URL(location, base); } catch { throw new UpstreamError("bad_response"); }
  if (![HOST, "https://instagram.com"].includes(next.origin) || next.username || next.password) {
    throw new UpstreamError("bad_response");
  }
  if (/^\/accounts\/login(?:\/|$)/i.test(next.pathname)) throw new UpstreamError("login_required");
  return next.toString();
}

interface WebTokens {
  csrf: string;
  expiresAt: number;
  lsd?: string;
}

export function anonymousTokens(headers: Headers, html: string, url: string, now: number): WebTokens {
  let value: WebTokens | undefined;
  for (const cookie of headers.getSetCookie()) {
    const [pair, ...attributes] = cookie.split(/;\s*/);
    if (!pair?.startsWith("csrftoken=")) continue;
    const fields = new Map(attributes.map(attr => {
      const i = attr.indexOf("=");
      return [attr.slice(0, i < 0 ? undefined : i).toLowerCase(), i < 0 ? "" : attr.slice(i+1)] as const;
    }));
    const domain = fields.get("domain")?.toLowerCase().replace(/^\./, "") ?? new URL(url).hostname;
    if (!["instagram.com","www.instagram.com"].includes(domain) ||
        !(new URL(url).hostname === domain || new URL(url).hostname.endsWith("." + domain)) ||
        (fields.get("path") ?? "/") !== "/") continue;
    value = undefined;
    const csrf = pair.slice("csrftoken=".length);
    if (!/^[a-zA-Z0-9_.-]{1,256}$/.test(csrf)) continue;
    let expiresAt = now + TOKEN_TTL;
    const age = fields.get("max-age");
    const expires = fields.get("expires");
    if (age !== undefined) expiresAt = /^\d+$/.test(age) ? Math.min(expiresAt, now + Number(age) * 1000) : 0;
    else if (expires !== undefined) expiresAt = Math.min(expiresAt, Date.parse(expires));
    if (expiresAt > now && (domain !== "instagram.com" || fields.has("domain"))) {
      const lsd = /"LSD",\[\],\{[^}]*"token":"([A-Za-z0-9_-]{1,256})"/.exec(html)?.[1];
      value = { csrf, expiresAt, ...(lsd ? { lsd } : {}) };
    }
  }
  if (!value) throw new UpstreamError("bad_response");
  return value;
}

function jsonPayload(body: string): Obj {
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new UpstreamError("bad_response"); }
  if (!record(value)) throw new UpstreamError("bad_response");
  const errors = value.errors;
  const failed = value.status === "fail" || value.error != null || (errors != null && (!Array.isArray(errors) || errors.length > 0));
  if (failed) {
    const issues: unknown[] = [value, value.error, ...(Array.isArray(errors) ? errors : [])];
    let throttled = false;
    for (const issue of issues) {
      if (!record(issue)) continue;
      const ext = record(issue.extensions) ? issue.extensions : {};
      const code = String(ext.code ?? issue.code ?? issue.error_type ?? "").toUpperCase();
      const message = typeof issue.message === "string" ? issue.message : "";
      if (["401","LOGIN_REQUIRED","UNAUTHENTICATED"].includes(code) || /\blogin[ _]required\b/i.test(message)) throw new UpstreamError("login_required");
      if (["403","FORBIDDEN","PERMISSION_DENIED"].includes(code)) throw new UpstreamError("denied");
      if (["404","NOT_FOUND"].includes(code)) throw new UpstreamError("not_found");
      if (["429","RATE_LIMITED","THROTTLED","TOO_MANY_REQUESTS"].includes(code) ||
          /\b(rate[ _-]limit(?:ed)?|too many requests|throttled)\b/i.test(message)) throttled = true;
    }
    throw new UpstreamError(throttled ? "rate_limited" : "bad_response");
  }
  return value;
}

// Logged-out query contracts recorded from Instaloader 4.16.1. A schema change is terminal
// for this operation until a new client is created. Never substitute another user's feed.
export const OPERATIONS = {
  posts: { version: 1, doc: "28904005159232689", connection: "polaris_ordered_timeline_connection" },
  reels: { version: 1, doc: "7845543455542541", connection: "xdt_api__v1__clips__user__connection_v2" },
} as const;
type Tab = keyof typeof OPERATIONS;

interface Html { text: string; next?: string; tokens?: WebTokens }

export class InstagramClient implements Metadata {
  private tokens: WebTokens | undefined;
  private readonly unsupported = new Set<Tab>();

  constructor(
    private readonly transport: Transport = (url, init) => fetch(url, init),
    private readonly gate = new RateGate(700),
    private readonly now: () => number = Date.now,
  ) {}

  private async dispatch<T>(
    key: string, url: string, init: RequestInit, signal: AbortSignal,
    consume: (response: Response, shared: AbortSignal) => Promise<T>, allowRedirect = false, tokens?: WebTokens,
  ): Promise<T> {
    try {
      return await this.gate.run(key, async shared => {
        try {
          // Another queued request may have invalidated the token jar while we waited.
          if (tokens && (this.tokens !== tokens || this.now() >= tokens.expiresAt)) throw new UpstreamError("temporary");
          const started = performance.now();
          let res: Response;
          try {
            res = await this.transport(url, { ...init, redirect: "manual", signal: shared });
          } catch (error) { transportError(error, shared); }
          diagnostic("headers", { status:res.status, durationMs:Math.round(performance.now() - started), queue:this.gate.size });
          if (shared.aborted) { discard(res); shared.throwIfAborted(); }
          if (res.status !== 200) {
            discard(res);
            const status = res.status;
            if ([301,302,303,307,308].includes(status)) {
              redirect(res.headers.get("location"), url);
              if (allowRedirect) return await consume(res, shared);
            }
            if (status === 401) throw new UpstreamError("login_required");
            if (status === 403) throw new UpstreamError("denied");
            if (status === 404 || status === 410) throw new UpstreamError("not_found");
            const wait = retryAfterMs(res.headers.get("retry-after"), this.now());
            if (status === 429) throw new UpstreamError("rate_limited", wait);
            if (status >= 500) {
              if (wait !== null) this.gate.cooldown(wait);
              throw new UpstreamError("temporary", wait);
            }
            throw new UpstreamError("bad_response");
          }
          return await consume(res, shared);
        } catch (error) {
          diagnostic("dispatch", {reason:error instanceof UpstreamError ? error.code : "interrupted"});
          if (isDenied(error) || (error instanceof UpstreamError && error.code === "rate_limited")) this.tokens = undefined;
          if (error instanceof UpstreamError && error.code === "rate_limited") {
            const wait = Math.min(Number.MAX_SAFE_INTEGER, Math.max(error.retryAfterMs ?? 2000, 1000) + Math.floor(Math.random() * 250));
            this.gate.cooldown(wait);
            throw new UpstreamError("rate_limited", wait);
          }
          throw error;
        }
      }, signal);
    } catch (error) {
      if (error instanceof RateGateFullError) throw new UpstreamError("rate_limited", error.retryAfterMs);
      if (signal.aborted) transportError(error, signal);
      throw error;
    }
  }

  private async retry<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const start = performance.now();
    try {
      return await task();
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.code !== "rate_limited" ||
          error.retryAfterMs === null || error.retryAfterMs > MAX_INLINE_WAIT_MS ||
          performance.now() + error.retryAfterMs + 700 >= (deadlines.get(signal) ?? start + ACTION_MS) || signal.aborted) throw error;
      return task();
    }
  }

  private async html(path: string, signal: AbortSignal, bootstrap = false): Promise<Html> {
    let url = HOST + path;
    for (let hop = 0; hop <= 3; hop++) {
      const target = url;
      const result: Html = await this.dispatch<Html>(
        JSON.stringify(["html", bootstrap, target]), target, { headers: {"User-Agent": USER_AGENT, Accept:"text/html", ...(!bootstrap && DOCUMENT_HEADERS)} }, signal,
        async (res, shared) => {
          if (res.status !== 200) return { text: "", next: redirect(res.headers.get("location"), target) };
          const text = await readBody(res, HTML_CAP_BYTES, shared);
          if (bootstrap) {
            this.tokens = anonymousTokens(res.headers, text, target, this.now());
            return { text, tokens: this.tokens };
          }
          return { text };
        }, true,
      );
      if (!result.next) return result;
      url = result.next;
    }
    throw new UpstreamError("bad_response");
  }

  private async webTokens(signal: AbortSignal): Promise<WebTokens> {
    if (!this.tokens || this.tokens.expiresAt <= this.now()) await this.html("/", signal, true);
    if (!this.tokens) throw new UpstreamError("bad_response");
    return this.tokens;
  }

  private async json(key: string, path: string, init: RequestInit, tokens: WebTokens, signal: AbortSignal): Promise<Obj> {
    return this.dispatch(key, HOST + path, init, signal, async (response, shared) => {
      return jsonPayload(await readBody(response, JSON_CAP_BYTES, shared));
    }, false, tokens);
  }

  async profile(username: string, signal: AbortSignal): Promise<Bundle> {
    const { text } = await this.retry(() => this.html(`/${username}/`, signal), signal);
    const data = extractPageData(text);
    if (process.env["ANONYVIEW_DEBUG_PAGE"] === "1") {
      diagnostic("parse", {
        bytes: Buffer.byteLength(text), scripts: (text.match(/application\/json/gi) ?? []).length,
        containers: (text.match(/"__bbox"/g) ?? []).length, extracted:data.length,
        hasUser:text.includes('"xig_user_by_username"'), hasTimeline:text.includes('"polaris_ordered_timeline_connection"'),
        loginForm:/<form[^>]*action=["'][^"']*accounts\/login/i.test(text),
      });
    }
    if (data.length === 0) throw new UpstreamError("unsupported");
    const user = mergeUserBlocks(data, username);
    const profile = toProfile(user, this.now());
    if (!profile.userId || !profile.pageId || profile.username !== username) {
      throw new UpstreamError(text.includes('"xig_user_by_username"') ? "owner_changed" : "unsupported");
    }
    const first = toPage(timelineConnection(data, user));
    diagnostic("normalized", { visibility:profile.visibility, count:first.items.length, rejected:first.rejected, partial:first.partial, continuation:first.continuation });
    return { profile, first };
  }

  async post(code: string, profile: ProfileDTO | null, signal: AbortSignal): Promise<MediaDetailDTO> {
    // One historical logged-out detail path for both links. Kind is a navigation hint only.
    const { text } = await this.retry(() => this.html(`/reel/${code}/`, signal), signal);
    const node = findMediaObject(extractPageData(text), code);
    if (!node) throw new UpstreamError("bad_response");
    const owner = record(node.user) ? node.user : record(node.owner) ? node.owner : null;
    if (owner) {
      if ("is_private" in owner && toProfile(owner, this.now()).isPrivate) throw new UpstreamError("denied");
      if (profile && ((owner.username && owner.username !== profile.username) ||
          (owner.pk && String(owner.pk) !== profile.userId))) throw new UpstreamError("owner_changed");
    }
    const post = toMediaDetail(node);
    if (post.code !== code || !post.items.some(i => i.type !== "missing")) throw new UpstreamError("unsupported");
    return post;
  }

  async page(profile: ProfileDTO, tab: Tab, after: string | null, signal: AbortSignal): Promise<PageDTO> {
    if (this.unsupported.has(tab)) throw new UpstreamError("unsupported");
    const operation = OPERATIONS[tab];
    const variables = {
      ...(tab === "posts" ? { id: profile.pageId, __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider:false } :
        { data: { page_size:12, include_feed_video:true, target_user_id:profile.userId } }),
      first:12,
      ...(after === null ? {} : { after }),
    };
    const key = JSON.stringify([tab, operation.version, profile.userId, variables]);
    const result = await this.retry(async () => {
      const tokens = await this.webTokens(signal);
      const body = new URLSearchParams({ variables:JSON.stringify(variables), doc_id:operation.doc, server_timestamps:"true" });
      if (tokens.lsd) body.set("lsd",tokens.lsd);
      return this.json(key, "/api/graphql", { method:"POST", body,
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type":"application/x-www-form-urlencoded",
          Accept:"application/json",
          "Accept-Language":"en-US,en;q=0.9",
          "Sec-Fetch-Dest":"empty",
          "Sec-Fetch-Mode":"cors",
          "Sec-Fetch-Site":"same-origin",
          Cookie: `csrftoken=${tokens.csrf}; ${DISPLAY_PREFERENCES}`,
          "X-CSRFToken":tokens.csrf,
          ...(tokens.lsd ? {"X-FB-LSD":tokens.lsd} : {}),
          Referer:`${HOST}/${profile.username}/${tab === "reels" ? "reels/" : ""}`,
        },
      }, tokens, signal);
    }, signal);
    const data = result.data;
    const parent = tab === "posts" && record(data) ? data.node : data;
    if (record(parent) && tab === "posts" && parent.id !== undefined && String(parent.id) !== profile.pageId) {
      throw new UpstreamError("owner_changed");
    }
    const connection = record(parent) ? parent[operation.connection] : null;
    if (!record(connection) || !Array.isArray(connection.edges)) {
      if (record(parent) && !(operation.connection in parent)) this.unsupported.add(tab);
      throw new UpstreamError("unsupported");
    }
    return toPage(connection);
  }

  async story(profile: ProfileDTO, highlight: string | null, signal: AbortSignal): Promise<StoryContent> {
    const id = highlight === null ? profile.userId : `highlight:${highlight}`;
    const payload = await this.retry(async () => {
      const tokens = await this.webTokens(signal);
      return this.json(JSON.stringify(["story", profile.userId, id]),
        `/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(id)}`,
        { headers: {"User-Agent":"Instagram 361.0.0.35.82", "x-ig-app-id":"124024574287414", Cookie:`csrftoken=${tokens.csrf}`} },
        tokens, signal);
    }, signal);
    const result = storyContent(payload, id, profile.userId);
    if (!result) throw new UpstreamError("bad_response");
    return result;
  }
}
