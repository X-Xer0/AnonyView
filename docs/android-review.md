# Android review and verification

## Scope and evidence

The Kotlin tests exercise the production scheduler, parser, repository, disk cache and feed reducer with synthetic replies. The first three regression tests failed on the previous scheduler. The local XML report is in `.agent/artifacts/android-review/queue-red.xml`. The shared normalization cases are in [contract-v1.json](../tests/fixtures/contract-v1.json). Each implementation has its own versioned disk format. Unknown versions and malformed nested fields are misses.

The initial strict offline run passed 55 JVM tests. Its local per-suite counts and XML reports are under `.agent/artifacts/android-review/`. The subsequent pagination regression and on-device runs are recorded under `.agent/artifacts/older-posts/`.

For offline verification after dependency setup, run the following from `android/`.

```sh
./gradlew --offline :app:testDebugUnitTest :app:compileDebugAndroidTestKotlin
./gradlew --offline :app:lintDebug :app:assembleRelease :app:assemblePersonal
```

## Realme RMX1971, Android 11, 27 December 2026

The first on-device run passed the three original Compose journeys in 18.6 seconds. These exercised invalid input and private profiles, tab selection and Back after activity recreation, and independent story navigation and playback controls. The test packages use separate application IDs. The installed 1.0.0 package retained the same version and install timestamps.

The extended run passed four journeys in 25.4 seconds. The added test scrolled through eight synthetic pages, recovered from a single 503 with one explicit retry, opened carousel 96 and returned to the same tile. A separate JVM test first reproduced the old pause at page six and then advanced through ten batches of twelve posts. The new limit applies to automatic work while the visible grid stays still. Moving forward permits more requests.

The final offline suite passed 60 JVM tests. The six on-device journeys passed in 35.5 seconds, including keyboard submission, a direct reel link, the recent Reels shortcut, clearing history and cached details, and switching a two-item carousel to landscape and expanding its caption. The tests use synthetic media and isolated storage. They leave the device's system rotation setting alone.

An opt-in live check on the same phone first returned 12 posts followed by a non-JSON HTTP 200 response. With distinct document and JSON request headers it returned 12, 24 and 36 unique posts across three pages, with no rejected nodes. The test used the phone's own connection and the production metadata client. It saved only counts and response classifications. This is one public profile at one point in time.

The first minified fixture run kept all 12 posts after a simulated 503, advanced at the same cursor after explicit retry and reached post 72. A carousel video played to the end, replayed and paused. Back from the carousel, Back from reel 24 and Return to grid restored the previous visible item IDs and bounds exactly. History clearing removed both the recent profile and its shortcut. These are synthetic results. Live service availability varies by network and request.

In the updated Personal build, a fresh offline fixture retained the first 12 posts after the simulated error. One retry and twelve swipes reached the final carousel at post 96. Its second item played to the end. Back restored all 15 visible tiles, including their exact screen coordinates. The installed Personal and Debug APKs matched the local outputs by SHA-256. Screenshots and the grid comparison are stored locally in `.agent/artifacts/older-posts/`.

| Minified 72-post pass | Frames | Frames reported janky | p95 frame | App PSS |
|---|---:|---:|---:|---:|
| First run including launch, retry and video | 740 | 16.89% | 44 ms | 86,396 KiB |
| First repeat | 555 | 4.86% | 15 ms | 81,069 KiB |
| Partly cached repeat | 556 | 7.91% | 21 ms | 80,140 KiB |
| Fully cached repeat | 560 | 19.64% | 24 ms | 79,006 KiB |

The repeated section started from the same recent-profile shortcut and used eight slow swipes after resetting app-specific graphics statistics. The last run had six page cache hits and no new metadata dispatch. Frame timing varied even with identical content. These observations are a baseline for this phone, not a general speed guarantee. Raw evidence is local in `.agent/artifacts/android-20261227/phone/`. Screen-reader output, headset disconnection, split screen and process death across a cache expiry remain separate manual checks.

## Transport and storage decisions

