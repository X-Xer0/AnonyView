import assert from "node:assert/strict";
import test from "node:test";
import {inspect} from "./check-boundaries.mjs";
for (const [file,code,rule] of [
  ["domain/nested/n.ts",'export { x }\n from "../../server/index.js"',"boundary/domain-isolation"],
  ["domain/n.ts",'import("node:fs/promises")',"boundary/domain-isolation"],
  ["domain/n.ts",'import fs = require("fs")',"boundary/domain-isolation"],
  ["domain/n.ts",'import {a} from "third-party"',"boundary/domain-isolation"],
  ["shared/n.ts",'import "../domain/normalize.js"',"boundary/shared-isolation"],
  ["ui/src/x.tsx",'export * from "./foo/../../../infra/cache.js"',"boundary/renderer-isolation"],
  ["ui/src/x.tsx",'globalThis["fetch"]("/")',"no-raw-fetch"],
  ["ui/src/x.tsx",'setTimeout(\ncb, 0)',"no-timers"],
  ["ui/src/x.tsx",'new Function("x")',"no-eval"],
  ["domain/n.ts",'const x = (a as unknown) as number',"no-double-cast"],
  ["ui/src/x.test.tsx",'const x: Record<string, any> = {}',"no-any"],
  ["infra/n.ts",'// @ts-ignore\nfoo()',"no-suppressions"],
  ["Foo.kt",'@Suppress("UNCHECKED_CAST")',"no-suppressions"],
]) test(file+" "+rule+" "+code,()=>assert.ok(inspect(file,code).some(s=>s.startsWith(rule))));
test("comments, strings, pure module edges and test clocks",()=>{
  assert.deepEqual(inspect("domain/a.ts",'import { isCode } from "../shared/input.js"; // fetch("evil")\nconst s=": any"'),[]);
  assert.deepEqual(inspect("ui/src/example.test.tsx",'import fs from "node:fs"; setTimeout(()=>{},0)'),[]);
  assert.deepEqual(inspect("Example.kt","@OptIn(Experimental::class) val subject: Any = 1"),[]);
});
