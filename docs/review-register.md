# 26 December review follow-up

The 163 entries below refer to the review of 6b6a66b. Ranges include both
ends. The rows identify changes and the evidence available for them.
The native matrix records completed device checks and remaining manual cases. See the
[native matrix](android-review.md), [browser journeys](feature-map.yaml)
and [architecture](architecture.md) for the exact test and deployment scope.

## 1. Protect users and isolate tests

| IDs | Disposition |
|---|---|
| L01–L02 | Retired the launcher, process search, browser control, shutdown and watchdog. No application code adopts a desktop process. |
| L03–L08 | Superseded by Pages and an independent API service. No desktop installer, PID file, stale build stamp or launcher logs remain in use. Driver-only equivalents use strict configuration, a private lock, atomic state and a single owned child. |
| T01–T03 | Verified a stalled or occupied port and a tampered PID with session.test.mjs. Startup deadlines, process start time, exact executable, checkout, mode, port, nonce and health protect reuse and shutdown. A reused fixture survives smoke. |
| T09 | In-process production retrieval tests use an injected transport, temporary store and clock. Private-first, privacy flips, revoked media, stale data and partial responses exercise the real policies. |
| B02 | Withdrew the old APK from public distribution. Test variants have distinct IDs. Release output is unsigned. A permanent key, signing and upgrade tests remain release prerequisites. |

## 2. Independent requests

| IDs | Disposition |
|---|---|
| N01–N02 | Android uses a fair dispatch mutex and typed lazy registrations. Expected exceptions are delivered to the observing caller. The registry has one synchronization policy. |
| N03–N05 | Separate listener and transport lifetimes, pre-abort checks, conditional removal and last-listener cancellation. Scheduler and RateGate tests cover failures and cancellation. |
| N06–N08 | Metadata requests, redirects and bootstrap go through the paced queue individually. Cooldowns and action deadlines bound retries. Timers use elapsed time. |
| N09–N12 | Header and body reads preserve cancellation, HTTP success is explicit and structured failures override partial GraphQL data. See instagram.test.ts, api.test.ts and RepositoryTest. |
| N13–N16 | Versioned operations stop on incompatible shapes. Anonymous request state expires and is discarded on terminal errors. Document headers and display preferences were retained after a reduced request returned no profile data. Queue capacity and pacing floors remain in place. |
| P02–P04 | Feed generations fence old completions. Tab changes reset paging. Observers suspend in a dialog or after failure. Reducer tests exercise explicit continuation and manual retry. |

## 3. Verified data and cache policy

| IDs | Disposition |
|---|---|
| P01, P05–P08 | Only verified pages advance. Unique codes, visited cursors, no-progress limits, rejected counts and explicit end distinguish partial and terminal pages. A native first-page Reels preview is labelled. Web shows a direct failure for an unavailable Reels operation. |
| P09–P10 | The verified owner binds continuation. Profile and each retained page have independent timestamps. An owner or visibility change discards dependent content. |
| P11–P14 | Story hints have three states. A manual check is available on a public profile. Story and highlight responses must match the requested collection. Empty, unsupported, missing, expired and transient outcomes remain distinct. |
| P15–P16 | Tagged is explained without a live request. The last loaded reel offers a grid return. |
| D01–D05 | Identity precedes merging. Unknown or conflicting privacy hides dependent items. IDs use operation-specific decimal strings and unsafe numbers fail validation. |
| D06–D09 | Missing covers and thumbnails keep valid positions. Exact post codes, richer candidates, partial carousels, posters and gaps are represented in contract-v1.json and the normalization tests. |
| D10–D12 | Image candidates use validated dimensions and slot widths. Script, node, depth, batch and carousel limits bound parsing. The web measurement fixture exercises long feeds. The native matrix records process memory. Per-image decode profiling remains pending. |
| D13–D15 | Bounded URL input is split before decoding, with exact supported host and path rules and no tracking parameters in parsed values. |
| D16–D18 | Shared DTO guards validate array, identity and cursor relationships. Typed query parsers reject malformed supplied values. Date and count formatting uses bounded values and locale-aware output. |
| C01–C04 | A transient allowlist controls local stale reuse. Denials invalidate affected entries. Highlight membership and expected owners are checked. A page refresh never renews a profile. |
| C05–C08 | Versioned, owner-bound records use distinct initial and continuation keys. Successful verification removes missing markers. Disk writes use atomic replacement and orphan cleanup. |
| B12–B14 | Injected retrieval collaborators, typed response variants, shared contract cases and per-feed reducers separate transport, storage and display decisions. Kotlin and TypeScript disk schemas are independently versioned. |

