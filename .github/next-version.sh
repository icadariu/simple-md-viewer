#!/usr/bin/env bash
# Prints the next SemVer tag from the Conventional Commits since the last v*
# tag: breaking (`type!:` or a BREAKING CHANGE footer) -> major, feat -> minor,
# anything else -> patch. Without a tag yet, the first release is v1.0.0.
# Usage: next-version.sh [auto|patch|minor|major]   (default auto)
# Exits 1 with a message when there is nothing to release.
set -euo pipefail

bump=${1:-auto}
case ${bump:-auto} in auto|patch|minor|major) ;; *) echo "bump must be auto, patch, minor or major, got: $bump" >&2; exit 2 ;; esac
last=$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || true)
range=${last:+$last..}HEAD
if [ -z "$(git rev-list "$range")" ]; then
  echo "nothing to release: no commits since ${last:-the first commit}" >&2
  exit 1
fi
if [ -z "$last" ]; then echo v1.0.0; exit 0; fi

if [ "${bump:-auto}" = auto ]; then
  bump='patch'
  # No grep -q on a pipe: it exits early and pipefail turns git's SIGPIPE into a failure.
  if git log --format=%s "$range" | grep -E '^feat(\(.+\))?:' >/dev/null; then bump='minor'; fi
  if git log --format=%s "$range" | grep -E '^[a-z]+(\(.+\))?!:' >/dev/null \
     || git log --format=%B "$range" | grep '^BREAKING CHANGE' >/dev/null; then bump='major'; fi
fi

IFS=. read -r major minor patch <<<"${last#v}"
case $bump in
  major) major=$((major + 1)); minor=0; patch=0 ;;
  minor) minor=$((minor + 1)); patch=0 ;;
  patch) patch=$((patch + 1)) ;;
esac
echo "v$major.$minor.$patch"
