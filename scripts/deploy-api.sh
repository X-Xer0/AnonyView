#!/usr/bin/env bash
# Send only the public API build inputs. Never archive the checkout or a visitor's cache.
set -euo pipefail
cd "$(dirname "$0")/.."
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
mkdir "$stage/scripts"
cp Dockerfile .dockerignore railway.toml package*.json .npmrc tsconfig*.json "$stage/"
cp scripts/build-server.mjs "$stage/scripts/"
for layer in shared domain infra server; do
  mkdir "$stage/$layer"
  find "$layer" -maxdepth 1 -name '*.ts' ! -name '*.test.ts' ! -name '*.spec.ts' -exec cp {} "$stage/$layer/" \;
done
railway up "$stage" --path-as-root --service anonyview --environment production --detach
