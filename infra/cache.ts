import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

export const TTL_MS = {
  profile: 5 * 60 * 1000,
  page: 2 * 60 * 1000,
  post: 10 * 60 * 1000,
  negative: 60 * 1000,
  staleMax: 24 * 60 * 60 * 1000,
} as const;

export interface CacheEntry<T> {
  fetchedAt: number;
  data: T;
}

interface NegativeEntry {
  fetchedAt: number;
  message: string;
}

export class FileCache {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private keyFile(key: string): string {
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 32);
    return path.join(this.dir, `${hash}.json`);
  }

  async get<T>(key: string): Promise<CacheEntry<T> | null> {
    try {
      const raw = await readFile(this.keyFile(key), "utf8");
      const parsed = JSON.parse(raw) as CacheEntry<T> & { key?: string };
      if (parsed.key !== undefined && parsed.key !== key) return null;
      if (typeof parsed.fetchedAt !== "number" || parsed.data === undefined) return null;
      return { fetchedAt: parsed.fetchedAt, data: parsed.data };
    } catch {
      return null;
    }
  }

  async set<T>(key: string, data: T): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const entry = { key, fetchedAt: Date.now(), data };
    await writeFile(this.keyFile(key), JSON.stringify(entry), "utf8");
  }

  async getNegative(key: string): Promise<string | null> {
    const entry = await this.get<NegativeEntry>(`neg:${key}`);
    if (entry === null) return null;
    if (Date.now() - entry.fetchedAt > TTL_MS.negative) return null;
    return entry.data.message;
  }

  async setNegative(key: string, message: string): Promise<void> {
    await this.set<NegativeEntry>(`neg:${key}`, { fetchedAt: Date.now(), message });
  }

  async recentUsernames(limit: number): Promise<string[]> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return [];
    }
    const found: Array<{ fetchedAt: number; username: string }> = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const parsed = JSON.parse(await readFile(path.join(this.dir, file), "utf8")) as {
          key?: string;
          fetchedAt?: number;
        };
        if (typeof parsed.key === "string" && parsed.key.startsWith("profile:") && typeof parsed.fetchedAt === "number") {
          found.push({ fetchedAt: parsed.fetchedAt, username: parsed.key.slice("profile:".length) });
        }
      } catch {
        continue;
      }
    }
    found.sort((a, b) => b.fetchedAt - a.fetchedAt);
    return found.slice(0, limit).map((f) => f.username);
  }

  async clear(): Promise<void> {
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return;
    }
    const { rm } = await import("node:fs/promises");
    for (const file of files) {
      await rm(path.join(this.dir, file), { force: true });
    }
  }
}
