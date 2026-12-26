// Run after npm run build:ui. All content is local, no listener or API needed.
import { chromium } from "playwright-core";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

const dist = resolve(process.argv[2] ?? "dist-ui");
const out = resolve(process.argv[3] ?? ".agent/artifacts/ui-" + Date.now());
await mkdir(out, { recursive: true });
const fixture = JSON.parse(await readFile("tests/fixtures/fixture.json", "utf8"));
const image = await readFile("android/app/src/fixture/res/raw/still.jpg");
const movie = await readFile("android/app/src/fixture/res/raw/sample.mp4");
const meta = { source: "fixture", stale: false, fetchedAt: 1760000000000 };
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const site = "https://viewer.invalid";
const page = await browser.newPage({ serviceWorkers: "block", reducedMotion: "reduce", viewport: { width: 1280, height: 850 } });
page.setDefaultTimeout(8000);
const faults = [];
let bytes = 0;
let profileReads = 0;
page.on("pageerror", (error) => faults.push(error.name));
page.on("console", (entry) => { if (entry.type() === "error") faults.push("console error"); });
function makeProfile(url) {
  const username = url.pathname.split("/").at(-1);
  const start = Number(url.searchParams.get("after") ?? 0);
  const items = Array.from({ length:100 }, (_, i) => {
    const code = "REEL" + (start + i);
    return { ...fixture.reels.items[0], code, permalink: "https://www.instagram.com/reel/" + code + "/",
      thumbnailUrl: "https://scontent.cdninstagram.com/" + code + ".jpg" };
  });
  const more = start < 900;
  return { ...meta, profileMeta: meta, pageMeta: meta, tab: url.searchParams.get("tab"),
    profile: { ...fixture.profile, username, mediaCount: 1000 },
    page: { ...fixture.reels, items, hasNextPage: more, endCursor: more ? String(start + 100) : null, continuation: more ? "more" : "end" } };
}
await page.route("**/*", async route => {
  const url = new URL(route.request().url());
  const path = url.pathname;
  let body;
  let contentType = "application/json";
  if (url.origin !== site) throw Error("Unmocked origin");
  if (path === "/" || /^\/assets\/[\w.-]+\.(js|css)$/.test(path)) {
    body = await readFile(join(dist, path === "/" ? "index.html" : path));
    contentType = path === "/" ? "text/html" : path.endsWith(".js") ? "text/javascript" : "text/css";
  } else if (path === "/api/recent") {
    body = JSON.stringify({ usernames: [], enabled: false, revision: 1 });
  } else if (path.startsWith("/api/profile/")) {
    body = JSON.stringify(makeProfile(url));
    profileReads++;
  } else if (path.startsWith("/api/post/")) {
    body = JSON.stringify({ ...meta, post: { ...fixture.post, kind: "reel", code: path.split("/").at(-1),
      items: [{ type: "video", url: "https://scontent.cdninstagram.com/reel.mp4", width: 360, height: 640 }] } });
  } else if (path === "/api/media") {
    const video = url.searchParams.get("u").endsWith(".mp4");
    body = video ? movie : image;
    contentType = video ? "video/mp4" : "image/jpeg";
  } else throw Error("Unmocked request");
  bytes += Buffer.byteLength(body);
  await route.fulfill({ body, contentType });
});
const metrics = [];
const cdp = await page.context().newCDPSession(page);
await cdp.send("Performance.enable");
async function measure(stage) {
  const { metrics: data } = await cdp.send("Performance.getMetrics");
  const counters = Object.fromEntries(data.filter(({ name }) => ["JSHeapUsedSize", "LayoutDuration", "ScriptDuration"].includes(name)).map(({ name,value }) => [name,value]));
  metrics.push({ stage, ...counters, elements: await page.locator("*").count(), bytes, profileReads });
}
try {
  await page.goto(site);
  await page.locator(".search-input").waitFor();
  await page.screenshot({ path: join(out,"home.png") });
  const name = "abcdefghijklmnopqrstuvwxy12345";
  await page.locator(".search-input").fill(name);
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.locator(".tile").first().waitFor();
  await measure("100");
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 710 });
    await page.addStyleTag({content:"html { font-size: 200% }"});
    await page.screenshot({ path: join(out,"profile-" + width + ".png") });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }
  await page.addStyleTag({content:"html { font-size: 100% }"});
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: join(out,"profile.png") });
  for (let i=1;i<=9;i++) {
    const count=i*100;
    await page.locator(".tile").nth(count-1).scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelectorAll(".tile").length > 0);
    if (i % 4 === 0) await page.getByRole("button", { name:"Load more" }).click();
    await page.locator(".tile").nth(count).waitFor();
  }
  assert.equal(profileReads,10);
  await measure("1000");
  const timings = await page.evaluate(async () => {
    const frames=[];
    const bottom = document.documentElement.scrollHeight - innerHeight;
    let previous = performance.now();
    for (let i=0;i<=20;i++) {
      window.scrollTo(0, bottom*(20-i)/20);
      await new Promise(requestAnimationFrame);
      const now=performance.now();
      frames.push(now-previous);
      previous=now;
    }
    return frames;
  });
  const target = page.locator(".tile").nth(998);
  await target.scrollIntoViewIfNeeded();
  const position = await page.evaluate(() => scrollY);
  await target.click();
  await page.locator("video").waitFor();
  await page.waitForFunction(() => document.querySelector("video")?.readyState > 0);
  assert.equal(await page.locator("video").evaluate((video) => video.paused && video.muted),true);
  assert((await page.locator(".reel-page").count()) <= 5);
  await page.getByRole("button", {name:"Next reel"}).click();
  await page.getByRole("button", {name:"Return to grid"}).waitFor();
  await page.locator("video").waitFor();
  await measure("reel");
  await page.screenshot({ path: join(out,"reel.png") });
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state:"detached" });
  assert(await target.evaluate(tile => tile === document.activeElement));
  assert(Math.abs(position - await page.evaluate(() => scrollY)) < 3);
  assert.deepEqual(faults, []);
  const result = { browser: browser.version(), metrics, scrollFrameMs:timings };
  await writeFile(join(out, "measure.json"), JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
