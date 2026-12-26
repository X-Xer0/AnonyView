import { randomUUID } from "node:crypto";
import { FileCache, TTL_MS, type CacheEntry } from "../infra/cache.js";
import { InstagramClient, OPERATIONS, type Metadata } from "../infra/instagram.js";
import { isDenied, isTransient, UpstreamError } from "../infra/errors.js";
import { isMediaDetail, isPage, isProfile, isStoryContent } from "../shared/validation.js";
import type {
  PageDTO, PostResponseDTO, ProfileDTO, ProfileResponseDTO, Provenance, StoryResultDTO, TabName,
} from "../shared/types.js";

interface Binding { profile: ProfileDTO; generation: string }
interface Resolved<T> { value: T; meta: Provenance }
type Identity = { username: string; owner: string | null };
type Access = Resolved<Binding> & { first?: PageDTO };

function isBinding(data: unknown): data is Binding {
  return !!data && typeof data === "object" && "profile" in data && isProfile(data.profile) &&
    data.profile.visibility !== "unknown" && "generation" in data && typeof data.generation === "string" &&
    /^[0-9a-f-]{36}$/.test(data.generation);
}
function sameIdentity(old: Binding, profile: ProfileDTO): boolean {
  const p = old.profile;
  return p.visibility === profile.visibility && p.username === profile.username &&
    p.userId === profile.userId && p.pageId === profile.pageId &&
    p.highlights.every(h => profile.highlights.some(next => next.id === h.id));
}
function cacheKey(owner: Binding, ...operation: unknown[]): string {
  const {username,userId,pageId} = owner.profile;
  return JSON.stringify([owner.generation,username,userId,pageId,...operation]);
}
const denied: PageDTO = { items:[], endCursor:null, hasNextPage:false, continuation:"denied", rejected:0, partial:false };
const live = <T>(value: T, fetchedAt: number): Resolved<T> => ({ value, meta:{source:"live", fetchedAt, stale:false} });
const previous = <T>(entry: CacheEntry<T>, stale = false): Resolved<T> =>
  ({ value:entry.data, meta:{source:"cache",fetchedAt:entry.fetchedAt,stale} });

export class ViewerService {
  /** A changed binding makes formerly cached dependants unreachable, including in-flight results. */
  private readonly generations = new Map<string, {generation: string | null; revision: number}>();
  private revision = 0;
  private readonly mutations = new Map<string, Promise<void>>();
  onInvalidate?: (username: string) => void;

  constructor(
    readonly cache: FileCache,
    private readonly client: Metadata = new InstagramClient(),
    private readonly now: () => number = Date.now,
  ) {}

  private fresh(entry: CacheEntry<unknown>, ttl: number): boolean {
    return this.now() - entry.fetchedAt < ttl;
  }

  /** Serialize the short disk commit, never the upstream wait or individual listener lifetime. */
  private async commit<T>(username: string, action: () => Promise<T>): Promise<T> {
    const result = (this.mutations.get(username) ?? Promise.resolve()).then(action);
    const complete = result.then(() => undefined, () => undefined);
    this.mutations.set(username, complete);
    try { return await result; }
    finally { if (this.mutations.get(username) === complete) this.mutations.delete(username); }
  }

  private remember(username: string, generation: string | null, revision: number): void {
    this.generations.delete(username);
    if (this.generations.size >= 2048) {
      const oldest = this.generations.keys().next().value;
      if (oldest) this.generations.delete(oldest);
    }
    this.generations.set(username, {generation,revision});
  }

  private async invalidate(username: string): Promise<void> {
    this.remember(username,null,++this.revision);
    this.onInvalidate?.(username);
    await this.cache.remove(`profile:${username}`);
  }

  private assertCurrent(owner: Binding, signal: AbortSignal): void {
    signal.throwIfAborted();
    if (this.generations.get(owner.profile.username)?.generation !== owner.generation) throw new UpstreamError("owner_changed");
  }

