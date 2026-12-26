import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseInput } from "../shared/input.js";
import { isMediaDetail, isPage, isProfile, isProfileResponse, isRecent, isStoryContent } from "../shared/validation.js";
import { extractPageData, findMediaObject, mergeUserBlocks, storyContent, timelineConnection, toMediaDetail, toPage, toProfile } from "./normalize.js";

const corpus: typeof import("../tests/fixtures/contract-v1.json") = JSON.parse(
  readFileSync(new URL("../tests/fixtures/contract-v1.json", import.meta.url), "utf8"),
);

describe("shared contract v1", () => {
  it("matches only this version", () => expect(corpus.version).toBe(1));
  it.each(corpus.inputs)("normalizes $raw", test => {
    if (test.kind === "invalid") expect(() => parseInput(test.raw)).toThrow();
    else {
      const result = parseInput(test.raw);
      expect(result.kind).toBe(test.kind);
      expect(result.kind === "profile" ? result.username : result.code).toBe(test.value);
    }
  });
  it.each(corpus.profiles)("recognizes $visibility and story $storyStatus", ({raw, highlightIds, ...expected}) => {
    const profile = toProfile(raw,corpus.now);
    expect(profile).toMatchObject(expected);
    expect(profile.highlights.map(h => h.id)).toEqual(highlightIds);
    expect(isProfile(JSON.parse(JSON.stringify(profile)))).toBe(true);
  });
  it.each(corpus.pages)("recognizes $continuation continuation", ({raw,codes,partial,continuation,cursor}) => {
    const result = toPage(raw);
    expect(result.items.map(i => i.code)).toEqual(codes);
    expect(result).toMatchObject({partial,continuation,endCursor:cursor});
    expect(isPage(JSON.parse(JSON.stringify(result)))).toBe(true);
  });
  it.each(corpus.posts)("normalizes $code", ({raw,code,types,partial}) => {
    const post = toMediaDetail(raw);
    expect(post).toMatchObject({code,partial});
    expect(post.items.map(i => i.type)).toEqual(types);
    expect(isMediaDetail(JSON.parse(JSON.stringify(post)))).toBe(true);
  });
  it.each(corpus.stories)("recognizes $status", ({raw,reelId,status}) => {
    const result = storyContent(raw,reelId);
    expect(!result ? "unavailable" : result.available ? "available" : result.code).toBe(status);
    if (result) expect(isStoryContent(JSON.parse(JSON.stringify(result)))).toBe(true);
  });
});

const img = "https://scontent.cdninstagram.com/p.jpg";
const node = { code:"POST", display_url:img };
const user = { username:"alice", pk:"111", id:"222", is_private:false };
const block = (value: unknown) => ({xig_user_by_username:value});
it("anchors a timeline to the owner and rejects conflicting identity and privacy", () => {
  const wrong = {node:{id:"999",polaris_ordered_timeline_connection:{edges:[{node}]}}};
  const right = {node:{id:"222",polaris_ordered_timeline_connection:{edges:[]}}};
  for (const pair of [[wrong,right],[right,wrong]]) {
    expect(timelineConnection(pair,user)).toEqual({edges:[]});
    const sparse = block({...user,lox_highlights_connection:{}});
    const supplemental = block({pk:"111", lox_highlights_connection:{edges:[{node:{id:"12345"}}]}});
    const anonymous = block({full_name:"wrong owner",is_private:true});
    for (const data of [[sparse,supplemental,anonymous],[anonymous,supplemental,sparse]]) {
      const profile = toProfile(mergeUserBlocks(data,"alice"));
      expect(profile).toMatchObject({fullName:"",visibility:"public",highlightsPartial:true});
      expect(profile.highlights[0]?.id).toBe("12345");
    }
  }
  expect(mergeUserBlocks([block(user),block({...user,pk:"777"})],"alice")).toEqual({});
  for (const flag of [true,1,"true",null,"unknown"]) {
    const merged = mergeUserBlocks([block(user),block({pk:user.pk,is_private:flag})],"alice");
    expect(toProfile(merged).visibility).not.toBe("public");
  }
});

