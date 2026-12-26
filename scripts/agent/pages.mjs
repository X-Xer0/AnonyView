// Exercise the production bundle, URL layout, CORS, Hono policy and browser storage together.
// Intercept every network request, including documents. No public requests are sent.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pagesOrigin, publicApi } from "../../dist-server/shared/deployment.js";
import { FileCache } from "../../dist-server/infra/cache.js";
import { MediaProxy } from "../../dist-server/infra/mediaProxy.js";
import { publicGateway } from "../../dist-server/server/hosted.js";
import { createApi } from "../../dist-server/server/routes.js";
import { ViewerService } from "../../dist-server/server/service.js";
import { root } from "./session.mjs";

export async function checkPages(browser, shots) {
  const home = pagesOrigin+"/AnonyView/";
  const fixture=JSON.parse(await readFile(path.join(root,"tests/fixtures/fixture.json"),"utf8"));
  const photo=await readFile(path.join(root,"android/app/src/fixture/res/raw/still.jpg"));
  const api=publicGateway(createApi(new ViewerService(new FileCache(null), {
    profile: async () => ({profile: fixture.profile, first: {...fixture.posts, continuation:"end",endCursor:null,hasNextPage:false}}),
    post: async () => fixture.post,
  }),new MediaProxy(async()=>new Response(photo,{headers:{"Content-Type":"image/jpeg"}}),true)));
  const calls=[];
  const issues=[];
  async function visitor() {
    const ctx=await browser.newContext({serviceWorkers:"block"});
    const page=await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror",e=>issues.push(e.name));
    page.on("console",m=>{if(m.type()==="error") issues.push(m.text().slice(0,100));});
    await ctx.route("**/*",async route=>{
      const r=route.request(), url=new URL(r.url());
      if(r.url().startsWith(home)) {
        const asset=url.pathname.slice("/AnonyView/".length)||"index.html";
        if(!/^(?:index\.html|anonyview\.svg|assets\/[\w.-]+)$/.test(asset)) return route.abort();
        return route.fulfill({path:path.join(root,"dist-pages",asset)});
      }
      if (url.origin!==publicApi || r.headers().cookie || !["/api/read","/api/media"].includes(url.pathname)) {
        issues.push("Unexpected request");
        return route.abort();
      }
      calls.push(url.pathname);
      if (url.href.includes("fixtureuser") || url.href.includes("cdninstagram")) issues.push("Lookup exposed in URL");
      const response=await api.request(url.href,{method:r.method(), headers:r.headers(),body:r.postData()});
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
    });
    await page.goto(home);
    await page.getByText("No profiles viewed yet.").waitFor();
    return page;
  }
  const first=await visitor();
  assert.equal(calls.length,0);
  await first.locator(".search-input").fill("fixtureuser");
  await first.locator(".search-input").press("Enter");
  await first.locator(".tile").first().waitFor();
  await first.waitForFunction(()=>[...document.images].every(el=>el.complete && el.naturalWidth>0));
  assert.equal(first.url(),home+"#/u/fixtureuser");
  await first.locator(".tile").first().click();
  await first.locator(".post-caption").waitFor();
  await first.reload();
  await first.locator(".post-caption").waitFor();
  await first.keyboard.press("Escape");
  await first.locator(".tile").first().waitFor();
  await first.screenshot({path:path.join(shots,"pages.png")});
  assert.ok(calls.includes("/api/media"));
  const count=calls.length;
  await first.goto(home);
  await first.locator(".chip").waitFor();
  const second=await visitor();
  assert.equal(await second.locator(".chip").count(),0);
  await first.getByRole("checkbox").click();
  await first.getByText("History is off.").waitFor();
  assert.equal(await first.getByRole("checkbox").isChecked(),false);
  await first.reload();
  await first.getByText("History is off.").waitFor();
  assert.equal(await first.getByRole("checkbox").isChecked(),false);
  assert.equal(calls.length,count);
  assert.deepEqual(issues,[]);
  await first.context().close();
  await second.context().close();
}
