import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Hono } from "hono";

let app: Hono;

/** Full loopback URL so the request carries a Host header like a real browser request. */
async function req(path: string): Promise<Response> {
  return app.request(`http://127.0.0.1${path}`);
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

  it("serves a placeholder SVG through the fixture media branch instead of hitting the CDN", async () => {
    const url = encodeURIComponent("https://scontent.cdninstagram.com/fixture-1.jpg");
    const res = await req(`/api/media?u=${url}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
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
