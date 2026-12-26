import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
rmSync(new URL("../dist-server", import.meta.url), { recursive: true, force: true });
const build = spawnSync("tsc", ["-p", "tsconfig.build.json"], { stdio: "inherit" });
process.exitCode = build.status ?? 1;
