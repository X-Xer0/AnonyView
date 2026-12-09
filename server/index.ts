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
  type ProfileBundle,
} from "../infra/instagram.js";
import { fetchMedia, isAllowedMediaUrl } from "../infra/mediaProxy.js";
import type {
  MediaDetailDTO,
  PageDTO,
  ProfileDTO,
  ProfileResponseDTO,
  StoryItemDTO,
  StoryResultDTO,
  TabName,
} from "../shared/types.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// tsx runs server/index.ts (ROOT is one up); the compiled build runs dist-server/server/index.js (ROOT is two up).
const ROOT =
  path.basename(path.dirname(HERE)) === "dist-server" ? path.resolve(HERE, "../..") : path.resolve(HERE, "..");
const FIXTURE_MODE = process.env["ANONYVIEW_FIXTURE"] === "1";
const PORT = Number(process.env["PORT"] ?? "8787");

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
const app = new Hono();

function errBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

function isFresh(fetchedAt: number, ttl: number): boolean {
  return Date.now() - fetchedAt < ttl;
}

function isStaleUsable(fetchedAt: number): boolean {
  return Date.now() - fetchedAt < TTL_MS.staleMax;
}

async function loadFixture(): Promise<FixtureData> {
  const raw = await readFile(path.join(ROOT, "tests", "fixtures", "fixture.json"), "utf8");
  return JSON.parse(raw) as FixtureData;
}

function profileResponse(
  profile: ProfileDTO,
  tab: TabName,
  page: PageDTO,
  source: ProfileResponseDTO["source"],
  stale: boolean,
): ProfileResponseDTO {
  return { profile, tab, page, source, stale };
}

async function cachedProfile(username: string): Promise<CacheEntry<ProfileCacheData> | null> {
  return cache.get<ProfileCacheData>(`profile:${username}`);
}

async function liveBundle(username: string): Promise<ProfileBundle> {
  return withRetryOnce(() => getProfileBundle(username));
}

async function resolveProfileData(username: string): Promise<ProfileCacheData> {
  const existing = await cachedProfile(username);
  if (existing !== null && isFresh(existing.fetchedAt, TTL_MS.profile)) {
    return existing.data;
  }
  try {
    const bundle = await liveBundle(username);
    const profile = toProfile(bundle.user);
    const data: ProfileCacheData = {
      profile,
      firstPage: profile.isPrivate
        ? { items: [], endCursor: null, hasNextPage: false, partial: true }
        : firstPostsPage(bundle),
    };
    await cache.set(`profile:${username}`, data);
    return data;
  } catch (err) {
    if (existing !== null && isStaleUsable(existing.fetchedAt) && err instanceof UpstreamError) {
      return existing.data;
    }
    throw err;
  }
}

