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
// doc_id constants recorded from the maintained Instaloader 4.16.1 source during the Phase 0 spike.
// They rotate over time; failures degrade to first-page/partial instead of crashing.
const DOC_POSTS_LOGGED_OUT = "28904005159232689";
const DOC_REELS_TAB = "7845543455542541";
const HASH_TAGGED = "e31a871f7301132ceaab56507a66bbb7";

const gate = new RateGate(700);

function retryAfterMs(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (raw === null) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, 120000);
  const when = Date.parse(raw);
  return Number.isFinite(when) ? Math.max(0, Math.min(when - Date.now(), 120000)) : null;
}

async function fetchPageHtml(path: string): Promise<string> {
  return gate.run(`page:${path}`, async () => {
    let res: Response;
    try {
      res = await fetch(`${HOST}/${path}`, {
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
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new UpstreamError("bad_response", `Instagram page request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 404) {
      throw new UpstreamError("not_found", "Instagram returned 404 for that page.");
    }
    if (res.status === 429) {
      throw new UpstreamError("rate_limited", "Instagram rate-limited this address. Cached copies still work.", retryAfterMs(res));
    }
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") ?? "";
      if (location.includes("/accounts/login")) {
        throw new UpstreamError("login_required", "Instagram requires login for that page.");
      }
      throw new UpstreamError("bad_response", `Instagram redirected (${res.status}) to ${location || "unknown"}.`);
    }
    if (res.status !== 200) {
      throw new UpstreamError("bad_response", `Instagram returned HTTP ${res.status}.`);
    }
    const html = await res.text();
    if (process.env["ANONYVIEW_DEBUG_PAGE"] === "1") {
      const scriptTags = html.match(/<script[^>]*type="application\/json"[^>]*>/g) ?? [];
      console.error(
        `[debug-page] ${path} status=${res.status} size=${html.length} bbox=${(html.match(/__bbox/g) ?? []).length} jsonScripts=${scriptTags.length} first=${scriptTags[0] ?? "none"}`,
      );
    }
    return html;
  });
}

export interface ProfileBundle {
  user: Obj;
  datas: Obj[];
}

export async function getProfileBundle(username: string): Promise<ProfileBundle> {
  const html = await fetchPageHtml(`${username}/`);
  const datas = extractPageData(html);
  const user = mergeUserBlocks(datas);
  if (typeof user["pk"] !== "string" && typeof user["id"] !== "string") {
    throw new UpstreamError("not_found", `Profile "${username}" was not in the page data. It may not exist or may require login.`);
  }
  return { user, datas };
}

export async function getPostData(code: string, _kind: "post" | "reel"): Promise<Obj[]> {
  // WHY: logged-out /p/ pages return a shell without embedded media; /reel/ pages embed full media for every media type (spike-verified).
  const html = await fetchPageHtml(`reel/${code}/`);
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

async function webTokens(): Promise<WebTokens> {
  if (tokensCache !== null && Date.now() - tokensCache.fetchedAt < 10 * 60 * 1000) {
    return tokensCache;
  }
  const res = await fetch(`${HOST}/`, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 429) {
    throw new UpstreamError("rate_limited", "Instagram rate-limited this address.", retryAfterMs(res));
  }
  if (!res.ok) {
    throw new UpstreamError("bad_response", `Instagram home returned HTTP ${res.status}.`);
  }
  const html = await res.text();
  const setCookies = res.headers.getSetCookie();
  const cookie = setCookies.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
  const csrfMatch = /(?:^|;\s*)csrftoken=([^;]+)/.exec(cookie);
  const lsdMatch = /"LSD",\[\],\{[^}]*"token":"([^"]+)"/.exec(html);
  const dtsgMatch = /"DTSGInitialData",\[\],\{[^}]*"token":"([^"]+)"/.exec(html);
  tokensCache = {
    csrftoken: csrfMatch?.[1] ?? "",
    cookie,
    lsd: lsdMatch?.[1] ?? null,
    fbDtsg: dtsgMatch?.[1] ?? null,
    fetchedAt: Date.now(),
  };
  return tokensCache;
}

async function graphqlWebApi(docId: string, variables: Obj, referer: string): Promise<Obj> {
  return gate.run(`gql:${docId}:${JSON.stringify(variables)}`, async () => {
    const tokens = await webTokens();
    const body = new URLSearchParams({
      variables: JSON.stringify(variables),
      doc_id: docId,
      server_timestamps: "true",
    });
    if (tokens.lsd !== null) body.set("lsd", tokens.lsd);
    if (tokens.fbDtsg !== null) body.set("fb_dtsg", tokens.fbDtsg);
    let res: Response;
    try {
      res = await fetch(`${HOST}/api/graphql`, {
        method: "POST",
        body,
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
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new UpstreamError("bad_response", `GraphQL request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 429) {
      throw new UpstreamError("rate_limited", "Instagram rate-limited this address.", retryAfterMs(res));
    }
    if (!res.ok) {
      throw new UpstreamError("bad_response", `GraphQL returned HTTP ${res.status}.`);
    }
    const json = (await res.json()) as unknown;
    if (typeof json !== "object" || json === null) {
      throw new UpstreamError("bad_response", "GraphQL returned a non-object payload.");
    }
    return json as Obj;
  });
}

function connectionAt(root: Obj, path: string[]): Obj | null {
  let cur: unknown = root;
  for (const key of path) {
    if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return null;
    cur = (cur as Obj)[key];
  }
  if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return null;
  return cur as Obj;
}

export async function postsPage(pageId: string, username: string, after: string | null): Promise<PageDTO> {
  const variables: Obj = {
    id: pageId,
    first: 12,
    __relay_internal__pv__PolarisSEOIsCrawlerrelayprovider: false,
  };
  if (after !== null) variables["after"] = after;
  const root = await graphqlWebApi(DOC_POSTS_LOGGED_OUT, variables, `${HOST}/${username}/`);
  const conn = connectionAt(root, ["data", "node", "polaris_ordered_timeline_connection"]);
  if (conn === null) throw new UpstreamError("bad_response", "Logged-out posts pagination returned no timeline connection.");
  return toPage(conn);
}

export async function reelsPage(userId: string, username: string, after: string | null): Promise<PageDTO> {
  const variables: Obj = {
    data: { page_size: 12, include_feed_video: true, target_user_id: userId },
    first: 12,
  };
  if (after !== null) variables["after"] = after;
  const root = await graphqlWebApi(DOC_REELS_TAB, variables, `${HOST}/${username}/reels/`);
  const conn = connectionAt(root, ["data", "xdt_api__v1__clips__user__connection_v2"]);
  if (conn === null) throw new UpstreamError("bad_response", "Reels tab query returned no connection.");
  return toPage(conn);
}

export async function taggedPage(userId: string, username: string, after: string | null): Promise<PageDTO> {
  void userId;
  void username;
  void after;
  void HASH_TAGGED;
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
export async function getReelsMedia(reelId: string): Promise<Obj> {
  return gate.run(`reels-media:${reelId}`, async () => {
    const tokens = await webTokens();
    let res: Response;
    try {
      res = await fetch(`${HOST}/api/v1/feed/reels_media/?reel_ids=${encodeURIComponent(reelId)}`, {
        headers: { ...iphoneHeaders(), Cookie: tokens.cookie },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new UpstreamError("bad_response", `Reels media request failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 429) {
      throw new UpstreamError("rate_limited", "Instagram rate-limited this address.", retryAfterMs(res));
    }
    if (!res.ok) {
      throw new UpstreamError("bad_response", `Reels media returned HTTP ${res.status}.`);
    }
    const json = (await res.json()) as unknown;
    if (typeof json !== "object" || json === null) {
      throw new UpstreamError("bad_response", "Reels media returned a non-object payload.");
    }
    return json as Obj;
  });
}

export async function withRetryOnce<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } catch (err) {
    if (err instanceof UpstreamError && err.code === "rate_limited") {
      await sleep(err.retryAfterMs ?? 2000);
      return task();
    }
    throw err;
  }
}
