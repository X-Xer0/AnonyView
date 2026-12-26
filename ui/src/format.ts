import type { MediaSummary, Provenance } from "../../shared/types";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "long" });
const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const plurals = new Intl.PluralRules("en");

export function formatCount(value: number | null): string {
  if (value === null || value < 0 || !Number.isSafeInteger(value)) return "—";
  return compact.format(value);
}

export function countLabel(value: number | null, noun: string): string {
  return value !== null && plurals.select(value) === "one" ? noun : noun + "s";
}

export function formatDate(unixSeconds: number | null): string {
  if (unixSeconds === null || !Number.isSafeInteger(unixSeconds) || unixSeconds < 1_000_000_000 || unixSeconds > 4_102_444_800) return "";
  return date.format(unixSeconds * 1000);
}

export function formatTime(ms: number): string {
  return ms >= 0 && ms <= 8.64e15 ? time.format(ms) : "unknown time";
}

export function sourceLabel(meta: Provenance): string {
  if (meta.source === "fixture") return "Offline fixture data";
  if (meta.stale) return `Older cached copy from ${formatTime(meta.fetchedAt)}`;
  return `${meta.source === "cache" ? "Cached" : "Checked"} ${formatTime(meta.fetchedAt)}`;
}

export function tileLabel(item: MediaSummary, index: number): string {
  return [
    `Open ${item.kind} ${index + 1}`, formatDate(item.takenAt),
    item.likeCount !== null && `${formatCount(item.likeCount)} ${countLabel(item.likeCount, "like")}`,
    item.commentCount !== null && `${formatCount(item.commentCount)} ${countLabel(item.commentCount, "comment")}`,
  ].filter(Boolean).join(", ");
}
