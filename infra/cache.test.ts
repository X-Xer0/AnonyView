import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CACHE_VERSION, FileCache, TTL_MS } from "./cache.js";

let dir = "";
let cache: FileCache;

function keyFile(key: string): string {
  const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return path.join(dir, `${hash}.json`);
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "anony-cache-"));
  cache = new FileCache(dir);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("FileCache", () => {
  it("round-trips entries and leaves no temp files", async () => {
    await cache.set("profile:nasa", { username: "nasa" });
    const got = await cache.get<{ username: string }>("profile:nasa");
    expect(got?.data.username).toBe("nasa");
    const files = await readdir(dir);
    expect(files).toHaveLength(1);
    expect(files[0]?.endsWith(".json")).toBe(true);
  });

  it("returns null for corrupt and future-dated entries", async () => {
    await writeFile(keyFile("profile:x"), "{nope", "utf8");
    expect(await cache.get("profile:x")).toBeNull();
    await writeFile(
      keyFile("profile:y"),
      JSON.stringify({ v: CACHE_VERSION, key: "profile:y", fetchedAt: Date.now() + 60 * 60 * 1000, data: { a: 1 } }),
      "utf8",
    );
    expect(await cache.get("profile:y")).toBeNull();
  });

  it("rejects legacy unversioned entries", async () => {
    await writeFile(
      keyFile("profile:old"),
      JSON.stringify({ key: "profile:old", fetchedAt: Date.now(), data: { a: 1 } }),
      "utf8",
    );
    expect(await cache.get("profile:old")).toBeNull();
  });

  it("exposes either complete old or complete new data to concurrent readers", async () => {
    const valid = (i:number) => ({i, content: String(i).repeat(1000)});
    await cache.set("post:ABC",valid(0));
    await Promise.all(Array.from({length:24}, async (_,i) => {
      await cache.set("post:ABC",valid(i));
      const entry = await cache.get<{i:number;content:string}>("post:ABC");
      expect(entry).not.toBeNull();
      expect(entry?.data).toEqual(valid(entry?.data.i ?? -1));
    }));
    expect(await readdir(dir)).toHaveLength(1);
  });

  it("expires negatives and retained entries at their exact boundaries", async () => {
    let now = Date.now();
    const timed = new FileCache(dir,() => now);
    await timed.setNegative("ghost");
    await timed.set("post", "present");
    now += TTL_MS.negative - 1;
    expect(await timed.getNegative("ghost")).toBe(true);
    now++;
    expect(await timed.getNegative("ghost")).toBe(false);
    expect(await timed.get("post")).not.toBeNull();
    now += TTL_MS.staleMax - TTL_MS.negative;
    expect(await timed.get("post")).toBeNull();
    await timed.set("neg:bad", {message:42});
    expect(await timed.getNegative("bad")).toBe(false);
  });

  it("rejects malformed contents with a valid envelope and ignores unsupported versions", async () => {
    await cache.set("bad",{username:"alice",visibility:false});
    expect(await cache.get("bad",(data):data is string => typeof data === "string")).toBeNull();
    await writeFile(keyFile("bad"), JSON.stringify({v:999, key:"bad", data:"hello", fetchedAt:Date.now()}));
    expect(await cache.get("bad")).toBeNull();
  });

  it("records only explicit visits, serializes changes, and rejects obsolete revisions", async () => {
    const visit = (username:string, revision=0) => cache.history({username, revision});
    await Promise.all([visit("alice"),visit("bob"),visit("alice")]);
    await cache.set("post:XYZ",{code:"XYZ"});
    expect((await cache.history()).usernames).toEqual(["alice","bob"]);
    const cleared = await cache.history("clear");
    expect((await visit("bob")).usernames).toEqual([]);
    await visit("bob",cleared.revision);
    expect((await cache.history()).usernames).toEqual(["bob"]);
    const off = await cache.history({enabled:false});
    expect((await visit("bob", off.revision)).usernames).toEqual([]);
    expect((await new FileCache(dir).history()).enabled).toBe(false);
  });

  it("sweeps abandoned temporaries on read and leaves unrelated files alone", async () => {
    const tmp = keyFile("unused") + ".1.abandoned.tmp";
    await writeFile(tmp,"partial");
    await writeFile(path.join(dir,"unrelated.tmp"),"abc");
    await utimes(tmp,1,1);
    await cache.get("missing");
    expect(await readdir(dir)).toEqual(["unrelated.tmp"]);
  });

  it("bounds hosted cache by count, age and bytes without visit or negative data", async () => {
    let now = Date.now();
    const ram = new FileCache(null, () => now);
    for (let i=0;i<129;i++) await ram.set(String(i),i);
    expect(await ram.get("0")).toBeNull();
    expect(await ram.get("128")).not.toBeNull();
    for (let i=0;i<8;i++) await ram.set("large"+i,"a".repeat(1024*1024));
    expect(await ram.get("large0")).toBeNull();
    await ram.setNegative("ghost");
    expect(await ram.getNegative("ghost")).toBe(false);
    expect(await ram.history({username:"ghost",revision:0})).toEqual({usernames:[],enabled:false,revision:0});
    now += TTL_MS.profile;
    expect(await ram.get("large7")).toBeNull();
  });
});
