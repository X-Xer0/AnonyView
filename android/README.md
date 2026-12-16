# AnonyView for Android

Native Android app (Kotlin + Jetpack Compose, Material 3) — a standalone
port of the web project in the repository root. It talks to Instagram
directly (logged-out, like the web app), so no PC or local server is needed.
Minimum Android 11 (API 30); built and sized for the Realme 5 Pro
(Snapdragon 712, 1080×2340).

## Install the APK (on the phone)

1. Download `AnonyView.apk` (repo release asset or build output below).
2. Open it. Android 11 will ask to allow installs from the source you used
   (Files / browser): allow it, then tap **Install**.
3. Open **AnonyView** from the launcher. Search a public username (or paste
   any Instagram profile/post/reel URL) and browse — no login, ever.

The APK is debug-signed for sideloading (personal use). It is arm64-v8a only,
which is the Realme 5 Pro's architecture.

## Build from source

Requires JDK 17+ and the Android SDK (platform 35, build-tools 35).

```bash
cd android
export ANDROID_HOME=$HOME/Android/Sdk
./gradlew :app:assembleDebug     # APK: app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest # JVM unit tests (parser/normaliser/format)
./gradlew :app:assembleRelease   # minified release APK (debug-signed)
```

Versions are pinned in `gradle/libs.versions.toml` to the newest set whose
AARs still pass the compileSdk-35 gate (AGP 8.13.2 / Kotlin 2.3.21 /
Gradle 8.14.9 / Compose BOM 2026.06.01 / Coil 3.4.0 / Media3 1.9.4 /
OkHttp 4.12.0). Do not bump them past the SDK-35-compatible ceilings
documented there without also raising compileSdk.

## Structure (mirrors the web project)

| Web | Android |
|---|---|
| `shared/input.ts` | `domain/InputParser.kt` |
| `shared/types.ts` | `domain/Models.kt` |
| `domain/normalize.ts` | `domain/Normalize.kt` |
| `infra/cache.ts` | `data/FileCache.kt` (DTO JSON, atomic writes) |
| `infra/scheduler.ts` | `data/RateGate.kt` (700 ms serialized pacing, bounded) |
| `infra/instagram.ts` | `data/InstagramClient.kt` (OkHttp, capped bodies, token singleflight) |
| `server/index.ts` semantics | `data/AnonyRepository.kt` (stale/negative/fallback rules) |
| `ui/` | `ui/` Compose screens (Search, Profile, Post, Reels, Story) |

Design follows Material 3 with the web palette (accent `#0064D1`, story
gradient ring), 8 dp spacing, 48 dp touch targets, skeleton/empty/error
states on every surface, max-one-playing-video policy, and Coil decode caps
per slot for low-RAM devices.

## Honest limitations (same as web)

- Public profiles only; private content and login-only actions (follow,
  like, comment, share, save) show a “login actions are disabled” notice.
- Tagged tab is unavailable logged-out; live stories often return empty
  (highlights usually work).
- Instagram rotates logged-out page shapes/doc_ids; failures degrade to
  cached or partial states instead of breaking.
- Media loads directly from Instagram's CDN (signed URLs expire — reopening
  a post refetches it).
