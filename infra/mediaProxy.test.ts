import { afterEach, describe, expect, it, vi } from "vitest";
import { MediaProxy, isAllowedMediaUrl, parseRange } from "./mediaProxy.js";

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
    await expect(new MediaProxy().stream(target)).rejects.toMatchObject({code:"bad_response"});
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
    const res = await new MediaProxy().stream(target);
    expect(res.status).toBe(200);
    await expect(res.text()).resolves.toBe("fake-bytes");
    expect(mock).toHaveBeenCalledTimes(2);
  });
});

const target = new URL("https://scontent.cdninstagram.com/test.mp4");
const media = (range:string, bytes="abc") => new Response(bytes,{
  status:206,headers:{"content-type":"video/mp4","content-range":range,"content-length":String(bytes.length),"accept-ranges":"bytes"},
});

it.each(["bytes=-0","bytes=-","bytes=10-2","bytes=1-4,8-9","bytes=9007199254740993-"])("rejects %s", value => {
  expect(() => parseRange(value)).toThrow();
});

it("validates suffix and ordinary ranges and returns private headers", async () => {
  for (const header of ["bytes=7-", "bytes=7-9","bytes=-3"]) {
    const proxy = new MediaProxy(async () => media("bytes 7-9/10"));
    const result = await proxy.stream(target,header);
    expect(result.status).toBe(206);
    expect(result.headers.get("content-range")).toBe("bytes 7-9/10");
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(await result.text()).toBe("abc");
  }
});

it("sanitizes 416, rejects invalid ranges, active content, upstream failures and oversize media", async () => {
  const rejected = new MediaProxy(async () => new Response("private text",{status:416,headers:{"content-range":"bytes */3"}}));
  const result = await rejected.stream(target,"bytes=3-");
  expect(result.status).toBe(416);
  expect(await result.text()).toBe("");
  for (const response of [
    media("bytes 1-3/10"), media("bytes 7-9/10","ab"),
    new Response("<script>hi</script>", {headers:{"content-type":"text/html"}}),
    new Response("wrong status",{status:502}),
    new Response("a",{headers:{"content-type":"video/mp4","content-length":"33554433"}}),
  ]) {
    await expect(new MediaProxy(async () => response,true).stream(target,"bytes=7-9")).rejects.toBeDefined();
  }
});

it("times out stalled headers with a caller signal and releases capacity after body inactivity", async () => {
  vi.useFakeTimers();
  try {
    const proxy = new MediaProxy(async (_url, init) => new Promise((_resolve,reject) => {
      init.signal?.addEventListener("abort",() => reject(init.signal?.reason));
    }),false,15,20);
    const pending = expect(proxy.stream(target,undefined,new AbortController().signal)).rejects.toMatchObject({code:"timeout"});
    await vi.advanceTimersByTimeAsync(15);
    await pending;
    const stalled = () => new Response(new ReadableStream(),{headers:{"content-type":"video/mp4"}});
    const streams = new MediaProxy(async () => stalled(),false,100,20);
    const first = await Promise.all(Array.from({length:4}, () => streams.stream(target)));
    const errors = first.map(r => expect(r.text()).rejects.toThrow("interrupted"));
    const next = streams.stream(target);
    await vi.advanceTimersByTimeAsync(21);
    await Promise.all(errors);
    const resumed = await next;
    await resumed.body?.cancel();
  } finally {
    vi.useRealTimers();
  }
});
