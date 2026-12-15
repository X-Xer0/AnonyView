import type {
  HighlightDTO,
  MediaDetailDTO,
  MediaItemDTO,
  MediaKind,
  MediaSummary,
  PageDTO,
  ProfileDTO,
  StoryItemDTO,
} from "../shared/types.js";

export type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function asNum(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim().length > 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Instagram taken_at is unix seconds; normalise any millisecond-shaped value defensively. */
function asUnixSeconds(v: unknown): number | null {
  const n = asNum(v);
  if (n === null) return null;
  return n > 1e12 ? Math.floor(n / 1000) : n;
}

const MAX_WALK_DEPTH = 64;

function walkEmbedded(obj: unknown, out: Obj[]): void {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: obj, depth: 0 }];
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame === undefined || frame.depth > MAX_WALK_DEPTH) continue;
    const { node, depth } = frame;
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push({ node: node[i], depth: depth + 1 });
      continue;
    }
    if (!isObj(node)) continue;
    const bbox = node["__bbox"];
    const data = isObj(bbox) && isObj(bbox["result"]) ? bbox["result"]["data"] : undefined;
    if (isObj(data)) out.push(data);
    const values = Object.values(node);
    for (let i = values.length - 1; i >= 0; i--) stack.push({ node: values[i], depth: depth + 1 });
  }
}

