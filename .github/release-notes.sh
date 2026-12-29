#!/usr/bin/env bash
# Prints the release notes of a tag: the Conventional Commit subjects since the
# previous v* tag, grouped. Internal types are left out unless they are breaking.
# Usage: release-notes.sh vX.Y.Z
set -euo pipefail

tag=${1:?usage: release-notes.sh vX.Y.Z}
prev=$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$tag^" 2>/dev/null || true)

breaking='' features='' fixes='' other=''
re_breaking='^[a-z]+(\(.+\))?!:'
re_feat='^feat(\(.+\))?:'
re_fix='^fix(\(.+\))?:'
re_internal='^(docs|test|ci|chore|build|style)(\(.+\))?:'

commits=$(git rev-list "${prev:+$prev..}$tag")
for c in $commits; do
  subject=$(git log -1 --format=%s "$c")
  body=$(git log -1 --format=%b "$c")
  line="- $subject"$'\n'
  if [[ $subject =~ $re_breaking || $'\n'$body == *$'\nBREAKING CHANGE'* ]]; then breaking+=$line
  elif [[ $subject =~ $re_feat ]]; then features+=$line
  elif [[ $subject =~ $re_fix ]]; then fixes+=$line
  elif [[ ! $subject =~ $re_internal ]]; then other+=$line
  fi
done

if [ -z "$breaking$features$fixes$other" ]; then
  echo "No user-facing changes."
  exit 0
fi
section() { if [ -n "$2" ]; then printf '## %s\n\n%s\n' "$1" "$2"; fi; }
section "Breaking changes" "$breaking"
section "Features" "$features"
section "Bug fixes" "$fixes"
section "Other" "$other"
