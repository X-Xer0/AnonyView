# AnonyView for Android

A standalone public viewer for Android 11 or newer, targeted at arm64 devices.
The Kotlin app uses the phone's own connection. There is no Instagram login,
no PC dependency and no Railway dependency. Instagram may limit logged-out
results. A cover is not proof that the corresponding media is accessible.

## Build and test

Use JDK 17, Android SDK platform 35 and build tools 35.0.0. Set
`ANDROID_HOME` or use an untracked `local.properties`. The Gradle wrapper
pins the distribution checksum. Dependencies use the version catalog and
tracked verification metadata. Review any new checksums independently before
accepting a dependency change.

```sh
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest
./gradlew :app:lintDebug :app:assemblePersonal :app:assembleRelease
```

The phone runs parsing, queueing, caching and playback locally. The Android
app never uses Railway, GitHub Pages or a desktop service to fetch content.
The **AnonyView Personal** launcher opens the minified local build.
**AnonyView Debug** is the build used by the instrumentation runner.

The [test guide](../docs/android-review.md) describes fixture journeys and
what still needs device verification. The personal and debug builds have their
own application IDs. They can coexist with an original install. Neither
is intended for distribution.

| Variant | Package | Output under app/build/outputs/apk |
|---|---|---|
| debug | com.anonyview.app.debug | debug/app-debug.apk |
| personal | com.anonyview.app.personal | personal/app-personal.apk |
| release | com.anonyview.app | release/app-release-unsigned.apk |

## Release identity

The old 1.0.0 APK used a personal debug key. Its GitHub release was returned
to draft. An existing installation cannot accept a new signing certificate
as an ordinary update. Keep it installed until a migration decision is made.
Removing it erases its local data. The test variants never replace it.

For distribution, append a higher code and version to `versions.txt`, review
the release notices and build from a clean revision. The release APK is
minified and unsigned. Establish a stable protected distribution key outside
the checkout and record its SHA-256 certificate fingerprint privately. Keep
a backed-up copy. Never use the debug key. Sign the unsigned artifact externally
with Android build tools. Run `scripts/release-record.sh /path/to/signed.apk`
from the repository root with `ANONYVIEW_SIGNER_SHA256` set to the approved
fingerprint. Archive the generated record, signed artifact and R8 mapping
privately. Verify the same certificate and a higher version on every update.
Publication remains manual after an install and upgrade test.

## Storage and behavior

The app remembers up to eight profiles until you clear history or turn it
off. The cache has its own clear action. Reopening a post may reuse its
ten-minute detail record. Refresh requests a new check within the same limits.
Expired media and restricted responses may still be unavailable. See the
[cache table](../docs/architecture.md) for freshness and fallback policy.


## Diagnosing older posts

The fixture activity is offline. Run the Compose journeys with
`./gradlew :app:connectedDebugAndroidTest` on a test device. For an explicit
public live diagnostic, install the debug and instrumentation packages, build
the web driver dependencies with `npm run build:server` in the repository root
and run `node scripts/agent/drive.mjs live <public-handle> --android 2`.
The driver selects USB by default or uses `ANDROID_SERIAL`. Only the Android
app contacts Instagram. This opt-in diagnostic is limited to three pages and
reports counts and typed failure stages. It does not use the web API or save
search history. It is excluded from ordinary offline journeys.
