import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileCache, TTL_MS } from "../infra/cache.js";
import { InstagramClient } from "../infra/instagram.js";
import { RateGate } from "../infra/scheduler.js";
import { createApi } from "./routes.js";
import { ViewerService } from "./service.js";

const image = "https://scontent.cdninstagram.com/item.jpg";
const user = {
  username: "testuser", id: "222", pk: "111", is_private: false,
  lox_highlights_connection: { edges: [{ node: { id: "12345", title: "Trip", cover_media_thumbnail_url: image } }] },
};
const page = (start = 0, next: string | null = null) => ({
  edges: Array.from({ length: 12 }, (_, index) => ({ node: { code: `MEDIA${start + index}`, display_uri: image } })),
  page_info: { end_cursor: next, has_next_page: next !== null },
});
const html = (data: unknown) => new Response(`<script type="application/json">${JSON.stringify({ __bbox: { result: { data } } })}</script>`);
const profile = (overrides = {}, timeline: unknown = page(0, "first")) =>
  html({ xig_user_by_username: { ...user, ...overrides, polaris_ordered_timeline_connection: timeline } });
const tokens = () => new Response("anonymous", { headers: { "set-cookie": "csrftoken=test; Path=/; Secure" } });
const graph = (timeline = page(12)) => Response.json({ data: { node: { id: user.id, polaris_ordered_timeline_connection: timeline } } });
const feed = "/api/profile/testuser";
let dir: string;
let now: number;
let replies: Response[];
let calls: string[];
let api: ReturnType<typeof createApi>;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "viewer-service-"));
  now = 1760000000000;
  replies = [];
  calls = [];
  const clock = () => now;
  const client = new InstagramClient(async (url) => {
    calls.push(String(url));
    const response = replies.shift();
    if (!response) throw new Error("Unexpected synthetic request");
    return response;
  }, new RateGate(0), clock);
  api = createApi(new ViewerService(new FileCache(dir, clock), client, clock));
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe("production decisions over synthetic transport", () => {
  it("strips private media on first visit without fetching it", async () => {
    replies.push(profile({ is_private: true }));
    const res = await api.request(feed);
    expect(await res.json()).toMatchObject({ profile: { visibility: "private", highlights: [] }, page: { items: [], continuation: "denied" } });
    expect(calls).toHaveLength(1);
  });
  it("stops at public to private transitions and refuses an old highlight", async () => {
    replies.push(profile(), profile({ is_private: true }));
    expect((await api.request(feed)).status).toBe(200);
    now += TTL_MS.profile;
    const res = await api.request(feed + "?after=first&owner=111");
    expect(await res.json()).toMatchObject({ profile: { visibility: "private", highlights: [] }, page: { items: [] } });
    expect((await api.request("/api/highlight/12345?username=testuser&owner=111")).status).toBe(403);
    expect(calls).toHaveLength(2);
  });
  it("lets a failed second page be retried at the original cursor", async () => {
    replies.push(profile(), tokens(), new Response(null, { status: 503 }), graph());
    const first = await api.request(feed);
    expect(await first.json()).toMatchObject({ page: { endCursor: "first" } });
    const url = feed + "?after=first&owner=111";
    expect((await api.request(url)).status).toBe(503);
    const second = await api.request(url);
    expect(await second.json()).toMatchObject({ page: { continuation: "end", items: page(12).edges.map(e => ({code:e.node.code})) } });
    expect(calls).toHaveLength(4);
  });
});

const later = feed + "?after=first&owner=111";
const highlight = "/api/highlight/12345?username=testuser&owner=111";
const story = "/api/story/testuser?owner=111";
const detail = "/api/post/MEDIA0?username=testuser&owner=111";
const goodPost = () => html({media:{shortcode:"MEDIA0",display_url:image,user}});
const storyPayload = (id:string, items:unknown[]) => Response.json({reels:{[id]:{items}}});
const goodStory = (id="111") => storyPayload(id,[{display_url:image,taken_at:now/1000}]);

it("rejects unsupported routes and invalid inputs before any upstream call", async () => {
  for (const path of [feed + "?tab=other", feed + "?after=first", feed+"?after=&owner=111", "/api/highlight/12345",
    "/api/highlight/123?username=testuser&owner=111", "/api/post/ABC?kind=video","/api/profile/bad..name"]) {
    expect((await api.request(path)).status).toBe(400);
  }
  expect((await api.request(feed+"?tab=tagged")).status).toBe(422);
  expect(calls).toEqual([]);
});

