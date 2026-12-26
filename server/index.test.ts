import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";

let app: Hono;

/** Full loopback URL so the request carries a Host header like a real browser request. */
async function req(path: string): Promise<Response> {
  return app.request(`http://127.0.0.1:8787${path}`);
}

beforeAll(async () => {
  process.env["ANONYVIEW_FIXTURE"] = "1";
  process.env["ANONYVIEW_NO_LISTEN"] = "1";
  const mod = await import("./index.js");
  app = mod.app;
});

afterAll(() => {
  delete process.env["ANONYVIEW_FIXTURE"];
  delete process.env["ANONYVIEW_NO_LISTEN"];
});

describe("fixture-mode server routes", () => {
  it("health reports fixture mode and API JSON is not cacheable", async () => {
    const res = await req("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    const body: unknown = await res.json();
    expect(body).toMatchObject({ ok: true, fixture: true });
  });

  it("serves the fixture profile for a valid username", async () => {
    const res = await req("/api/profile/fixtureuser");
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ source: "fixture" });
    expect(JSON.stringify(body)).toContain("fixtureuser");
  });

  it("rejects invalid usernames before fixture serving", async () => {
    const res = await req("/api/profile/bad..name");
    expect(res.status).toBe(400);
  });

  it("serves fixture post and honest story-unavailable", async () => {
    const post = await req("/api/post/FIXTUREPOST1");
    expect(post.status).toBe(200);
    const story = await req("/api/story/fixtureuser");
    const storyBody: unknown = await story.json();
    expect(storyBody).toMatchObject({ available: false });
  });

  it("serves a local JPEG through the fixture media branch instead of hitting the CDN", async () => {
    const url = encodeURIComponent("https://scontent.cdninstagram.com/fixture-1.jpg");
    const res = await req(`/api/media?u=${url}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/jpeg");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("returns JSON 404 for unknown API routes instead of SPA HTML", async () => {
    const res = await req("/api/nope");
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("rejects non-loopback Host headers", async () => {
    const res = await app.request("http://evil.example/api/health");
    expect(res.status).toBe(403);
  });
});

describe("PORT validation", () => {
  it("fails fast on a non-numeric PORT", async () => {
    vi.resetModules();
    process.env["PORT"] = "abc";
    process.env["ANONYVIEW_NO_LISTEN"] = "1";
    await expect(import("./index.js")).rejects.toThrow(/Invalid PORT/);
    delete process.env["PORT"];
    vi.resetModules();
  });
});
describe("fixture identity, continuation and ownership", () => {
  it("rejects unknown fixtures, wrong owners, unsupported values and malformed cursors",async()=>{
    for (const [path,status] of [
      ["/api/profile/unknown",404],["/api/post/unknown",404],["/api/story/unknown",404],
      ["/api/profile/fixtureuser?after=bad&owner=12345",404],["/api/profile/fixtureuser?after=page2&owner=3",403],
      ["/api/post/FIXTUREPOST1?kind=bad",400],["/api/profile/fixtureuser?tab=bad",400],
      ["/api/profile/fixtureuser?tab=tagged",422],["/api/profile/fixtureuser?after=",400],
    ] as const) expect((await req(path)).status).toBe(status);
  });
  it("commits the same cursor after transient failure and ends explicitly",async()=>{
    const path="/api/profile/retryuser";
    const page=path+"?owner=12350&after=";
    expect(await (await req(path)).json()).toMatchObject({page:{endCursor:"page2"}});
    expect((await req(page+"page2")).status).toBe(503);
    expect(await (await req(page+"page2")).json()).toMatchObject({page:{endCursor:"page3"}});
    expect(await (await req(page+"page3")).json()).toMatchObject({page:{continuation:"end"}});
  });
  it("covers successful stories, a verified highlight, and failure without inventing emptiness",async()=>{
    expect(await (await req("/api/story/storyuser")).json()).toMatchObject({available:true});
    const query="?username=fixtureuser&owner=12345";
    expect(await (await req("/api/highlight/17900000000000001"+query)).json()).toMatchObject({available:true});
    expect((await req("/api/highlight/17900000000000002"+query)).status).toBe(503);
  });
  it("rejects invalid authorities and wrong origins",async()=>{
    for(const host of ["[::1","127.0.0.1:1","localhost:bad","127.0.0.1:8787:1","127.0.0.1.evil"]) {
      expect((await app.request("http://127.0.0.1:8787/api/health",{headers:{host}})).status).toBe(403);
    }
    for(const origin of ["http://localhost:8888","null","https://example.org"]) {
      expect((await app.request("http://127.0.0.1:8787/api/health",{headers:{origin}})).status).toBe(403);
    }
  });
});
