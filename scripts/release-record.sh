#!/usr/bin/env bash
# Validate a manually signed package against the privately approved release identity.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?Set ANDROID_HOME}"
: "${ANONYVIEW_SIGNER_SHA256:?Set expected release certificate fingerprint}"
apk="${1:?Supply a signed release APK}"
tools="$ANDROID_HOME/build-tools/35.0.0"
test -z "$(git status --porcelain)"
revision="$(git rev-parse HEAD)"
certs="$("$tools/apksigner" verify --print-certs "$apk")"
fingerprint="$(printf '%s\n' "$certs" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')"
[[ "$fingerprint" =~ ^[a-f0-9]{64}$ && "$fingerprint" = "$ANONYVIEW_SIGNER_SHA256" ]]
if grep -Eq 'Android Debug|Signer #2' <<< "$certs"; then exit 1; fi
read -r code version < <(tail -1 android/versions.txt)
package="$("$tools/aapt" dump badging "$apk" | head -n 1 || true)"
[[ "$package" = "package: name='com.anonyview.app' versionCode='$code' versionName='$version'"* ]]
out=".agent/private/release-$revision"
mkdir -p "$out"
cp android/app/build/outputs/mapping/release/mapping.txt "$out/"
{
  printf 'revision %s\ncode %s\nversion %s\ncertificate %s\n' "$revision" "$code" "$version" "$fingerprint"
  sha256sum "$apk" "$out/mapping.txt"
} > "$out/record.txt"
unzip -Z1 "$apk" | grep -Ei 'notice|license|AL2\.0|LGPL2\.1' > "$out/notices.txt"
printf 'Private release record in %s\n' "$out"
