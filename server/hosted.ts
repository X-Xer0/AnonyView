import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { pagesOrigin, publicApi } from "../shared/deployment.js";

// One service, one shared budget. No IP, user identifier or cookie is needed.
// This bounds incoming work independently of the stricter upstream scheduler.
class Budget {
  private last = performance.now();
  private permits: number;
  constructor(private readonly capacity: number, private readonly interval: number) {
    this.permits = capacity;
  }
  take() {
    const now = performance.now();
    this.permits = Math.min(this.capacity, this.permits + (now - this.last) / this.interval);
    this.last = now;
    if (this.permits < 1) return false;
    this.permits--;
    return true;
  }
}

const denied = (c: Context) => c.json({error:{code:"forbidden",message:"Request not permitted."}},403);
function busy(c: Context) {
  c.header("Retry-After","5");
  return c.json({error:{code:"rate_limited",message:"Try again shortly.",retryAfterMs:5000}},429);
}

export function publicGateway(api: Hono) {
  const app = new Hono();
  const reads = new Budget(18, 1000);
  const media = new Budget(90, 250);
  let pending = 0;
  app.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    const host = c.req.header("host") ?? new URL(c.req.url).host;
    c.header("Cache-Control","private, no-store");
    c.header("X-Content-Type-Options","nosniff");
    c.header("Referrer-Policy","no-referrer");
    c.header("Vary","Origin");
    if (host !== new URL(publicApi).host || (origin && origin !== pagesOrigin) ||
        c.req.header("x-anonyview-run") !== undefined) return denied(c);
    if (origin === pagesOrigin) {
      c.header("Access-Control-Allow-Origin",origin);
      c.header("Access-Control-Allow-Methods","GET, POST, OPTIONS");
      c.header("Access-Control-Allow-Headers","Content-Type, Range");
      c.header("Access-Control-Expose-Headers","Retry-After, Accept-Ranges, Content-Range");
      if (c.req.method === "OPTIONS") return c.body(null,204);
    }
    await next();
    c.header("Cache-Control","private, no-store");
    c.header("X-Content-Type-Options","nosniff");
    c.header("Referrer-Policy","no-referrer");
    c.header("Vary","Origin");
    if (origin === pagesOrigin) {
      c.header("Access-Control-Allow-Origin",origin);
      c.header("Access-Control-Expose-Headers","Retry-After, Accept-Ranges, Content-Range");
    }
  });
  app.get("/api/health", c => c.json({app:"AnonyView",ok:true,fixture:false,hosted:true}));
  app.get("/api/media", c => {
    const handle = c.req.query("handle") ?? "";
    if (!/^[\w-]{32}$/.test(handle) || c.req.query("u") !== undefined) return denied(c);
    if (!media.take()) return busy(c);
    const range = c.req.header("range");
    return api.request(publicApi + "/api/media?handle=" + handle, {
      signal:c.req.raw.signal, headers:range ? {Range:range} : {},
    });
  });
  // Keep lookups out of reverse proxy URL logs. The inner router receives
  // a relative, allowlisted metadata route and no visitor headers or cookies.
  app.post("/api/read", bodyLimit({maxSize:4096,onError:c=>c.text("Request too large.",413)}), async c => {
    if (pending >= 12 || !reads.take()) return busy(c);
    pending++;
    try {
      const path = await c.req.text();
      if (!/^\/api\/(profile|story|post|highlight)\/[a-zA-Z0-9_.-]{1,64}(?:\?[^\s#]*)?$/.test(path) ||
          new URL(path,publicApi).pathname !== path.split("?")[0]) return denied(c);
      return await api.request(publicApi + path, {signal:c.req.raw.signal});
    } finally { pending--; }
  });
  app.notFound(c => c.json({error:{code:"not_found",message:"Unknown route."}},404));
  app.onError((_e,c) => c.json({error:{code:"server_error",message:"Request failed."}},500));
  return app;
}
