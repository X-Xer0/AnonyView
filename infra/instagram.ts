import { extractPageData, mergeUserBlocks, timelineConnection, toPage, type Obj } from "../domain/normalize.js";
import type { PageDTO } from "../shared/types.js";
import { RateGate, sleep } from "./scheduler.js";

export type UpstreamCode = "not_found" | "rate_limited" | "login_required" | "bad_response";

export class UpstreamError extends Error {
  constructor(
    readonly code: UpstreamCode,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

const HOST = "https://www.instagram.com";
const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const EMPTY_COOKIES = "sessionid=; mid=; ig_pr=1; ig_vw=1920; csrftoken=; s_network=; ds_user_id=";
const TIMEOUT_MS = 35000;
const HTML_CAP_BYTES = 25 * 1024 * 1024;
const JSON_CAP_BYTES = 10 * 1024 * 1024;
// doc_id constants recorded from the maintained Instaloader 4.16.1 source during the Phase 0 spike.
// They rotate over time; failures degrade to first-page/partial instead of crashing.
const DOC_POSTS_LOGGED_OUT = "28904005159232689";
const DOC_REELS_TAB = "7845543455542541";

const gate = new RateGate(700);

function combinedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal !== undefined ? AbortSignal.any([signal, timeout]) : timeout;
}

async function cancelBody(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

/** Read a body with a hard byte cap; every failure mode becomes an UpstreamError. */
async function readBodyCapped(res: Response, label: string, capBytes: number): Promise<string> {
  try {
    const body = res.body;
    if (body === null) return "";
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > capBytes) {
        await reader.cancel().catch(() => undefined);
        throw new UpstreamError("bad_response", `${label} response exceeded the size limit.`);
      }
      chunks.push(value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  } catch (err) {
    if (err instanceof UpstreamError) throw err;
    throw new UpstreamError(
      "bad_response",
      `${label} response could not be read: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

async function assertOk(res: Response, label: string): Promise<void> {
  if (res.status === 429) {
    const retry = retryAfterMs(res);
    await cancelBody(res);
    throw new UpstreamError("rate_limited", "Instagram rate-limited this address.", retry);
  }
  if (!res.ok) {
    const status = res.status;
    await cancelBody(res);
    throw new UpstreamError("bad_response", `${label} returned HTTP ${status}.`);
  }
}

async function fetchOrBadResponse(url: string, init: RequestInit, label: string): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    throw new UpstreamError("bad_response", `${label} request failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function jsonObject(res: Response, label: string): Promise<Obj> {
  const text = await readBodyCapped(res, label, JSON_CAP_BYTES);
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    throw new UpstreamError("bad_response", `${label} returned a non-object payload.`);
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) {
    throw new UpstreamError("bad_response", `${label} returned a non-object payload.`);
  }
  return json as Obj;
}

function retryAfterMs(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (raw === null) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 120000);
  const when = Date.parse(raw);
  return Number.isFinite(when) ? Math.max(0, Math.min(when - Date.now(), 120000)) : null;
}

function isLoginLocation(location: string, baseUrl: string): boolean {
  try {
    const url = new URL(location, baseUrl);
    return url.pathname.includes("/accounts/login");
  } catch {
    return location.includes("/accounts/login");
  }
}

/** Follow same-host redirects only (max 3 hops); anything else is classified, never followed blindly. */
async function fetchInstagramPage(
  initialPath: string,
  signal: AbortSignal | undefined,
): Promise<{ res: Response; finalPath: string }> {
  let path = initialPath;
  for (let hop = 0; hop <= 3; hop++) {
    const url = `${HOST}/${path}`;
    const res = await fetchOrBadResponse(
      url,
      {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html",
          "Accept-Language": "en-US,en;q=0.9",
          "Sec-Fetch-Dest": "document",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Site": "none",
          Cookie: EMPTY_COOKIES,
        },
        redirect: "manual",
        signal: combinedSignal(signal, TIMEOUT_MS),
      },
      "Instagram page",
    );
    if (res.status === 404) {
      await cancelBody(res);
      throw new UpstreamError("not_found", "Instagram returned 404 for that page.");
    }
    if (res.status === 429) {
      const retry = retryAfterMs(res);
      await cancelBody(res);
      throw new UpstreamError("rate_limited", "Instagram rate-limited this address. Cached copies still work.", retry);
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") ?? "";
      await cancelBody(res);
      if (location.length > 0 && isLoginLocation(location, url)) {
        throw new UpstreamError("login_required", "Instagram requires login for that page.");
      }
      if (location.length === 0 || hop === 3) {
        throw new UpstreamError("bad_response", `Instagram redirected (${res.status}).`);
      }
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw new UpstreamError("bad_response", `Instagram redirected (${res.status}).`);
      }
      if (next.hostname !== "www.instagram.com" && next.hostname !== "instagram.com") {
        throw new UpstreamError("bad_response", `Instagram redirected (${res.status}) off-site.`);
      }
      path = `${next.pathname.replace(/^\//, "")}${next.search}`;
      continue;
    }
    if (res.status !== 200) {
      await assertOk(res, "Instagram page");
    }
    return { res, finalPath: path };
  }
  throw new UpstreamError("bad_response", "Instagram redirected too many times.");
}

async function fetchPageHtml(path: string, signal?: AbortSignal): Promise<string> {
  return gate.run(
    `page:${path}`,
    async () => {
      const { res, finalPath } = await fetchInstagramPage(path, signal);
      const html = await readBodyCapped(res, "Instagram page", HTML_CAP_BYTES);
      if (process.env["ANONYVIEW_DEBUG_PAGE"] === "1") {
        const scriptTags = html.match(/<script[^>]*type="application\/json"[^>]*>/gi) ?? [];
        console.error(
          `[debug-page] ${finalPath} status=${res.status} size=${html.length} bbox=${(html.match(/__bbox/g) ?? []).length} jsonScripts=${scriptTags.length} first=${scriptTags[0] ?? "none"}`,
        );
      }
      return html;
    },
    signal,
  );
}

export interface ProfileBundle {
  user: Obj;
  datas: Obj[];
}

export async function getProfileBundle(username: string, signal?: AbortSignal): Promise<ProfileBundle> {
  const html = await fetchPageHtml(`${username}/`, signal);
  const datas = extractPageData(html);
  if (datas.length === 0) {
    throw new UpstreamError("bad_response", "That profile page contained no embedded data. It may require login or be a challenge page.");
  }
  const user = mergeUserBlocks(datas, username);
  const returnedName = typeof user["username"] === "string" ? (user["username"] as string).toLowerCase() : "";
  const idOk = (v: unknown): boolean => typeof v === "string" && v.length > 0;
  if (!idOk(user["pk"]) && !idOk(user["id"])) {
    throw new UpstreamError("bad_response", `Profile "${username}" was not in the page data. It may require login.`);
  }
  if (returnedName.length === 0) {
    throw new UpstreamError("bad_response", `Profile "${username}" was not in the page data. It may require login.`);
  }
  if (returnedName !== username) {
    throw new UpstreamError("bad_response", "The profile page data was for a different account than requested.");
  }
  return { user, datas };
}

export async function getPostData(code: string, _kind: "post" | "reel", signal?: AbortSignal): Promise<Obj[]> {
  // WHY: logged-out /p/ pages return a shell without embedded media; /reel/ pages embed full media for every media type (spike-verified).
  const html = await fetchPageHtml(`reel/${code}/`, signal);
  const datas = extractPageData(html);
  if (datas.length === 0) {
    throw new UpstreamError("bad_response", "That post page contained no embedded media data.");
  }
  return datas;
}

export function firstPostsPage(bundle: ProfileBundle): PageDTO {
  return toPage(timelineConnection(bundle.datas, bundle.user));
}

interface WebTokens {
  csrftoken: string;
  cookie: string;
  lsd: string | null;
  fbDtsg: string | null;
  fetchedAt: number;
}

let tokensCache: WebTokens | null = null;
let tokensPromise: Promise<WebTokens> | null = null;

/** Drop cached anonymous web tokens (on 429/403 so a retry starts from a fresh cookie jar). */
export function invalidateWebTokens(): void {
  tokensCache = null;
  tokensPromise = null;
}

async function fetchWebTokens(signal: AbortSignal | undefined): Promise<WebTokens> {
  let url = `${HOST}/`;
  let res: Response | null = null;
  for (let hop = 0; hop <= 3; hop++) {
    res = await fetchOrBadResponse(
      url,
      {
        headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
        redirect: "manual",
        signal: combinedSignal(signal, TIMEOUT_MS),
      },
      "Instagram home",
    );
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") ?? "";
      await cancelBody(res);
      if (location.length === 0 || hop === 3) throw new UpstreamError("bad_response", "Instagram home redirected unexpectedly.");
      let next: URL;
      try {
        next = new URL(location, url);
      } catch {
        throw new UpstreamError("bad_response", "Instagram home redirected unexpectedly.");
      }
      if (next.hostname !== "www.instagram.com" && next.hostname !== "instagram.com") {
        throw new UpstreamError("bad_response", "Instagram home redirected off-site.");
      }
      url = next.toString();
      continue;
    }
    break;
  }
  if (res === null) throw new UpstreamError("bad_response", "Instagram home request failed.");
  await assertOk(res, "Instagram home");
  const html = await readBodyCapped(res, "Instagram home", HTML_CAP_BYTES);
  let setCookies: string[] = [];
  try {
    setCookies = res.headers.getSetCookie();
  } catch {
    setCookies = [];
  }
  const cookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  const csrfMatch = /(?:^|;\s*)csrftoken=([^;]+)/.exec(cookie);
  const csrftoken = csrfMatch?.[1] ?? "";
  // Never cache an empty/broken jar: it would poison GraphQL calls for the next 10 minutes.
  if (csrftoken.length === 0 || cookie.length === 0) {
    throw new UpstreamError("bad_response", "Instagram home did not issue a usable anonymous session.");
  }
  const lsdMatch = /"LSD",\[\],\{[^}]*"token":"([^"]+)"/.exec(html);
  const dtsgMatch = /"DTSGInitialData",\[\],\{[^}]*"token":"([^"]+)"/.exec(html);
  const tokens: WebTokens = {
    csrftoken,
    cookie,
    lsd: lsdMatch?.[1] ?? null,
    fbDtsg: dtsgMatch?.[1] ?? null,
    fetchedAt: Date.now(),
  };
  tokensCache = tokens;
  return tokens;
}

