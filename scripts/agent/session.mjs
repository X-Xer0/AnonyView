import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readlink, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { parsePort } from "../../dist-server/shared/config.js";

process.env.NO_PROXY = process.env.no_proxy = "127.0.0.1,localhost";
export const root = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/, "");
const entry = path.join(root, "dist-server/server/index.js");
const port = parsePort(process.env.DRIVE_PORT, 8799);
export const base = "http://127.0.0.1:" + port;
const file = path.join(root, ".agent/driver-" + port + ".json");
const lock = file + ".lock";
export const cache = path.join(root, ".agent/fixtures", String(port));

export async function exclusive(task) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await mkdir(lock, { mode: 0o700 }).catch(() => { throw Error("Driver busy or interrupted. Check the driver lock."); });
  try { return await task(); } finally { await rm(lock, { recursive: true }); }
}
export async function state() {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return null; throw Error("Unreadable driver state"); }
}
async function save(s) {
  const tmp = file + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(s), { mode: 0o600, flag: "wx" });
  await rename(tmp, file);
}
export async function startTime(pid, readStat = readFile) {
  if (!Number.isSafeInteger(pid) || pid <= 1) throw Error("Invalid recorded PID");
  try {
    const stat = await readStat("/proc/" + pid + "/stat", "utf8");
    const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
    return fields[0] === "Z" ? null : fields[19];
  } catch (e) {
    // Linux can report ENOENT on open or ESRCH if the process exits before read.
    if (process.platform === "linux" && (e.code === "ENOENT" || e.code === "ESRCH")) return null;
    throw e;
  }
}
async function identity(s) {
  if (!s || s.port !== port || s.root !== root || typeof s.run !== "string" || !s.start) throw Error("Unrecognized driver state");
  if (await startTime(s.pid) !== s.start) throw Error("Fixture process identity has changed");
  const dir = "/proc/" + s.pid;
  const argv = await readFile(dir + "/cmdline", "utf8");
  if (await readlink(dir + "/cwd") !== root || argv !== [process.execPath, entry, ""].join("\0"))
    throw Error("Not the recorded fixture process");
}
export async function request(url, run, ms = 3000) {
  const headers = run ? { "X-AnonyView-Run": run } : {};
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(ms), redirect: "error" });
  if (!response.ok) throw Error("HTTP " + response.status);
  const body = await response.json();
  return { body, bytes: Buffer.byteLength(JSON.stringify(body)) };
}
export async function health(origin, run, ms = 1000) {
  const { body: h } = await request(origin + "/api/health", run, ms);
  if (h?.app !== "AnonyView" || h.ok !== true || h.port !== Number(new URL(origin).port || 80) ||
      h.fixture !== Boolean(run) || (run && h.run !== run)) throw Error("Wrong application, port or fixture owner");
  return h;
}
export async function owned(s = undefined) {
  s ??= await state();
  await identity(s);
  const h = await health(base, s.run);
  if (h.pid !== s.pid) throw Error("Wrong fixture PID");
  return s;
}

export async function up() {
  const prev = await state();
  if (prev) return { session: await owned(prev), created: false };
  const run = randomUUID();
  const child = spawn(process.execPath, [entry], {
    cwd: root, detached: true, stdio: "ignore",
    env: { PATH: process.env.PATH, PORT: String(port), ANONYVIEW_FIXTURE: "1", ANONYVIEW_RUN: run },
  });
  let ended = false;
  child.once("error", () => { ended = true; });
  child.once("exit", () => { ended = true; });
  const deadline = performance.now() + 6000;
  let s;
  try {
    s = { root, port, pid: child.pid, start: await startTime(child.pid), run };
    while (!ended && performance.now() < deadline) {
      try {
        const h = await health(base, run, Math.min(450, Math.max(1, Math.floor(deadline - performance.now()))));
        if (h.pid !== child.pid) throw Error("Unexpected listener");
        await identity(s);
        await save(s);
        child.unref();
        return { session: s, created: true };
      } catch (e) {
        if (e.cause?.code !== "ECONNREFUSED") throw e;
        await delay(60);
      }
    }
    throw Error("Fixture exited or failed to start");
  } catch (error) {
    // The direct ChildProcess handle is ours even if a different service owns the port.
    if (!ended && child.pid && child.exitCode === null) {
      child.kill("SIGTERM");
      for (let i = 0; i < 30 && !ended; i++) await delay(50);
      if (!ended && s) { await save(s); child.unref(); }
    }
    throw error;
  }
}
export async function down(s) {
  if (!s) return;
  await owned(s);
  await identity(s);
  try { process.kill(s.pid, "SIGTERM"); }
  catch (e) { if (e.code !== "ESRCH") throw e; }
  for (let i = 0; i < 70; i++) {
    if (await startTime(s.pid) !== s.start) {
      await rm(file, { force: true });
      if (/^[a-f0-9-]{36}$/.test(s.run)) await rm(path.join(cache,s.run), {recursive:true,force:true});
      return;
    }
    await delay(50);
  }
  throw Error("Shutdown unconfirmed. Driver state retained.");
}
