#!/usr/bin/env node
// Boundary and banned-construct checker. One blessed path per rule; messages name the fix.
// Covers every import form (static, side-effect, dynamic, re-export) including subpaths,
// and the timer/eval/double-cast set. Test files are held to no-any/no-suppressions but
// are exempt from layer/fetch/timer rules (tests legitimately use fs and fake timers).
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const violations = [];

function fail(rule, file, line, what, why, fix) {
  violations.push(`[${rule}] ${file}:${line} ${what}. ${why}. ${fix}`);
}

const SOURCE_EXT = /\.(ts|tsx|mts|jsx|js|mjs|cjs)$/;
const TEST_FILE = /\.(test|spec)\.(ts|tsx|mts|jsx|js|mjs|cjs)$/;

async function sourceFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(path.join(ROOT, dir), { withFileTypes: true });
  } catch {
    fail("checker-input", dir, 1, "source directory is missing", "The checker cannot silently pass an absent layer", "create the directory or remove it from the scan list in scripts/check-boundaries.mjs");
    return out;
  }
  for (const e of entries) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...(await sourceFiles(rel)));
    else if (SOURCE_EXT.test(e.name)) out.push(rel);
  }
  return out;
}

const BANNED_DOMAIN_IMPORTS = [
  "node:fs",
  "node:http",
  "node:https",
  "node:http2",
  "node:child_process",
  "node:net",
  "node:dns",
  "fs",
  "http",
  "https",
  "child_process",
  "react",
  "react-dom",
  "hono",
  "@hono/node-server",
];

function specifierIsBanned(spec, banned) {
  return banned.some((b) => spec === b || spec.startsWith(`${b}/`));
}

/** Strip leading ../ segments so "../infra/x" and "../../infra/x" both expose their layer. */
function layerAfterDotDot(spec) {
  if (!spec.startsWith(".")) return null;
  const parts = spec.split("/").filter((p) => p.length > 0 && p !== ".");
  while (parts[0] === "..") parts.shift();
  return parts[0] ?? null;
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

for (const dir of ["domain", "infra", "server", "shared", "ui/src"]) {
  for (const file of await sourceFiles(dir)) {
    const isTest = TEST_FILE.test(file);
    const text = await readFile(path.join(ROOT, file), "utf8");
    const lines = text.split("\n");

    // Import-layer rules over every specifier occurrence (all import forms, subpaths included).
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1];
      const line = lineOf(text, match.index ?? 0);
      const layer = layerAfterDotDot(spec);
      if (file.startsWith("domain/") && !isTest) {
        if (specifierIsBanned(spec, BANNED_DOMAIN_IMPORTS) || spec.startsWith("node:")) {
          fail("boundary/domain-isolation", file, line, `domain imports "${spec}"`, "Domain code must stay pure so parsers and normalisers test offline", "move I/O to infra/ and pass plain data into domain/");
        }
        if (layer !== null && ["infra", "server", "ui"].includes(layer)) {
          fail("boundary/domain-isolation", file, line, "domain imports an outer layer", "Domain code must stay pure", "depend on shared/ types only");
        }
      }
      if (file.startsWith("shared/") && !isTest && layer !== null && ["infra", "server", "ui", "domain"].includes(layer)) {
        fail("boundary/shared-isolation", file, line, "shared/ imports an outer layer", "Shared DTOs are a leaf both runtimes depend on", "keep shared/ dependency-free apart from its own files");
      }
      if (file.startsWith("ui/src/") && !isTest) {
        if (layer !== null && ["infra", "server", "domain"].includes(layer)) {
          fail("boundary/renderer-isolation", file, line, "ui imports server/infra/domain code", "Renderer and server share shared/ only", "move the DTO or parser to shared/ and call it over /api");
        }
        if (spec.startsWith("node:")) {
          fail("boundary/renderer-isolation", file, line, `ui imports "${spec}"`, "Browser code cannot use Node builtins", "move the work to the server/infra side of /api");
        }
      }
      if (file.startsWith("server/") && !isTest && layer !== null && layer === "ui") {
        fail("boundary/renderer-isolation", file, line, "server imports ui code", "Renderer and server share shared/ only", "serve the built ui/ files as static assets instead");
      }
    }

    lines.forEach((line, idx) => {
      const n = idx + 1;
      const trimmed = line.trim();
      if (/eslint-disable|ts-ignore|ts-expect-error|ts-nocheck|type:\s*ignore|nolint|@SuppressWarnings/.test(line)) {
        fail("no-suppressions", file, n, "suppression comment found", "Suppressions hide the failure this checker exists to surface", "fix the violation instead; if unavoidable, record it in docs/agent-rules.md with an expiry");
      }
      if (/\bas any\b|:\s*any\b|<any>|\bany\s*\[\]/.test(line) && !trimmed.startsWith("//")) {
        fail("no-any", file, n, "explicit `any` found", "Public signatures must stay typed so swaps fail at compile time", "use `unknown` at boundaries and narrow with domain/normalize.ts helpers or a predicate");
      }
      if (/\bas unknown as\b/.test(line)) {
        fail("no-double-cast", file, n, "double cast through `unknown` found", "Blind double casts defeat the type system like `any` does", "narrow with a predicate/guard function instead");
      }
      if (isTest) return;
      if (trimmed.startsWith("//")) return;
      if ((/\bfetch\s*\(/.test(line) || /\[\s*["']fetch["']\s*\]\s*\(/.test(line) || /\bXMLHttpRequest\b/.test(line)) && file !== "ui/src/api.ts" && file !== "infra/instagram.ts" && file !== "infra/mediaProxy.ts") {
        fail("no-raw-fetch", file, n, "raw fetch() call", "All Instagram network access must go through the paced infra tier", "call the infra/ client instead; UI code uses ui/src/api.ts");
      }
      if (/\bsetTimeout\s*\(|\bsetInterval\s*\(|\bsetImmediate\s*\(/.test(line) && file !== "infra/scheduler.ts") {
        fail("no-timers", file, n, "timer call outside the scheduler", "Timers patch races; the scheduler is the single pacing import", "use infra/scheduler.ts (server) or a CSS animation (ui)");
      }
      if (/\bAbortSignal\.timeout\s*\(/.test(line) && !file.startsWith("infra/") && file !== "ui/src/api.ts") {
        fail("no-timers", file, n, "AbortSignal.timeout outside infra/", "Timeouts belong with the infra clients that own the request", "move the request into infra/ or use a caller AbortSignal");
      }
      if (/\beval\s*\(|new\s+Function\s*\(/.test(line)) {
        fail("no-eval", file, n, "eval/Function constructor found", "Dynamic code execution defeats type narrowing and review", "replace with a typed dispatch table");
      }
    });
  }
}

if (violations.length > 0) {
  for (const v of violations) console.error(`FAIL ${v}`);
  console.error(`FAIL check-boundaries · ${violations.length} violation(s) · fix listed per line · rerun: make verify`);
  process.exit(1);
}
console.log("PASS check-boundaries · 0 violations");