it("never revalidates a changed owner by submitting the previous cursor", async () => {
  replies.push(profile(),profile({pk:"333"}));
  await api.request(feed);
  now += TTL_MS.profile;
  const result = await api.request(later);
  expect(result.status).toBe(409);
  expect(await result.json()).toMatchObject({error:{code:"owner_changed"}});
  expect(calls).toHaveLength(2);
});

it("detaches an old highlight when the next profile no longer lists it", async () => {
  replies.push(profile(), tokens(), goodStory("highlight:12345"),profile({lox_highlights_connection:{edges:[]}}));
  expect((await api.request(highlight)).status).toBe(200);
  now += TTL_MS.profile;
  expect((await api.request(highlight)).status).toBe(404);
  expect(calls).toHaveLength(4);
});

it("never caches uncertain story outcomes, replaces good items with verified empty, and honors expiry",async()=>{
  replies.push(profile(),tokens(),Response.json({status:"fail"}),Response.json({}),
    storyPayload("222",[]),storyPayload("111",[{}]),goodStory(),storyPayload("111",[]));
  for (let i=0;i<3;i++) expect((await api.request(story)).status).toBe(502);
  expect(await (await api.request(story)).json()).toMatchObject({available:false,code:"unsupported"});
  expect(await (await api.request(story)).json()).toMatchObject({available:true,source:"live"});
  now += TTL_MS.story;
  expect(await (await api.request(story)).json()).toMatchObject({available:false,code:"empty",source:"live"});
  expect(await (await api.request(story)).json()).toMatchObject({available:false,code:"empty",source:"cache"});
  expect(calls).toHaveLength(8);
});

it("will not revive an expired story item during a transient failure",async()=>{
  replies.push(profile(),tokens(),storyPayload("111",[{display_url:image,taken_at:now/1000-86380}]),new Response(null,{status:503}));
  expect((await api.request(story)).status).toBe(200);
  now += TTL_MS.story;
  expect((await api.request(story)).status).toBe(503);
});

it("preserves independent profile and page timestamps on first-page recovery",async()=>{
  const fetchedAt = now;
  replies.push(profile(),new Response(null,{status:503}),tokens(),graph());
  await api.request(feed);
  now += TTL_MS.profile + 60000;
  const recovered = await api.request(feed);
  expect(await recovered.json()).toMatchObject({
    stale:true,profileMeta:{stale:true,source:"cache",fetchedAt},pageMeta:{stale:false,source:"live",fetchedAt:now},
  });
  expect(calls).toHaveLength(4);
});

it("applies a single profile negative across tabs, then clears it on a verified refresh",async()=>{
  replies.push(new Response(null,{status:404}),profile());
  expect((await api.request(feed)).status).toBe(404);
  expect((await api.request(feed+"?tab=reels")).status).toBe(404);
  expect((await api.request(feed+"?refresh=1")).status).toBe(200);
  expect((await api.request(feed)).status).toBe(200);
  expect(calls).toHaveLength(2);
});

it.each([403,404,410])("denials (%i) take precedence over stale profiles and old dependents",async status=>{
  replies.push(profile(), new Response(null,{status}));
  await api.request(feed);
  now += TTL_MS.profile;
  expect((await api.request(feed)).status).toBe(status === 410 ? 404 : status);
  replies.push(new Response(null,{status:503}));
  expect((await api.request(feed + "?refresh=1")).status).toBe(503);
});

it.each([
  {path:later, initial:()=>[tokens(),graph()]},
  {path:highlight,initial:()=>[tokens(),goodStory("highlight:12345")]},
  {path:story,initial:()=>[tokens(),goodStory()]},
  {path:detail,initial:()=>[goodPost()]},
])("restricts stale $path to verified transient failures", async ({path,initial}) => {
  replies.push(profile(),...initial(),new Response(null,{status:503}),new Response(null,{status:403}));
  expect((await api.request(path)).status).toBe(200);
  const refreshed = path===later ? path : path+"&refresh=1";
  if (path === later) now += TTL_MS.page;
  const stale = await api.request(refreshed);
  expect(await stale.json()).toMatchObject({stale:true});
  expect((await api.request(refreshed)).status).toBe(403);
});

