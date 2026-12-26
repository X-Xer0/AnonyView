# AnonyView

Public web and standalone Android viewer for public Instagram profiles. No Instagram login is stored or requested. Private content and login-only actions stay unavailable by design.

## Run

- setup: `make setup`
- dev: `make dev`
- verify: `make verify` (must pass before any commit)
- verify full: `make verify-full`
- drive: `make drive ARGS="smoke"` or `node scripts/agent/drive.mjs smoke`
- start (built): `npm run build && npm start`, then open http://127.0.0.1:8787

## Invariants

1. Domain code stays pure (no I/O, no framework) — enforced by `scripts/check-boundaries.mjs` rule `boundary/domain-isolation`.
2. Server and UI share pure parsers, contracts and validators in `shared/` — enforced by `scripts/check-boundaries.mjs` rule `boundary/renderer-isolation`.
3. All web Instagram network access goes through `infra/`. Metadata is paced by the scheduler, media uses its own bounded pool. Android uses equivalent controls in `data/` — enforced by rule `no-raw-fetch`.
4. No pacing timers outside `infra/scheduler.ts`; request timeouts belong to infra clients (`ui/src/api.ts` excepted) — enforced by rule `no-timers`.
5. No suppressions and no explicit `any` — enforced by rules `no-suppressions` and `no-any`.
6. Input is parsed once into typed values at the boundary — enforced by `domain/username.ts` plus its tests.
7. `verify` runs offline; live Instagram checks use the driver `live` verb only — enforced by test fixtures under `tests/fixtures/`.

## Map

- `shared/` — DTOs shared by server and UI.
- `domain/` — pure parsing and normalisation. Imports `shared/` only.
- `infra/` — Instagram fetching, pagination, disk cache, media proxy fetch.
- `server/` — Hono API routes and static UI serving.
- `ui/` — React interface. Calls `/api` only.
- `scripts/agent/` — runtime driver CLI (up/down/do/expect/shot/smoke/live).
- `docs/feature-map.yaml` — user-visible flows with driver commands.

## Definition of done

- `make verify` green.
- Artifact bundle under `.agent/artifacts/<run-id>/` for flow changes.
- No new suppressions.
- Schema changes update shared types, normaliser, fixtures, and tests together.

## Escalate

- Storing any Instagram credential or session cookie.
- Bypassing private-account restrictions.
- Raising upstream request rates against Instagram.
- Adding a paid service or a second runtime.
