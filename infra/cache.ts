import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertValidUsername } from "../shared/input.js";
import { isRecent } from "../shared/validation.js";
import type { RecentDTO } from "../shared/types.js";

export const TTL_MS = {
  profile: 300000, page: 120000, post: 600000, story: 60000, highlight: 600000, negative: 60000,
  staleStory: 900000, staleMax: 86400000,
} as const;

export const CACHE_VERSION = 3;
const SWEEP_INTERVAL_MS = 300000;
const ENTRY_LIMIT = 2 * 1024 * 1024;
const DISK_LIMIT = 64 * 1024 * 1024;
const MEMORY_LIMIT = 8 * 1024 * 1024;
export interface CacheEntry<T> { fetchedAt: number; data: T }
type Stored = CacheEntry<unknown> & { v: number; key: string };
type History = RecentDTO & { times: number[] };
type MemoryEntry = { raw: string; bytes: number; expiresAt: number };
type Guard<T> = (value: unknown) => value is T;

function historyRecord(value: unknown): value is History {
  if (!isRecent(value) || !("times" in value) || !Array.isArray(value.times)) return false;
  return value.times.length === value.usernames.length && value.times.every(t => Number.isSafeInteger(t) && t > 0);
}

export type HistoryAction = {username: string; revision: number} | {enabled: boolean} | "clear";

export class FileCache {
  private lastSweepAt = -Infinity;
  private writes = 0;
  private readonly memory = new Map<string, MemoryEntry>();
  private memoryBytes = 0;
  private historyQueue: Promise<void> = Promise.resolve();
  private readonly invalidated = new Set<string>();

  constructor(private readonly dir: string | null, private readonly now: () => number = Date.now) {}

  get ephemeral(): boolean { return this.dir === null; }

  private filename(key: string): string {
    if (!this.dir) throw Error("Memory cache has no directory");
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
    return path.join(this.dir, key === "history" ? "history.json" : `${hash}.json`);
  }

  private drop(key: string): void {
    this.memoryBytes -= this.memory.get(key)?.bytes ?? 0;
    this.memory.delete(key);
  }

