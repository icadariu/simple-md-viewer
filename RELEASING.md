# Releasing

A release is a `vX.Y.Z` tag on `main`. Every PR merged since the previous tag
goes into that one release. The `release` workflow tests and packages the
extension and publishes the GitHub release: `simple-md-viewer-X.Y.Z.xpi` (unsigned), a
`checksums.txt`, and a build provenance attestation.

The tag is the only place the version lives. The build stamps it into the
packaged `manifest.json`; the one in the repo stays at `0.0.0`, never bump it.

Versions follow [SemVer](https://semver.org) from the Conventional Commit
subjects since the previous tag: `fix` (and anything else) bumps the patch,
`feat` the minor, a breaking change (`type!:` or a `BREAKING CHANGE` footer)
the major. Pre-releases such as `v1.2.0-rc.1` are refused, because Firefox
accepts only numbers in a version. With no tag yet, the first release is
v1.0.0.

## Release from GitHub (the usual way)

1. Actions -> **release** -> **Run workflow** on `main`, with `dry_run` ticked
   (the default). The run summary shows the next version and every commit that
   goes into it. `bump` overrides the computed bump if needed.
2. Run it again with `dry_run` unticked. It tests and packages `main`, tags it
   with the computed version and publishes the release in the same run.

From a terminal: `gh workflow run release -f dry_run=false` (add `-f bump=minor`
to override), then `gh run watch`.

## Release from a terminal (signed tag)

On an up-to-date `main` with a clean tree:

```sh
make release               # tags the next version, after asking [y/N]
make release BUMP=patch    # force the bump (patch, minor or major), still asks
make release TAG=vX.Y.Z    # or pick the version yourself, no prompt
```

It refuses on another branch, a dirty tree, an out-of-sync `main` or an
existing tag; then it runs the tests, creates a signed annotated tag and pushes
it, which starts the same workflow.

## Install it in release Firefox

Release Firefox only installs signed add-ons, and signing is not part of the
workflow. After the release, upload its `.xpi` on the addons.mozilla.org website:
**On your own** for a copy only you install (see the README), **On this site**
for the public listing. This needs no API key. There is no terminal signing
target: it would run unpinned npm packages with the key in the environment.

addons.mozilla.org accepts each version once, so upload only the file from a
GitHub release, never a local build.

## Changelog

The GitHub release notes are the changelog. They are generated from the
Conventional Commit subjects since the previous tag, grouped into Breaking
changes, Features, Bug fixes and Other; `docs`, `test`, `ci`, `chore`, `build`
and `style` commits are left out. Write commit subjects with that in mind.

## When a release fails

Tags matching `v*` are protected, so a bad tag is never moved or reused. Fix
the problem on `main` and release the next patch version.
