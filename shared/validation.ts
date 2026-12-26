import { assertValidUsername, isCode, isCursor, parseHighlightId, parseOwner } from "./input.js";
import type {
  MediaDetailDTO, MediaSummary, PageDTO, PostResponseDTO, ProfileDTO, ProfileResponseDTO,
  Provenance, RecentDTO, StoryContent, StoryResultDTO,
} from "./types.js";

type RecordValue = Record<string, unknown>;
const record = (v: unknown): v is RecordValue => typeof v === "object" && v !== null && !Array.isArray(v);
const integer = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const count = (v: unknown) => v === null || integer(v);
const timestamp = (v: unknown) => v === null || (integer(v) && v >= 1_000_000_000 && v <= 4_102_444_800);
const dimension = (v: unknown) => v === null || (integer(v) && v > 0 && v <= 16384);
const text = (v: unknown): v is string => typeof v === "string" && v.length <= 65536;
function valid(v: unknown, parse: (s: string) => string): v is string {
  try { return typeof v === "string" && parse(v) === v; } catch { return false; }
}

export function mediaUrl(raw: unknown): URL | null {
  if (typeof raw !== "string" || raw.length > 8192 || !/^https:\/\//i.test(raw) || /[\\\s]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.port || url.username || url.password || raw.includes("#") || !/(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}
const picture = (v: unknown) => v === "" || mediaUrl(v) !== null;

export function isProfile(p: unknown): p is ProfileDTO {
  if (!record(p) || !valid(p.username, assertValidUsername) || !valid(p.userId, parseOwner) || !valid(p.pageId, parseOwner)) return false;
  if (p.visibility !== "public" && p.visibility !== "private" && p.visibility !== "unknown") return false;
  if (p.storyStatus !== "reported" && p.storyStatus !== "unknown" && p.storyStatus !== "absent") return false;
  return (p.latestStory === undefined || timestamp(p.latestStory)) && p.isPrivate === (p.visibility !== "public") && typeof p.isVerified === "boolean" &&
    p.hasStory === (p.storyStatus === "reported") && (!p.isPrivate || !p.hasStory) &&
    text(p.fullName) && text(p.biography) && picture(p.profilePicUrl) &&
    count(p.followers) && count(p.following) && count(p.mediaCount) && typeof p.highlightsPartial === "boolean" &&
    Array.isArray(p.highlights) && p.highlights.length <= 100 && (!p.isPrivate || !p.highlights.length) &&
    p.highlights.every((h: unknown) => record(h) && valid(h.id, parseHighlightId) && text(h.title) && picture(h.coverUrl)) &&
    new Set(p.highlights.map(h => h.id)).size === p.highlights.length;
}

function mediaFields(m: RecordValue) {
  return isCode(m.code) && (m.kind === "image" || m.kind === "video" || m.kind === "carousel" || m.kind === "reel") &&
    count(m.likeCount) && count(m.commentCount) && timestamp(m.takenAt);
}
function summary(m: unknown): m is MediaSummary {
  return record(m) && mediaFields(m) && count(m.carouselCount) && picture(m.thumbnailUrl) &&
    m.permalink === `https://www.instagram.com/${m.kind === "reel" ? "reel" : "p"}/${m.code}/`;
}

export function isPage(p: unknown): p is PageDTO {
  if (!record(p) || !Array.isArray(p.items) || p.items.length > 100 || !p.items.every(summary) ||
      new Set(p.items.map(m => m.code)).size !== p.items.length ||
      typeof p.partial !== "boolean" || !integer(p.rejected) ||
      (!p.partial && (p.rejected > 0 || p.items.some(m => !m.thumbnailUrl)))) return false;
  if (p.continuation === "more") return p.hasNextPage === true && isCursor(p.endCursor);
  if (p.hasNextPage !== false || p.endCursor !== null) return false;
  return p.continuation === "end" || (p.continuation === "unknown" && p.partial) ||
    (p.continuation === "denied" && p.items.length === 0);
}

function provenance(v: unknown): v is Provenance {
  return record(v) && (v.source === "live" || v.source === "cache" || v.source === "fixture") &&
    integer(v.fetchedAt) && typeof v.stale === "boolean";
}

export function isProfileResponse(v: unknown): v is ProfileResponseDTO {
  return record(v) && isProfile(v.profile) && isPage(v.page) && (v.tab === "posts" || v.tab === "reels") &&
    v.profile.isPrivate === (v.page.continuation === "denied") &&
    provenance(v.pageMeta) && provenance(v.profileMeta) && v.stale === (v.pageMeta.stale || v.profileMeta.stale) &&
    v.source === (v.pageMeta.source === v.profileMeta.source ? v.pageMeta.source : "cache");
}

function item(v: unknown): v is RecordValue {
  return record(v) && (v.type === "missing" ? v.url === "" :
    (v.type === "image" || v.type === "video" || v.type === "poster") && mediaUrl(v.url) !== null);
}

export function isMediaDetail(m: unknown): m is MediaDetailDTO {
  return record(m) && mediaFields(m) && text(m.caption) && typeof m.partial === "boolean" && integer(m.missingCount) &&
    Array.isArray(m.items) && m.items.length > 0 && m.items.length <= 50 &&
    m.items.every((i: unknown) => item(i) && dimension(i.width) && dimension(i.height)) &&
    m.items.some(i => i.type !== "missing") && (m.partial || (m.missingCount === 0 &&
      m.items.every(i => i.type !== "poster" && i.type !== "missing")));
}
export function isPostResponse(v: unknown): v is PostResponseDTO {
  return record(v) && isMediaDetail(v.post) && provenance(v);
}

export function isStoryContent(v: unknown): v is StoryContent {
  if (!record(v) || typeof v.partial !== "boolean") return false;
  if (v.available === false) return (v.code === "empty" || v.code === "unsupported") && text(v.reason);
  return v.available === true && Array.isArray(v.items) && v.items.length > 0 && v.items.length <= 100 &&
    v.items.every((i: unknown) => item(i) && timestamp(i.takenAt) && (v.partial || i.type === "image" || i.type === "video"));
}
export function isStoryResult(v: unknown): v is StoryResultDTO {
  return provenance(v) && isStoryContent(v);
}

export function isRecent(v: unknown): v is RecentDTO {
  return record(v) && typeof v.enabled === "boolean" && integer(v.revision) && Array.isArray(v.usernames) &&
    v.usernames.length <= 8 && new Set(v.usernames).size === v.usernames.length &&
    v.usernames.every((name: unknown) => valid(name, assertValidUsername));
}