async function pageForTab(
  username: string,
  data: ProfileCacheData,
  tab: TabName,
  after: string | null,
): Promise<PageDTO> {
  if (data.profile.isPrivate) {
    return { items: [], endCursor: null, hasNextPage: false, partial: true };
  }
  if (tab === "posts" && after === null) {
    return data.firstPage;
  }
  const pageKey = `page:${username}:${tab}:${after ?? "first"}`;
  const cached = await cache.get<PageDTO>(pageKey);
  if (cached !== null && isFresh(cached.fetchedAt, TTL_MS.page)) {
    return cached.data;
  }
  try {
    let page: PageDTO;
    if (tab === "posts") {
      try {
        page = await withRetryOnce(() => postsPage(data.profile.pageId, username, after));
      } catch {
        page = { items: [], endCursor: null, hasNextPage: false, partial: true };
      }
    } else if (tab === "reels") {
      try {
        page = await withRetryOnce(() => reelsPage(data.profile.userId, username, after));
        if (page.items.length === 0 && after === null) {
          throw new UpstreamError("bad_response", "Reels tab returned no items.");
        }
      } catch {
        const items = data.firstPage.items
          .filter((i) => i.kind === "reel" || i.kind === "video")
          .map((i) => ({ ...i, kind: "reel" as const }));
        page = { items, endCursor: null, hasNextPage: false, partial: true };
      }
    } else {
      try {
        page = await taggedPage(data.profile.userId, username, after);
      } catch {
        page = { items: [], endCursor: null, hasNextPage: false, partial: true };
      }
    }
    await cache.set(pageKey, page);
    return page;
  } catch (err) {
    if (cached !== null && isStaleUsable(cached.fetchedAt)) {
      return { ...cached.data, partial: true };
    }
    throw err;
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
  const after = c.req.query("after") ?? null;
  let username: string;
  try {
    username = assertValidUsername(c.req.param("username"));
  } catch (err) {
    if (err instanceof InputError) return c.json(errBody("invalid_input", err.message), 400);
    throw err;
  }
  if (FIXTURE_MODE) {
    const fixture = await loadFixture();
    const page = tab === "reels" ? fixture.reels : tab === "tagged" ? { items: [], endCursor: null, hasNextPage: false, partial: true } : fixture.posts;
    return c.json(profileResponse(fixture.profile, tab, page, "fixture", false));
  }
  const negative = await cache.getNegative(username);
  if (negative !== null && after === null && tab === "posts") {
    return c.json(errBody("not_found", negative), 404);
  }
  try {
    const cached = await cachedProfile(username);
    const data = await resolveProfileData(username);
    const page = await pageForTab(username, data, tab, after);
    const stale = cached !== null && !isFresh(cached.fetchedAt, TTL_MS.profile);
    return c.json(profileResponse(data.profile, tab, page, stale ? "cache" : "live", stale));
  } catch (err) {
    if (err instanceof UpstreamError) {
      if (err.code === "not_found") {
        await cache.setNegative(username, err.message);
        return c.json(errBody("not_found", err.message), 404);
      }
      if (err.code === "rate_limited") {
        return c.json(errBody("rate_limited", err.message), 429);
      }
      if (err.code === "login_required") {
        return c.json(errBody("login_required", err.message), 403);
      }
      return c.json(errBody("bad_response", err.message), 502);
    }
    return c.json(errBody("server_error", err instanceof Error ? err.message : "Unknown server error."), 500);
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
  try {
    const datas = await withRetryOnce(() => getPostData(code, kind));
    const media = findMediaObject(datas);
    if (media === null) {
      throw new UpstreamError("not_found", "That post contained no media. It may be private or removed.");
    }
    const detail = toMediaDetail(media);
    if (detail.items.length === 0) {
      throw new UpstreamError("bad_response", "That post contained no playable media in its page data.");
    }
    await cache.set(`post2:${code}`, detail);
    return c.json({ post: detail, source: "live", stale: false });
  } catch (err) {
    if (cached !== null && isStaleUsable(cached.fetchedAt) && err instanceof UpstreamError) {
      return c.json({ post: cached.data, source: "cache", stale: true });
    }
    if (err instanceof UpstreamError) {
      const status = err.code === "not_found" ? 404 : err.code === "rate_limited" ? 429 : err.code === "login_required" ? 403 : 502;
      return c.json(errBody(err.code, err.message), status);
    }
    return c.json(errBody("server_error", err instanceof Error ? err.message : "Unknown server error."), 500);
  }
});

async function reelsResult(
  cacheKey: string,
  reelId: string,
  ttlMs: number,
  emptyReason: string,
): Promise<StoryResultDTO> {
  const cached = await cache.get<StoryItemDTO[]>(cacheKey);
  if (cached !== null && isFresh(cached.fetchedAt, ttlMs)) {
    return cached.data.length > 0
      ? { available: true, items: cached.data }
      : { available: false, reason: emptyReason };
  }
  try {
    const payload = await withRetryOnce(() => getReelsMedia(reelId));
    const items = iphoneStoryItems(payload, reelId);
    await cache.set(cacheKey, items);
    return items.length > 0 ? { available: true, items } : { available: false, reason: emptyReason };
  } catch (err) {
    if (cached !== null && isStaleUsable(cached.fetchedAt) && cached.data.length > 0) {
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
  try {
    const data = await resolveProfileData(username);
    if (data.profile.isPrivate) {
      return c.json({ available: false, reason: "This profile is private. Its story is not accessible without login." });
    }
    const result = await reelsResult(`story:${data.profile.userId}`, data.profile.userId, 60 * 1000, STORY_EMPTY_REASON);
    return c.json(result);
  } catch (err) {
    if (err instanceof UpstreamError) {
      return c.json({ available: false, reason: `${STORY_EMPTY_REASON} (${err.message})` });
    }
    throw err;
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
  const result = await reelsResult(
    `highlight:${id}`,
    `highlight:${id}`,
    10 * 60 * 1000,
    "Highlight items are not accessible right now. The cover came from the public profile page.",
  );
  return c.json(result);
});

app.get("/api/media", async (c) => {
  const raw = c.req.query("u") ?? "";
  const target = isAllowedMediaUrl(raw);
  if (target === null) {
    return c.json(errBody("invalid_input", "Media host is not on the proxy allowlist."), 400);
  }
  let upstream: Response;
  try {
    upstream = await fetchMedia(target, c.req.header("Range"));
  } catch (err) {
    return c.json(errBody("bad_response", `Media fetch failed: ${err instanceof Error ? err.message : String(err)}`), 502);
  }
  const out = new Headers();
  for (const name of ["content-type", "content-length", "content-range", "accept-ranges", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value !== null) out.set(name, value);
  }
  out.set("Cache-Control", "public, max-age=86400, immutable");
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

async function serveStatic(c: import("hono").Context): Promise<Response> {
  const pathname = c.req.path;
  const distDir = path.join(ROOT, "dist-ui");
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.join(distDir, rel);
  if (!filePath.startsWith(distDir)) {
    return c.json(errBody("invalid_input", "Invalid path."), 400);
  }
  try {
    const body = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    return new Response(body, { headers: { "Content-Type": MIME[ext] ?? "application/octet-stream" } });
  } catch {
    try {
      const index = await readFile(path.join(distDir, "index.html"));
      return new Response(index, { headers: { "Content-Type": MIME[".html"] ?? "text/html" } });
    } catch {
      return c.text("UI not built. Run: make build  (or use make dev for the Vite dev server)", 503);
    }
  }
}

app.get("*", (c) => serveStatic(c));

serve({ fetch: app.fetch, hostname: "127.0.0.1", port: PORT }, (info) => {
  console.log(`AnonyView listening on http://127.0.0.1:${info.port} fixture=${FIXTURE_MODE}`);
});
