import { chromium } from "playwright-core";
import { pagesOrigin, publicApi } from "../../dist-server/shared/deployment.js";
import { assertValidUsername } from "../../dist-server/shared/input.js";
import { isProfileResponse } from "../../dist-server/shared/validation.js";
import { request } from "./session.mjs";

// Explicit live verb only. Use a fresh non-persistent context and log counts,
// never URLs, names, upstream payloads, session values or screenshots.
export async function livePages(raw, count="1") {
  const username=assertValidUsername(raw);
  if (!/^[123]$/.test(count)) throw Error("Select one to three pages");
  const {body:h}=await request(publicApi+"/api/health",null,20000);
  if(h?.app!=="AnonyView" || h.fixture!==false || !h.hosted || !h.ok) throw Error("Unknown live API");
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
  try {
    const page=await browser.newPage({serviceWorkers:"block",reducedMotion:"reduce"});
    const statuses={};
    let errors=0;
    page.on("pageerror",()=>{errors++;});
    page.on("response",r=>{
      if(r.url().startsWith(publicApi+"/api/media?")) statuses[r.status()]=(statuses[r.status()]??0)+1;
    });
    await page.route("**/*",route=>{
      const url=new URL(route.request().url());
      return [pagesOrigin,publicApi].includes(url.origin)?route.continue():route.abort();
    });
    const response=await page.goto(pagesOrigin+"/AnonyView/");
    if (!response?.ok()) throw Error("Pages HTTP "+response?.status());
    const input=page.locator(".search-input");
    await input.waitFor();
    await input.fill(username);
    const read=()=>page.waitForResponse(r=>r.url()===publicApi+"/api/read" && r.request().method()==="POST");
    const lookup=read();
    await input.press("Enter");
    const res=await lookup;
    const body=await res.json();
    if (!res.ok()) {
      await page.getByRole("alert").first().waitFor();
      throw Error("Pages lookup HTTP "+res.status()+" "+body?.error?.code);
    }
    if(!isProfileResponse(body) || body.profile.username!==username || body.source==="fixture") throw Error("Unexpected hosted profile");
    await page.locator(".profile-username").waitFor();
    if (body.page.items.length) {
      await page.locator(".tile").first().waitFor();
      await page.waitForFunction(()=>[...document.images].filter(i=>i.getBoundingClientRect().top<innerHeight).every(i=>i.complete));
    }
    const codes=new Set(body.page.items.map(i=>i.code));
    const totals=[codes.size];
    let current=body;
    const cursors=new Set();
    while (totals.length<Number(count) && current.page.continuation!=="end") {
      const cursor=current.page.endCursor;
      if (!cursor || cursors.has(cursor)) throw Error("No valid continuation");
      cursors.add(cursor);
      await page.locator(".load-more").waitFor();
      const pending=read();
      await page.evaluate(()=>window.scrollTo(0,document.body.scrollHeight));
      const more=await pending;
      const next=await more.json();
      if (!more.ok()) throw Error("Pages continuation HTTP "+more.status()+" "+next?.error?.code);
      if (!isProfileResponse(next) || next.profile.username!==username || next.profile.userId!==body.profile.userId ||
          next.tab!=="posts" || next.source==="fixture" || next.page.partial || next.stale ||
          next.profile.visibility!=="public") throw Error("Unexpected hosted continuation");
      const before=codes.size;
      for (const item of next.page.items) codes.add(item.code);
      if (codes.size===before) throw Error("No additional posts");
      await page.waitForFunction(n=>document.querySelectorAll(".tile").length===n,codes.size);
      totals.push(codes.size);
      current=next;
    }
    await page.waitForLoadState("networkidle");
    const stats=await page.evaluate(()=>({
      tiles:document.querySelectorAll(".tile").length,
      decoded:[...document.images].filter(i=>i.naturalWidth>0).length,
      decodedTiles:[...document.querySelectorAll(".tile img")].filter(i=>i.naturalWidth>0).length,
      missing:document.querySelectorAll(".media-placeholder").length,
    }));
    const ok=!body.page.partial && !body.stale && body.profile.visibility==="public" && !errors &&
      stats.tiles>=codes.size && (!stats.tiles || stats.decodedTiles>0) && !stats.missing && !Object.keys(statuses).some(s=>Number(s)>=400);
    console.log(JSON.stringify({ok,source:body.source,partial:body.page.partial,stale:body.stale,totals,...stats,statuses,errors}));
    if (!ok) process.exitCode=1;
  } finally { await browser.close(); }
}