async function webTokens(signal?: AbortSignal): Promise<WebTokens> {
  if (tokensCache !== null && Date.now() - tokensCache.fetchedAt < 10 * 60 * 1000) {
    return tokensCache;
  }
  if (tokensPromise !== null) return tokensPromise;
  tokensPromise = fetchWebTokens(signal).finally(() => {
    tokensPromise = null;
  });
  return tokensPromise;
}

async function graphqlWebApi(docId: string, variables: Obj, referer: string, signal?: AbortSignal): Promise<Obj> {
  return gate.run(
    `gql:${docId}:${JSON.stringify(variables)}`,
    async () => {
      const tokens = await webTokens(signal);
      const body = new URLSearchParams({
        variables: JSON.stringify(variables),
        doc_id: docId,
        server_timestamps: "true",
      });
      if (tokens.lsd !== null) body.set("lsd", tokens.lsd);
      if (tokens.fbDtsg !== null) body.set("fb_dtsg", tokens.fbDtsg);
      const res = await fetchOrBadResponse(
        `${HOST}/api/graphql`,
        {
          method: "POST",
          body,
          redirect: "manual",
          headers: {
            "User-Agent": USER_AGENT,
            "Content-Type": "application/x-www-form-urlencoded",
            Cookie: tokens.cookie,
            "X-CSRFToken": tokens.csrftoken,
            ...(tokens.lsd !== null ? { "X-FB-LSD": tokens.lsd } : {}),
            Referer: encodeURI(referer),
            "Sec-Fetch-Dest": "empty",
            "Sec-Fetch-Mode": "cors",
            "Sec-Fetch-Site": "same-origin",
          },
          signal: combinedSignal(signal, TIMEOUT_MS),
        },
        "GraphQL",
      );
      if (res.status >= 300 && res.status < 400) {
        await cancelBody(res);
        throw new UpstreamError("bad_response", "GraphQL redirected unexpectedly.");
      }
      await assertOk(res, "GraphQL");
      return jsonObject(res, "GraphQL");
    },
    signal,
  );
}

