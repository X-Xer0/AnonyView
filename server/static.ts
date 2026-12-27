import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Handler } from "hono";

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".webp": "image/webp", ".ico": "image/x-icon", ".json": "application/json",
};
export function staticHandler(dir: string): Handler {
  async function file(relative: string): Promise<Response | null> {
    const ext = path.extname(relative);
    const type = mime[ext];
    if (!type || relative.includes("..") || !/^[\w./-]+$/.test(relative)) return null;
    try {
      const body = await readFile(path.join(dir, relative));
      const immutable = /^assets\/[\w.-]+-[\w-]{8,}\.(js|css|webp|png|svg)$/.test(relative);
      const headers = new Headers({
        "Content-Type": type,
        "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      });
      if (ext === ".html") headers.set("Content-Security-Policy",
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
      return new Response(body, {headers});
    } catch (e) {
      if (e instanceof Error && "code" in e && e.code === "ENOENT") return null;
      return new Response("File unavailable.", {status:500});
    }
  }
  return async c => {
    const rel = c.req.path.replace(/^\/+/, "");
    if (rel) {
      const direct = await file(rel);
      if (direct) return direct;
      // A dot can be part of a username. Match navigation shapes instead of guessing from a suffix.
      const navigation = /^(?:u\/[a-zA-Z0-9._]{1,30}(?:\/(?:posts|reels|tagged))?|(?:reel|p)\/[a-zA-Z0-9_-]{1,64})\/?$/.test(rel);
      if (!navigation || !c.req.header("accept")?.includes("text/html")) return c.text("Not found.",404);
    }
    return await file("index.html") ?? c.text("UI unavailable. Run make build.",503);
  };
}
