import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("local API cancellation and deadlines", () => {
  it("does not dispatch a pre-cancelled lookup", async () => {
    const transport = vi.fn();
    vi.stubGlobal("fetch", transport);
    await expect(api.recent(AbortSignal.abort())).rejects.toMatchObject({ code: "aborted" });
    expect(transport).not.toHaveBeenCalled();
  });

  it("preserves cancellation while reading a body", async () => {
    const controller = new AbortController();
    const response = new Response();
    vi.spyOn(response, "json").mockImplementation(async () => {
      controller.abort();
      throw controller.signal.reason;
    });
    vi.stubGlobal("fetch", async () => response);
    await expect(api.recent(controller.signal)).rejects.toMatchObject({ code: "aborted" });
  });

  it.each(["headers", "body"])("classifies timeouts during %s", async (phase) => {
    const fail = async () => { throw new DOMException("PRIVATE-MARKER", "TimeoutError"); };
    const response = new Response();
    vi.spyOn(response, "json").mockImplementation(fail);
    vi.stubGlobal("fetch", phase === "headers" ? fail : async () => response);
    await expect(api.recent()).rejects.toMatchObject({ code: "timeout", message: expect.not.stringContaining("PRIVATE-MARKER") });
  });

  it("rejects a malformed visit list, without echoing the link", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ usernames: ["bad/link"], revision: 0, enabled: true }));
    await expect(api.recent()).rejects.toMatchObject({ code: "bad_response" });
  });
});

describe("API response identity and nested guards", () => {
  const controller = new AbortController();
  const request = { owner: null, cursor: null, refresh: false };
  const meta = { source: "fixture", fetchedAt: 1760000000000, stale: false };
  const profile = async () => {
    const { default: fixture } = await import("../../tests/fixtures/fixture.json");
    return { ...meta, tab:"posts", page:fixture.posts, profile:fixture.profile, profileMeta:meta, pageMeta:meta };
  };
  const get = () => api.profile("fixtureuser", "posts", request, controller.signal);
  it("accepts the fixture and rejects a mismatched account or tab", async () => {
    const data=await profile();
    vi.stubGlobal("fetch", async () => Response.json(data));
    await expect(get()).resolves.toMatchObject({tab:"posts"});
    await expect(api.profile("other", "posts", request, controller.signal)).rejects.toMatchObject({ code:"owner_changed" });
    await expect(api.profile("fixtureuser", "reels", request, controller.signal)).rejects.toMatchObject({ code:"bad_response" });
    await expect(api.profile("fixtureuser", "posts", {...request,owner:"998"}, controller.signal)).rejects.toMatchObject({ code:"owner_changed" });
  });

  it("rejects malformed media, highlights and inconsistent continuation", async () => {
    const data=await profile();
    for (const body of [
      { ...data, page:{...data.page, items:[null]} },
      { ...data, page:{...data.page, endCursor:null} },
      { ...data, profile:{...data.profile, highlights:[{title:"No id"}]} },
    ]) {
      vi.stubGlobal("fetch", async () => Response.json(body));
      await expect(get()).rejects.toMatchObject({ code:"bad_response" });
    }
  });

  it("rejects a detail response for another code", async () => {
    const { default: fixture } = await import("../../tests/fixtures/fixture.json");
    vi.stubGlobal("fetch", async () => Response.json({...meta, post:fixture.post}));
    await expect(api.post("other", "post", null, controller.signal)).rejects.toMatchObject({code:"bad_response"});
  });

  it("keeps highlight, story and page requests bound to the owner and cursor", async () => {
    const urls: string[]=[];
    const account={username:"fixtureuser",userId:"12345"};
    vi.stubGlobal("fetch", async (path:string) => {
      urls.push(path);
      return Response.json({error:{code:"denied",message:"PRIVATE-MARKER"}},{status:403});
    });
    await expect(api.story(account,"17900000000000001",controller.signal)).rejects.toMatchObject({
      denied:true, message:expect.not.stringContaining("PRIVATE-MARKER"),
    });
    await expect(api.story(account,null,controller.signal,true)).rejects.toMatchObject({code:"denied"});
    await expect(api.profile(account.username,"posts",{...request,cursor:"one/two +",owner:account.userId},controller.signal))
      .rejects.toMatchObject({code:"denied"});
    expect(urls).toEqual([
      "/api/highlight/17900000000000001?owner=12345&username=fixtureuser",
      "/api/story/fixtureuser?owner=12345&refresh=1",
      "/api/profile/fixtureuser?tab=posts&after=one%2Ftwo+%2B&owner=12345",
    ]);
  });

  it("shows the full throttle deadline and prevents an immediate repeat", async () => {
    const transport = vi.fn(async () => Response.json({error:{code:"rate_limited",retryAfterMs:600000}},{status:429}));
    vi.stubGlobal("fetch", transport);
    const date = vi.spyOn(Date,"now").mockReturnValue(1760000000000);
    try {
      await expect(get()).rejects.toMatchObject({code:"rate_limited",retryAt:1760000600000});
      await expect(get()).rejects.toMatchObject({code:"rate_limited",retryAt:1760000600000});
      expect(transport).toHaveBeenCalledOnce();
    } finally {
      date.mockRestore();
    }
  });
});