function connectionAt(root: Obj, path: string[]): Obj | null {
  const isRecord = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
  const cur = path.reduce<unknown>((o, k) => (isRecord(o) ? o[k] : null), root);
  return isRecord(cur) ? cur : null;
}

function graphqlErrorKind(payload: Obj): UpstreamError | null {
  const errors = payload["errors"];
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const text = errors
    .map((e) => (typeof e === "object" && e !== null ? JSON.stringify(e).slice(0, 200) : String(e).slice(0, 200)))
    .join(" ")
    .toLowerCase();
  if (/rate|throttl|too many|try again later/.test(text)) {
    return new UpstreamError("rate_limited", "Instagram rate-limited this address.", null);
  }
  return new UpstreamError("bad_response", "Instagram GraphQL returned errors (the query may have rotated).");
}

async function gqlPage(
  docId: string,
  variables: Obj,
  referer: string,
  path: string[],
  missing: string,
  signal?: AbortSignal,
): Promise<PageDTO> {
  const payload = await graphqlWebApi(docId, variables, referer, signal);
  const conn = connectionAt(payload, path);
  if (conn === null) {
    throw graphqlErrorKind(payload) ?? new UpstreamError("bad_response", missing);
  }
  return toPage(conn);
}

function assertNumericId(id: string, label: string): void {
  if (!/^\d{1,32}$/.test(id)) {
    throw new UpstreamError("bad_response", `Missing a valid numeric ${label} for pagination.`);
  }
}

