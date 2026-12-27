import { Hono } from "hono";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { staticHandler } from "./static.js";

const app = new Hono();
let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(),"viewer-static-"));
  await mkdir(path.join(dir,"assets"));
  await writeFile(path.join(dir,"index.html"),"<title>Viewer</title>");
  await writeFile(path.join(dir,"assets/app-a1bcdef2.js"),"export {}");
  await writeFile(path.join(dir,"assets/icon.svg"),"<svg/>");
  await mkdir(path.join(dir,"unreadable.js"));
  app.get("*",staticHandler(dir));
});
afterAll(async () => rm(dir,{recursive:true,force:true}));

it("only immutable-caches fingerprinted assets and preserves file errors", async () => {
  expect((await app.request("/assets/app-a1bcdef2.js")).headers.get("cache-control")).toContain("immutable");
  expect((await app.request("/assets/icon.svg")).headers.get("cache-control")).toBe("no-cache");
  expect((await app.request("/unreadable.js")).status).toBe(500);
});
it("falls back for HTML viewer navigations, including handles with dots", async () => {
  const nav = {headers:{accept:"text/html"}};
  for(const route of ["/u/real.name","/u/name/reels","/p/AB_1","/reel/AB_1"]) {
    expect((await app.request(route,nav)).status).toBe(200);
    expect((await app.request(route)).status).toBe(404);
  }
  for(const route of ["/assets/missing.js","/missing","/p/AB/missing.js","/api/unknown"]) {
    expect((await app.request(route,nav)).status).toBe(404);
  }
});
