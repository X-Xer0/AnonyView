export TZ := UTC
export LC_ALL := C.UTF-8
NPM := npm_config_cache=/tmp/anony-npm-cache npm
PORT ?= 8787

.PHONY: setup dev dev-api dev-ui build start verify verify-full fix drive artifacts clean

setup:
	$(NPM) install
	node node_modules/esbuild/install.js

dev:
	$(MAKE) -j2 dev-api dev-ui

dev-api:
	npm run dev:api

dev-ui:
	npm run dev:ui

build:
	npm run build

start:
	npm start

verify:
	npm run typecheck
	npm run check:boundaries
	npm test
	npm run build
	@echo "VERIFY PASS"

verify-full:
	$(MAKE) verify
	node scripts/agent/drive.mjs smoke
	@echo "VERIFY-FULL PASS"

fix:
	node node_modules/esbuild/install.js
	@echo "FIX: esbuild binary repaired (only safe autofix in this repo)"

drive:
	node scripts/agent/drive.mjs $(ARGS)

artifacts:
	@ls -1 .agent/artifacts 2>/dev/null || echo "no artifacts yet"

clean:
	rm -rf dist-ui dist-server .cache
	@echo "CLEAN done (source untouched)"
