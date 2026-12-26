import { isCode, isCursor } from "../shared/input.js";
import { mediaUrl } from "../shared/validation.js";
import type {
  HighlightDTO, MediaDetailDTO, MediaItemDTO, MediaKind, MediaSummary, PageDTO, ProfileDTO, StoryContent, StoryItemDTO,
} from "../shared/types.js";

export type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => typeof v === "string" ? v.slice(0, 65536) : "";
const url = (v: unknown): string => mediaUrl(v) !== null ? str(v) : "";

function count(v: unknown): number | null {
  const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function unixSeconds(v: unknown): number | null {
  const value = count(v);
  if (value === null) return null;
  const seconds = value >= 1e12 ? Math.floor(value / 1000) : value;
  return seconds >= 1e9 && seconds <= 4_102_444_800 ? seconds : null;
}

function decimal(v: unknown, min = 1): string {
  const raw = typeof v === "number" && Number.isSafeInteger(v) ? String(v) : str(v);
  return raw.length >= min && /^\d{1,32}$/.test(raw) && !/^0+$/.test(raw) ? raw : "";
}

const MAX_VISITS = 100_000;
const MAX_DEPTH = 64;
const MAX_SCRIPT_BYTES = 10 * 1024 * 1024;
const MAX_BATCH = 100;
const MAX_CAROUSEL = 50;
const MAX_CANDIDATES = 64;

/** Stop walking on budget exhaustion. Recursion is depth-limited and never copies a wide array. */
function walk(value: unknown, visit: (o: Obj) => void, budget: {left: number}, depth = 0): void {
  if (--budget.left < 0 || depth > MAX_DEPTH) return;
  if (Array.isArray(value)) {
    for (const child of value) {
      if (budget.left <= 0) break;
      walk(child, visit, budget, depth + 1);
    }
  } else if (isObj(value)) {
    visit(value);
    for (const key in value) {
      if (budget.left <= 0) break;
      if (Object.hasOwn(value, key)) walk(value[key], visit, budget, depth + 1);
    }
  }
}

export function extractPageData(html: string): Obj[] {
  const out: Obj[] = [];
  const budget = {left: MAX_VISITS};
  let bytesLeft = MAX_SCRIPT_BYTES;
  let scripts = 0;
  const encoder = new TextEncoder();
  for (const match of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/json["'][^>]*>(.*?)<\/script\s*>/gis)) {
    if (++scripts > 256) return [];
    const body = match[1];
    if (!body) continue;
    if (body.length > bytesLeft || (bytesLeft -= encoder.encode(body).byteLength) < 0) return [];
    try {
      const root: unknown = JSON.parse(body);
      walk(root, o => {
        const result = isObj(o.__bbox) ? o.__bbox.result : null;
        if (isObj(result) && isObj(result.data)) out.push(result.data);
      }, budget);
      // A discarded block might contain a privacy decision. Refuse the entire result.
      if (budget.left <= 0) return [];
    } catch {
      // Embedded scripts from other page components need not contain valid JSON.
    }
  }
  return out;
}

function privacy(v: unknown): ProfileDTO["visibility"] {
  if (v === true || v === 1 || v === "true" || v === "1") return "private";
  if (v === false || v === 0 || v === "false" || v === "0") return "public";
  return "unknown";
}

function sameOwner(block: Obj, user: Obj): boolean {
  if (block === user) return true;
  const name = str(block.username).toLowerCase();
  if (name && name !== str(user.username).toLowerCase()) return false;
  const pk = decimal(block.pk);
  const id = decimal(block.id);
  const targetPk = decimal(user.pk);
  const targetId = decimal(user.id);
  return !!(pk || id) && (!pk || pk === (targetPk || targetId)) && (!id || id === (targetId || targetPk));
}

const fields = [
  "biography", "full_name", "profile_pic_url_hd", "profile_pic_url", "follower_count", "following_count",
  "media_count", "all_media_count", "is_verified", "latest_reel_media",
  "lox_highlights_connection", "polaris_ordered_timeline_connection",
] as const;
function richness(value: unknown): number {
  if (isObj(value)) return Array.isArray(value.edges) ? 1 + Math.min(value.edges.length, MAX_BATCH) : 0;
  if (typeof value === "string") return value.length;
  return typeof value === "number" || typeof value === "boolean" ? 1 : 0;
}

export function mergeUserBlocks(datas: Obj[], expectedUsername?: string): Obj {
  const blocks = datas.flatMap(d => [d.xig_user_by_username, isObj(d.node) ? d.node.xig_user_by_username : null]).filter(isObj);
  const want = expectedUsername?.toLowerCase() ?? str(blocks.find(b => str(b.username))?.username).toLowerCase();
  if (!want) return {};
  const named = blocks.filter(b => str(b.username).toLowerCase() === want);
  const pks = new Set(named.map(b => decimal(b.pk)).filter(Boolean));
  const ids = new Set(named.map(b => decimal(b.id)).filter(Boolean));
  if (pks.size > 1 || ids.size > 1 || (!pks.size && !ids.size)) return {};
  const [pk] = pks;
  const [id] = ids;
  // Distinct user and page IDs require a single block proving their relationship.
  if (pk && id && pk !== id && !named.some(b => decimal(b.pk) === pk && decimal(b.id) === id)) return {};
  const merged: Obj = { username: want, pk, id };
  const decisions = new Set<ProfileDTO["visibility"]>();
  for (const block of blocks) {
    if (!sameOwner(block, merged)) continue;
    if (Object.hasOwn(block, "is_private")) decisions.add(privacy(block.is_private));
    for (const key of fields) {
      if (richness(block[key]) > richness(merged[key])) merged[key] = block[key];
    }
  }
  if (named.some(b => privacy(b.is_private) === "private") || decisions.has("private")) merged.is_private = true;
  else if (decisions.has("public") && !decisions.has("unknown")) merged.is_private = false;
  return merged;
}

export function timelineConnection(datas: Obj[], user: Obj): Obj | null {
  const key = "polaris_ordered_timeline_connection";
  let best = user[key];
  for (const d of datas) {
    for (const node of [d.node, d]) {
      if (!isObj(node) || !isObj(node[key])) continue;
      const context = !decimal(node.pk) && !decimal(node.id) && isObj(node.xig_user_by_username) ? node.xig_user_by_username : node;
      if (sameOwner(context, user) && richness(node[key]) > richness(best)) best = node[key];
    }
  }
  return isObj(best) ? best : null;
}

export function toProfile(user: Obj, nowMs?: number): ProfileDTO {
  const visibility = privacy(user.is_private);
  const highlights = new Map<string, HighlightDTO>();
  let highlightsPartial = false;
  const connection = user.lox_highlights_connection;
  if (visibility === "public" && isObj(connection) && Array.isArray(connection.edges)) {
    highlightsPartial = connection.edges.length > MAX_BATCH ||
      (isObj(connection.page_info) && connection.page_info.has_next_page === true);
    for (const edge of connection.edges.slice(0, MAX_BATCH)) {
      const n = isObj(edge) ? edge.node : null;
      const id = isObj(n) ? decimal(n.id, 5) : "";
      if (!id || !isObj(n)) { highlightsPartial = true; continue; }
      const coverUrl = url(n.cover_media_cropped_thumbnail_url) || url(n.cover_media_thumbnail_url);
      if (!coverUrl) highlightsPartial = true;
      if (!highlights.has(id) || (!highlights.get(id)?.coverUrl && coverUrl)) highlights.set(id, {id, title:str(n.title).slice(0,200) || "Highlight", coverUrl});
    }
  }
  const latest = unixSeconds(user.latest_reel_media);
  const now = nowMs === undefined ? latest : Math.floor(nowMs / 1000);
  const storyStatus = visibility === "private" || count(user.latest_reel_media) === 0 ? "absent" :
    visibility !== "public" || latest === null || now === null || latest > now + 300 ? "unknown" :
    now - latest < 86400 ? "reported" : "absent";
  return {
    username: str(user.username).toLowerCase(), fullName:str(user.full_name).slice(0,512), biography:str(user.biography).slice(0,4096),
    profilePicUrl:url(user.profile_pic_url_hd) || url(user.profile_pic_url),
    followers:count(user.follower_count), following:count(user.following_count),
    mediaCount:count(user.media_count) ?? count(user.all_media_count),
    visibility, isPrivate: visibility !== "public", isVerified:user.is_verified === true,
    storyStatus, hasStory:storyStatus === "reported", latestStory:visibility === "public" ? latest : null,
    highlights:[...highlights.values()], highlightsPartial,
    pageId:decimal(user.id) || decimal(user.pk), userId:decimal(user.pk) || decimal(user.id),
  };
}

function canonicalCode(node: Obj): string {
  if (node.code != null && node.shortcode != null && node.code !== node.shortcode) return "";
  const code = node.code ?? node.shortcode;
  return isCode(code) ? code : "";
}

function mediaKind(node: Obj): MediaKind {
  const name = str(node.__typename);
  if (/Carousel|Sidecar/.test(name) || Array.isArray(node.carousel_media) || count(node.media_type) === 8 ||
      (count(node.carousel_media_count) ?? 0) > 1) return "carousel";
  if (node.product_type === "clips" || node.product_type === "reels") return "reel";
  if (count(node.media_type) === 2 || name.includes("Video") || node.video_url || Array.isArray(node.video_versions)) return "video";
  return "image";
}

function dimension(value: unknown): number | null {
  const n = count(value);
  return n !== null && n > 0 && n <= 16384 ? n : null;
}

const stpOf = (raw: string): string => /[?&]stp=([^&]+)/.exec(raw)?.[1] ?? "";
export function candidateWidth(raw: string, explicit: unknown): number | null {
  return dimension(explicit) ?? dimension(/(\d{2,5})x\d{2,5}/.exec(stpOf(raw))?.[1]);
}

function candidate(list: unknown, type: "image" | "video", target: number): MediaItemDTO | null {
  if (!Array.isArray(list)) return null;
  let best: MediaItemDTO | null = null;
  let rank = Infinity;
  for (const c of list.slice(0, MAX_CANDIDATES)) {
    if (!isObj(c)) continue;
    const src = url(c.url);
    if (!src) continue;
    if ((c.width !== undefined && !dimension(c.width)) || (c.height !== undefined && !dimension(c.height))) continue;
    const width = candidateWidth(src, c.width);
    const height = dimension(c.height);
    const hint = stpOf(src);
    const original = /^dst-/.test(hint) && width === null && c.width === undefined;
    const distance = width === null ? (original && target >= 1080 ? -1 : 50000) :
      width >= target ? width - target : 20000 + target - width;
    const score = distance + (/^c\d/.test(hint) ? 0.5 : 0);
    if (score < rank) { rank = score; best = {type, url:src, width, height}; }
  }
  return best;
}

function image(node: Obj, target = 1080): MediaItemDTO | null {
  const versions = node.image_versions2;
  const selected = isObj(versions) ? candidate(versions.candidates, "image", target) : null;
  if (selected) return selected;
  const src = url(node.display_uri) || url(node.display_url) || url(node.thumbnail_url);
  return src ? {type:"image", url:src, width:null, height:null} : null;
}

export function toMediaSummary(raw: unknown): MediaSummary | null {
  if (!isObj(raw)) return null;
  const node = isObj(raw.media) ? raw.media : raw;
  const code = canonicalCode(node);
  if (!code) return null;
  const kind = mediaKind(node);
  return {
    code, kind, thumbnailUrl:image(node, 360)?.url ?? "",
    permalink:`https://www.instagram.com/${kind === "reel" ? "reel" : "p"}/${code}/`,
    takenAt:unixSeconds(node.taken_at), likeCount:count(node.like_count), commentCount:count(node.comment_count),
    carouselCount:count(node.carousel_media_count),
  };
}

export function toPage(connection: Obj | null): PageDTO {
  const edges = connection?.edges;
  const pageInfo = connection?.page_info;
  const mapped = new Map<string, MediaSummary>();
  let rejected = Array.isArray(edges) ? Math.max(0, edges.length - MAX_BATCH) : 0;
  if (Array.isArray(edges)) {
    for (const edge of edges.slice(0, MAX_BATCH)) {
      const media = toMediaSummary(isObj(edge) ? edge.node : null);
      if (!media) { rejected++; continue; }
      if (!mapped.has(media.code)) mapped.set(media.code, media);
    }
  }
  const items = [...mapped.values()];
  const info = Array.isArray(edges) && isObj(pageInfo) ? pageInfo : {};
  const endCursor = info.has_next_page === true && isCursor(info.end_cursor) ? info.end_cursor : null;
  const continuation = endCursor !== null ? "more" : info.has_next_page === false ? "end" : "unknown";
  const partial = rejected > 0 || continuation === "unknown" || items.some(media => !media.thumbnailUrl);
  return {items, endCursor, hasNextPage:continuation === "more", continuation, rejected, partial};
}

function mediaItem(raw: unknown): MediaItemDTO {
  const missing: MediaItemDTO = {type:"missing", url:"", width:null, height:null};
  if (!isObj(raw)) return missing;
  const selected = candidate(raw.video_versions, "video", 1080);
  if (selected) return selected;
  const src = url(raw.video_url);
  if (src) return {type:"video", url:src, width:null, height:null};
  const still = image(raw);
  if (!still) return missing;
  const kind = mediaKind(raw);
  return kind === "video" || kind === "reel" ? {...still, type:"poster"} : still;
}

/** Null means unrecognized or conflicting, never a verified empty collection. */
export function storyContent(payload: unknown, reelId: string, owner?: string): StoryContent | null {
  if (!isObj(payload) || !isObj(payload.reels) || payload.error || payload.errors ||
      (payload.status !== undefined && payload.status !== "ok")) return null;
  const reel = payload.reels[reelId];
  if (!isObj(reel) || !Array.isArray(reel.items)) return null;
  if (reel.id !== undefined && String(reel.id) !== reelId) return null;
  if (owner && isObj(reel.user) && (decimal(reel.user.pk) || decimal(reel.user.id)) !== owner) return null;
  if (!reel.items.length) return { available:false, code:"empty", reason:"No public items were returned.", partial:false };
  const items: StoryItemDTO[] = [];
  let partial = reel.items.length > MAX_BATCH;
  for (const raw of reel.items.slice(0, MAX_BATCH)) {
    const item = mediaItem(raw);
    if (item.type === "missing") { partial = true; continue; }
    if (item.type === "poster") partial = true;
    items.push({type:item.type, url:item.url, takenAt:isObj(raw) ? unixSeconds(raw.taken_at) : null});
  }
  return items.length ? {available:true, items, partial} :
    {available:false, code:"unsupported", reason:"No supported media formats were returned.", partial:true};
}

export function toMediaDetail(node: Obj): MediaDetailDTO {
  const kind = mediaKind(node);
  const list = Array.isArray(node.carousel_media) ? node.carousel_media : [node];
  const size = kind === "carousel" ? Math.max(count(node.carousel_media_count) ?? 0, list.length) : 1;
  const items = Array.from({length:Math.min(size, MAX_CAROUSEL)}, (_, i) => mediaItem(list[i]));
  const missingCount = size - items.filter(item => item.type === "image" || item.type === "video").length;
  return {
    code:canonicalCode(node), kind, caption:isObj(node.caption) ? str(node.caption.text) : str(node.caption),
    likeCount:count(node.like_count), commentCount:count(node.comment_count), takenAt:unixSeconds(node.taken_at),
    items, missingCount, partial:missingCount > 0 || (kind === "carousel" && !Array.isArray(node.carousel_media)),
  };
}

export function findMediaObject(datas: Obj[], expectedCode?: string): Obj | null {
  let best: Obj | null = null;
  let rank = -1;
  const budget = {left:MAX_VISITS};
  walk(datas, node => {
    const code = canonicalCode(node);
    if (!code || (expectedCode !== undefined && code !== expectedCode)) return;
    const detail = toMediaDetail(node);
    const count = detail.items.filter(item => item.type !== "missing").length;
    if (!count) return;
    const score = count * 10 + Number(!detail.partial) + Number(detail.kind === "carousel");
    if (score > rank) { best = node; rank = score; }
  }, budget);
  return budget.left <= 0 ? null : best;
}