it("refuses malformed profile metadata on disk and never reports stale on cancellation", async()=>{
  const clock = () => now;
  const store = new FileCache(dir,clock);
  await store.set("profile:testuser",{profile:user,generation:"00"});
  replies.push(profile());
  expect((await api.request(feed)).status).toBe(200);
  expect(calls).toHaveLength(1);
  now += TTL_MS.profile;
  const result = await api.request(feed,{signal:AbortSignal.abort()});
  expect(result.status).toBe(499);
  expect(calls).toHaveLength(1);
});

it("keeps the same generation across concurrent owner lookups and aborts neither listener", async () => {
  const clock = () => now;
  const first = new Promise<Response>(resolve => queueMicrotask(() => resolve(profile())));
  const client = new InstagramClient(async () => first, new RateGate(0), clock);
  const app = createApi(new ViewerService(new FileCache(null,clock),client,clock));
  const [a,b] = await Promise.all([app.request(feed),app.request(feed)]);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  expect(await a.json()).toMatchObject({page:{endCursor:"first"}});
  expect(await b.json()).toMatchObject({page:{endCursor:"first"}});
});

it("rejects a delayed older lookup after a newer verified owner takes its place", async () => {
  let start!:()=>void;
  const active = new Promise<void>(resolve=>{start=resolve;});
  let release!:()=>void;
  const pending = new Promise<void>(resolve=>{release=resolve;});
  const clock = () => now;
  const client = new InstagramClient(async () => profile(), new RateGate(0), clock);
  const original = client.profile.bind(client);
  let slow = true;
  client.profile = async (username,signal) => {
    const bundle = await original(username,signal);
    if (slow) { slow=false; start(); await pending; return bundle; }
    return {...bundle,profile:{...bundle.profile,userId:"444"}};
  };
  const app = createApi(new ViewerService(new FileCache(dir,clock),client,clock));
  const delayed = app.request(feed);
  await active;
  expect((await app.request(feed)).status).toBe(200);
  release();
  expect((await delayed).status).toBe(409);
  expect(await (await app.request(feed)).json()).toMatchObject({profile:{userId:"444"}});
});

it("binds hosted media to issued handles and drops outstanding links on denied visibility", async () => {
  const {MediaProxy} = await import("../infra/mediaProxy.js");
  const clock = () => now;
  const client = new InstagramClient(async () => replies.shift() ?? new Response(null,{status:404}), new RateGate(0), clock);
  const media = new MediaProxy(async () => new Response("abc",{
    status:206, headers:{"content-type":"image/jpeg","content-range":"bytes 0-2/100"},
  }),true);
  const app = createApi(new ViewerService(new FileCache(null,clock),client,clock),media);
  replies.push(profile(),profile({is_private:true}));
  const first: unknown = await (await app.request(feed)).json();
  if (!first || typeof first !== "object" || !("media" in first) || !first.media || typeof first.media !== "object") {
    throw Error("Expected issued media handles.");
  }
  const handle: unknown = Reflect.get(first.media, image);
  expect(handle).toMatch(/^[\w-]{32}$/);
  const path = "/api/media?handle="+handle;
  expect((await app.request("/api/media?u="+encodeURIComponent(image))).status).toBe(400);
  expect((await app.request("/api/recent")).status).toBe(404);
  const stream = await app.request(path,{headers:{Range:"bytes=0-2"}});
  expect(stream.status).toBe(206);
  expect(stream.headers.get("cache-control")).toBe("private, no-store");
  expect(await stream.text()).toBe("abc");
  await app.request(feed+"?refresh=1");
  expect((await app.request(path)).status).toBe(400);
});

it("allows only matching post identity and redacts exception contents",async()=>{
  replies.push(html({media:{code:"WRONG",display_url:image}}));
  expect((await api.request("/api/post/MEDIA0")).status).toBe(502);
  const clock = () => now;
  const client = new InstagramClient(async () => {throw TypeError("PRIVATE_MARKER");},new RateGate(0),clock);
  const app = createApi(new ViewerService(new FileCache(dir,clock),client,clock));
  const result = await app.request("/api/post/MEDIA0");
  expect(result.status).toBe(502);
  expect(await result.text()).not.toContain("PRIVATE_MARKER");
});
