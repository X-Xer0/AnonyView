import type { ParsedInput, TabName } from "./types.js";

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

const RESERVED = new Set(
  "explore accounts direct reel reels p tv stories share about legal login signup help meta threads developer privacy terms".split(" "),
);
export const MAX_INPUT_LENGTH = 2048;

export function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new InputError("Malformed percent-encoding in URL.");
  }
}

export function assertValidUsername(raw: string): string {
  if (!/^[a-zA-Z0-9._]{1,30}$/.test(raw)) {
    throw new InputError("Invalid username. Use letters, numbers, dots, and underscores only.");
  }
  if (raw.startsWith(".") || raw.endsWith(".") || raw.includes("..")) {
    throw new InputError("Invalid username. Dots cannot lead, trail, or repeat.");
  }
  const lower = raw.toLowerCase();
  if (RESERVED.has(lower)) throw new InputError("That is an Instagram page, not a profile.");
  return lower;
}

export function isCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

export function parseCode(raw: string, label = "post"): string {
  if (!isCode(raw)) throw new InputError(`Invalid ${label} code.`);
  return raw;
}

export function parseTab(raw: string | undefined): TabName {
  if (raw === undefined) return "posts";
  if (raw === "posts" || raw === "reels" || raw === "tagged") return raw;
  throw new InputError("Invalid profile tab.");
}

export function parseKind(raw: string | undefined): "post" | "reel" {
  if (raw === undefined || raw === "post") return "post";
  if (raw === "reel") return raw;
  throw new InputError("Invalid post kind.");
}

export function parseOwner(raw: string | undefined): string {
  if (raw === undefined || !/^\d{1,32}$/.test(raw) || /^0+$/.test(raw)) throw new InputError("Invalid profile identifier.");
  return raw;
}

export function parseHighlightId(raw: string): string {
  if (raw.length < 5) throw new InputError("Invalid highlight identifier.");
  return parseOwner(raw);
}

export function isCursor(raw: unknown): raw is string {
  return typeof raw === "string" && raw.length <= 1024 && raw.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(raw);
}

export function parseCursor(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  if (!isCursor(raw)) throw new InputError("Invalid pagination cursor.");
  return raw;
}

export function parseInput(rawInput: string): ParsedInput {
  if (rawInput.length > MAX_INPUT_LENGTH) throw new InputError("That input is too long.");
  const raw = rawInput.trim();
  if (!raw) throw new InputError("Enter a username or an Instagram profile, post, or reel URL.");
  const scheme = /^https?:\/\//i.test(raw);
  if (!scheme && !/^(?:www\.)?instagram\.com(?:\/|$)/i.test(raw)) {
    if (/[\/\\\s]/.test(raw)) throw new InputError("Enter a plain username, or a full instagram.com URL.");
    return { kind: "profile", username: assertValidUsername(raw.replace(/^@/, "")) };
  }
  const invalid = new InputError("That Instagram URL does not name a supported profile, post, or reel.");
  // Split the original path, before URL normalization can erase dot segments.
  const match = /^(?:https?:\/\/)?([^/?#]+)(\/[^?#]*)?/i.exec(raw);
  if (!match?.[1] || !/^(?:www\.)?instagram\.com$/i.test(match[1])) {
    throw new InputError("Only instagram.com links work here.");
  }
  const path = match[2];
  if (!path || path === "/") throw invalid;
  const segments = path.slice(1).replace(/\/$/, "").split("/").map(safeDecodeSegment);
  const first = (segments[0] ?? "").toLowerCase();
  const second = segments[1] ?? "";
  if (["p", "reel", "reels", "tv"].includes(first)) {
    if (segments.length !== 2) throw invalid;
    const code = parseCode(second);
    return first === "p" ? { kind: "post", code } : { kind: "reel", code };
  }
  if (first === "stories") {
    if (second.toLowerCase() === "highlights" || segments.length > 3 ||
        (segments.length === 3 && !/^\d{1,32}$/.test(segments[2] ?? ""))) throw invalid;
    return { kind: "profile", username: assertValidUsername(second) };
  }
  if (segments.length > 1 && !(segments.length === 2 && second === "reels")) throw invalid;
  return { kind: "profile", username: assertValidUsername(first) };
}
