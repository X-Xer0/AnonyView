const MEDIA_HOSTS: ReadonlyArray<(host: string) => boolean> = [
  (h) => h === "cdninstagram.com" || h.endsWith(".cdninstagram.com"),
  (h) => h === "fbcdn.net" || h.endsWith(".fbcdn.net"),
];

export function isAllowedMediaUrl(raw: string): URL | null {
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return null;
  }
  const host = target.hostname.toLowerCase();
  if (target.protocol !== "https:" || !MEDIA_HOSTS.some((ok) => ok(host))) {
    return null;
  }
  return target;
}

export async function fetchMedia(target: URL, range: string | undefined): Promise<Response> {
  const headers: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
    Referer: "https://www.instagram.com/",
  };
  if (range !== undefined) headers["Range"] = range;
  return fetch(target, { headers, signal: AbortSignal.timeout(60000) });
}
