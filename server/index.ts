import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertValidUsername, InputError } from "../domain/username.js";
import { findMediaObject, iphoneStoryItems, toMediaDetail, toProfile } from "../domain/normalize.js";
import { FileCache, TTL_MS, type CacheEntry } from "../infra/cache.js";
import {
  firstPostsPage,
  getPostData,
  getProfileBundle,
  getReelsMedia,
  postsPage,
  reelsPage,
  taggedPage,
  UpstreamError,
  withRetryOnce,
} from "../infra/instagram.js";
import { fetchMedia, isAllowedMediaUrl } from "../infra/mediaProxy.js";
import { RateGateFullError } from "../infra/scheduler.js";
import type {
  MediaDetailDTO,
  PageDTO,
  ProfileDTO,
  StoryItemDTO,
  StoryResultDTO,
  TabName,
} from "../shared/types.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// tsx runs server/index.ts (ROOT is one up); the compiled build runs dist-server/server/index.js (ROOT is two up).
const ROOT =
  path.basename(path.dirname(HERE)) === "dist-server" ? path.resolve(HERE, "../..") : path.resolve(HERE, "..");
const FIXTURE_MODE = process.env["ANONYVIEW_FIXTURE"] === "1";
const NO_LISTEN = process.env["ANONYVIEW_NO_LISTEN"] === "1";

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return 8787;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT "${raw}". Expected an integer between 1 and 65535.`);
  }
  return port;
}

const PORT = parsePort(process.env["PORT"]);

interface ProfileCacheData {
  profile: ProfileDTO;
  firstPage: PageDTO;
}

interface FixtureData {
  profile: ProfileDTO;
  posts: PageDTO;
  reels: PageDTO;
  post: MediaDetailDTO;
  highlightItems: StoryItemDTO[];
}

const cache = new FileCache(path.join(ROOT, ".cache"));
export const app = new Hono();

function errBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

function isFresh(fetchedAt: number, ttl: number): boolean {
  return Date.now() - fetchedAt < ttl;
}

function isStaleUsable(fetchedAt: number, staleMax: number = TTL_MS.staleMax): boolean {
  return Date.now() - fetchedAt < staleMax;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

let fixturePromise: Promise<FixtureData> | null = null;
function loadFixture(): Promise<FixtureData> {
  if (fixturePromise === null) {
    fixturePromise = (async () => {
      const raw = await readFile(path.join(ROOT, "tests", "fixtures", "fixture.json"), "utf8");
      return JSON.parse(raw) as FixtureData;
    })().catch((err: unknown) => {
      fixturePromise = null;
      throw err;
    });
  }
  return fixturePromise;
}

const emptyPage = (): PageDTO => ({ items: [], endCursor: null, hasNextPage: false, partial: true });

/** 499 is outside Hono's status union; build the JSON response directly. */
function abortedResponse(): Response {
  return new Response(JSON.stringify(errBody("aborted", "Request cancelled.")), {
    status: 499,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function upstreamStatus(code: UpstreamError["code"]): 404 | 429 | 403 | 502 {
  return code === "not_found" ? 404 : code === "rate_limited" ? 429 : code === "login_required" ? 403 : 502;
}

type HonoContext = import("hono").Context;

function respondUpstream(c: HonoContext, err: UpstreamError): Response {
  if (err.code === "rate_limited" && err.retryAfterMs !== null) {
    c.header("Retry-After", String(Math.ceil(err.retryAfterMs / 1000)));
  }
  return c.json(errBody(err.code, err.message), upstreamStatus(err.code));
}

// Loopback is the trust boundary; make it explicit: only loopback Host values are served,
// cross-site browser requests to /api are refused, and API JSON is never stored by browsers.
app.use("/api/*", async (c, next) => {
  const hostHeader = c.req.header("host") ?? "";
  let hostname = hostHeader.split(":")[0]?.replace(/^\[|\]$/g, "").toLowerCase() ?? "";
  if (hostname.length === 0) {
    // Some clients (and fetch Request objects) carry the target in the URL rather than a Host header.
    try {
      hostname = new URL(c.req.url).hostname.toLowerCase();
    } catch {
      hostname = "";
    }
  }
  if (hostname !== "127.0.0.1" && hostname !== "localhost" && hostname !== "::1") {
    return c.json(errBody("forbidden", "This local server only answers loopback hosts."), 403);
  }
  const origin = c.req.header("origin");
  if (origin !== undefined) {
    let originHost = "";
    try {
      originHost = new URL(origin).hostname.toLowerCase();
    } catch {
      originHost = "";
    }
    if (originHost !== "127.0.0.1" && originHost !== "localhost" && originHost !== "::1") {
      return c.json(errBody("forbidden", "Cross-origin API requests are not allowed."), 403);
    }
  }
  if (c.req.header("sec-fetch-site") === "cross-site") {
    return c.json(errBody("forbidden", "Cross-site API requests are not allowed."), 403);
  }
  await next();
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
});

app.onError((err, c) => {
  if (isAbortError(err)) return abortedResponse();
  if (err instanceof RateGateFullError) return c.json(errBody("rate_limited", err.message), 429);
  console.error(`[server] unhandled error: ${err instanceof Error ? err.name : "unknown"}`);
  return c.json(errBody("server_error", "Unexpected server error."), 500);
});

async function cachedProfile(username: string): Promise<CacheEntry<ProfileCacheData> | null> {
  return cache.get<ProfileCacheData>(`profile:${username}`);
}

interface ResolvedProfile {
  data: ProfileCacheData;
  fetchedAt: number;
  servedFromCache: boolean;
}

async function resolveProfileData(username: string, signal?: AbortSignal): Promise<ResolvedProfile> {
  const existing = await cachedProfile(username);
  if (existing !== null && isFresh(existing.fetchedAt, TTL_MS.profile)) {
    return { data: existing.data, fetchedAt: existing.fetchedAt, servedFromCache: true };
  }
  try {
    const bundle = await withRetryOnce(() => getProfileBundle(username, signal));
    let profile = toProfile(bundle.user);
    // The API must not hand out highlight ids for private profiles (UI hiding is not a boundary).
    if (profile.isPrivate && profile.highlights.length > 0) {
      profile = { ...profile, highlights: [] };
    }
    const data: ProfileCacheData = {
      profile,
      firstPage: profile.isPrivate ? emptyPage() : firstPostsPage(bundle),
    };
    await cache.set(`profile:${username}`, data);
    return { data, fetchedAt: Date.now(), servedFromCache: false };
  } catch (err) {
    // Stale serves availability for transient failures, never after a login wall (access may have changed).
    if (
      existing !== null &&
      isStaleUsable(existing.fetchedAt) &&
      err instanceof UpstreamError &&
      err.code !== "login_required"
    ) {
      return { data: existing.data, fetchedAt: existing.fetchedAt, servedFromCache: true };
    }
    throw err;
  }
}

interface ResolvedPage {
  page: PageDTO;
  fetchedAt: number;
  servedFromCache: boolean;
}

async function pageForTab(
  username: string,
  data: ProfileCacheData,
  tab: TabName,
  after: string | null,
  signal?: AbortSignal,
): Promise<ResolvedPage> {
  if (data.profile.isPrivate) return { page: emptyPage(), fetchedAt: Date.now(), servedFromCache: false };
  if (tab === "posts" && after === null) {
    // Bundle lacked the timeline connection: one GraphQL recovery attempt beats a 5-minute dead tab.
    if (data.firstPage.partial && data.firstPage.items.length === 0 && /^\d{1,32}$/.test(data.profile.pageId)) {
      try {
        const recovered = await withRetryOnce(() => postsPage(data.profile.pageId, username, null, signal));
        if (!recovered.partial) {
          await cache.set(`profile:${username}`, { profile: data.profile, firstPage: recovered });
          return { page: recovered, fetchedAt: Date.now(), servedFromCache: false };
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
        // fall through to the bundle page
      }
    }
    return { page: data.firstPage, fetchedAt: Date.now(), servedFromCache: false };
  }
  const pageKey = `page:${username}:${tab}:${after ?? "first"}`;
  const cached = await cache.get<PageDTO>(pageKey);
  if (cached !== null && isFresh(cached.fetchedAt, TTL_MS.page)) {
    return { page: cached.data, fetchedAt: cached.fetchedAt, servedFromCache: true };
  }
  try {
    let page: PageDTO;
    if (tab === "posts") {
      page = await withRetryOnce(() => postsPage(data.profile.pageId, username, after, signal));
    } else if (tab === "reels") {
      page = await withRetryOnce(() => reelsPage(data.profile.userId, username, after, signal));
    } else {
      page = await taggedPage(data.profile.userId, username, after);
    }
    // Only genuine upstream results are cached; synthetic fallbacks below never poison the cache.
    await cache.set(pageKey, page);
    return { page, fetchedAt: Date.now(), servedFromCache: false };
  } catch (err) {
    if (isAbortError(err) || err instanceof RateGateFullError) throw err;
    if (cached !== null && isStaleUsable(cached.fetchedAt)) {
      return { page: { ...cached.data, partial: true }, fetchedAt: cached.fetchedAt, servedFromCache: true };
    }
    if (tab === "reels") {
      return {
        page: {
          items: data.firstPage.items
            .filter((i) => i.kind === "reel" || i.kind === "video")
            .map((i) => (i.kind === "video" ? { ...i, kind: "reel" as const } : i)),
          endCursor: null,
          hasNextPage: false,
          partial: true,
        },
        fetchedAt: Date.now(),
        servedFromCache: false,
      };
    }
    return { page: emptyPage(), fetchedAt: Date.now(), servedFromCache: false };
  }
}

app.get("/api/health", (c) => c.json({ ok: true, fixture: FIXTURE_MODE }));

app.get("/api/recent", async (c) => {
  if (FIXTURE_MODE) return c.json({ usernames: ["fixtureuser"] });
  const usernames = await cache.recentUsernames(8);
  return c.json({ usernames });
});

app.get("/api/profile/:username", async (c) => {
  const tabRaw = c.req.query("tab") ?? "posts";
  const tab: TabName = tabRaw === "reels" || tabRaw === "tagged" ? tabRaw : "posts";
  const afterRaw = c.req.query("after");
  const after = afterRaw === undefined || afterRaw.length === 0 ? null : afterRaw;
  if (after !== null && (after.length > 1024 || /[\u0000-\u001f\u007f]/.test(after))) {
    return c.json(errBody("invalid_input", "Invalid pagination cursor."), 400);
  }
  let username: string;
  try {
    username = assertValidUsername(c.req.param("username"));
  } catch (err) {
    if (err instanceof InputError) return c.json(errBody("invalid_input", err.message), 400);
    throw err;
  }
  if (FIXTURE_MODE) {
    const fixture = await loadFixture();
    const page = tab === "reels" ? fixture.reels : tab === "tagged" ? emptyPage() : fixture.posts;
    return c.json({ profile: fixture.profile, tab, page, source: "fixture", stale: false });
  }
  const negative = await cache.getNegative(username);
  if (negative !== null && after === null && tab === "posts") {
    return c.json(errBody("not_found", negative), 404);
  }
  const signal = c.req.raw.signal;
  try {
    const resolved = await resolveProfileData(username, signal);
    const resolvedPage = await pageForTab(username, resolved.data, tab, after, signal);
    const stale =
      !isFresh(resolved.fetchedAt, TTL_MS.profile) || !isFresh(resolvedPage.fetchedAt, TTL_MS.page);
    const fromCache = resolved.servedFromCache || resolvedPage.servedFromCache;
    return c.json({
      profile: resolved.data.profile,
      tab,
      page: resolvedPage.page,
      source: fromCache ? "cache" : "live",
      stale,
    });
  } catch (err) {
    if (isAbortError(err)) return abortedResponse();
    if (err instanceof RateGateFullError) return c.json(errBody("rate_limited", err.message), 429);
    if (err instanceof UpstreamError) {
      if (err.code === "not_found") await cache.setNegative(username, err.message);
      return respondUpstream(c, err);
    }
    console.error(`[server] profile error: ${err instanceof Error ? err.name : "unknown"}`);
    return c.json(errBody("server_error", "Unexpected server error."), 500);
  }
});

app.get("/api/post/:code", async (c) => {
  const code = c.req.param("code");
  const kindRaw = c.req.query("kind") ?? "post";
  const kind: "post" | "reel" = kindRaw === "reel" ? "reel" : "post";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(code)) {
    return c.json(errBody("invalid_input", "Invalid post code."), 400);
  }
  if (FIXTURE_MODE) {
    const fixture = await loadFixture();
    return c.json({ post: fixture.post, source: "fixture", stale: false });
  }
  const cached = await cache.get<MediaDetailDTO>(`post2:${code}`);
  if (cached !== null && isFresh(cached.fetchedAt, TTL_MS.post)) {
    return c.json({ post: cached.data, source: "cache", stale: false });
  }
  const signal = c.req.raw.signal;
  try {
    const datas = await withRetryOnce(() => getPostData(code, kind, signal));
    const media = findMediaObject(datas, code);
    if (media === null) {
      throw new UpstreamError("not_found", "That post contained no media. It may be private or removed.");
    }
    const detail = toMediaDetail(media);
    if (detail.code !== code) {
      throw new UpstreamError("bad_response", "That post page contained media for a different post.");
    }
    if (detail.items.length === 0) {
      throw new UpstreamError("bad_response", "That post contained no playable media in its page data.");
    }
    await cache.set(`post2:${code}`, detail);
    return c.json({ post: detail, source: "live", stale: false });
  } catch (err) {
    if (isAbortError(err)) return abortedResponse();
    if (err instanceof RateGateFullError) return c.json(errBody("rate_limited", err.message), 429);
    if (
      cached !== null &&
      isStaleUsable(cached.fetchedAt) &&
      err instanceof UpstreamError &&
      err.code !== "login_required"
    ) {
      return c.json({ post: cached.data, source: "cache", stale: true });
    }
    if (err instanceof UpstreamError) return respondUpstream(c, err);
    console.error(`[server] post error: ${err instanceof Error ? err.name : "unknown"}`);
    return c.json(errBody("server_error", "Unexpected server error."), 500);
  }
});

async function reelsResult(
  cacheKey: string,
  reelId: string,
  ttlMs: number,
  staleMaxMs: number,
  emptyReason: string,
  signal?: AbortSignal,
): Promise<StoryResultDTO> {
  const toResult = (items: StoryItemDTO[]): StoryResultDTO =>
    items.length > 0 ? { available: true, items } : { available: false, reason: emptyReason };
  const cached = await cache.get<StoryItemDTO[]>(cacheKey);
  if (cached !== null && isFresh(cached.fetchedAt, ttlMs)) return toResult(cached.data);
  try {
    const payload = await withRetryOnce(() => getReelsMedia(reelId, signal));
    const items = iphoneStoryItems(payload, reelId);
    // Never overwrite a good cached result with an empty one (transient 200-empty shapes happen).
    if (items.length === 0 && cached !== null && cached.data.length > 0 && isStaleUsable(cached.fetchedAt, staleMaxMs)) {
      return { available: true, items: cached.data };
    }
    await cache.set(cacheKey, items);
    return toResult(items);
  } catch (err) {
    if (isAbortError(err)) throw err;
    if (cached !== null && isStaleUsable(cached.fetchedAt, staleMaxMs) && cached.data.length > 0) {
      return { available: true, items: cached.data };
    }
    const detail = err instanceof UpstreamError ? err.message : "Instagram did not return story items.";
    return { available: false, reason: `${emptyReason} (${detail})` };
  }
}

const STORY_EMPTY_REASON =
  "No public story is accessible right now. Live stories often need login; highlights usually work without it.";

app.get("/api/story/:username", async (c) => {
  let username: string;
  try {
    username = assertValidUsername(c.req.param("username"));
  } catch (err) {
    if (err instanceof InputError) return c.json(errBody("invalid_input", err.message), 400);
    throw err;
  }
  if (FIXTURE_MODE) {
    return c.json({ available: false, reason: STORY_EMPTY_REASON });
  }
  const signal = c.req.raw.signal;
  try {
    const resolved = await resolveProfileData(username, signal);
    const profile = resolved.data.profile;
    if (profile.isPrivate) {
      return c.json({ available: false, reason: "This profile is private. Its story is not accessible without login." });
    }
    if (!/^\d{1,32}$/.test(profile.userId)) {
      return c.json({ available: false, reason: STORY_EMPTY_REASON });
    }
    const result = await reelsResult(`story:${profile.userId}`, profile.userId, 60 * 1000, 15 * 60 * 1000, STORY_EMPTY_REASON, signal);
    return c.json(result);
  } catch (err) {
    if (isAbortError(err)) return abortedResponse();
    if (err instanceof UpstreamError) {
      return c.json({ available: false, reason: `${STORY_EMPTY_REASON} (${err.message})` });
    }
    if (err instanceof RateGateFullError) {
      return c.json({ available: false, reason: `${STORY_EMPTY_REASON} (${err.message})` });
    }
    console.error(`[server] story error: ${err instanceof Error ? err.name : "unknown"}`);
    return c.json({ available: false, reason: STORY_EMPTY_REASON });
  }
});

app.get("/api/highlight/:id", async (c) => {
  const id = c.req.param("id");
  if (!/^\d{5,32}$/.test(id)) {
    return c.json(errBody("invalid_input", "Invalid highlight id."), 400);
  }
  if (FIXTURE_MODE) {
    const fixture = await loadFixture();
    return c.json({ available: true, items: fixture.highlightItems });
  }
  try {
    const result = await reelsResult(
      `highlight:${id}`,
      `highlight:${id}`,
      10 * 60 * 1000,
      TTL_MS.staleMax,
      "Highlight items are not accessible right now. The cover came from the public profile page.",
      c.req.raw.signal,
    );
    return c.json(result);
  } catch (err) {
    if (isAbortError(err)) return abortedResponse();
    throw err;
  }
});

function fixtureMediaResponse(rawUrl: string): Response {
  let label = "fixture media";
  try {
    const u = new URL(rawUrl);
    const last = u.pathname.split("/").filter(Boolean).pop() ?? "";
    if (last.length > 0) label = last.slice(0, 40);
  } catch {
    // keep default label
  }
  const escaped = label.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500"><rect width="400" height="500" fill="#8a8d91"/><text x="200" y="250" font-family="sans-serif" font-size="16" fill="#ffffff" text-anchor="middle">${escaped}</text></svg>`;
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "no-store",
    },
  });
}

