# Recon — AnonyView — 2026-12-09

## Stack (intended, empty repo)

- Repo: empty except `AGENT_ENV_BOOTSTRAP.md` (839 lines). No git repo, no manifests, no `.agent/` before this run.
- Local runtimes observed: Node v26.13.1, npm 12.2.3, pnpm 12.16.1, Python 3.14.10, GNU Make present, `just` absent, ffmpeg present, yt-dlp 2026.11.23 present, no Chromium/Chrome binary.
- Intended stack (bootstrap §10 TS/JS web playbook, right-sized for internal tool):
  TypeScript strict end to end, Hono server, Vite + React UI, pnpm, Make task runner.
- Baseline: `n/a` (empty repo, bootstrap §3.2). First failure is Phase 1 scaffold work.

## Spike results (logged-out, this machine, 2026-12-09)

| Route | Result | Evidence |
|---|---|---|
| `GET instagram.com/<user>/` plain curl | 200 shell, no profile data (625 KB, `XIGSharedData` raw `{}`) | spike curl |
| Same page + navigation headers (`Sec-Fetch-Dest: document`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Site: none`, `Accept: text/html`, empty-session cookies `ig_pr=1` etc.) | 200, 841 KB, 2 embedded `__bbox.result.data` blocks: `xig_user_by_username` with bio/counts/pic/`lox_highlights_connection` (7 highlights for nasa with id/title/cover) + timeline connection with 12 slim media nodes (`code`, `display_uri`, `media_type`, `product_type`, `carousel_media_count`, caption) | spike curl + parse |
| `GET /p/<code>/` same headers | 200, full media: `video_versions`, `image_versions2`, caption object, like/comment counts, `taken_at` | spike curl + parse |
| `api/v1/users/web_profile_info/` (with and without cookie bootstrap) | 404 login-wall HTML | spike curl |
| `?__a=1&__d=dis` | 201 empty body | spike curl |
| `graph.facebook.com/v27.0/instagram_oembed?url=...` | 200 tokenless (embed HTML only; Meta forbids extracting/persisting) | spike curl |
| `yt-dlp --dump-json` on a reel | `Instagram sent an empty media response` logged-out for the tested code | spike run |
| Instaloader 4.16.1 `Profile.from_username` logged-out | Works for nasa + instagram: userid, followers, posts iterate. Stories/highlights raise `LoginRequiredException`. One profile load took 144 s under its rate controller. | venv spike |

## Design consequence

- Primary tier: own TypeScript page-data fetch (1 request per profile, 1 per post). This matches the maintained-library route minus its download/rate-controller overhead.
- Pagination and reels tab: best-effort `api/graphql` doc_id POST (ids recorded from Instaloader 4.16.1 source). Degrade to first page on failure.
- Stories: `latest_reel_media` timestamp flags presence only. Items need login. Viewer attempts the iPhone-route best-effort, then shows unavailable state.
- Highlight covers come from the profile payload. Highlight items follow the same best-effort rule as stories.
- Media hosts observed in payloads: `scontent.cdninstagram.com`. Proxy allowlist starts there plus `*.fbcdn.net`; final list frozen from spike payloads.

## Risk map

| Area | Paths | Blast radius | Required gate |
|---|---|---|---|
| External side effects (Instagram upstream) | `infra/` | high | rate discipline, cache, offline fixtures, live smoke separate |
| Secrets / credentials | (none stored by design) | high | no login, no cookies persisted; leak grep in verify |
| Input parsing | `domain/username.ts` | medium | unit + property tests |
| Payload normalisation | `domain/normalize.ts` | medium | fixture contract + no-crash property |
| UI / presentation | `ui/` | low | driver flows + screenshots when a browser exists |

## Smell census

Empty repo: 0 suppressions, 0 TODOs, 0 files over 400 lines. Gate 2 creates the enforcement before product code grows.

## Blockers

- No Chromium binary on this machine. Screenshot driver step depends on a Playwright browser install; if that download fails, Gate 3 records `partial` for screenshots only.
- Live Instagram behaviour varies by IP and time. `verify` must stay offline. Live checks run only via the driver `live` verb.
- Stories/highlight items logged-out: expected unavailable. This is a product limit, not a blocker for posts/reels/profiles.
