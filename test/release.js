// Release tooling check: next version, release notes and the version stamped into the package.
// Runs the real scripts in throwaway git repos. Needs git, make, zip and unzip.
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "simple-md-viewer-release-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

// Ignore the user's git config (signing, hooks) and the flags of an outer make.
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", MAKEFLAGS: "", MAKEOVERRIDES: "",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.org" };
const run = (cwd, cmd, ...args) => spawnSync(cmd, args, { cwd, env, encoding: "utf8" });
const ok = (r) => { assert.strictEqual(r.status, 0, r.stderr || String(r.error)); return r.stdout.trim(); };

let n = 0;
function repo(...steps) { // "tag:v1.0.0" tags, anything else is a commit message
  const dir = path.join(tmp, "repo" + n++);
  fs.mkdirSync(dir);
  ok(run(dir, "git", "init", "-q", "-b", "main"));
  for (const s of steps) {
    if (s.startsWith("tag:")) ok(run(dir, "git", "tag", s.slice(4)));
    else ok(run(dir, "git", "commit", "-q", "--allow-empty", "-m", s));
  }
  return dir;
}

// 1. Next version from the commits since the last tag.
const next = (dir, bump = "auto") => run(dir, "bash", path.join(root, ".github/next-version.sh"), bump);
for (const [steps, bump, want] of [
  [["feat: a"], "auto", "v1.0.0"], // no tag yet: the first release is v1.0.0 whatever the commits or the bump
  [["fix: a"], "auto", "v1.0.0"],
  [["feat!: a"], "major", "v1.0.0"],
  [["feat: a", "tag:v1.1.0", "fix: b"], "auto", "v1.1.1"],
  [["feat: a", "tag:v1.1.0", "docs: b", "feat(popup): c"], "auto", "v1.2.0"],
  [["feat: a", "tag:v1.1.0", "feat(popup)!: c"], "auto", "v2.0.0"],
  [["feat: a", "tag:v1.1.0", "fix: c\n\nBREAKING CHANGE: d"], "auto", "v2.0.0"],
  [["feat: a", "tag:v1.9.9", "feat: b"], "patch", "v1.9.10"],
]) assert.strictEqual(ok(next(repo(...steps), bump)), want, steps.join(" | "));
assert.strictEqual(next(repo("feat: a", "tag:v1.1.0")).status, 1, "nothing to release");
assert.notStrictEqual(next(repo("feat: a"), "huge").status, 0, "unknown bump");

// 2. Release notes: grouped, only since the previous tag, internal types left out.
const notes = (dir, tag) => ok(run(dir, "bash", path.join(root, ".github/release-notes.sh"), tag));
const history = repo("feat: old", "tag:v1.1.0", "fix(parser): b (#2)", "feat: a (#1)", "docs: x", "chore(deps): y", "perf: fast",
  "feat(popup)!: gone", "chore: z\n\nBREAKING CHANGE: also gone", "tag:v2.0.0", "feat: later");
assert.strictEqual(notes(history, "v2.0.0"), [
  "## Breaking changes", "", "- chore: z", "- feat(popup)!: gone", "",
  "## Features", "", "- feat: a (#1)", "",
  "## Bug fixes", "", "- fix(parser): b (#2)", "",
  "## Other", "", "- perf: fast"].join("\n"));
assert.strictEqual(notes(history, "v1.1.0"), "## Features\n\n- feat: old");
assert.strictEqual(notes(repo("docs: only", "tag:v1.0.1"), "v1.0.1"), "No user-facing changes.");

// 3. The package carries the requested version; the committed manifest stays a placeholder.
const manifest = () => fs.readFileSync(path.join(root, "manifest.json"), "utf8");
const before = manifest();
assert.strictEqual(JSON.parse(before).version, "0.0.0", "the version comes from the git tag, do not bump manifest.json");
const pack = (version) => run(root, "make", "--no-print-directory", "_package", "VERSION=" + version, "DIST=" + tmp);
ok(pack("1.2.3"));
const xpi = path.join(tmp, "simple-md-viewer-1.2.3.xpi");
assert.deepStrictEqual(JSON.parse(ok(run(tmp, "unzip", "-p", xpi, "manifest.json"))), { ...JSON.parse(before), version: "1.2.3" });
const files = ok(run(tmp, "unzip", "-Z1", xpi)).split("\n");
for (const f of ["manifest.json", "content/parser.js", "popup/popup.js", "icons/icon-48.png"]) assert(files.includes(f), f);
assert(files.every((f) => /^(manifest\.json$|content\/|icons\/|popup\/)/.test(f)), files.join(" "));
{ // only tracked files are packaged: an editor swap file next to the sources stays out
  const stray = path.join(root, "content", ".stray-test.swp");
  fs.writeFileSync(stray, "x");
  try { ok(pack("1.2.4")); } finally { fs.rmSync(stray); }
  const packed = ok(run(tmp, "unzip", "-Z1", path.join(tmp, "simple-md-viewer-1.2.4.xpi"))).split("\n");
  assert(packed.includes("content/parser.js") && !packed.some((f) => f.includes("stray")), packed.join(" "));
}
assert.strictEqual(manifest(), before);
for (const bad of ["1.2.0-rc.1", "v1.2.0", "1.2", "01.2.3", ""]) assert.notStrictEqual(pack(bad).status, 0, "accepted version " + bad);

// 4. A hostile tag or VERSION never reaches a shell: the tag is not a version (dev build), the VERSION is refused.
{
  const dir = repo("feat: a");
  for (const f of ["Makefile", ".make", "manifest.json", "content", "icons", "popup"]) fs.cpSync(path.join(root, f), path.join(dir, f), { recursive: true });
  ok(run(dir, "git", "add", "-A"));
  ok(run(dir, "git", "commit", "-q", "-m", "chore: sources"));
  ok(run(dir, "git", "tag", "v1';touch${IFS}PWNED-TAG;'"));
  const make = (...args) => run(dir, "make", "--no-print-directory", "_package", "DIST=out", ...args);
  ok(make());
  assert(fs.existsSync(path.join(dir, "out", "simple-md-viewer-0.0.0.xpi")), "a hostile tag gives a dev build");
  assert.notStrictEqual(make("VERSION=1';touch PWNED-VERSION;'").status, 0);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.startsWith("PWNED")), []);
  ok(run(dir, "git", "tag", "-d", "v1';touch${IFS}PWNED-TAG;'"));
  ok(run(dir, "git", "tag", "v3.2.1"));
  ok(make());
  assert(fs.existsSync(path.join(dir, "out", "simple-md-viewer-3.2.1.xpi")), "a release tag on HEAD is the version");
}

console.log("[OK] release checks passed");
