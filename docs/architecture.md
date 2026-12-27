# AnonyView data flow

## Public deployment

GitHub Pages serves a static React bundle under `/AnonyView/`. Hash routes
keep viewer positions and usernames out of document requests. Browser history
can still include those fragments. The hosted bundle uses one fixed HTTPS API.
The server accepts the configured Pages origin for browser calls. CORS controls
browser access, it does not authenticate users. The API is intentionally public.

A lookup sends the permitted resource path in the body of `POST /api/read`.
The gateway accepts at most 4 KiB and routes only profile, post, story and
highlight requests. It forwards no visitor headers, cookies or credentials.
There is no hosted history endpoint. The browser stores an ordered, validated
list in `anonyview.recent.v1` in localStorage, per origin and browser profile.
Other pages on the same GitHub Pages origin share that storage boundary. No
request is made to synchronize the list. Private browsing and blocked storage
may prevent it from surviving a reload. Web Locks serialize updates where
available. A revision prevents a late completion from undoing a clear.

One process serves all visitors. At most 12 metadata actions are outstanding,
with a shared burst of 18 admissions refilling at one per second. At most
128 public response records or 8 MiB are retained in RAM. Expiry is checked
on access and insertion, with a five-minute ceiling. No disk cache, visitor
identifier, analytics or stale fallback is used in hosted mode. A cache hit and
last-check time can reveal that a public resource was fetched recently. Do
not treat this as an anonymity service. GitHub, Railway and Instagram can
observe their respective network traffic. The free service can sleep or stop
at its shared resource allowance.

Media requests use `GET /api/media?handle=…` with a short-lived random reference
issued for a known response, valid up to five minutes. The host accepts no
arbitrary target URL. Treat references as temporary bearer links. Metadata
still contains CDN links in memory. Cache headers prevent browser HTTP storage.
Media admission has a separate burst of 90, replenished at four per second.
The transfer pool has four active slots, a bounded waiting list, header and
idle deadlines, validated redirects, ranges and content types. Hosted responses
are limited to 32 MiB per transfer. No permanent copy of a media stream is made.

## Lookup policy on both platforms

1. Metadata dispatches, including redirects and anonymous token bootstrap, use
   the shared scheduler on each process or Android app. The minimum spacing
   remains 700 ms. Cancellation detaches one listener, and the last listener
   can cancel transport. Cooldowns apply across operations. A short throttle
   may retry once within the deadline. Login and denial never retry.
2. Only exact HTTPS origins and validated public media hosts are supported.
   Public HTML uses the existing document headers and two display preferences.
   Bootstrap accepts only temporary anonymous request values in memory. No
   Instagram login, session cookie, visitor identity or password is captured.
3. The Android app sends no profile lookups to the web service. Its on-device
   client uses a document request for the first page and a same-origin JSON
   request for subsequent pages. The only fixed cookie values describe display
   preferences. The anonymous anti-forgery token remains in memory. The client
   passes a verified owner and a cursor for each continuation. After three
   automatic appends without visible movement, scrolling forward or choosing
   Load more re-arms paging. A failed or repeated cursor never auto-retries.
4. Media has separate concurrency limits. On Android Coil and Media3 share the
   guarded OkHttp transport. Video and still timers follow visibility. Only
   the selected item owns playback.
5. Access requires an exact identity and confirmed visibility. Unknown and
   private results stop dependent loading. A profile change, removal or denial
   invalidates dependent data. Reopening can reuse a verified cached result.
   An explicit refresh goes through the same rate gate. A post URL without
   verified owner context cannot use a stale post.
6. A successful page commits once. A failed page keeps its cursor for manual
   retry. Unknown continuation, repeated cursors and no progress stop automatic
   loading. A verified end is distinct from partial data. Story results
   distinguish verified empty, unsupported media and a failed request.

| Resource | Freshness in local mode |
|---|---|
| Public profile | 5 minutes |
| Feed page | 2 minutes |
| Owner-bound post or highlight | 10 minutes |
| Story or verified missing profile | 1 minute |

Local transient recovery for verified matching data lasts up to 24 hours,
or 15 minutes for a story whose items have not expired. A stale item carries
its own fetch time. Clearing visits does not erase content caches. The local
web cache has a 64 MiB budget and Android uses 32 MiB with a 512-record cap.
The web history retains eight handles for one day. Android retains eight until
cleared or disabled. No interface provides guaranteed availability.

## Configuration

`PORT` defaults to 8787. `DRIVE_PORT` defaults to 8799. Set only decimal
integers from 1 through 65535 without signs, whitespace or leading zeros.
Vite listens on 127.0.0.1 port 5173. The local API binds only to 127.0.0.1.
Only the hosted container sets `ANONYVIEW_HOSTED=1` and binds to all interfaces.
`ANONYVIEW_DEV=1` permits the precise Vite origin. `ANONYVIEW_FIXTURE=1`
selects local synthetic routes and a separate cache. Hosted mode rejects
fixture or development mode. `ANONYVIEW_NO_LISTEN=1` is for in-process tests.
The driver owns `ANONYVIEW_RUN`. Never put a real secret in any of these settings.
`ANONYVIEW_DEBUG_PAGE=1` enables aggregate parser and timing diagnostics.

## Layout

- `shared/` contains pure parsers, contracts and response validators.
- `domain/` normalizes untrusted shapes without network access.
- `infra/` contains the scheduler, transports and local or ephemeral cache.
- `server/` adapts Hono to ViewerService and the selected gateway.
- `ui/` contains the browser client and components.
- `android/app/src/main/` contains independent Kotlin equivalents.
- `tests/fixtures/contract-v1.json` is shared across the normalization tests.
