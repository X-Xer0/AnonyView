const MEDIA_DOMAINS = ["cdninstagram.com", "fbcdn.net"];

export function isAllowedMediaUrl(raw: string): URL | null {
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return null;
  }
  const host = target.hostname.toLowerCase();
  const allowed = MEDIA_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  return target.protocol === "https:" && allowed ? target : null;
}

export async function fetchMedia(target: URL, range: string | undefined): Promise<Response> {
  const headers: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
    Referer: "https://www.instagram.com/",
    ...(range !== undefined ? { Range: range } : {}),
  };
  return fetch(target, { headers, signal: AbortSignal.timeout(60000) });
}
