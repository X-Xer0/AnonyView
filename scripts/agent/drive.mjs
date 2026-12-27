#!/usr/bin/env node
import { mkdir, writeFile, rename, rm, symlink, lstat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { root, base, cache, state, up, owned, down, exclusive, request, health } from "./session.mjs";
import { assertValidUsername, parseCode } from "../../dist-server/shared/input.js";
import { publicApi } from "../../dist-server/shared/deployment.js";
import { isProfileResponse, isPostResponse, isStoryResult } from "../../dist-server/shared/validation.js";
import { journeys } from "./journeys.mjs";

const output = value => console.log(JSON.stringify(value));
const artifacts = path.join(root, ".agent/artifacts");
const spec = {
  profile: [assertValidUsername, isProfileResponse, value => value.profile.username],
  post: [parseCode, isPostResponse, value => value.post.code],
  story: [assertValidUsername, isStoryResult, () => null],
};
async function action(s, name, value) {
  if (!Object.hasOwn(spec,name) || !value) throw Error("Expected profile, post or story with an identifier");
  const [parse,validate,identity] = spec[name];
  const id = parse(value);
  const start = performance.now();
  const {body,bytes} = await request(base+"/api/"+name+"/"+id,s.run);
  if (!validate(body) || body.source !== "fixture" || (name !== "story" && identity(body)!==id)) throw Error("Wrong fixture result");
  if (name==="profile" && id==="fixtureuser" && body.page.items.length!==2) throw Error("Fixture post count mismatch");
  return {body,bytes,ms:Math.round(performance.now()-start)};
}

async function expect(s, assertion) {
  const checks = {
    "profile.username":["profile","fixtureuser",v=>v.profile.username],
    "profile.posts":["profile","fixtureuser",v=>v.page.items.length],
    "profile.private":["profile","privateuser",v=>v.profile.isPrivate],
    "story.available":["story","fixtureuser",v=>v.available],
    "post.code":["post","FIXTUREPOST1",v=>v.post.code],
  };
  const [key,value,...extra] = assertion.split("=");
  if (extra.length || !value || !Object.hasOwn(checks,key)) throw Error("Unsupported assertion");
  const [name,id,get] = checks[key];
  const {body}=await action(s,name,id);
  if (String(get(body))!==value) throw Error("Assertion failed for "+key);
}

async function live(username) {
  const origin=process.env.ANONYVIEW_BASE ?? "http://127.0.0.1:8787";
  const url=new URL(origin);
  const remote=origin===publicApi;
  if (remote) {
    const {body:h}=await request(origin+"/api/health",null,20000);
    if (h?.app!=="AnonyView" || h.fixture!==false || !h.hosted || !h.ok) throw Error("Unexpected live service");
  } else {
    if (url.protocol!=="http:" || url.hostname!=="127.0.0.1" || url.origin!==origin) throw Error("Unsupported live host");
    await health(origin,null);
  }
  const id=assertValidUsername(username);
  const route="/api/profile/"+id;
  const response=await fetch(origin+(remote?"/api/read":route), {
    ...(remote && {method:"POST", body:route}), signal:AbortSignal.timeout(30000), redirect:"error",
  });
  const body=await response.json();
  if (!response.ok) throw Error("Live HTTP "+response.status+" "+(body?.error?.code ?? "unknown"));
  if (!isProfileResponse(body) || body.profile.username!==id || body.source==="fixture") throw Error("Unexpected live payload");
  const ok=body.source==="live" && !body.page.partial && !body.stale && !body.profile.isPrivate;
  output({ok,source:body.source,stale:body.stale,partial:body.page.partial,posts:body.page.items.length,visibility:body.profile.visibility});
  if (!ok) process.exitCode=1;
}

async function evidence(task) {
  const runId = new Date().toISOString().replace(/[:.]/g,"-")+"-"+randomUUID().slice(0,8);
  const dir=path.join(artifacts,runId);
  const shots=path.join(dir,"screenshots");
  await mkdir(shots,{recursive:true,mode:0o700});
  const commands=[], metrics={};
  const step = name=>{commands.push(name);console.error("drive · "+name);};
  let ok=false;
  try {
    await task({step,shots,metrics});
    ok=true;
  } finally {
    await writeFile(path.join(dir,"commands.log"),commands.join("\n")+"\n");
    await writeFile(path.join(dir,"perf.json"),JSON.stringify(metrics,null,2)+"\n");
    await writeFile(path.join(dir,"summary.md"),"# "+(ok?"PASS":"FAIL")+"\n\n"+commands.map(line=>"- "+line).join("\n")+"\n");
    const latest=path.join(artifacts,"latest");
    const before=await lstat(latest).catch(()=>null);
    if (before?.isDirectory()) await rename(latest,path.join(artifacts,"legacy-"+runId));
    const tmp=latest+"-"+runId;
    await symlink(runId,tmp);
    await rename(tmp,latest);
    output({ok,artifacts:path.relative(root,dir)});
  }
}

async function smoke({step,shots,metrics}) {
  step("Check fixture process and listener");
  const {session,created}=await up();
  try {
    for (const [name,id] of [["profile","fixtureuser"],["post","FIXTUREPOST1"],["post","FIXTUREREEL1"],["story","storyuser"]]) {
      step(name+" "+id);
      const {body,ms,bytes}=await action(session,name,id);
      metrics[id]={ms,bytes,source:body.source};
    }
    await expect(session,"story.available=false");
    await expect(session,"profile.private=true");
    await journeys({session,step,shots,metrics});
  } finally {
    if (created) {step("Stop owned fixture");await down(session);}
  }
}

async function main([verb,...args]) {
  const [a,b]=args;
  if (verb==="live" && args.length===1) return live(a);
  if (verb==="live" && [2,3].includes(args.length) && b==="--android") return (await import("./live-android.mjs")).liveAndroid(a,args[2]);
  if (verb==="live" && [2,3].includes(args.length) && b==="--pages") return (await import("./live-pages.mjs")).livePages(a,args[2]);
  return exclusive(async()=>{
    if (verb==="up" && !args.length) {const {session,created}=await up();return output({up:true,created,port:session.port});}
    if (verb==="down" && !args.length) {await down(await state());return output({down:true});}
    if (verb==="reset" && !args.length) {
      if (await state()) throw Error("Stop the fixture before resetting it");
      await rm(cache,{recursive:true,force:true});return output({reset:true});
    }
    if (verb==="smoke" && !args.length) return evidence(smoke);
    const session=await owned();
    if (verb==="do" && args.length===2) {
      const {ms,bytes}=await action(session,a,b);return output({ok:true,ms,bytes});
    }
    if (verb==="expect" && args.length===1) {await expect(session,a);return output({ok:true});}
    if (verb==="shot" && args.length===2 && /^[a-zA-Z0-9_-]+$/.test(a) && /^\/(?:#\/[\w./-]*)?$/.test(b)) {
      return evidence(ctx=>journeys({...ctx,session,shot:[a,b]}));
    }
    throw Error("Usage: drive up|down|reset|smoke|do <profile|post|story> <id>|expect <key=value>|shot <name> <path>|live <username> [--pages [1-3]|--android [1-3]]");
  });
}
await main(process.argv.slice(2)).catch(error=>{
  console.error("FAIL drive · "+error.message.replaceAll(/https?:\/\/\S+/g,"[url]").slice(0,450));
  process.exitCode=1;
});
