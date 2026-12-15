# Bootstrap report — AnonyView — 2026-12-09 — status: partial

> Historical record. Counts and live-behaviour claims below are superseded by
> the 2026-12-16 audit pass; see `docs/audit-fixes.md` for current state.

## Stack

TypeScript strict end to end. Hono server (`server/`), Vite + React UI (`ui/`), npm + Make one-command loop. Local only, single user, no Instagram credentials stored.

## Commands

| Target | Command | Result |
|---|---|---|
| setup | `make setup` (fresh copy) | pass, esbuild binary repaired by setup line |
| verify | `make verify` | pass: typecheck, boundaries, 32 tests, UI+server build |
| verify:full | `make verify-full` (driver smoke) | pass in fixture mode; screenshots unavailable (see Gate 3) |
| drive live | `drive live nasa` equivalent curl probes | profile/posts/pagination/post/media 200; reels tab partial fallback |

## Gates

| Gate | Status | Evidence |
|---|---|---|
| 0 Recon | pass | `.agent/recon.md` — stack, spike table (logged-out page-data route works; `/reel/` embeds full media, `/p/` shell does not for this client), risk map, blockers |
| 1 Loop | pass | Fresh copy in `/tmp/anony-fresh`: `make setup && make verify` → `VERIFY PASS`, 32 tests passed |
| 2 Constraints | pass | `.agent/gate2.log` — boundary break, suppression, and `setTimeout` violation each fail with rule message, then pass after removal |
| 3 Verification | partial | Driver smoke PASS (`.agent/artifacts/2026-12-09T19-06-08-166Z/`): profile by username, post fetch, story-unavailable expect. Screenshots missing: `playwright-core` installed but the Chromium headless-shell download stalled and was stopped; rerun `npx playwright-core install chromium-headless-shell` to enable `drive shot`. Live probes: nasa profile 200 (12 posts, 7 highlights), pagination page 2 (12 more), post detail image/carousel/reel 200, media proxy JPEG 200, reels tab returned partial fallback, story returned unavailable by design |
| 4 Prose | pass | `AGENTS.md` 46 lines; ledger in `docs/agent-rules.md` (6 enforced rules, 2 judgment) |
| 5 Outer loop | skipped | Local single-user tool by design. No remote, CI, or automerge. Revisit only if the repo leaves this machine |

## Enforced vs judgment

6 enforced rules (R-01 to R-06 in `docs/agent-rules.md`), 2 judgment rules (J-01, J-02).

## Open risks

1. Logged-out Instagram routes rotate (doc_ids, page-data shape). Mitigation: page-data tier first, graceful partial states, cache. Next check: `drive live nasa` after any upstream breakage report.
2. Stories and highlight items require login. Covers and presence show; items state the reason. No credential workaround by design.
3. Tagged tab uses a legacy query logged-out sessions refuse. UI shows an honest empty state.
4. Screenshots need a one-time browser download on the host machine.

## Next three highest-leverage checks

1. `make drive ARGS="live nasa"` weekly; fix fetcher drift first when it fails.
2. Install the Playwright browser once, then `make verify-full` to capture profile/home screenshots into artifacts.
3. Add a second fixture profile (private account payload) when a real private-page capture is available, to lock the private-state UI in tests.