  private async access(identity: Identity, refresh: boolean, signal: AbortSignal): Promise<Access> {
    const {username, owner} = identity;
    const key = `profile:${username}`;
    const request = ++this.revision;
    signal.throwIfAborted();
    if (!refresh && await this.cache.getNegative(username)) throw new UpstreamError("not_found");
    const stored = await this.cache.get(key, isBinding);
    const cached = stored?.data.profile.username === username ? stored : null;
    let result: Access;
    if (cached && this.fresh(cached, TTL_MS.profile) && !refresh) {
      result = previous(cached);
    } else {
      try {
        const {profile, first} = await this.client.profile(username, signal);
        signal.throwIfAborted();
        if (!isProfile(profile) || profile.username !== username) throw new UpstreamError("owner_changed");
        const fetchedAt = this.now();
        result = await this.commit(username, async () => {
          const latest = (await this.cache.get(key,isBinding));
          signal.throwIfAborted();
          const current = this.generations.get(username);
          const same = latest && sameIdentity(latest.data,profile) &&
            (!current || current.generation === latest.data.generation);
          if (current && current.revision > request) {
            if (latest && same) return previous(latest);
            throw new UpstreamError("owner_changed");
          }
          const generation = latest && same ? latest.data.generation : randomUUID();
          if (!same) {
            this.onInvalidate?.(username);
            await this.cache.remove(key);
          }
          this.remember(username, generation, request);
          const value = {profile,generation};
          await this.cache.remove(`neg:${username}`);
          if (profile.visibility !== "unknown") await this.cache.set(key, value, fetchedAt);
          if (!profile.isPrivate && isPage(first) && !first.partial && first.continuation !== "denied") {
            await this.cache.set(cacheKey(value, "posts", OPERATIONS.posts.version, null), first, fetchedAt);
          }
          return { ...live(value, fetchedAt), first };
        });
      } catch (err) {
        signal.throwIfAborted();
        if (isDenied(err) || (err instanceof UpstreamError && (err.code === "bad_response" || err.code === "unsupported"))) {
          await this.commit(username, async () => {
            if ((this.generations.get(username)?.revision ?? 0) > request) return;
            await this.invalidate(username);
            if (err.code === "not_found") await this.cache.setNegative(username);
          });
        }
        if (!cached || this.cache.ephemeral || cached.data.profile.isPrivate || !isTransient(err) ||
            !this.fresh(cached, TTL_MS.staleMax)) throw err;
        result = previous(cached, true);
      }
    }
    signal.throwIfAborted();
    const {profile, generation} = result.value;
    if (profile.latestStory && profile.latestStory * 1000 + 86400000 <= this.now()) {
      profile.hasStory = false;
      profile.storyStatus = "absent";
    }
    // First cache hit after a restart. Never resurrect a generation invalidated during a read.
    if (!this.generations.has(username)) this.remember(username,generation,0);
    this.assertCurrent(result.value, signal);
    if (owner !== null && profile.userId !== owner) throw new UpstreamError("owner_changed");
    return result;
  }

  /** Every dependency uses the same transient allowlist, identity check and cancellation policy. */
  private async resource<T>(
    access: Access, key: string, ttl: number, staleMax: number, refresh: boolean, signal: AbortSignal,
    valid: (data: unknown) => data is T, complete: (value: T) => boolean, task: () => Promise<T>,
    usable: (data: T, stale: boolean) => boolean = () => true,
  ): Promise<Resolved<T>> {
    const owner = access.value;
    this.assertCurrent(owner, signal);
    const existing = await this.cache.get(key, valid);
    const cached = existing && complete(existing.data) ? existing : null;
    this.assertCurrent(owner, signal);
    if (!refresh && cached && this.fresh(cached, ttl) && usable(cached.data, false)) return previous(cached);
    try {
      const value = await task();
      this.assertCurrent(owner, signal);
      if (!valid(value)) throw new UpstreamError("bad_response");
      const fetchedAt = this.now();
      if (complete(value)) await this.cache.set(key, value, fetchedAt);
      else await this.cache.remove(key);
      this.assertCurrent(owner, signal);
      return live(value, fetchedAt);
    } catch (error) {
      signal.throwIfAborted();
      if (isDenied(error)) {
        await this.cache.remove(key);
        await this.commit(owner.profile.username, async () => {
          if (this.generations.get(owner.profile.username)?.generation === owner.generation) await this.invalidate(owner.profile.username);
        });
      } else if (error instanceof UpstreamError && !isTransient(error)) {
        await this.cache.remove(key);
      }
      if (cached && !this.cache.ephemeral && isTransient(error) && this.fresh(cached, staleMax) && usable(cached.data, true)) {
        this.assertCurrent(owner, signal);
        return previous(cached, true);
      }
      throw error;
    }
  }

