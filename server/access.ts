import type { MiddlewareHandler } from "hono";
import { flag } from "../shared/config.js";
export function access(port: number, fixture: boolean, run?: string): MiddlewareHandler {
  const authorities = new Set(["127.0.0.1","localhost"].map(host => host + (port === 80 ? "" : ":" + port)));
  const origins = new Set([...authorities].map(host => "http://" + host));
  if (flag(process.env["ANONYVIEW_DEV"])) origins.add("http://127.0.0.1:5173");
  return async (c, next) => {
    const denied = () => c.json({error:{code:"forbidden", message:"Unrecognized request origin or instance."}}, 403);
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    const id = c.req.header("x-anonyview-run");
    c.header("Cache-Control","no-store");
    c.header("X-Content-Type-Options","nosniff");
    c.header("Referrer-Policy","no-referrer");
    if (!authorities.has(host.toLowerCase()) || (id && (!fixture || run !== id))) return denied();
    if (origin !== undefined) {
      if (!origins.has(origin)) return denied();
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Vary","Origin");
      c.header("Access-Control-Expose-Headers","Retry-After, Accept-Ranges, Content-Range");
      if (c.req.method === "OPTIONS") {
        c.header("Access-Control-Allow-Methods","GET, POST, PUT, DELETE, OPTIONS");
        c.header("Access-Control-Allow-Headers","Content-Type, Range");
        return c.body(null,204);
      }
    } else if (site === "cross-site" || site === "same-site") return denied();
    if (c.req.path.startsWith("/api/") && run && id !== run) return denied();
    await next();
    c.header("X-Content-Type-Options","nosniff");
    c.header("Referrer-Policy","no-referrer");
    if (c.req.path.startsWith("/api/") && c.req.path !== "/api/media") c.header("Cache-Control","no-store");
  };
}
