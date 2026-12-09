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
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function walkEmbedded(obj: unknown, out: Obj[]): void {
  if (Array.isArray(obj)) {
    for (const v of obj) walkEmbedded(v, out);
    return;
  }
  if (!isObj(obj)) return;
  const bbox = obj["__bbox"];
  if (isObj(bbox)) {
    const result = bbox["result"];
    if (isObj(result)) {
      const data = result["data"];
      if (isObj(data)) out.push(data);
    }
  }
  for (const v of Object.values(obj)) walkEmbedded(v, out);
}

/** Extract the `data` objects Instagram embeds in application/json scripts. Never throws. */
export function extractPageData(html: string): Obj[] {
  const out: Obj[] = [];
  const re = /<script[^>]*type="application\/json"[^>]*>(.*?)<\/script>/gs;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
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

export function mergeUserBlocks(datas: Obj[]): Obj {
  const merged: Obj = {};
  for (const d of datas) {
    const u = d["xig_user_by_username"];
    if (isObj(u)) Object.assign(merged, u);
    const node = d["node"];
    if (isObj(node) && isObj(node["xig_user_by_username"])) {
      Object.assign(merged, node["xig_user_by_username"] as Obj);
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
      const id = asStr(n["id"]);
      const cover = asStr(n["cover_media_cropped_thumbnail_url"]) || asStr(n["cover_media_thumbnail_url"]);
      if (id.length > 0 && cover.length > 0) {
        highlights.push({ id, title: asStr(n["title"]) || "Highlight", coverUrl: cover });
      }
    }
  }
  const latestReel = user["latest_reel_media"];
  return {
    username: asStr(user["username"]),
    fullName: asStr(user["full_name"]),
    biography: asStr(user["biography"]),
    profilePicUrl: asStr(user["profile_pic_url"]) || asStr(user["profile_pic_url_hd"]),
    followers: asNum(user["follower_count"]),
    following: asNum(user["following_count"]),
    mediaCount: asNum(user["media_count"]) ?? asNum(user["all_media_count"]),
    isPrivate: user["is_private"] === true,
    isVerified: user["is_verified"] === true,
    hasStory: typeof latestReel === "number" && latestReel > 0,
    highlights,
    pageId: asStr(user["id"]),
    userId: asStr(user["pk"]) || asStr(user["id"]),
  };
}

function mediaKind(node: Obj): MediaKind {
  const typename = asStr(node["__typename"]);
  const product = asStr(node["product_type"]);
  const mediaType = asNum(node["media_type"]);
  const carouselCount = asNum(node["carousel_media_count"]);
  if (
    typename.includes("Carousel") ||
    typename.includes("Sidecar") ||
    (carouselCount !== null && carouselCount > 1) ||
    Array.isArray(node["carousel_media"])
  ) {
    return "carousel";
  }
  if (product === "clips" || product === "reels" || mediaType === 2 || typename.includes("Video")) {
    return product === "clips" || product === "reels" ? "reel" : "video";
  }
  return "image";
}

/** Logged-out candidates often carry only a url: width lives in the `stp` size segment (s1080x1080, p720x720). No size segment means the original rendition. */
export function candidateWidth(url: string, explicit: unknown): number {
  const fromField = asNum(explicit);
  if (fromField !== null) return fromField;
  const stp = /[?&]stp=([^&]+)/.exec(url)?.[1] ?? "";
  const sized = /(\d{2,5})x\d{2,5}/.exec(stp);
  if (sized?.[1] !== undefined) return Number(sized[1]);
  return Number.POSITIVE_INFINITY;
}

function isCropVariant(url: string): boolean {
  const stp = /[?&]stp=([^&]+)/.exec(url)?.[1] ?? "";
  return /^c\d/.test(stp);
}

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
  let best: Candidate | null = null;
  for (const cand of cands) {
    if (best === null) {
      best = cand;
      continue;
    }
    const candW = cand.width ?? 0;
    const bestW = best.width ?? 0;
    if (candW > bestW) {
      best = cand;
    } else if (candW === bestW && isCropVariant(best.url) && !isCropVariant(cand.url)) {
      best = cand;
    }
  }
  return best;
}

function deepThumbnail(node: Obj): string {
  const direct = asStr(node["display_uri"]) || asStr(node["display_url"]) || asStr(node["thumbnail_url"]);
  if (direct.length > 0) return direct;
  const images = node["image_versions2"];
  if (isObj(images)) {
    const cands = toCandidates(images["candidates"]);
    cands.sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
    const mid = cands[Math.floor(cands.length / 2)];
    if (mid) return mid.url;
  }
  return "";
}

export function toMediaSummary(rawNode: unknown): MediaSummary | null {
  if (!isObj(rawNode)) return null;
  const node = isObj(rawNode["media"]) ? (rawNode["media"] as Obj) : rawNode;
  const code = asStr(node["code"]) || asStr(node["shortcode"]);
  const thumb = deepThumbnail(node);
  if (code.length === 0 || thumb.length === 0) return null;
  return {
    code,
    kind: mediaKind(node),
    thumbnailUrl: thumb,
    permalink: `https://www.instagram.com/p/${code}/`,
    takenAt: asNum(node["taken_at"]),
    likeCount: asNum(node["like_count"]),
    commentCount: asNum(node["comment_count"]),
    carouselCount: asNum(node["carousel_media_count"]),
  };
}

export function toPage(connection: Obj | null): PageDTO {
  if (connection === null) {
    return { items: [], endCursor: null, hasNextPage: false, partial: true };
  }
  const edges = Array.isArray(connection["edges"]) ? (connection["edges"] as unknown[]) : [];
  const items: MediaSummary[] = [];
  for (const edge of edges) {
    const node = isObj(edge) ? edge["node"] : undefined;
    const summary = toMediaSummary(node);
    if (summary !== null) items.push(summary);
  }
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
  const out: StoryItemDTO[] = [];
  for (const raw of reel["items"] as unknown[]) {
    if (!isObj(raw)) continue;
    const video = videoItem(raw);
    const image = imageItem(raw);
    const best = video ?? image;
    if (best === null) continue;
    out.push({ type: best.type, url: best.url, takenAt: asNum(raw["taken_at"]) });
  }
  return out;
}

function captionText(node: Obj): string {
  const caption = node["caption"];
  if (typeof caption === "string") return caption;
  if (isObj(caption)) return asStr(caption["text"]);
  return "";
}

export function findMediaObject(datas: Obj[]): Obj | null {
  const visit = (o: unknown, depth: number): Obj | null => {
    if (depth > 8) return null;
    if (Array.isArray(o)) {
      for (const v of o) {
        const found = visit(v, depth + 1);
        if (found !== null) return found;
      }
      return null;
    }
    if (!isObj(o)) return null;
    if (
      asStr(o["code"]).length > 0 &&
      (o["__typename"] !== undefined || o["media_type"] !== undefined) &&
      (o["display_uri"] !== undefined || o["image_versions2"] !== undefined || o["carousel_media"] !== undefined)
    ) {
      return o;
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
  return null;
}

export function toMediaDetail(node: Obj): MediaDetailDTO {
  const kind = mediaKind(node);
  const items: MediaItemDTO[] = [];
  const carousel = node["carousel_media"];
  if (Array.isArray(carousel)) {
    for (const child of carousel as unknown[]) {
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
    takenAt: asNum(node["taken_at"]),
    items,
  };
}