  async profile(identity: Identity, tab: TabName, after: string | null, refresh: boolean, signal: AbortSignal): Promise<ProfileResponseDTO> {
    if (tab === "tagged") throw new UpstreamError("unsupported");
    const access = await this.access(identity, refresh, signal);
    const {profile} = access.value;
    const first = tab === "posts" && after === null ? access.first : undefined;
    let result: Resolved<PageDTO>;
    if (profile.isPrivate) {
      result = {value:denied, meta:access.meta};
    } else if (first && (!first.partial || (first.items.length > 0 && first.continuation !== "unknown"))) {
      result = {value:first, meta:access.meta};
    } else {
      try {
        result = await this.resource(access, cacheKey(access.value, tab, OPERATIONS[tab].version, after),
          TTL_MS.page, TTL_MS.staleMax, refresh || !!first, signal, isPage,
          page => !page.partial && page.continuation !== "denied",
          () => this.client.page(profile, tab, after, signal));
      } catch (error) {
        // Keep a usable embedded preview on a recoverable first-page failure only.
        if (!first?.items.length || !(isTransient(error) || (error instanceof UpstreamError && error.code === "unsupported"))) throw error;
        result = {value:first, meta:access.meta};
      }
    }
    this.assertCurrent(access.value, signal);
    const page = result.value;
    if (after && page.continuation === "unknown" && page.items.length === 0) throw new UpstreamError("bad_response");
    return {
      profile, page, tab, profileMeta:access.meta, pageMeta:result.meta,
      stale:access.meta.stale || result.meta.stale,
      source:access.meta.source === "cache" || result.meta.source === "cache" ? "cache" : "live",
    };
  }

  async post(code: string, identity: Identity | null, refresh: boolean, signal: AbortSignal): Promise<PostResponseDTO> {
    if (!identity) {
      // A pasted link proves the exact post at retrieval time only. No owner-bound stale fallback.
      const post = await this.client.post(code, null, signal);
      signal.throwIfAborted();
      if (!isMediaDetail(post) || post.code !== code) throw new UpstreamError("bad_response");
      return {post, source:"live", fetchedAt:this.now(), stale:false};
    }
    const access = await this.access(identity, false, signal);
    if (access.value.profile.isPrivate) throw new UpstreamError("denied");
    const result = await this.resource(access, cacheKey(access.value,"post",code),
      TTL_MS.post, TTL_MS.staleMax, refresh, signal,
      (v): v is PostResponseDTO["post"] => isMediaDetail(v) && v.code === code, post => !post.partial,
      () => this.client.post(code, access.value.profile, signal));
    return {post:result.value, ...result.meta, stale:access.meta.stale || result.meta.stale};
  }

  async story(identity: Identity, highlight: string | null, refresh: boolean, signal: AbortSignal): Promise<StoryResultDTO> {
    const access = await this.access(identity, false, signal);
    const {profile} = access.value;
    if (profile.isPrivate) throw new UpstreamError("denied");
    if (highlight !== null && !profile.highlights.some(h => h.id === highlight)) throw new UpstreamError("not_found");
    const validTime = (taken: number | null) => taken !== null && taken * 1000 + 86400000 > this.now() && taken * 1000 <= this.now() + 300000;
    const result = await this.resource(access, cacheKey(access.value, "story",highlight),
      highlight ? TTL_MS.highlight : TTL_MS.story, highlight ? TTL_MS.staleMax : TTL_MS.staleStory, refresh,
      signal, isStoryContent, data => !data.partial && (data.available || data.code === "empty"),
      () => this.client.story(profile, highlight, signal),
      (data, stale) => data.available ? !!highlight || data.items.every(item => validTime(item.takenAt)) : !stale);
    const content = result.value;
    const meta = {...result.meta, stale:access.meta.stale || result.meta.stale};
    if (!highlight && content.available) {
      const items = content.items.filter(i => i.takenAt === null || validTime(i.takenAt));
      if (!items.length) throw new UpstreamError("unsupported");
      return {...content, items, partial:content.partial || items.length !== content.items.length, ...meta};
    }
    return {...content, ...meta};
  }
}
