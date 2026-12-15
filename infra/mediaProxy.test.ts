import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchMedia, isAllowedMediaUrl } from "./mediaProxy.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isAllowedMediaUrl", () => {
  const cases: Array<[string, boolean]> = [
    ["https://scontent.cdninstagram.com/abc.jpg", true],
    ["https://cdninstagram.com/abc.jpg", true],
    ["https://anything.fbcdn.net/x.mp4", true],
    ["https://scontent.cdninstagram.com:443/abc.jpg", true],
    ["http://scontent.cdninstagram.com/abc.jpg", false],
    ["https://scontent.cdninstagram.com:22/abc.jpg", false],
    ["https://scontent.cdninstagram.com:8080/abc.jpg", false],
    ["https://user:pass@scontent.cdninstagram.com/abc.jpg", false],
    ["https://cdninstagram.com.evil.com/abc.jpg", false],
    ["https://evilcdninstagram.com/abc.jpg", false],
    ["https://evildcdninstagram.com/abc.jpg", false],
    ["https://example.com/abc.jpg", false],
    ["https://127.0.0.1/abc.jpg", false],
    ["javascript:alert(1)", false],
    ["data:text/html;base64,PHNjcmlwdD4=", false],
    ["not a url", false],
  ];
  for (const [url, allowed] of cases) {
    it(`${allowed ? "allows" : "rejects"} ${url}`, () => {
      expect(isAllowedMediaUrl(url) !== null).toBe(allowed);
    });
  }
});

describe("fetchMedia redirects", () => {
  it("refuses a redirect to a non-allowlisted host", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://127.0.0.1:9999/secret" } }));
    vi.stubGlobal("fetch", mock);
    const target = isAllowedMediaUrl("https://scontent.cdninstagram.com/a.jpg");
    if (target === null) throw new Error("expected allowed target");
    const res = await fetchMedia(target, undefined);
    expect(res.status).toBe(502);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("follows a same-allowlist redirect and returns the final body", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "https://scontent.cdninstagram.com/b.jpg" } }),
      )
      .mockResolvedValueOnce(new Response("fake-bytes", { status: 200, headers: { "content-type": "image/jpeg" } }));
    vi.stubGlobal("fetch", mock);
    const target = isAllowedMediaUrl("https://scontent.cdninstagram.com/a.jpg");
    if (target === null) throw new Error("expected allowed target");
    const res = await fetchMedia(target, undefined);
    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toBe("fake-bytes");
    expect(mock).toHaveBeenCalledTimes(2);
  });
});