export async function postsPage(pageId: string, username: string, after: string | null, signal?: AbortSignal): Promise<PageDTO> {
  assertNumericId(pageId, "page id");
  const variables: Obj = {
    id: pageId,
    first: 12,
    __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
    ...(after !== null ? { after } : {}),
  };
  return gqlPage(
    DOC_POSTS_LOGGED_OUT,
    variables,
    `${HOST}/${username}/`,
    ["data", "node", "polaris_ordered_timeline_connection"],
    "Logged-out posts pagination returned no timeline connection.",
    signal,
  );
}

export async function reelsPage(userId: string, username: string, after: string | null, signal?: AbortSignal): Promise<PageDTO> {
  assertNumericId(userId, "user id");
  const variables: Obj = {
    data: { page_size: 12, include_feed_video: true, target_user_id: userId },
    first: 12,
    ...(after !== null ? { after } : {}),
  };
  return gqlPage(
    DOC_REELS_TAB,
    variables,
    `${HOST}/${username}/reels/`,
    ["data", "xdt_api__v1__clips__user__connection_v2"],
    "Reels tab query returned no connection.",
    signal,
  );
}

export async function taggedPage(_userId: string, _username: string, _after: string | null): Promise<PageDTO> {
  throw new UpstreamError("bad_response", "Tagged tab uses the legacy query hash, which logged-out sessions refuse.");
}

function iphoneHeaders(): Record<string, string> {
  return {
    "User-Agent":
      "Instagram 361.0.0.35.82 (iPad13,8; iOS 18_0; en_US; en-US; scale=2.00; 2048x2732; 674117118) AppleWebKit/420+",
    "x-ads-opt-out": "1",
    "x-bloks-is-panorama-enabled": "true",
    "x-bloks-version-id": "16b7bd25c6c06886d57c4d455265669345a2d96625385b8ee30026ac2dc5ed97",
    "x-fb-client-ip": "True",
    "x-fb-connection-type": "wifi",
    "x-fb-http-engine": "Liger",
    "x-fb-server-cluster": "True",
    "x-fb": "1",
    "x-ig-abr-connection-speed-kbps": "2",
    "x-ig-app-id": "124024574287414",
    "x-ig-app-locale": "en-US",
    "x-ig-bandwidth-speed-kbps": "0.000",
    "x-ig-capabilities": "36r/F/8=",
    "x-ig-connection-speed": "8192kbps",
    "x-ig-connection-type": "WiFi",
    "x-ig-device-locale": "en-US",
    "x-ig-mapped-locale": "en-US",
    "x-ig-timezone-offset": "0",
    "x-ig-www-claim": "0",
    "x-pigeon-session-id": crypto.randomUUID(),
    "x-pigeon-rawclienttime": `${Date.now() / 1000}`,
    "x-tigon-is-retry": "False",
    "x-whatsapp": "0",
  };
}

/**
 * Highlights (reel id `highlight:<id>`) and stories (reel id `<userid>`) via the mobile
 * reels_media route. Logged-out highlight items return 200 with homepage cookies;
 * story items return empty unless a public story is live. Spike-verified 2026-12-09.
 */
export async function getReelsMedia(reelId: string, signal?: AbortSignal): Promise<Obj> {
  if (!/^(highlight:)?\d{1,32}$/.test(reelId)) {
    throw new UpstreamError("bad_response", "Invalid reel id.");
  }
  return gate.run(
    `reels-media:${reelId}`,
    async () => {
      const tokens = await webTokens(signal);
      const res = await fetchOrBadResponse(
        `${HOST}/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(reelId)}`,
        {
          headers: { ...iphoneHeaders(), Cookie: tokens.cookie },
          redirect: "manual",
          signal: combinedSignal(signal, TIMEOUT_MS),
        },
        "Reels media",
      );
      if (res.status >= 300 && res.status < 400) {
        await cancelBody(res);
        throw new UpstreamError("bad_response", "Reels media redirected unexpectedly.");
      }
      await assertOk(res, "Reels media");
      return jsonObject(res, "Reels media");
    },
    signal,
  );
}

export async function withRetryOnce<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (err) {
    if (err instanceof UpstreamError && err.code === "rate_limited") {
      // A 429 may mean the anonymous token jar is flagged; retry from a fresh jar, with a
      // floor + jitter so concurrent 429s do not stampede back in lockstep.
      invalidateWebTokens();
      await sleep(Math.max(err.retryAfterMs ?? 2000, 1000) + Math.floor(Math.random() * 250));
      return task();
    }
    throw err;
  }
}
