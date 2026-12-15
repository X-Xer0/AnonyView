import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

export const TTL_MS = {
  profile: 5 * 60 * 1000,
  page: 2 * 60 * 1000,
  post: 10 * 60 * 1000,
  negative: 60 * 1000,
  staleMax: 24 * 60 * 60 * 1000,
} as const;

const CACHE_VERSION = 2;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const RECENT_SCAN_LIMIT = 64;
const FUTURE_SKEW_MS = 60 * 1000;

export interface CacheEntry<T> {
  fetchedAt: number;
  data: T;
}

interface NegativeEntry {
  fetchedAt: number;
  message: string;
}

interface StoredEntry<T> {
  v: number;
  key: string;
  fetchedAt: number;
  data: T;
}

export class FileCache {
  private lastSweepAt = 0;

  constructor(private readonly dir: string) {}

  private keyFile(key: string): string {
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
    return path.join(this.dir, `${hash}.json`);
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    try {
      const raw = await readFile(this.keyFile(key), "utf8");
      const parsed = JSON.parse(raw) as Partial<StoredEntry<T>>;
      // Versioned, key-bound entries only: legacy/keyless/future-dated files are misses.
      if (parsed.v !== CACHE_VERSION || parsed.key !== key) return null;
      if (typeof parsed.fetchedAt !== "number" || !Number.isFinite(parsed.fetchedAt) || parsed.data === undefined) return null;
      if (parsed.fetchedAt > Date.now() + FUTURE_SKEW_MS) return null;
      return { fetchedAt: parsed.fetchedAt, data: parsed.data };
    } catch {
      return null;
    }
  }

  /** Best-effort by design: a cache write failure must never fail a request that already succeeded upstream. */
  async set<T>(key: string, data: T): Promise<void> {
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const entry: StoredEntry<T> = { v: CACHE_VERSION, key, fetchedAt: Date.now(), data };
      const target = this.keyFile(key);
      const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tmp, JSON.stringify(entry), { encoding: "utf8", mode: 0o600 });
      await rename(tmp, target);
      await this.maybeSweep();
    } catch (err) {
      console.error(`[cache] set failed for key kind "${key.split(":")[0] ?? "?"}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async maybeSweep(): Promise<void> {
    const now = Date.now();
    if (now - this.lastSweepAt < SWEEP_INTERVAL_MS) return;
    this.lastSweepAt = now;
    const cutoff = now - TTL_MS.staleMax;
    for (const file of await this.listFiles()) {
      if (!file.endsWith(".json")) continue;
      try {
        const st = await stat(path.join(this.dir, file));
        if (st.mtimeMs < cutoff) await rm(path.join(this.dir, file), { force: true });
      } catch {
        continue;
      }
    }
  }

  async getNegative(key: string): Promise<string | null> {
    const entry = await this.get<NegativeEntry>(`neg:${key}`);
    if (entry === null) return null;
    if (Date.now() - entry.fetchedAt > TTL_MS.negative) return null;
    return typeof entry.data.message === "string" ? entry.data.message : null;
  }

  async setNegative(key: string, message: string): Promise<void> {
    await this.set<NegativeEntry>(`neg:${key}`, { fetchedAt: Date.now(), message });
  }

  private async listFiles(): Promise<string[]> {
    try {
      return await readdir(this.dir);
    } catch {
      return [];
    }
  }

  async recentUsernames(limit: number): Promise<string[]> {
    const files = (await this.listFiles()).filter((f) => f.endsWith(".json"));
    const withMtime: Array<{ file: string; mtimeMs: number }> = [];
    for (const file of files) {
      try {
        const st = await stat(path.join(this.dir, file));
        withMtime.push({ file, mtimeMs: st.mtimeMs });
      } catch {
        continue;
      }
    }
    withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs);
    const cutoff = Date.now() - TTL_MS.staleMax;
    const found: Array<{ fetchedAt: number; username: string }> = [];
    const seen = new Set<string>();
    for (const { file } of withMtime.slice(0, RECENT_SCAN_LIMIT)) {
      try {
        const parsed = JSON.parse(await readFile(path.join(this.dir, file), "utf8")) as {
          key?: string;
          fetchedAt?: number;
        };
        if (typeof parsed.key === "string" && parsed.key.startsWith("profile:") && typeof parsed.fetchedAt === "number" && parsed.fetchedAt >= cutoff) {
          const username = parsed.key.slice("profile:".length);
          if (!seen.has(username)) {
            seen.add(username);
            found.push({ fetchedAt: parsed.fetchedAt, username });
          }
        }
      } catch {
        continue;
      }
    }
    found.sort((a, b) => b.fetchedAt - a.fetchedAt);
    return found.slice(0, limit).map((f) => f.username);
  }

  async clear(): Promise<void> {
    for (const file of await this.listFiles()) {
      await rm(path.join(this.dir, file), { force: true });
    }
  }
}
