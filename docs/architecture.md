# Architecture

Directories are the boundaries. The checker in `scripts/check-boundaries.mjs` enforces them.

- `shared/` — DTOs and the single input parser (`shared/input.ts`). The only import path between server and UI; `shared/` itself imports nothing outside `shared/`.
- `domain/` — pure logic: username/URL parsing (re-exported from `shared/input.ts`), embedded-payload extraction, normalisation. No I/O, no framework imports.
- `infra/` — all Instagram network access, the paced scheduler, the disk cache, and the CDN media proxy fetch.
- `server/` — Hono routes on loopback. Parses input with `domain/`, reads with `infra/`, maps errors to JSON (no upstream text leaks). Serves the built UI.
- `ui/` — React interface. Talks to the server over `/api` only.

## Fetch tiers

1. Local disk cache (`.cache/`, short TTLs, stale-on-error for transient failures only — never after a login wall). Writes are atomic; synthetic fallback pages are never cached.
2. One logged-out profile page request with navigation headers. The embedded JSON carries the profile, first posts, and highlight covers. The returned username must match the requested one.
3. One logged-out `/reel/<code>/` page request per post/reel for full media (video versions, carousel children, caption, counts). The media object must match the requested code.
4. `api/graphql` doc_id pagination for posts and the reels tab. Best-effort: failures return the first page or a partial page, uncached. A homepage fetch mints short-lived anonymous web tokens (memory only, singleflight, invalidated on 429) for GraphQL and tier 5.
5. Stories and highlight items via the mobile `reels_media` route with anonymous tokens. Highlights usually work logged-out; live stories often return empty and the UI says so honestly.

All Instagram calls are serialized and spaced ≥700 ms apart by `infra/scheduler.ts` (bounded queue, duplicate in-flight work joined, client aborts propagated). Response bodies are size-capped; redirects are followed only within `instagram.com`.

Media streams through `GET /api/media` from allowlisted CDN hosts (`*.cdninstagram.com`, `*.fbcdn.net`, HTTPS, default port, no URL credentials). Every redirect hop is revalidated against the same allowlist. Signed links expire, so the browser never loads them directly. In fixture mode the proxy serves a labelled placeholder SVG instead of touching the CDN.