const RANGE_RE = /^bytes=(?:\d+-\d*|-\d+)$/;

app.get("/api/media", async (c) => {
  const raw = c.req.query("u") ?? "";
  if (FIXTURE_MODE) return fixtureMediaResponse(raw);
  const target = isAllowedMediaUrl(raw);
  if (target === null) {
    return c.json(errBody("invalid_input", "Media host is not on the proxy allowlist."), 400);
  }
  const rangeHeader = c.req.header("Range");
  if (rangeHeader !== undefined && !RANGE_RE.test(rangeHeader)) {
    return c.json(errBody("invalid_input", "Invalid Range header."), 400);
  }
  let upstream: Response;
  try {
    upstream = await fetchMedia(target, rangeHeader, c.req.raw.signal);
  } catch (err) {
    if (isAbortError(err)) return abortedResponse();
    console.error(`[server] media fetch failed: ${err instanceof Error ? err.name : "unknown"}`);
    return c.json(errBody("bad_response", "Media fetch failed."), 502);
  }
  const out = new Headers();
  for (const name of ["content-type", "content-range", "accept-ranges", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value !== null) out.set(name, value);
  }
  // content-length is only trustworthy when the body was not transparently decoded.
  if (upstream.headers.get("content-encoding") === null) {
    const len = upstream.headers.get("content-length");
    if (len !== null) out.set("content-length", len);
  }
  out.set("X-Content-Type-Options", "nosniff");
  out.set("Content-Security-Policy", "default-src 'none'; sandbox");
  out.set("Cache-Control", upstream.status === 200 ? "public, max-age=86400, immutable" : "no-store");
  return new Response(upstream.body, { status: upstream.status, headers: out });
});

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

