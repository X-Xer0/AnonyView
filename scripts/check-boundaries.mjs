#!/usr/bin/env node
// Boundary and banned-construct checker. One blessed path per rule; messages name the fix.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const violations = [];

function fail(rule, file, line, what, why, fix) {
  violations.push(`[${rule}] ${file}:${line} ${what}. ${why}. ${fix}`);
}

async function sourceFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(path.join(ROOT, dir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...(await sourceFiles(rel)));
    else if (/\.(ts|tsx|js|mjs)$/.test(e.name) && !e.name.endsWith(".test.ts")) out.push(rel);
  }
  return out;
}

const IMPORT_RE = /import\s+(?:[^'"]*\sfrom\s+)?["']([^"']+)["']/g;
const BANNED_IMPORTS = [
  "node:fs",
  "node:http",
  "node:https",
  "node:child_process",
  "node:net",
  "react",
  "react-dom",
  "hono",
  "@hono/node-server",
];

for (const dir of ["domain", "infra", "server", "shared", "ui/src"]) {
  for (const file of await sourceFiles(dir)) {
    const text = await readFile(path.join(ROOT, file), "utf8");
    const lines = text.split("\n");
    lines.forEach((line, idx) => {
      const n = idx + 1;
      // Suppressions are banned everywhere (bootstrap 5.6).
      if (/eslint-disable|ts-ignore|ts-expect-error|type:\s*ignore|nolint|@SuppressWarnings/.test(line)) {
        fail("no-suppressions", file, n, "suppression comment found", "Suppressions hide the failure this checker exists to surface", "fix the violation instead; if unavoidable, record it in docs/agent-rules.md with an expiry");
      }
      if (/\bas any\b|:\s*any\b|<any>/.test(line) && !line.trim().startsWith("//")) {
        fail("no-any", file, n, "explicit `any` found", "Public signatures must stay typed so swaps fail at compile time", "use `unknown` at boundaries and narrow with domain/normalize.ts helpers");
      }
      // Raw network and timers only in infra (scheduler owns timing).
      if (/\bfetch\s*\(/.test(line) && file !== "infra/instagram.ts" && file !== "infra/mediaProxy.ts" && !file.startsWith("ui/src/api")) {
        fail("no-raw-fetch", file, n, "raw fetch() call", "All Instagram network access must go through the paced infra tier", "call the infra/ client instead; UI code uses ui/src/api.ts");
      }
      if (/\bsetTimeout\s*\(/.test(line) && file !== "infra/scheduler.ts") {
        fail("no-timers", file, n, "setTimeout call", "Timers patch races; the scheduler is the single pacing import", "use infra/scheduler.ts (server) or a CSS animation (ui)");
      }
      // Layer rules.
      if (file.startsWith("domain/")) {
        for (const banned of BANNED_IMPORTS) {
          if (line.includes(`"${banned}"`) || line.includes(`'${banned}'`)) {
            fail("boundary/domain-isolation", file, n, `domain imports "${banned}"`, "Domain code must stay pure so parsers and normalisers test offline", "move I/O to infra/ and pass plain data into domain/");
          }
        }
        if (/from\s+["'][^"']*(infra|server|ui)\//.test(line)) {
          fail("boundary/domain-isolation", file, n, "domain imports an outer layer", "Domain code must stay pure", "depend on shared/ types only");
        }
      }
      if (file.startsWith("ui/src/") && /from\s+["'][^"']*\.\.\/\.\.\/(infra|server)\//.test(line)) {
        fail("boundary/renderer-isolation", file, n, "ui imports server/infra code", "Renderer and server share shared/ only (bootstrap 5.2)", "move the DTO to shared/types.ts and call it over /api");
      }
      if (file.startsWith("server/") && /from\s+["'][^"']*ui\//.test(line)) {
        fail("boundary/renderer-isolation", file, n, "server imports ui code", "Renderer and server share shared/ only", "serve the built ui/ files as static assets instead");
      }
      void IMPORT_RE;
    });
  }
}

if (violations.length > 0) {
  for (const v of violations) console.error(`FAIL ${v}`);
  console.error(`FAIL check-boundaries · ${violations.length} violation(s) · fix listed per line · rerun: make verify`);
  process.exit(1);
}
console.log("PASS check-boundaries · 0 violations");