  private pruneMemory(): void {
    const now = this.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now || this.memory.size > 128 || this.memoryBytes > MEMORY_LIMIT) this.drop(key);
    }
  }

  async get<T = unknown>(key: string, guard?: Guard<T>): Promise<CacheEntry<T> | null> {
    if (this.invalidated.has(key)) return null;
    try {
      let raw: string | undefined;
      if (this.ephemeral) {
        this.pruneMemory();
        raw = this.memory.get(key)?.raw;
      } else {
        await this.maybeSweep();
        const file = this.filename(key);
        if ((await stat(file)).size > ENTRY_LIMIT) return null;
        raw = await readFile(file, "utf8");
      }
      if (!raw) return null;
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== "object") return null;
      const parsed = value as Partial<Stored>;
      if (parsed.v !== CACHE_VERSION || parsed.key !== key || parsed.data === undefined ||
          typeof parsed.fetchedAt !== "number" || !Number.isSafeInteger(parsed.fetchedAt) ||
          parsed.fetchedAt < 0 || parsed.fetchedAt > this.now() ||
          (key !== "history" && this.now() - parsed.fetchedAt >= TTL_MS.staleMax) ||
          (guard && !guard(parsed.data))) return null;
      return { fetchedAt: parsed.fetchedAt, data: parsed.data as T };
    } catch {
      return null;
    }
  }

  async remove(key: string): Promise<void> {
    if (this.ephemeral) { this.drop(key); return; }
    this.invalidated.add(key);
    try {
      await rm(this.filename(key), {force:true});
      this.invalidated.delete(key);
    } catch {
      // Keep the record inaccessible in this process even on read-only filesystems.
      console.error("[cache] invalidation failed");
    }
  }

  async set<T>(key: string, data: T, fetchedAt = this.now()): Promise<void> {
    let tmp: string | undefined;
    try {
      const raw = JSON.stringify({ v:CACHE_VERSION, key, fetchedAt, data });
      const bytes = Buffer.byteLength(raw);
      if (bytes > ENTRY_LIMIT) { await this.remove(key); return; }
      if (this.dir === null) {
        this.drop(key);
        this.memory.set(key, {raw, bytes, expiresAt:fetchedAt + TTL_MS.profile});
        this.memoryBytes += bytes;
        this.pruneMemory();
        return;
      }
      await mkdir(this.dir, { recursive:true, mode:0o700 });
      const target = this.filename(key);
      tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tmp, raw, { mode:0o600, flag:"wx" });
      await rename(tmp, target);
      tmp = undefined;
      this.invalidated.delete(key);
      this.writes++;
      await this.maybeSweep();
    } catch {
      if (tmp) await rm(tmp, {force:true}).catch(() => undefined);
      console.error("[cache] write failed");
      if (key === "history") throw new Error("History update failed.");
    }
  }

  private async maybeSweep(): Promise<void> {
    if (!this.dir || (this.now() - this.lastSweepAt < SWEEP_INTERVAL_MS && this.writes < 32)) return;
    this.lastSweepAt = this.now();
    this.writes = 0;
    const names = await readdir(this.dir).catch(() => []);
    const candidates: { file:string; mtime:number; size:number }[] = [];
    for (let index = 0; index < names.length; index += 32) {
      await Promise.all(names.slice(index,index + 32).map(async name => {
        if (!this.dir || !/^(?:[a-f0-9]{32}|history)\.json(?:\.[\w.-]+\.tmp)?$/.test(name) || name === "history.json") return;
        const file = path.join(this.dir, name);
        const stats = await stat(file).catch(() => null);
        if (!stats?.isFile()) return;
        const age = this.now() - stats.mtimeMs;
        if (name.endsWith(".tmp")) {
          if (age > 3600000) await rm(file,{force:true}).catch(() => undefined);
        } else candidates.push({file, mtime:stats.mtimeMs, size:stats.size});
      }));
    }
    candidates.sort((a,b) => b.mtime - a.mtime);
    let bytes = 0;
    for (const [index, entry] of candidates.entries()) {
      bytes += entry.size;
      if (this.now() - entry.mtime >= TTL_MS.staleMax || index >= 1024 || bytes > DISK_LIMIT) {
        // Concurrent atomic replacement takes precedence over an eviction candidate.
        const current = await stat(entry.file).catch(() => null);
        if (current?.mtimeMs === entry.mtime) await rm(entry.file,{force:true}).catch(() => undefined);
      }
    }
  }

  async getNegative(username: string): Promise<boolean> {
    const entry = await this.get(`neg:${username}`);
    return entry?.data === "not_found" && this.now() - entry.fetchedAt < TTL_MS.negative;
  }

  async setNegative(username: string): Promise<void> {
    if (!this.ephemeral) await this.set(`neg:${username}`, "not_found");
  }

  /** Only explicit UI visits enter this file. Revision prevents a superseded visit from undoing Clear. */
  history(change?: HistoryAction): Promise<RecentDTO> {
    const operation = this.historyQueue.then(async () => {
      if (this.ephemeral) return { usernames:[], enabled:false, revision:0 };
      const prior = (await this.get("history", historyRecord))?.data;
      let enabled = prior?.enabled ?? true;
      let revision = prior?.revision ?? 0;
      const entries = (prior?.usernames ?? []).map((name,i) => ({ name, at:prior?.times[i] ?? 0 }))
        .filter(item => item.at <= this.now() && this.now() - item.at < TTL_MS.staleMax);
      if (change === "clear" || (change && "enabled" in change)) {
        revision++;
        if (change !== "clear") enabled = change.enabled;
        if (!enabled || change === "clear") entries.length = 0;
      } else if (change && enabled && change.revision === revision) {
        const name = assertValidUsername(change.username);
        const index = entries.findIndex(e => e.name === name);
        if (index >= 0) entries.splice(index,1);
        entries.unshift({name, at:this.now()});
        entries.splice(8);
      }
      const result = { usernames:entries.map(e => e.name), enabled, revision };
      if (change || (prior && entries.length !== prior.usernames.length)) {
        await this.set("history", { ...result, times:entries.map(e => e.at) });
      }
      return result;
    });
    this.historyQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }
}
