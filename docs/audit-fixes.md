> Historical report from December 2026. For the current contract, see [architecture](architecture.md).

# Audit fixes — 2026-12-16

Four independent audit passes (security, backend logic, UI, tests/docs/hygiene),
~70 findings. Fixes landed in three commits on top of a WIP snapshot:

1. `WIP snapshot before 2026-12-16 audit fixes`
2. `Backend audit fixes: error classification, cache atomicity, proxy/SSRF hardening`
3. `UI audit fixes: routing crashes, races, overlays, media degradation`
4. Tooling/tests/docs commit (checker, driver, Makefile, tests, CI, docs)

## Fixed, by theme

**Failure handling no longer manufactures data.** Synthetic fallback pages are
never cached; stale cache is served only for transient errors (never after a
login wall); body-read failures become `UpstreamError`s; HTTP-200 login shells
are no longer misclassified as 404 + negative-cached; GraphQL `errors`
payloads are classified (rate-limit vs rotated query) instead of being cached
as empty successes; empty story/highlight fetches never overwrite good cache.

**Cache integrity.** Atomic tmp-write + rename (`0600` files in a `0700` dir),
versioned key-bound entries, future-dated entries rejected, best-effort `set`
(a cache failure can no longer fail a successful upstream fetch), opportunistic
sweep past `staleMax`, and `/api/recent` scans only the 64 newest files.

**Network hardening.** Media proxy rejects URL credentials and non-default
ports and revalidates every redirect hop; Instagram fetches follow same-host
redirects only, cap body sizes (25 MB HTML / 10 MB JSON), verify the returned
username/code match the request, singleflight + validate + invalidate anonymous
web tokens, and propagate client aborts through a bounded (48) pacing queue.

**Server boundary.** Loopback `Host`/`Origin`/`Sec-Fetch-Site` guard on `/api`,
security headers (CSP, nosniff, no-store JSON), leak-free fixed error messages
with a global JSON `onError`, `Retry-After` propagation, validated `PORT`,
private-profile highlight stripping, correct `source`/`stale` accounting,
JSON 404 for unknown `/api/*`, separator-safe static containment, and a fixture
media branch so offline screenshots show placeholders, not broken images.

**UI.** No more white-screen on malformed `%` URLs (safe decode + error
boundary + invalid-link state); search uses the single shared parser; tabs live
in the URL; post close no longer depends on bare `history.back()`; pagination
is sequence/abort-guarded and deduped with retry; tab errors keep the profile
header; one dialog stack handles Escape/Tab/focus; media elements degrade to
labelled placeholders; reels/stories time progress from the media itself and
respect reduced-motion without flashing through content.

**Tooling.** Boundary checker rewritten to parse all import forms/subpaths and
ban `eval`, `setInterval`/`setImmediate`, `@ts-nocheck`, and double casts
(verified: 7/7 planted bypass forms now fail; previously 0/13).
Driver: PID cmdline verification before kill, fixture-proof reuse, state
written only after health, validated screenshot names/ports, per-run shot
dirs, `shot` exits nonzero on failure. `make setup` is now `npm ci` with a
repo-local cache; CI runs `make verify` + `npm audit --audit-level=high`.
Dependencies upgraded (`@hono/node-server` 2.x, `vitest` 5.x) — audit is clean.

**Tests.** 37 → 100 tests: cache (atomicity, corruption, future dates,
negatives, recents), scheduler (spacing, dedupe, release-on-throw, queue
bound, abort-while-queued), media-proxy allowlist table + redirect refusal,
fixture-mode server routes incl. Host guard and `PORT` validation, format
guards, and domain edges (malformed encodings, exact-code media search,
username-filtered merging, pk/numeric-string fallbacks, ms→s timestamps).

## Verified

- `make verify` — PASS (typecheck, boundaries, 100/100 tests, build).
- Fresh-copy `make setup && make verify` in a clean directory — PASS
  (this host's npm blocks esbuild's postinstall script; the optional binary
  package still makes the build work, proven in the fresh copy).
- `make verify-full` — PASS; smoke screenshots (profile/home/post) captured
  with fixture placeholders, no broken-image glyphs.
- Live (bounded probes, 2026-12-16): `nasa` profile 200 (12 posts, 7
  highlights, `hasNextPage`), page 2 via GraphQL returns 12 fresh items,
  post detail exact-match (7-item carousel), reels tab returns the partial
  first-page fallback.
- Secret scan over tracked files, full git history, and the final staged
  tree: 0 hits (see commit message of the push for the pattern list).

## Residual / known limitations (not fixed, by design or upstream)

- Tagged tab remains unavailable logged-out (legacy query hash refused);
  the UI says so and the empty result is no longer cached.
- Reels tab GraphQL rotation makes it fall back to first-page reel/video
  items marked `partial` — honest, but not a true reels enumeration.
- Live stories often return empty logged-out; highlight items usually work.
- `mediaCount` reads null on the current nasa payload shape (field absent);
  counts shown are whatever the page data carries.
- RateGate deliberately serializes whole tasks (polite, ≤1 upstream call
  per task duration); queue is bounded and abort-aware, but a slow upstream
  call still head-of-line blocks later distinct requests.
- The token bootstrap is one extra unpaced-by-itself (but serialized)
  homepage fetch per 10-minute window per GraphQL/reels-media slot expiry.
- No browser-side runtime schema validation beyond structural guards in
  `ui/src/api.ts`; a DTO change must still update shared types + normaliser
  + fixture + tests together (AGENTS.md definition of done).