| Review | Decision and evidence |
| --- | --- |
| N01–N05, N15, B07 | `RateGate<T>` registers lazy work under a single monitor. A fair mutex serializes dispatch independently of predecessor results. Each listener detaches in a finally block. The last departure cancels the job and the active OkHttp call. The registry releases only the matching job. See `RateGateTest`. |
| N06–N11, N14 | Each metadata hop, anonymous bootstrap and query is admitted separately. Dispatch starts are at least 700 ms apart on the monotonic clock, with one active call and up to 48 in flight including queued work. One short throttle retry is allowed. Cooldowns over ten seconds return a user-visible wait. A common 45-second action deadline covers queue, headers and body. `RepositoryTest` exercises synthetic timeouts, throttles, redirects, 204s and body read failures. |
| N12–N13, N16 | The version-one query adapter checks errors alongside data and disables an operation with an absent connection key for the process lifetime. Document requests and JSON continuations have different headers and share fixed display preferences. The mobile endpoint sends its client version and app ID. The shared fixtures establish expected shapes. |
| P01–P10, P15–P16, B14 | The feed stores the owner, selected tab, phase, cursor, visited cursors and resource timestamps. Switching tabs cancels and discards the old feed. A failed append preserves the original position. Repeated cursors stop continuation. At most three appends can start without advancing the visible grid. No progress requires a deliberate Load more. Repeated cursors and unknown continuation end automatic loading. Only an initial Reels failure may use the labelled posts preview. Tagged is explained locally. The final loaded reel has a return-to-grid action. |
| P11–P14 | A story hint expires after a day. Verified public profiles allow a manual check when no ring is displayed. Only complete recognized payloads and verified empty collections are cached. The viewer distinguishes unavailable, poster-only, missing and playable media. Temporary failures allow a deliberate retry. |
| D01–D09, B13 | An exact profile name anchors decimal IDs. Distinct user and page IDs need a jointly identified block. A conflicting privacy denial wins. Unknown visibility hides media. Highlights keep coverless IDs. Exact media codes, richer candidates and missing carousel positions are checked in `ContractTest`. |
| D10–D18 | Candidate selection accounts for the display role and dimensions. The parser checks script budgets, depth and visited nodes, limits batches to 100 and carousels to 50, and reports gaps. Input length is limited to 2,048 characters. Raw URL segments are decoded once. Counts reject negative and inexact values, and dates use a bounded timestamp and locale-specific order. App memory was sampled on the phone. Per-image decode dimensions still need separate profiling. |
| C01–C08 | A single transient allowlist controls stale fallback. Denial, removal and owner changes invalidate affected data. Page keys include the owner, tab, operation version and a tagged cursor. A recovered page never updates profile verification time. Disk replacement is atomic. `PolicyTest` and `RepositoryTest` cover corruption, expiry, concurrent readers and failed replacement. |
| C09–C10, C20 | Local metadata expires after a day, with opportunistic sweeps on reads and writes. Cleanup targets 32 MiB and 512 entries. Freshness is five minutes for profiles, two for pages, ten for posts and highlights, and one for stories and verified profile misses. Up to eight profile visits live separately in preferences. History can be disabled or cleared. Cached details have a separate clear action. Coil disk caching is disabled. Idle devices may retain expired files until the next sweep. |
| C12–C17, C19 | Anonymous CSRF state is restricted to the HTTPS service origin and expires in memory. Media3 and Coil share one HTTPS CDN policy and redirect checks. Four simultaneous stream leases are separate from the metadata gate. Connect and idle-read timeouts are 15 and 35 seconds. The response policy checks MIME and content ranges. Typed UI errors contain no raw URLs or transport exceptions. Web-only route and origin policies are documented separately. |
| T09, T12–T14, B12, B18 | The repository takes a transport-backed client, store, history, dispatcher and clock. Test doubles reject unexpected requests. The fixture activity exists only in debug and personal variants. Its synthetic transport serves eight pages, one deliberate second-page failure, private and empty profiles, and bundled still and silent video bytes. See the device baseline above. |

## Native UI decisions

| Review | Implementation | Remaining device check |
| --- | --- | --- |
| A01–A03 | A profile destination owns a ViewModel store. Pop clears it. Media requests and data live in the active composition. Restorable state holds IDs, route, tab, grid index and offset. Restored pages pass through repository validation. | Process death across expiry. |
| A04–A06 | Unavailable actions were removed. Errors appear in place. Search contains recent visits, with a direct Reels shortcut. Both pasted and grid reels enter the same viewer. | Keyboard action, history and both reel entry paths passed. Physical keyboard traversal remains unverified. |
| A07 | One negative-cache lookup runs on the repository I/O dispatcher. Profile visits are recorded after visible success. | Cold-start and negative-hit StrictMode traces. |
| A08–A10 | Reduced motion disables autoplay. Play, pause, replay and sound are separate. Only the selected foreground item owns a player. Updated callbacks leave the existing player intact. Media3 handles audio focus and noisy audio routes. | Manual playback and backgrounding passed. Device lock and headphone disconnection remain unverified. |
| A11–A13 | The viewer distinguishes decoder, denial, network and unavailable outcomes. It offers one eligible metadata refresh. Neighboring carousel pages show stills. Video uses aspect-preserving Fit. | Check decoder count, orientation, buffering, invalid URLs and codec failures. |
| A14–A15 | Video progress uses player position. Timed stills use frame timestamps. Navigation is bounded, readiness is scoped to each position and repeated URLs remain independent. | Pause, buffer, replay and repeated source transitions. |
| A16–A17 | Safe drawing insets protect controls. Coil receives measured sizes with a slot-specific pixel target. | Insets, landscape, cutouts, split screen, decoded bytes and image quality. |
| A18–A19 | Captions expand. Search has a single field error cleared on edits or reset. Default type roles use 28, 20, 16, 14, 12 and 11 sp. | Large fonts, bidirectional text and TalkBack. |
| U01, U03–U09, U11–U15 | Grouped selectable tabs, a full-screen story dialog, high-contrast controls, full-width counts, scrollable details, position counters, 48 dp actions, descriptive tile labels and resource plurals replace unavailable or crowded controls. | Check focus restoration, 320–390 dp widths, RTL and large type with accessibility services enabled. |

## Repeatable fixture walkthrough

The debug and personal variants expose `com.anonyview.app.FixtureActivity`. The regular launcher uses the production provider. Keep offline journeys on the fixture activity. Open `sample`, `private` or `empty`. On the sample grid scroll to the end of page one, confirm the failed page stays put and select **Try again**. Continue to page five, open an image, carousel or reel, and return. The story and **Local video** highlight start with a bundled video followed by a still. Use the same sequence for cold and warm comparisons of memory, dropped frames, decoded dimensions and active decoder count. The fixture-only AVFixture log records response time, bytes and queue depth, named cache outcomes and aggregate heap, frame durations and media bytes on stop. Production does not export these metrics. The initial six-page fixture was expanded to eight pages after the original measurements.
