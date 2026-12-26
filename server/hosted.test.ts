import { Hono } from "hono";
import { expect, it } from "vitest";
import { pagesOrigin, publicApi } from "../shared/deployment.js";
import { publicGateway } from "./hosted.js";
const api = new Hono().get("/api/profile/example", c => c.json({cookie:c.req.header("cookie") ?? null}));
const gateway = publicGateway(api);
const read = (body:string, origin = pagesOrigin) => gateway.request(publicApi+"/api/read",{
  method:"POST", headers:{origin,cookie:"visitor=private"}, body,
});
it("only accepts metadata requests from the exact Pages origin and strips visitor headers", async () => {
  const ok = await read("/api/profile/example?tab=posts");
  expect(ok.headers.get("access-control-allow-origin")).toBe(pagesOrigin);
  expect(ok.headers.get("cache-control")).toContain("no-store");
  expect(await ok.json()).toEqual({cookie:null});
  expect((await read("/api/profile/example",pagesOrigin+".example")).status).toBe(403);
  expect((await gateway.request("https://elsewhere.example/api/health")).status).toBe(403);
  expect((await read("x".repeat(4097))).status).toBe(413);
});
it("exposes neither history nor arbitrary media URLs", async () => {
  for (const route of ["/api/recent","/api/profile/..","/api/media?u=test","https://elsewhere.example","/api/profile/../recent"]) {
    expect((await read(route)).status).toBe(403);
    expect((await gateway.request(publicApi+route)).ok).toBe(false);
  }
});
it("rejects overflow and recovers after active requests finish", async () => {
  let resume!: () => void; const pause = new Promise<void>(r => { resume=r; });
  const g = publicGateway(new Hono().get("/api/story/test", async c => {await pause;return c.json({});}));
  const requests = Array.from({length:13}, () => g.request(publicApi+"/api/read",{method:"POST",body:"/api/story/test"}));
  expect((await requests[12])?.status).toBe(429);
  resume();
  expect((await Promise.all(requests)).filter(r => r.ok)).toHaveLength(12);
  expect((await g.request(publicApi+"/api/read",{method:"POST",body:"/api/story/test"})).ok).toBe(true);
});
