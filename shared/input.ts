import type { ParsedInput } from "./types.js";

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

const RESERVED: ReadonlySet<string> = new Set(
  "explore accounts direct reel reels p tv stories about legal login signup help meta threads developer privacy terms".split(" "),
);

const USERNAME_RE = /^[a-zA-Z0-9._]{1,30}$/;
const CODE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** decodeURIComponent that surfaces malformed escapes as InputError, never raw URIError. */
export function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new InputError(`Malformed percent-encoding in "${raw}".`);
  }
}

export function assertValidUsername(raw: string): string {
  if (!USERNAME_RE.test(raw)) {
    throw new InputError(`Invalid username "${raw}". Use letters, numbers, dots, and underscores only.`);
  }
  if (raw.startsWith(".") || raw.endsWith(".") || raw.includes("..")) {
    throw new InputError(`Invalid username "${raw}". Dots cannot lead, trail, or repeat.`);
  }
  const lower = raw.toLowerCase();
  if (RESERVED.has(lower)) {
    throw new InputError(`"${raw}" is an Instagram page, not a profile.`);
  }
  return lower;
}

export function parseCode(raw: string, label: string): string {
  if (!CODE_RE.test(raw)) {
    throw new InputError(`Invalid ${label} code "${raw}".`);
  }
  return raw;
}

export function parseInput(rawInput: string): ParsedInput {
  const raw = rawInput.trim();
  if (raw.length === 0) {
    throw new InputError("Enter a username or an Instagram profile, post, or reel URL.");
  }

  const looksLikeUrl =
    /^https?:\/\//i.test(raw) || raw.toLowerCase().startsWith("www.instagram.com") || raw.toLowerCase().startsWith("instagram.com");

  if (looksLikeUrl) {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    let url: URL;
    try {
      url = new URL(withScheme);
    } catch {
      throw new InputError(`Could not parse that URL: ${raw}`);
    }
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "instagram.com") {
      throw new InputError(`Only instagram.com links work here. Got host "${url.hostname}".`);
    }
    const segments = url.pathname.split("/").filter((s) => s.length > 0);
    const firstRaw = segments[0] ?? "";
    const first = firstRaw.toLowerCase();
    if (first === "p" || first === "reel" || first === "reels" || first === "tv") {
      const code = parseCode(safeDecodeSegment(segments[1] ?? ""), "post");
      return first === "p" ? { kind: "post", code } : { kind: "reel", code };
    }
    if (first === "stories") {
      const user = segments[1] ?? "";
      return { kind: "profile", username: assertValidUsername(safeDecodeSegment(user)) };
    }
    if (first.length > 0) {
      return { kind: "profile", username: assertValidUsername(safeDecodeSegment(firstRaw)) };
    }
    throw new InputError("That Instagram URL does not name a profile, post, or reel.");
  }

  if (raw.includes("/") || raw.includes("\\") || /\s/.test(raw)) {
    throw new InputError("Enter a plain username, or a full instagram.com URL.");
  }
  const stripped = raw.startsWith("@") ? raw.slice(1) : raw;
  return { kind: "profile", username: assertValidUsername(stripped) };
}