/** Extract the `data` objects Instagram embeds in application/json scripts. Never throws. */
export function extractPageData(html: string): Obj[] {
  const out: Obj[] = [];
  for (const match of html.matchAll(/<script[^>]*type\s*=\s*["']application\/json["'][^>]*>(.*?)<\/script\s*>/gis)) {
    const body = match[1];
    if (body === undefined) continue;
    try {
      walkEmbedded(JSON.parse(body) as unknown, out);
    } catch {
      // A malformed script block must not sink the whole page.
    }
  }
  return out;
}

/**
 * Merge user blocks for one identity only. When `expectedUsername` is given, blocks naming a
 * different user are ignored entirely (prevents franken-merges from suggested-profile blocks);
 * later blocks may only fill fields that are still missing/empty, never overwrite identity data.
 */
export function mergeUserBlocks(datas: Obj[], expectedUsername?: string): Obj {
  const merged: Obj = {};
  const want = expectedUsername?.toLowerCase();
  const apply = (u: Obj): void => {
    const name = typeof u["username"] === "string" ? (u["username"] as string).toLowerCase() : "";
    if (want !== undefined && name.length > 0 && name !== want) return;
    for (const [k, v] of Object.entries(u)) {
      const cur = merged[k];
      const curEmpty = cur === undefined || cur === null || cur === "";
      if (merged[k] === undefined || (curEmpty && v !== undefined && v !== null && v !== "")) merged[k] = v;
    }
  };
  for (const d of datas) {
    const u = d["xig_user_by_username"];
    if (isObj(u)) apply(u);
    const node = d["node"];
    if (isObj(node) && isObj(node["xig_user_by_username"])) {
      apply(node["xig_user_by_username"] as Obj);
    }
  }
  return merged;
}

function findConnection(datas: Obj[], user: Obj, key: string): Obj | null {
  const direct = user[key];
  if (isObj(direct)) return direct;
  for (const d of datas) {
    const node = d["node"];
    if (isObj(node) && isObj(node[key])) return node[key] as Obj;
    if (isObj(d[key])) return d[key] as Obj;
  }
  return null;
}

export function toProfile(user: Obj): ProfileDTO {
  const highlights: HighlightDTO[] = [];
  const lox = user["lox_highlights_connection"];
  if (isObj(lox) && Array.isArray(lox["edges"])) {
    for (const edge of lox["edges"] as unknown[]) {
      if (!isObj(edge) || !isObj(edge["node"])) continue;
      const n = edge["node"] as Obj;
      const idNum = asNum(n["id"]);
      const id = asStr(n["id"]) || (idNum !== null ? String(Math.trunc(idNum)) : "");
      const cover = asStr(n["cover_media_cropped_thumbnail_url"]) || asStr(n["cover_media_thumbnail_url"]);
      if (id.length > 0 && cover.length > 0) {
        highlights.push({ id, title: asStr(n["title"]) || "Highlight", coverUrl: cover });
      }
    }
  }
  const latestReel = asNum(user["latest_reel_media"]);
  const privateRaw: unknown = user["is_private"];
  return {
    username: asStr(user["username"]),
    fullName: asStr(user["full_name"]),
    biography: asStr(user["biography"]),
    profilePicUrl: asStr(user["profile_pic_url_hd"]) || asStr(user["profile_pic_url"]),
    followers: asNum(user["follower_count"]),
    following: asNum(user["following_count"]),
    mediaCount: asNum(user["media_count"]) ?? asNum(user["all_media_count"]),
    isPrivate: privateRaw === true || privateRaw === 1 || privateRaw === "true",
    isVerified: user["is_verified"] === true,
    hasStory: latestReel !== null && latestReel > 0,
    highlights,
    pageId: asStr(user["id"]) || asStr(user["pk"]),
    userId: asStr(user["pk"]) || asStr(user["id"]),
  };
}

function mediaKind(node: Obj): MediaKind {
  const typename = asStr(node["__typename"]);
  const product = asStr(node["product_type"]);
  const mediaType = asNum(node["media_type"]);
  const carouselCount = asNum(node["carousel_media_count"]);
  const carouselArr = node["carousel_media"];
  if (
    typename.includes("Carousel") ||
    typename.includes("Sidecar") ||
    (carouselCount !== null && carouselCount > 1) ||
    (Array.isArray(carouselArr) && carouselArr.length > 1)
  ) {
    return "carousel";
  }
  if (product === "clips" || product === "reels" || mediaType === 2 || typename.includes("Video")) {
    return product === "clips" || product === "reels" ? "reel" : "video";
  }
  return "image";
}

const stpOf = (url: string): string => /[?&]stp=([^&]+)/.exec(url)?.[1] ?? "";

/** Logged-out candidates often carry only a url: width lives in the `stp` size segment (s1080x1080, p720x720). No size segment means the original rendition, reported as null (unknown) and ranked largest by pickLargest. */
export function candidateWidth(url: string, explicit: unknown): number | null {
  const fromField = asNum(explicit);
  if (fromField !== null) return fromField;
  const sized = /(\d{2,5})x\d{2,5}/.exec(stpOf(url));
  if (sized?.[1] !== undefined) return Number(sized[1]);
  return null;
}

const isCropVariant = (url: string): boolean => /^c\d/.test(stpOf(url));

interface Candidate {
  url: string;
  width: number | null;
  height: number | null;
}

function toCandidates(list: unknown): Candidate[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(isObj)
    .map((c) => ({
      url: asStr(c["url"]),
      width: asNum(c["width"]) ?? candidateWidth(asStr(c["url"]), undefined),
      height: asNum(c["height"]),
    }))
    .filter((c) => c.url.length > 0);
}

function pickLargest(cands: Candidate[]): Candidate | null {
  const rank = (c: Candidate): number => (c.width === null ? Number.POSITIVE_INFINITY : c.width);
  return cands.reduce<Candidate | null>((best, cand) => {
    if (best === null) return cand;
    const candW = rank(cand);
    const bestW = rank(best);
    return candW > bestW || (candW === bestW && isCropVariant(best.url) && !isCropVariant(cand.url)) ? cand : best;
  }, null);
}

function deepThumbnail(node: Obj): string {
  const direct = asStr(node["display_uri"]) || asStr(node["display_url"]) || asStr(node["thumbnail_url"]);
  if (direct.length > 0) return direct;
  const images = node["image_versions2"];
  if (isObj(images)) {
    const cands = toCandidates(images["candidates"]);
    // Unknown width = original rendition (largest): rank it last so the mid pick stays a mid-size thumb.
    cands.sort((a, b) => (a.width ?? Number.POSITIVE_INFINITY) - (b.width ?? Number.POSITIVE_INFINITY));
    const sized = cands.filter((c) => c.width !== null);
    const pool = sized.length > 0 ? sized : cands;
    const mid = pool[Math.floor(pool.length / 2)];
    if (mid) return mid.url;
  }
  return "";
}

const CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function toMediaSummary(rawNode: unknown): MediaSummary | null {
  if (!isObj(rawNode)) return null;
  const node = isObj(rawNode["media"]) ? (rawNode["media"] as Obj) : rawNode;
  const code = asStr(node["code"]) || asStr(node["shortcode"]);
  const thumb = deepThumbnail(node);
  if (!CODE_RE.test(code) || thumb.length === 0) return null;
  const kind = mediaKind(node);
  return {
    code,
    kind,
    thumbnailUrl: thumb,
    permalink: kind === "reel" ? `https://www.instagram.com/reel/${code}/` : `https://www.instagram.com/p/${code}/`,
    takenAt: asUnixSeconds(node["taken_at"]),
    likeCount: asNum(node["like_count"]),
    commentCount: asNum(node["comment_count"]),
    carouselCount: asNum(node["carousel_media_count"]),
  };
}

export function toPage(connection: Obj | null): PageDTO {
  if (connection === null || !Array.isArray(connection["edges"])) {
    return { items: [], endCursor: null, hasNextPage: false, partial: true };
  }
  const edges = (connection["edges"] as unknown[]).slice(0, 100);
  const items = edges
    .map((edge) => toMediaSummary(isObj(edge) ? edge["node"] : undefined))
    .filter((s): s is MediaSummary => s !== null);
  const pageInfo = connection["page_info"];
  let endCursor: string | null = null;
  let hasNextPage = false;
  if (isObj(pageInfo)) {
    const cursor = pageInfo["end_cursor"];
    endCursor = typeof cursor === "string" && cursor.length > 0 ? cursor : null;
    hasNextPage = pageInfo["has_next_page"] === true && endCursor !== null;
  }
  return { items, endCursor, hasNextPage, partial: false };
}

export function timelineConnection(datas: Obj[], user: Obj): Obj | null {
  return findConnection(datas, user, "polaris_ordered_timeline_connection");
}

function imageItem(node: Obj): MediaItemDTO | null {
  const images = node["image_versions2"];
  const cand = isObj(images) ? pickLargest(toCandidates(images["candidates"])) : null;
  if (cand !== null) return { type: "image", url: cand.url, width: cand.width, height: cand.height };
  const direct = asStr(node["display_uri"]) || asStr(node["display_url"]);
  if (direct.length > 0) return { type: "image", url: direct, width: null, height: null };
  return null;
}

function videoItem(node: Obj): MediaItemDTO | null {
  const cand = pickLargest(toCandidates(node["video_versions"]));
  if (cand !== null) return { type: "video", url: cand.url, width: cand.width, height: cand.height };
  const direct = asStr(node["video_url"]);
  if (direct.length > 0) return { type: "video", url: direct, width: null, height: null };
  return null;
}

/** Normalise items from the mobile reels_media payload (`reels.<id>.items`). Never throws. */
export function iphoneStoryItems(payload: unknown, reelId: string): StoryItemDTO[] {
  if (!isObj(payload)) return [];
  const reels = payload["reels"];
  if (!isObj(reels)) return [];
  const reel = reels[reelId];
  if (!isObj(reel) || !Array.isArray(reel["items"])) return [];
  return (reel["items"] as unknown[]).slice(0, 100).flatMap((raw) => {
    if (!isObj(raw)) return [];
    const mt = asNum(raw["media_type"]);
    const best = mt === 1 ? (imageItem(raw) ?? videoItem(raw)) : (videoItem(raw) ?? imageItem(raw));
    return best === null ? [] : [{ type: best.type, url: best.url, takenAt: asUnixSeconds(raw["taken_at"]) }];
  });
}

function captionText(node: Obj): string {
  const caption = node["caption"];
  if (typeof caption === "string") return caption;
  if (isObj(caption)) return asStr(caption["text"]);
  return "";
}

export function findMediaObject(datas: Obj[], expectedCode?: string): Obj | null {
  const isMedia = (o: Obj): boolean =>
    asStr(o["code"]).length > 0 &&
    (o["__typename"] !== undefined || o["media_type"] !== undefined) &&
    (o["display_uri"] !== undefined || o["image_versions2"] !== undefined || o["carousel_media"] !== undefined);
  let firstMatch: Obj | null = null;
  const visit = (o: unknown, depth: number): Obj | null => {
    if (depth > 32) return null;
    if (Array.isArray(o)) {
      for (const v of o) {
        const found = visit(v, depth + 1);
        if (found !== null) return found;
      }
      return null;
    }
    if (!isObj(o)) return null;
    if (isMedia(o)) {
      if (expectedCode !== undefined && (asStr(o["code"]) === expectedCode || asStr(o["shortcode"]) === expectedCode)) return o;
      if (firstMatch === null) firstMatch = o;
      if (expectedCode === undefined) return o;
    }
    for (const v of Object.values(o)) {
      const found = visit(v, depth + 1);
      if (found !== null) return found;
    }
    return null;
  };
  for (const d of datas) {
    const found = visit(d, 0);
    if (found !== null) return found;
  }
  return expectedCode === undefined ? firstMatch : null;
}

export function toMediaDetail(node: Obj): MediaDetailDTO {
  const kind = mediaKind(node);
  const items: MediaItemDTO[] = [];
  const carousel = node["carousel_media"];
  if (Array.isArray(carousel)) {
    for (const child of (carousel as unknown[]).slice(0, 50)) {
      if (!isObj(child)) continue;
      const item = videoItem(child) ?? imageItem(child);
      if (item !== null) items.push(item);
    }
  }
  if (items.length === 0) {
    const single = videoItem(node) ?? imageItem(node);
    if (single !== null) items.push(single);
  }
  return {
    code: asStr(node["code"]) || asStr(node["shortcode"]),
    kind,
    caption: captionText(node),
    likeCount: asNum(node["like_count"]),
    commentCount: asNum(node["comment_count"]),
    takenAt: asUnixSeconds(node["taken_at"]),
    items,
  };
}
