#!/usr/bin/env node
// Runtime driver CLI (bootstrap 6.2). JSON on stdout, human text on stderr.
// Verbs: up | down | reset | do profile <u> | do post <code> | expect <k=v> | shot <name> | smoke | live <u>
import { spawn } from "node:child_process";
import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Local health/API calls must never go through an ambient HTTP proxy.
process.env["NO_PROXY"] = "127.0.0.1,localhost";
process.env["no_proxy"] = "127.0.0.1,localhost";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const STATE = path.join(ROOT, ".agent", "driver.json");
function validPort(raw, fallback) {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : fallback;
}
const PORT = validPort(process.env["DRIVE_PORT"] ?? "8799", 8799);
const BASE = `http://127.0.0.1:${PORT}`;
const LIVE_BASE = process.env["ANONYVIEW_BASE"] ?? "http://127.0.0.1:8787";

function out(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function log(message) {
  process.stderr.write(`${message}\n`);
}

async function readState() {
  try {
    return JSON.parse(await readFile(STATE, "utf8"));
  } catch {
    return null;
  }
}

async function writeState(state) {
  await mkdir(path.dirname(STATE), { recursive: true });
  await writeFile(STATE, JSON.stringify(state), "utf8");
}

async function healthJson(base) {
  try {
    const res = await fetch(`${base}/api/health`);
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

async function waitHealth(base, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await healthJson(base)) !== null) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function cmdUp() {
  const existing = await readState();
  if (existing !== null && Number.isInteger(existing.port) && existing.port >= 1 && existing.port <= 65535) {
    const health = await healthJson(`http://127.0.0.1:${existing.port}`);
    // Only reuse a server that proves it is our fixture server, never any healthy listener.
    if (health !== null && health.fixture === true) {
      out({ up: true, reused: true, pid: existing.pid, port: existing.port });
      return 0;
    }
  }
  const entry = path.join(ROOT, "dist-server", "server", "index.js");
  const child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    detached: true,
    stdio: "ignore",
    env: { ...process.env, ANONYVIEW_FIXTURE: "1", PORT: String(PORT) },
  });
  child.unref();
  if (!(await waitHealth(BASE, 20000))) {
    log("FAIL drive up · fixture server did not answer · build first (make build), then retry");
    return 1;
  }
  // State is recorded only after the child proves healthy, so it never points at a dead pid.
  await writeState({ pid: child.pid, port: PORT });
  out({ up: true, pid: child.pid, port: PORT });
  return 0;
}

async function pidLooksLikeOurServer(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try {
    const cmdline = await readFile(`/proc/${pid}/cmdline`, "utf8");
    if (cmdline.length === 0) return false;
    return cmdline.includes("dist-server") && cmdline.includes("server/index.js");
  } catch {
    // No /proc (non-Linux): fall back to requiring the recorded port to answer as our fixture server.
    return null;
  }
}

async function cmdDown() {
  const state = await readState();
  if (state !== null && typeof state.pid === "number") {
    let looksOurs = await pidLooksLikeOurServer(state.pid);
    if (looksOurs === null) {
      const port = validPort(String(state.port ?? ""), -1);
      const health = port > 0 ? await healthJson(`http://127.0.0.1:${port}`) : null;
      looksOurs = health !== null && health.fixture === true;
    }
    if (looksOurs === true) {
      try {
        process.kill(state.pid, "SIGTERM");
      } catch {
        // Already gone.
      }
    } else {
      // PID reuse or a tampered state file: never signal an unrelated process.
      log(`drive down · refusing to kill pid ${state.pid}: it does not look like the AnonyView server`);
    }
  }
  await rm(STATE, { force: true });
  out({ down: true });
  return 0;
}

