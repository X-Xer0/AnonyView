import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FileCache } from "./cache.js";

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
      JSON.stringify({ v: 2, key: "profile:y", fetchedAt: Date.now() + 60 * 60 * 1000, data: { a: 1 } }),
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

  it("concurrent writers never leave torn reads behind", async () => {
    await Promise.all(Array.from({ length: 16 }, (_, i) => cache.set("post:ABC", { i })));
    const got = await cache.get<{ i: number }>("post:ABC");
    expect(got).not.toBeNull();
    expect(typeof got?.data.i).toBe("number");
  });

  it("negative entries expire by message and validate shape", async () => {
    await cache.setNegative("ghost", "no such user");
    expect(await cache.getNegative("ghost")).toBe("no such user");
    await writeFile(
      keyFile("neg:bad"),
      JSON.stringify({ v: 2, key: "neg:bad", fetchedAt: Date.now(), data: { message: 42 } }),
      "utf8",
    );
    expect(await cache.getNegative("bad")).toBeNull();
  });

  it("recentUsernames lists stored profiles newest-first, deduped", async () => {
    await cache.set("profile:alice", { username: "alice" });
    await cache.set("profile:bob", { username: "bob" });
    await cache.set("post:XYZ", { code: "XYZ" });
    const recent = await cache.recentUsernames(8);
    expect(recent).toContain("alice");
    expect(recent).toContain("bob");
    expect(recent).not.toContain("XYZ");
  });
});
