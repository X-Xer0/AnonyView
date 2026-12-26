import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { FileCache } from "../infra/cache.js";
import { parsePort, flag } from "../shared/config.js";
import { publicGateway } from "./hosted.js";
import { access } from "./access.js";
import { apiError, createApi, createHistory } from "./routes.js";
import { ViewerService } from "./service.js";
import { staticHandler } from "./static.js";

const parent = fileURLToPath(new URL("../", import.meta.url));
const root = path.basename(parent) === "dist-server" ? path.dirname(path.resolve(parent)) : parent;
const port = parsePort(process.env["PORT"]);
const fixture = flag(process.env["ANONYVIEW_FIXTURE"]);
const noListen = flag(process.env["ANONYVIEW_NO_LISTEN"]);
const run = process.env["ANONYVIEW_RUN"];
if (run && !/^[a-f0-9-]{36}$/.test(run)) throw Error("Invalid fixture run.");
if (run && !fixture) throw Error("Fixture run requires fixture mode.");
if (process.env["VITEST"] && !fixture) throw Error("Tests require fixture mode.");
const hosted = flag(process.env["ANONYVIEW_HOSTED"]);
if (hosted && (fixture || flag(process.env["ANONYVIEW_DEV"]))) throw Error("Invalid hosted mode.");
const cache = new FileCache(hosted ? null : path.join(root, fixture ? ".agent/fixtures/" + port + "/" + (run ?? "manual") : ".cache"));
export const app = new Hono();
if (hosted) {
  app.route("/", publicGateway(createApi(new ViewerService(cache))));
} else {
  app.use("*", access(port, fixture, run));
  app.onError(apiError);
  app.get("/api/health", c => c.json({ ok: true, app: "AnonyView", fixture, port, ...(run && {run, pid:process.pid}) }));
  if (fixture) {
    const { fixtures } = await import("./fixtures.js");
    app.route("/", createHistory(cache));
    app.route("/", await fixtures(root));
  } else {
    app.route("/", createApi(new ViewerService(cache)));
  }
  app.all("/api/*", c => c.json({error:{code:"not_found",message:"No such API route."}},404));
  app.get("*", staticHandler(path.join(root, "dist-ui")));
}
if (!noListen) {
  serve({ fetch: app.fetch, hostname: hosted ? "0.0.0.0" : "127.0.0.1", port }, () => {
    console.log(JSON.stringify({app:"AnonyView", port, fixture, hosted}));
  });
}
