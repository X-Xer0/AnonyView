export TZ := UTC
export LC_ALL := C.UTF-8
# Repo-local npm cache (not shared /tmp): predictable shared tmp dirs are a local tampering surface.
NPM := npm_config_cache=$(CURDIR)/.npm-cache npm
PORT ?= 8787
export PORT

.PHONY: setup dev dev-api dev-ui build start verify verify-full fix drive artifacts clean audit

setup:
	$(NPM) ci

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
	$(NPM) ci
	@echo "FIX: dependencies reinstalled cleanly from lockfile (only safe autofix in this repo)"

drive:
	node scripts/agent/drive.mjs $(ARGS)

artifacts:
	@ls -1 .agent/artifacts 2>/dev/null || echo "no artifacts yet"

audit:
	npm audit --audit-level=high

clean:
	rm -rf dist-ui dist-server .cache .npm-cache
	@echo "CLEAN done (source untouched)"
