import { Hono } from "hono";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { assertValidUsername, parseCode, parseCursor, parseHighlightId, parseKind, parseOwner, parseTab } from "../shared/input.js";
import { isProfile, isPage, isMediaDetail } from "../shared/validation.js";
import type { MediaDetailDTO, MediaSummary, PageDTO, ProfileDTO, Provenance, StoryItemDTO } from "../shared/types.js";
import { apiError } from "./routes.js";

interface Fixture {
  profile: ProfileDTO;
  posts: PageDTO;
  reels: PageDTO;
  post: MediaDetailDTO;
  highlightItems: StoryItemDTO[];
}
const provenance = ():Provenance => ({source:"fixture",stale:false,fetchedAt:Date.now()});
const absent = {error:{code:"not_found",message:"No such fixture."}};
const denied = {error:{code:"denied",message:"Private profile."}};
const unsupported = {error:{code:"unsupported",message:"Unsupported tab."}};
const cdn = "https://scontent.cdninstagram.com/";
const movie = cdn + "sample.webm";
const names = ["fixtureuser", "storyuser", "emptyuser", "privateuser", "longuser", "retryuser", "wideuser"];
const nextPage = (items: MediaSummary[], endCursor:string|null = null):PageDTO => ({
  items, endCursor, continuation:endCursor?"more":"end", hasNextPage:!!endCursor, partial:false, rejected:0,
});

export async function fixtures(root:string) {
  const app = new Hono();
  app.onError(apiError);
  const data:Fixture = JSON.parse(await readFile(path.join(root,"tests/fixtures/fixture.json"),"utf8"));
  if (!isProfile(data.profile) || !isPage(data.posts) || !isPage(data.reels) || !isMediaDetail(data.post)) throw Error("Invalid fixture");
  const sample = path.join(root, "android/app/src/fixture/res/raw");
  const still = await readFile(path.join(sample, "still.jpg"));
  const video = await readFile(path.join(root,"tests/fixtures/sample.webm"));
  const summary = data.posts.items[0];
  const item = data.post.items[0];
  if (!summary || !item) throw Error("Missing media fixture");
  function tile(n:number):MediaSummary {
    const code = "FIXTUREPOST"+n;
    return {...data.posts.items[0]!,code,permalink:"https://www.instagram.com/p/"+code+"/",
      ...(n===2 && {kind:"carousel",carouselCount:3})};
  }
  let failed = false;
  app.get("/api/profile/:username", c => {
    const username = assertValidUsername(c.req.param("username"));
    const tab = parseTab(c.req.query("tab"));
    const after = parseCursor(c.req.query("after"));
    const owner = c.req.query("owner");
    if (!names.includes(username)) return c.json(absent,404);
    if (tab === "tagged") return c.json(unsupported,422);
    const profile = {...data.profile,username,userId:String(12345+names.indexOf(username))};
    if ((after !== null || owner !== undefined) && parseOwner(owner) !== profile.userId) return c.json(denied,403);
    let page = tab === "posts" ? data.posts : data.reels;
    if (username === "privateuser" || username === "emptyuser") {
      if (after) return c.json(absent,404);
      profile.isPrivate = username === "privateuser";
      profile.visibility = profile.isPrivate ? "private" : "public";
      profile.hasStory = false;
      profile.storyStatus = "absent";
      profile.highlights = [];
      profile.mediaCount = 0;
      profile.profilePicUrl = "";
      page = nextPage([]);
      if (profile.isPrivate) page.continuation = "denied";
    } else if (username === "longuser" && tab === "posts") {
      const index = after && /^long[1-9]$/.test(after) ? Number(after.slice(4)) : 0;
      if (after && !index) return c.json(absent,404);
      page = nextPage(Array.from({length:30},(_,i)=>tile(index*30+i+1)), index<9?"long"+(index+1):null);
      profile.mediaCount = 300;
    } else if (after) {
      if (tab !== "posts") return c.json(absent,404);
      if (username === "retryuser" && !failed) {
        failed=true;
        return c.json({error:{code:"temporary",message:"Temporary fixture failure."}},503);
      }
      if (after === "page2") page=nextPage([tile(2),tile(3)],"page3");
      else if (after === "page3") page=nextPage([tile(4)]);
      else return c.json(absent,404);
    } else if (username === "retryuser" && tab === "posts") failed=false;
    if (username === "wideuser") {
      profile.fullName="LongName".repeat(15);
      profile.followers=123456789;
      profile.following=78912345;
      profile.biography="A long biography "+ "with multiple lines of text. ".repeat(24);
    }
    const meta=provenance();
    return c.json({profile,tab,page,...meta,profileMeta:meta,pageMeta:meta});
  });
  app.get("/api/post/:code", c=>{
    const code = parseCode(c.req.param("code"));
    parseKind(c.req.query("kind"));
    if (code !== "FIXTUREREEL1" && !/^FIXTUREPOST(?:[1-9]\d?|[12]\d\d|300)$/.test(code)) return c.json(absent,404);
    const post = {...data.post,code};
    const clip = {type:"video",url:movie,width:360,height:640} as const;
    if (code==="FIXTUREREEL1") { post.kind="reel";post.items=[clip]; }
    if (code==="FIXTUREPOST2") { post.kind="carousel";post.items=[item,{...item,url:cdn+"fixture-2.jpg"},clip]; }
    return c.json({post,...provenance()});
  });
  app.get("/api/story/:username",c=>{
    const username = assertValidUsername(c.req.param("username"));
    if (!names.includes(username)) return c.json(absent,404);
    if (username==="privateuser") return c.json(denied,403);
    if (username==="storyuser") return c.json({available:true,partial:false,items:[
      ...data.highlightItems,{type:"video",url:movie,takenAt:1760000501}],...provenance()});
    return c.json({available:false,code:"empty",reason:"No story.",partial:false,...provenance()});
  });
  app.get("/api/highlight/:id", c=>{
    const id = parseHighlightId(c.req.param("id"));
    const username = assertValidUsername(c.req.query("username") ?? "");
    if (!names.includes(username) || username==="privateuser" || username==="emptyuser" ||
        parseOwner(c.req.query("owner")) !== String(12345+names.indexOf(username))) return c.json(denied,403);
    if (id === data.profile.highlights[1]?.id) return c.json({error:{code:"temporary",message:"Unavailable fixture."}},503);
    if (id !== data.profile.highlights[0]?.id) return c.json(absent,404);
    return c.json({available:true,items:data.highlightItems,partial:false,...provenance()});
  });
  app.get("/api/media", c=>{
    const url = c.req.query("u") ?? "";
    if (!["fixture-avatar.jpg","fixture-cover.jpg","fixture-1.jpg","fixture-2.jpg","sample.webm"].some(f=>url===cdn+f)) return c.json(absent,404);
    const bytes=url===movie ? video : still;
    const headers=new Headers({"Content-Type":url===movie?"video/webm":"image/jpeg","Accept-Ranges":"bytes","Cache-Control":"private, no-store"});
    const range=c.req.header("range");
    if (!range) return new Response(bytes,{headers});
    const match=/^bytes=(\d+)-(\d*)$/.exec(range);
    const start=Number(match?.[1]), end=match?.[2]?Math.min(Number(match[2]),bytes.length-1):bytes.length-1;
    if (!match || start>end) return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+bytes.length}});
    headers.set("Content-Range","bytes "+start+"-"+end+"/"+bytes.length);
    return new Response(bytes.subarray(start,end+1),{headers,status:206});
  });
  return app;
}
