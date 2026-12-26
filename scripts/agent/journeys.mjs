import { checkPages } from "./pages.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { base, owned } from "./session.mjs";

export async function journeys({session,step,shots,metrics,shot}) {
  await owned(session);
  const executablePath = process.env.CHROMIUM_PATH ||
    (existsSync(chromium.executablePath()) ? undefined : ["/usr/bin/chromium","/usr/bin/brave","/usr/bin/google-chrome"].find(existsSync));
  const browser = await chromium.launch({executablePath});
  try {
    const context = await browser.newContext({
      viewport:{width:1280,height:900},reducedMotion:"reduce",
      serviceWorkers:"block",colorScheme:"light",
    });
    // Header never leaves the exact owned fixture service.
    await context.route("**/*", route=>{
      const req=route.request();
      if (new URL(req.url()).origin !== base) return route.abort();
      return route.continue({headers:{...req.headers(),"x-anonyview-run":session.run}});
    });
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    const errors=[];
    let expected503=0;
    page.on("pageerror",e=>errors.push("uncaught "+e.name));
    page.on("console",m=>{
      if (m.type()!=="error") return;
      if (expected503 && m.text().includes("503")) {expected503--;return;}
      errors.push("console "+m.text().slice(0,120));
    });
    page.on("response",res=>{
      if (res.status()>=400 && res.status()!==503) errors.push("unexpected HTTP "+res.status());
    });
    const dialog=page.locator("dialog[open]");
    const visit=async hash=>{await page.goto(base+hash,{waitUntil:"domcontentloaded"});};
    const snap=async name=>{
      await page.evaluate(()=>document.fonts.ready);
      await page.waitForFunction(()=>[...document.images].every(img=>img.loading==="lazy" || (img.complete && img.naturalWidth>0)));
      assert.equal(await page.locator(".media-placeholder").count(),name==="empty" ? 1 : 0,"broken media at "+name);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"horizontal overflow at "+name);
      assert.deepEqual(errors,[]);
      await page.screenshot({path:path.join(shots,name+".png"),animations:"disabled"});
    };
    const close=async()=>{
      await page.keyboard.press("Escape");
      await dialog.waitFor({state:"detached"});
      assert.equal(await page.evaluate(()=>document.documentElement.style.overflow),"");
    };
    const profile=async id=>{
      await visit("/#/u/"+id);
      await page.locator(".profile-username").filter({hasText:id}).waitFor();
    };
    if (shot) {
      const [name,route]=shot;
      await visit(route);
      await page.locator(".search-input, .profile-username, .post-caption").first().waitFor();
      await snap(name);
      return;
    }

    step("Home, persistent input error and paste");
    await visit("/");
    const field=page.locator(".search-input");
    await field.waitFor();
    await page.locator(".recent[aria-busy=false]").waitFor();
    await snap("home");
    await field.fill("wrong..name");
    await field.press("Enter");
    await page.locator("#input-error").waitFor();
    await field.fill("https://www.instagram.com/fixtureuser/?igsh=test");
    await field.press("Enter");
    await page.locator(".tile").nth(4).waitFor();
    assert.equal(await page.locator(".tile").count(),5);
    assert.equal(new URL(page.url()).hash,"#/u/fixtureuser");
    await snap("profile");
    step("Avatar pointer hit, modal focus, Escape, grid anchor");
    const avatar=page.locator(".avatar-expand");
    await avatar.click();
    await dialog.locator(".pic-viewer img").waitFor();
    await snap("avatar");
    await close();
    assert.ok(await avatar.evaluate(el=>el===document.activeElement));
    await page.locator(".tile").first().click();
    await dialog.locator(".post-caption").waitFor();
    await snap("post");
    await page.goBack();
    await dialog.waitFor({state:"detached"});
    assert.equal(await page.locator(".tile").count(),5);
    step("Carousel keyboard and dialog isolation");
    await page.locator(".tile").nth(2).click();
    await dialog.getByText("1 of 3").waitFor();
    await page.keyboard.press("ArrowRight");
    await dialog.getByText("2 of 3").waitFor();
    await snap("carousel");
    await close();
    step("Verified highlight and deliberate retry on unavailable highlight");
    await page.locator(".highlight-item").first().click();
    await dialog.locator(".player img").waitFor();
    await snap("highlight");
    await close();
    expected503++;
    await page.locator(".highlight-item").nth(1).click();
    await dialog.locator(".btn-retry").waitFor();
    await snap("highlight-failure");
    await close();

    step("Manual tabs, reduced motion, real reel playback, sound and grid return");
    await page.locator("#tab-posts").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#tab-posts").getAttribute("aria-selected"),"true");
    await page.keyboard.press("Enter");
    await page.locator("#panel-reels .tile").click();
    const video=dialog.locator("video");
    await video.waitFor();
    await page.waitForFunction(()=>document.querySelector("video")?.readyState>=1);
    assert.ok(await video.evaluate(v=>v.paused && v.muted));
    await dialog.getByRole("button",{name:"Play",exact:true}).click();
    await page.waitForFunction(()=>document.querySelector("video")?.currentTime>0.1);
    await dialog.getByRole("button",{name:"Pause",exact:true}).click();
    await dialog.getByRole("button",{name:"Unmute",exact:true}).click();
    assert.ok(await video.evaluate(v=>v.paused && !v.muted));
    await snap("reel");
    await dialog.getByText("Return to grid").click();
    await dialog.waitFor({state:"detached"});
    await page.locator("#tab-tagged").click();
    await page.getByText("Tagged posts require a login").waitFor();
    await snap("tagged");
    step("Story progression and disabled backwards edge");
    await profile("storyuser");
    await page.locator(".avatar-ring").click();
    await dialog.getByText("1 of 2").waitFor();
    await page.keyboard.press("ArrowLeft");
    await dialog.getByText("1 of 2").waitFor();
    await dialog.getByLabel("Next story item").click();
    await dialog.getByText("2 of 2").waitFor();
    await video.waitFor();
    await snap("story");
    await close();
    step("Private, empty and retained cursor");
    await profile("privateuser");
    await page.locator(".private-note").waitFor();
    assert.equal(await page.locator(".tile, .highlight-item").count(),0);
    await snap("private");
    await profile("emptyuser");
    await page.getByText("No posts to show").waitFor();
    await snap("empty");
    expected503++;
    await profile("retryuser");
    await page.locator(".btn-retry").waitFor();
    assert.equal(await page.locator(".tile").count(),2);
    await snap("retry");
    await page.locator(".btn-retry").click();
    await page.locator(".tile").nth(4).waitFor();
    await snap("recovered");

    step("Dark narrow and short landscape layouts");
    await page.emulateMedia({colorScheme:"dark"});
    await page.setViewportSize({width:320,height:640});
    await profile("wideuser");
    await page.locator(".tile").first().waitFor();
    await snap("narrow");
    await page.locator(".tile").first().click();
    await dialog.locator(".post-caption").waitFor();
    await page.setViewportSize({width:640,height:320});
    await snap("landscape");
    await dialog.locator(".overlay-close").click();
    await dialog.waitFor({state:"detached"});
    step("Forced colors and history");
    await page.emulateMedia({forcedColors:"active"});
    await visit("/");
    await page.locator(".recent .chip").first().waitFor();
    await snap("recents");
    await page.getByRole("button",{name:"Clear history"}).click();
    await page.getByText("No profiles viewed yet.").waitFor();
    await page.emulateMedia({forcedColors:"none"});

    step("Long feed cold and warm baseline");
    for (const label of ["cold","warm"]) {
      const start=performance.now();
      await profile("longuser");
      await page.locator(".tile").nth(29).waitFor();
      for(let i=1;i<10;i++){
        const more=page.locator(".load-more");
        // Keyboard activation does not scroll the sentinel into the observation margin.
        await more.evaluate(b=>b.click());
        await page.locator(".tile").nth((i+1)*30-1).waitFor();
      }
      const run=await page.evaluate(async()=>{
        const durations=[];
        let last=performance.now();
        for(let n=0;n<24;n++){
          await new Promise(r=>requestAnimationFrame(r));
          scrollBy(0,160);
          const now=performance.now();durations.push(now-last);last=now;
        }
        return {nodes:document.querySelectorAll("*").length,heapBytes:performance.memory?.usedJSHeapSize,
          p95FrameMs:Math.round(durations.sort((a,b)=>a-b)[22]),tiles:document.querySelectorAll(".tile").length};
      });
      metrics[label]={...run,ms:Math.round(performance.now()-start)};
      assert.equal(run.tiles,300);
      assert.ok(run.nodes<10000);
      await snap("long-"+label);
      await visit("/");
    }
    assert.deepEqual(errors,[]);
    step("Pages production bundle, cross-origin media, reload and two isolated browser histories");
    await checkPages(browser,shots);
  } finally { await browser.close(); }
}