async function getJson(base, route) {
  const res = await fetch(`${base}${route}`);
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

async function cmdDo(base, what, arg) {
  const started = Date.now();
  const routes = {
    profile: [`/api/profile/${encodeURIComponent(arg)}`, (b) => ({ username: b.profile?.username, posts: b.page?.items?.length, source: b.source })],
    post: [`/api/post/${encodeURIComponent(arg)}`, (b) => ({ code: b.post?.code, items: b.post?.items?.length })],
  };
  const route = routes[what];
  if (route === undefined) {
    log(`FAIL drive do · unknown action "${what}" · use profile|post`);
    return { ok: false, status: 400, body: null, ms: 0 };
  }
  const { status, body } = await getJson(base, route[0]);
  const ms = Date.now() - started;
  if (status !== 200) {
    log(`FAIL drive do ${what} · HTTP ${status} · ${JSON.stringify(body)}`);
    return { ok: false, status, body, ms };
  }
  out({ ok: true, ms, ...route[1](body) });
  return { ok: true, status, body, ms };
}

async function evalExpect(base, spec) {
  const eq = spec.indexOf("=");
  if (eq < 0) {
    log(`FAIL drive expect · "${spec}" has no = · use key=value`);
    return false;
  }
  const key = spec.slice(0, eq);
  const expected = spec.slice(eq + 1);
  const [section, field] = key.split(".");
  const routes = {
    profile: ["/api/profile/fixtureuser", (b) => (field === "username" ? b?.profile?.username : undefined)],
    post: ["/api/post/FIXTUREPOST1", (b) => (field === "code" ? b?.post?.code : undefined)],
    story: ["/api/story/fixtureuser", (b) => (field === "available" ? String(b?.available) : undefined)],
  };
  const route = routes[section];
  if (route === undefined) {
    log(`FAIL drive expect · unknown section "${section}" · use profile|post|story`);
    return false;
  }
  const { body } = await getJson(base, route[0]);
  const actual = route[1](body);
  const pass = String(actual) === expected;
  log(`drive expect ${spec} -> ${pass ? "PASS" : `FAIL (actual=${String(actual)})`}`);
  return pass;
}

// This machine has Brave, not a Playwright Chromium download; CHROMIUM_PATH still wins when set.
async function browserExecutable() {
  const fromEnv = process.env["CHROMIUM_PATH"] ?? "";
  if (fromEnv.length > 0) return fromEnv;
  for (const candidate of ["/usr/bin/brave", "/usr/bin/chromium", "/usr/bin/google-chrome"]) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return "";
}

async function cmdShot(name, routePath, dirOverride) {
  if (!/^[A-Za-z0-9_-]+$/.test(name)) {
    log(`drive shot ${name} -> FAILED (invalid screenshot name)`);
    return { ok: false, file: "" };
  }
  const dir = dirOverride ?? path.join(ROOT, ".agent", "artifacts", "latest", "screenshots");
  await mkdir(dir, { recursive: true });
  const executablePath = await browserExecutable();
  let chromium;
  try {
    const pw = await import("playwright-core");
    chromium = pw.chromium;
  } catch {
    const note = `screenshot unavailable: playwright-core not installed (route ${routePath}). Install a browser or set CHROMIUM_PATH.\n`;
    await writeFile(path.join(dir, `${name}.txt`), note, "utf8");
    log(`drive shot ${name} -> UNAVAILABLE (no playwright-core)`);
    return { ok: false, file: `${name}.txt` };
  }
  let browser;
  try {
    browser = await chromium.launch(executablePath.length > 0 ? { executablePath } : {});
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`${BASE}${routePath}`, { waitUntil: "networkidle", timeout: 30000 });
    const file = path.join(dir, `${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    log(`drive shot ${name} -> ${file}`);
    return { ok: true, file: `${name}.png` };
  } catch (err) {
    const note = `screenshot failed: ${err instanceof Error ? err.message : String(err)}\n`;
    await writeFile(path.join(dir, `${name}.txt`), note, "utf8");
    log(`drive shot ${name} -> FAILED`);
    return { ok: false, file: `${name}.txt` };
  } finally {
    if (browser !== undefined) await browser.close().catch(() => undefined);
  }
}

async function cmdSmoke() {
  const runId = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(ROOT, ".agent", "artifacts", runId);
  await mkdir(path.join(dir, "screenshots"), { recursive: true });
  const commands = [];
  const timings = {};
  const record = (line) => commands.push(line);

  record(`drive up (port ${PORT})`);
  if ((await cmdUp()) !== 0) {
    await writeArtifacts(dir, commands, timings, "FAIL at drive up");
    return 1;
  }
  try {
    record("drive do profile fixtureuser");
    const profile = await cmdDo(BASE, "profile", "fixtureuser");
    timings.profileMs = profile.ms;
    record("drive do post FIXTUREPOST1");
    const post = await cmdDo(BASE, "post", "FIXTUREPOST1");
    timings.postMs = post.ms;
    record("drive expect story.available=false");
    const storyPass = await evalExpect(BASE, "story.available=false");
    const shotsDir = path.join(dir, "screenshots");
    record("drive shot profile /u/fixtureuser");
    const shot = await cmdShot("profile", "/u/fixtureuser", shotsDir);
    record("drive shot home /");
    const homeShot = await cmdShot("home", "/", shotsDir);
    record("drive shot post /p/FIXTUREPOST1");
    const postShot = await cmdShot("post", "/p/FIXTUREPOST1", shotsDir);
    const shots = { profile: shot.ok, home: homeShot.ok, post: postShot.ok };
    const pass = profile.ok && post.ok && storyPass;
    const shotNote = Object.values(shots).every(Boolean)
      ? "screenshots captured"
      : `screenshots partial/unavailable (profile=${shots.profile} home=${shots.home} post=${shots.post}); API flows still verified`;
    await writeArtifacts(dir, commands, timings, `${pass ? "PASS" : "FAIL"} · ${shotNote}`);
    const latest = path.join(ROOT, ".agent", "artifacts", "latest");
    await mkdir(latest, { recursive: true });
    await cp(shotsDir, path.join(latest, "screenshots"), { recursive: true }).catch(() => undefined);
    await writeFile(path.join(latest, "summary.md"), `latest run: ${runId}\n`, "utf8").catch(() => undefined);
    out({ smoke: pass, shots, runId, artifacts: `.agent/artifacts/${runId}` });
    return pass ? 0 : 1;
  } finally {
    await cmdDown();
  }
}

async function writeArtifacts(dir, commands, timings, verdict) {
  await mkdir(path.join(dir, "screenshots"), { recursive: true });
  await writeFile(path.join(dir, "commands.log"), `${commands.join("\n")}\n`, "utf8");
  await writeFile(path.join(dir, "perf.json"), `${JSON.stringify(timings, null, 2)}\n`, "utf8");
  await writeFile(
    path.join(dir, "summary.md"),
    `# Drive smoke\n\nVerdict: ${verdict}\n\nCommands:\n${commands.map((c) => `- ${c}`).join("\n")}\n\nTimings: ${JSON.stringify(timings)}\n`,
    "utf8",
  );
}

async function main() {
  const [verb, arg, arg2] = process.argv.slice(2);
  switch (verb) {
    case "up":
      process.exitCode = await cmdUp();
      break;
    case "down":
      process.exitCode = await cmdDown();
      break;
    case "reset": {
      await rm(path.join(ROOT, ".cache"), { recursive: true, force: true });
      out({ reset: true });
      break;
    }
    case "do":
      process.exitCode = arg === undefined ? 2 : (await cmdDo(BASE, arg, arg2 ?? "")).ok ? 0 : 1;
      break;
    case "live":
      if (arg === undefined) {
        log("FAIL drive live · usage: drive live <username>");
        process.exitCode = 2;
        break;
      }
      process.exitCode = (await cmdDo(LIVE_BASE, "profile", arg)).ok ? 0 : 1;
      break;
    case "expect":
      process.exitCode = arg === undefined ? 2 : (await evalExpect(BASE, arg)) ? 0 : 1;
      break;
    case "shot":
      if (arg === undefined) {
        log("FAIL drive shot · usage: drive shot <name> [route]");
        process.exitCode = 2;
        break;
      }
      process.exitCode = (await cmdShot(arg, arg2 ?? "/")).ok ? 0 : 1;
      break;
    case "smoke":
      process.exitCode = await cmdSmoke();
      break;
    default:
      log("usage: drive up|down|reset|do profile <u>|do post <code>|expect <k=v>|shot <name> [route]|smoke|live <u>");
      process.exitCode = 2;
  }
}

await main();