it("rejects unknown shapes, invalid recents and values leaking media to private profiles", () => {
  const profile = toProfile(user);
  const page = toPage({edges:[{node}],page_info:{has_next_page:false}});
  const meta = {source:"cache",stale:false,fetchedAt:corpus.now};
  const result = {profile,page,tab:"posts",...meta,profileMeta:meta,pageMeta:meta};
  expect(isProfileResponse(result)).toBe(true);
  expect(isProfileResponse({...result,profile:toProfile({...user,is_private:true})})).toBe(false);
  expect(isProfileResponse({...result,page:{...page,items:[null]}})).toBe(false);
  expect(isProfileResponse({...result,profile:{...profile,highlights:[{id:"bad"}]}})).toBe(false);
  expect(isProfileResponse({...result,page:{...page,endCursor:"cursor"}})).toBe(false);
  expect(isRecent({usernames:["bad..user"],enabled:true,revision:0})).toBe(false);
});

it("ranks exact full media above thin duplicates, rejects conflicting codes and preserves positions", () => {
  const carousel = {...node,carousel_media:[node,null,{media_type:2,display_url:img}]};
  expect(findMediaObject([node,carousel],"POST")).toBe(carousel);
  expect(findMediaObject([{...node,shortcode:"OTHER"}],"POST")).toBeNull();
  expect(findMediaObject([{shortcode:"ABC",video_url:img}],"ABC")).not.toBeNull();
  expect(toMediaDetail(carousel)).toMatchObject({partial:true,missingCount:2});
  expect(toMediaDetail(carousel).items.map(i=>i.type)).toEqual(["image","missing","poster"]);
});

it("enforces caps while retaining truncation and rejects unsafe counts and dates", () => {
  const edges = Array.from({length:101},(_,i) => ({node:{...node,code:"P"+i}}));
  const page = toPage({edges,page_info:{has_next_page:false}});
  expect(page.items).toHaveLength(100);
  expect(page).toMatchObject({partial:true,rejected:1});
  const story = storyContent({reels:{"123":{items:edges.map(e=>e.node)}}},"123");
  expect(story?.partial).toBe(true);
  expect(story?.available && story.items.length).toBe(100);
  expect(toMediaDetail({...node,carousel_media:edges.map(e => e.node)})).toMatchObject({partial:true,missingCount:51});
  expect(toMediaDetail({...node,like_count:-1,comment_count:1e20,taken_at:1e20})).toMatchObject({likeCount:null,commentCount:null,takenAt:null});
  expect(toProfile({...user,pk:9007199254740992})).toMatchObject({userId:user.id});
});

it("selects explicit widths before unknown ones and rejects invalid dimensions", () => {
  const candidates = [
    {url:img,width:-500,height:1e20},
    {url:img+"?size=1080",width:1080},
    {url:img+"?size=360",width:360},
  ];
  const item = {code:"P",image_versions2:{candidates}};
  expect(toMediaDetail(item).items[0]?.url).toContain("1080");
  expect(toPage({edges:[{node:item}]}).items[0]?.thumbnailUrl).toContain("360");
});

it("limits broad walks and discards over-budget pages", () => {
  const root = {__bbox:{result:{data:{user}}},padding:Array(100001).fill(null)};
  expect(extractPageData(`<script type="application/json">${JSON.stringify(root)}</script>`)).toEqual([]);
});

it("bounds input length and redacts query values from errors", () => {
  const marker = "DO_NOT_LEAK";
  for (const raw of [`https://evil.test/foo?token=${marker}`, "x".repeat(2048)+marker]) {
    expect(() => parseInput(raw)).toThrow();
    expect(() => parseInput(raw)).not.toThrow(marker);
  }
});