## 4. Screens and playback

| IDs | Disposition |
|---|---|
| A01–A07 | Per-destination state, compact route restoration, tab ownership, search, history, direct links and I/O dispatcher changes are detailed in the native matrix. |
| A08–A13 | A selected player owns its lifetime. On-device checks covered manual playback, replay, mute and activity recreation. Motion preference, focus loss, aspect ratio, decoder failures, refresh and inactive posters are implemented. The native matrix lists remaining checks. |
| A14–A17 | Progress follows playback or foreground frames. Position guards, item keys, safe insets and size-aware loading are implemented. Hardware and TalkBack checks remain open. |
| W01–W05 | Pointer-accessible avatar, native dialogs, history-local viewer routes, focus and scroll restoration, backdrop guards and observer suspension are exercised by the browser journeys. |
| W06–W08 | Explicit refresh, age labels, cancellation and stale completion checks. Highlight errors have their own visible layer. |
| W09–W12 | Bounded item controls, visibility, motion preference changes, playback progress, muted startup, buffering, unsupported posters and explicit replay or recovery use the shared Player component. |
| W13–W15 | Center-based reel selection mounts at most five pages and one player. Lazy tiles, stable code sets and a single post result per dialog reduce repeated work. See ui/measure.mjs. |
| U01–U03 | Manual keyboard tabs, selected native semantics, native HTML modal isolation and the full-screen Compose viewer replace simulated controls. Actual assistive technology testing is pending. |
| U04–U09 | Separate accent and fill tokens, local backplates, responsive profile rows, conditional statistics, scrollable landscape details and bounded counters. Screenshots include 320 px and landscape layouts. |

## 5. Delivery and measurement

| IDs | Disposition |
|---|---|
| C09–C10 | Bounded storage, serialized visits, clearing and disable controls. Two browser contexts exercise hosted history isolation, including reload. |
| C11–C14 | Private cache headers, ephemeral hosted handles, restricted anonymous state, HTTPS destination and redirect checks apply to web and native transports. |
| C15–C18 | Transfer budgets, idle deadlines, disconnection, MIME and range checks, exact origins and host checks. Hosted read paths are accepted in the request body only. |
| C19–C20 | Redacted operation diagnostics, queue, parse and timing counters and user-visible storage guidance. Infrastructure still handles network metadata. |
| T04–T05 | Live requires an identified non-fixture service and distinguishes cache, stale and partial. Offline assertions require supported fields and matching schema, status and identity. |
| T06–T08 | Required browser CI checks use local stills, playable clips, separate keyed pages, failure cases, recent history and two isolated hosted contexts. Each run publishes its own evidence. |
| T10–T12 | Reset targets fixture data only. Failure summaries are published in finally. TSX discovery, fake clocks, concurrent readers, order and exact expiry checks are included. |
| T13–T14 | JVM and Compose fixture tests added. Browser bundles record cold and warm timings, bytes, heap, frames and element counts. A 300-tile run must retain all entries under 10,000 elements. The native matrix includes a physical-device baseline. |
| B01, B03–B05 | Separate Android and web gates, Node version matrix, pinned Actions, dependency verification, PR dependency review, advisory check, increasing version codes and private signing record tool. |
| B06–B07 | Removed broad provider warning exclusions and merged notices. Typed Kotlin jobs, initializer view models and a native suppression check replace unchecked casts. Distribution requires review of the final signed package. |
| B08–B11 | Compiler-based TypeScript source checks with positive and negative fixtures, common base config, clean server output, aligned npm cache and trimmed Gradle catalog. |

## 6. Polish and operation

| IDs | Disposition |
|---|---|
| A18–A19 | Expandable native captions, persistent field validation and documented type roles. |
| W16–W18 | Recent visits, keyboard focus, selected destinations and deep links are explicit. Static navigation fallback excludes asset errors and immutable caching requires a fingerprint. |
| U10–U14 | One primary search form, unavailable actions removed or explained, descriptive names, persistent validation, polite status and larger targets. Grid bounds were compared before and after returning from the viewer on a physical device. |
| U15–U16 | Shared web formatting and error copy, Android string resources and plurals, isolated bidirectional text, focus and overflow rules. Full translation and assistive technology reviews remain unverified. |
| B15–B18 | Strict configuration, native and web boundaries, current storage and refresh guidance, and offline transport guards. Live diagnostics remain manual only. |
