.DEFAULT_GOAL := help
.PHONY: help test build lint sign screenshots _package

# A release tag on HEAD is the version. Anything else is a dev build and keeps
# the 0.0.0 placeholder of manifest.json.
# A tag name is untrusted text (it may come from a fetched fork): only an exact vX.Y.Z
# counts, and VERSION reaches the recipes through the environment, never as shell text.
TAG_VERSION := $(patsubst v%,%,$(shell git describe --tags --exact-match --match 'v[0-9]*' 2>/dev/null | grep -xE 'v[0-9]+\.[0-9]+\.[0-9]+'))
VERSION := $(or $(TAG_VERSION),$(shell node -p "require('./manifest.json').version"))
export VERSION
DIST := dist
XPI := $(DIST)/simple-md-viewer-$(VERSION).xpi
WEB_EXT := npx --yes web-ext@10.7.0
# unlisted: signed for your own install, never public. listed: a new version of the public listing.
CHANNEL ?= unlisted
ifneq ($(filter listed unlisted,$(CHANNEL)),$(CHANNEL))
$(error CHANNEL must be listed or unlisted)
endif

help: ## Show this help
	@grep -hE '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  %-12s %s\n", $$1, $$2}'

test: ## Run security/behavior and release tooling checks
	node test/check.js
	node test/release.js

build: test _package ## Package the extension as dist/simple-md-viewer-<version>.xpi (unsigned)
	@unzip -l $(XPI)

# Internal: package without running the tests, which call this target themselves.
# The version goes into the packaged copy of manifest.json, never the source file.
_package:
	@printf '%s\n' "$$VERSION" | grep -Eqx '(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}' || { printf "[ERROR] version must be X.Y.Z, got '%s'\n" "$$VERSION"; exit 1; }
	@mkdir -p $(DIST)
	@rm -f $(XPI)
	@sed 's/"version": "[^"]*"/"version": "$(VERSION)"/' manifest.json > $(DIST)/manifest.json
	@zip -q -X -j $(XPI) $(DIST)/manifest.json
	@git ls-files -z -- content icons popup | xargs -0 zip -q -X $(XPI)

lint: _package ## Run Mozilla's add-on linter on the package (downloads web-ext)
	dir=$$(mktemp -d) && unzip -q $(XPI) -d "$$dir" && $(WEB_EXT) lint --source-dir "$$dir"

sign: build ## Sign a checked-out release tag via addons.mozilla.org: CHANNEL=unlisted (default) or listed (needs WEB_EXT_API_KEY, WEB_EXT_API_SECRET)
	@[ -n "$(TAG_VERSION)" ] && [ "$(VERSION)" = "$(TAG_VERSION)" ] && [ -z "$$(git status --porcelain)" ] || { echo "[ERROR] check out a release tag with a clean tree first: git checkout vX.Y.Z"; exit 1; }
	@[ -n "$$WEB_EXT_API_KEY" ] && [ -n "$$WEB_EXT_API_SECRET" ] || { echo "[ERROR] set WEB_EXT_API_KEY and WEB_EXT_API_SECRET"; exit 1; }
	dir=$$(mktemp -d) && unzip -q $(XPI) -d "$$dir" && $(WEB_EXT) sign --channel=$(CHANNEL) --source-dir "$$dir" --artifacts-dir $(DIST)

screenshots: ## Regenerate docs/raw.png + docs/rendered.png from docs/demo.md (needs firefox)
	./docs/screenshots.sh

include .make/release.mk
