# AnonyView

A local, single-user viewer for **public** Instagram profiles. No Instagram
login is requested or stored, and private or login-only content stays
unavailable by design. The server binds to `127.0.0.1` only.

## Quickstart

Requires Node ≥ 22 (see `.nvmrc`) and npm ≥ 10.

```bash
make setup                                   # clean install from the lockfile (npm ci)
make dev                                     # API on :8787 + Vite UI on :5173
# open http://127.0.0.1:5173
```

Built mode:

```bash
npm run build && npm start                   # then http://127.0.0.1:8787
```

## Commands

| Command | What it does |
|---|---|
| `make verify` | typecheck + boundary checker + tests + build (must pass before committing) |
| `make verify-full` | `verify` + driver smoke run with artifact bundle |
| `make drive ARGS="smoke"` | runtime driver (fixture server, API flows, screenshots when a browser exists) |
| `make drive ARGS="live nasa"` | one live logged-out profile check against a running non-fixture server |
| `make audit` | dependency audit at high severity and above |
| `make clean` | remove build output, cache, and npm cache (source untouched) |

## How it works

- `shared/` — DTOs and the single input parser shared by server and UI.
- `domain/` — pure parsing/normalisation of Instagram page data (no I/O).
- `infra/` — all Instagram network access, paced by `infra/scheduler.ts`
  (700 ms spacing, serialized, bounded queue), disk cache in `.cache/`,
  CDN media proxy with redirect revalidation.
- `server/` — Hono API on loopback with Host/Origin guards and security headers.
- `ui/` — React interface; talks to `/api` only.

Fetch tiers: disk cache (stale-on-error) → one logged-out profile page →
one logged-out `/reel/` page per post → `api/graphql` doc_id pagination
(best-effort) → mobile `reels_media` for stories/highlights (best-effort;
live stories often need login, highlights usually work logged-out).
Tagged posts are not available logged-out and say so.

## Configuration (environment)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8787` | server port (validated 1–65535) |
| `ANONYVIEW_FIXTURE` | unset | `1` serves deterministic fixture data (used by the driver) |
| `ANONYVIEW_DEBUG_PAGE` | unset | `1` logs page-shape diagnostics to stderr |
| `ANONYVIEW_BASE` | `http://127.0.0.1:8787` | base URL for `drive live` |
| `DRIVE_PORT` | `8799` | driver fixture-server port |
| `CHROMIUM_PATH` | auto | browser executable for screenshots |

Screenshots need a browser: install one once with
`npx playwright-core install chromium-headless-shell`, or set
`CHROMIUM_PATH` (the driver also probes common Linux browser paths).
Smoke API flows pass without a browser; screenshot results are reported
separately in the artifact bundle under `.agent/artifacts/<run-id>/`.

## Fixture vs live mode

`make verify` is fully offline (unit tests + fixtures). Live Instagram
checks are only via `make drive ARGS="live <username>"` against a
non-fixture server. Instagram rotates its logged-out page shapes and
GraphQL doc_ids over time; failures degrade to cached/partial states.

## Privacy & safety notes

- No Instagram credentials or session cookies are stored. Short-lived
  anonymous tokens Instagram issues to logged-out visitors live in server
  memory only (10 minutes) and are never written to disk.
- `.cache/` holds profile/post/story responses including expiring signed
  CDN URLs. It is gitignored and created with `0700`/`0600` permissions —
  treat it as sensitive local data and do not share it.
- The API refuses non-loopback `Host` headers and cross-site requests.
- Media is proxied only from `*.cdninstagram.com` / `*.fbcdn.net` over
  HTTPS on default ports, with every redirect hop revalidated.
- Only public profiles can be viewed. Do not use this to access private
  content; the app deliberately cannot.

## License

Private project. No license is granted; all rights reserved.
