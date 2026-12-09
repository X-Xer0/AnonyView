# Architecture

Directories are the boundaries. The checker in `scripts/check-boundaries.mjs` enforces them.

- `shared/` — DTOs shared by server and UI. The only import path between them.
- `domain/` — pure logic: username/URL parsing, embedded-payload extraction, normalisation. No I/O, no framework imports.
- `infra/` — all Instagram network access, the paced scheduler, the disk cache, and the CDN media proxy fetch.
- `server/` — Hono routes. Parses input with `domain/`, reads with `infra/`, maps errors to JSON. Serves the built UI.
- `ui/` — React interface. Talks to the server over `/api` only.

## Fetch tiers

1. Local disk cache (`.cache/`, short TTLs, stale-on-error).
2. One logged-out profile page request with navigation headers. The embedded JSON carries the profile, first posts, and highlight covers.
3. One logged-out post/reel page request for full media (video versions, carousel children, caption, counts).
4. `api/graphql` doc_id pagination for posts and the reels tab. Best-effort: failures return the first page or a partial page.
5. Stories and highlight items return an honest unavailable result. Logged-out sessions cannot fetch them.

Media streams through `GET /api/media` from allowlisted CDN hosts. Signed links expire, so the browser never loads them directly.
