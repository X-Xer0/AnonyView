import { randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { InputError, assertValidUsername, parseCode, parseCursor, parseHighlightId, parseKind, parseOwner, parseTab } from "../shared/input.js";
import { mediaUrl } from "../shared/validation.js";
import type { PostResponseDTO, ProfileResponseDTO, StoryResultDTO } from "../shared/types.js";
import type { FileCache } from "../infra/cache.js";
import { UpstreamError } from "../infra/errors.js";
import { actionSignal } from "../infra/instagram.js";
import { MediaProxy } from "../infra/mediaProxy.js";
import type { ViewerService } from "./service.js";

export function apiError(error: Error, c: Context): Response {
  c.header("Cache-Control","no-store");
  if (error instanceof InputError) return c.json({error:{code:"invalid_input",message:error.message}},400);
  if (error.name === "AbortError") return new Response(null,{status:499,headers:{"Cache-Control":"no-store"}});
  if (error.name === "TimeoutError") error = new UpstreamError("timeout");
  if (error instanceof UpstreamError) {
    const {code,message,retryAfterMs} = error;
    const status = {
      not_found:404, rate_limited:429, login_required:403, denied:403, owner_changed:409,
      network:502, timeout:504, temporary:503, unsupported:422, bad_response:502,
    } as const;
    if (retryAfterMs !== null) c.header("Retry-After",String(Math.ceil(retryAfterMs / 1000)));
    return c.json({error:{code,message,...(retryAfterMs !== null ? {retryAfterMs} : {})}},status[code]);
  }
  return c.json({error:{code:"server_error",message:"Unexpected server error."}},500);
}

export function createHistory(cache: FileCache): Hono {
  const app = new Hono();
  app.onError(apiError);
  app.get("/api/recent",async c => c.json(await cache.history()));
  app.post("/api/recent",async c => {
    const username = assertValidUsername(c.req.query("username") ?? "");
    const raw = c.req.query("revision") ?? "";
    if (!/^\d{1,15}$/.test(raw)) throw new InputError("Invalid history revision.");
    return c.json(await cache.history({username,revision:Number(raw)}));
  });
  app.delete("/api/recent",async c => c.json(await cache.history("clear")));
  app.put("/api/recent",async c => {
    const enabled = c.req.query("enabled");
    if (enabled !== "0" && enabled !== "1") throw new InputError("Invalid history preference.");
    return c.json(await cache.history({enabled:enabled === "1"}));
  });
  return app;
}

type Result = ProfileResponseDTO | StoryResultDTO | PostResponseDTO;

/** Short-lived, random references keep signed CDN links out of hosted HTTP request targets. */
class Handles {
  private readonly entries = new Map<string,{target:URL; username:string | null; until:number}>();

  add(result: Result, username: string | null): Record<string,string> {
    const urls = "profile" in result ?
      [result.profile.profilePicUrl, ...result.profile.highlights.map(h => h.coverUrl), ...result.page.items.map(i => i.thumbnailUrl)] :
      "post" in result ? result.post.items.map(i => i.url) : result.available ? result.items.map(i => i.url) : [];
    const media: Record<string,string> = {};
    const now = Date.now();
    for (const [key,entry] of this.entries) if (entry.until <= now) this.entries.delete(key);
    for (const raw of new Set(urls)) {
      const target = mediaUrl(raw);
      if (!target) continue;
      const handle = randomBytes(24).toString("base64url");
      this.entries.set(handle,{target,username,until:now + 300000});
      media[raw] = handle;
    }
    while (this.entries.size > 2048) this.entries.delete(this.entries.keys().next().value ?? "");
    return media;
  }

  get(handle: string): URL | null {
    const entry = this.entries.get(handle);
    return entry && entry.until > Date.now() ? entry.target : null;
  }

  invalidate(username: string): void {
    for (const [key,entry] of this.entries) if (entry.username === username) this.entries.delete(key);
  }
}

function refresh(c: Context): boolean {
  const raw = c.req.query("refresh");
  if (raw !== undefined && raw !== "1" && raw !== "0") throw new InputError("Invalid refresh option.");
  return raw === "1";
}

export function createApi(service: ViewerService, media = new MediaProxy(undefined, service.cache.ephemeral)): Hono {
  const app = new Hono();
  app.onError(apiError);
  const handles = service.cache.ephemeral ? new Handles() : null;
  if (handles) service.onInvalidate = username => handles.invalidate(username);
  else app.route("/",createHistory(service.cache));

  function respond(c: Context, result: Result, username: string | null): Response {
    c.req.raw.signal.throwIfAborted();
    return c.json(handles ? {...result, media:handles.add(result,username)} : result);
  }

  app.get("/api/profile/:username", async c => {
    const username = assertValidUsername(c.req.param("username"));
    const tab = parseTab(c.req.query("tab"));
    const after = parseCursor(c.req.query("after"));
    const id = c.req.query("owner");
    const owner = id === undefined && after === null ? null : parseOwner(id);
    const result = await service.profile({username,owner},tab,after,refresh(c),actionSignal(c.req.raw.signal));
    return respond(c,result,username);
  });
  app.get("/api/post/:code", async c => {
    const code = parseCode(c.req.param("code"));
    parseKind(c.req.query("kind"));
    const username = c.req.query("username");
    const id = c.req.query("owner");
    const identity = username === undefined && id === undefined ? null :
      {username:assertValidUsername(username ?? ""), owner:parseOwner(id)};
    const result = await service.post(code,identity,refresh(c),actionSignal(c.req.raw.signal));
    return respond(c,result,identity?.username ?? null);
  });
  app.get("/api/story/:username", async c => {
    const username = assertValidUsername(c.req.param("username"));
    const id = c.req.query("owner");
    const owner = id === undefined ? null : parseOwner(id);
    const result = await service.story({username,owner},null,refresh(c),actionSignal(c.req.raw.signal));
    return respond(c,result,username);
  });
  app.get("/api/highlight/:id", async c => {
    const id = parseHighlightId(c.req.param("id"));
    const username = assertValidUsername(c.req.query("username") ?? "");
    const owner = parseOwner(c.req.query("owner"));
    const result = await service.story({username,owner},id,refresh(c),actionSignal(c.req.raw.signal));
    return respond(c,result,username);
  });
  app.get("/api/media", async c => {
    const target = handles ? handles.get(c.req.query("handle") ?? "") : mediaUrl(c.req.query("u"));
    if (!target || (handles && c.req.query("u") !== undefined)) throw new InputError("Unavailable media reference.");
    return media.stream(target,c.req.header("range"),c.req.raw.signal);
  });
  return app;
}