async function serveStatic(c: HonoContext): Promise<Response> {
  const pathname = c.req.path;
  if (pathname.startsWith("/api/")) {
    return c.json(errBody("not_found", "No such API route."), 404);
  }
  const distDir = path.join(ROOT, "dist-ui");
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.join(distDir, rel);
  const relToDist = path.relative(distDir, filePath);
  if (relToDist.startsWith(`..${path.sep}`) || relToDist === ".." || path.isAbsolute(relToDist)) {
    return c.json(errBody("invalid_input", "Invalid path."), 400);
  }
  const tryServe = async (target: string): Promise<Response | null> => {
    try {
      const body = await readFile(target);
      const ext = path.extname(target).toLowerCase();
      const headers = new Headers({ "Content-Type": MIME[ext] ?? "application/octet-stream" });
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("Referrer-Policy", "no-referrer");
      if (ext === ".html") {
        headers.set(
          "Content-Security-Policy",
          "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        );
        headers.set("Cache-Control", "no-cache");
      } else if (target.startsWith(path.join(distDir, "assets"))) {
        headers.set("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        headers.set("Cache-Control", "no-cache");
      }
      return new Response(body, { headers });
    } catch {
      return null;
    }
  };
  const direct = await tryServe(filePath);
  if (direct !== null) return direct;
  const index = await tryServe(path.join(distDir, "index.html"));
  if (index !== null) return index;
  return c.text("UI not built. Run: make build  (or use make dev for the Vite dev server)", 503);
}

app.get("*", (c) => serveStatic(c));

if (!NO_LISTEN) {
  serve({ fetch: app.fetch, hostname: "127.0.0.1", port: PORT }, (info) => {
    console.log(`AnonyView listening on http://127.0.0.1:${info.port} fixture=${FIXTURE_MODE}`);
  });
}
