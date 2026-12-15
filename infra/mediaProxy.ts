const MEDIA_DOMAINS = ["cdninstagram.com", "fbcdn.net"];
const MAX_REDIRECTS = 3;

export function isAllowedMediaUrl(raw: string): URL | null {
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return null;
  }
  const host = target.hostname.toLowerCase();
  const allowed = MEDIA_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  // Credentials in URL, non-default ports, and non-https schemes are all rejected:
  // the allowlist must describe the actual connection the server will make.
  const portOk = target.port === "" || target.port === "443";
  const credsOk = target.username === "" && target.password === "";
  return target.protocol === "https:" && allowed && portOk && credsOk ? target : null;
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * Fetch CDN media, following at most MAX_REDIRECTS redirects and re-validating every hop
 * against the same allowlist (a CDN redirect must never bounce the proxy to an arbitrary host).
 */
export async function fetchMedia(target: URL, range: string | undefined, signal?: AbortSignal): Promise<Response> {
  const headers: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
    Referer: "https://www.instagram.com/",
    ...(range !== undefined ? { Range: range } : {}),
  };
  // Without a client signal, keep a hard 60s ceiling; a linked client signal takes over and
  // aborts the upstream body when the browser goes away (so long streams are not cut at 60s).
  const fetchSignal =
    signal !== undefined ? signal : AbortSignal.timeout(60000);
  let current = target;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(current, { headers, redirect: "manual", signal: fetchSignal });
    if (!REDIRECT_STATUSES.has(res.status)) return res;
    const location = res.headers.get("location");
    await res.body?.cancel().catch(() => undefined);
    if (location === null || hop === MAX_REDIRECTS) {
      return new Response("Media redirect was not allowed.", { status: 502 });
    }
    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      return new Response("Media redirect was not allowed.", { status: 502 });
    }
    const validated = isAllowedMediaUrl(next.toString());
    if (validated === null) {
      return new Response("Media redirect was not allowed.", { status: 502 });
    }
    current = validated;
  }
  return new Response("Media redirect was not allowed.", { status: 502 });
}
