// Runs the packaged extension in a real headless Firefox: test/check.js only has a fake DOM.
// Talks to Firefox's built-in remote control (Marionette), no dependencies. Needs firefox, make and zip.
// Set FIREFOX to use another binary.
"use strict";
const assert = require("assert"), fs = require("fs"), http = require("http"), net = require("net"), path = require("path");
const { spawn, spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UUID = "5f0c6a52-7d5f-4a39-9b1e-0d6c8f2b7a11"; // fixes the address of the popup page

function connect(port) { // Marionette frames: "<length>:<json>", commands are [0, id, name, params]
  const s = net.connect(port, "127.0.0.1"), waiting = [];
  let buf = Buffer.alloc(0), id = 0;
  const fail = (e) => { while (waiting.length) waiting.shift().reject(e); };
  s.on("error", fail);
  s.on("close", () => fail(new Error("Firefox closed the connection")));
  s.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (let c; (c = buf.indexOf(":")) !== -1;) {
      const end = c + 1 + Number(buf.subarray(0, c));
      if (buf.length < end) return;
      const msg = JSON.parse(buf.subarray(c + 1, end));
      buf = buf.subarray(end);
      const w = waiting.shift();
      if (!w) continue;
      if (Array.isArray(msg) && msg[2]) w.reject(new Error(w.name + ": " + msg[2].message));
      else w.resolve(Array.isArray(msg) ? msg[3] : msg);
    }
  });
  const next = (name) => new Promise((resolve, reject) => waiting.push({ name, resolve, reject }));
  return { hello: next("hello"), close: () => s.destroy(), send(name, params) {
    const d = JSON.stringify([0, ++id, name, params || {}]), r = next(name);
    s.write(Buffer.byteLength(d) + ":" + d);
    return r;
  } };
}

async function main(tmp, cleanup) {
  const pack = spawnSync("make", ["--no-print-directory", "_package", "VERSION=0.0.1", "DIST=" + tmp], { cwd: root, encoding: "utf8" });
  assert.strictEqual(pack.status, 0, pack.stderr);

  const hits = []; // requests made to the host that the documents link to
  const server = http.createServer((req, res) => { hits.push(req.url); res.end("ok"); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  cleanup.push(() => server.close());
  const host = "http://127.0.0.1:" + server.address().port;

  const file = (name, text) => { fs.writeFileSync(path.join(tmp, name), text); return "file://" + path.join(tmp, name); };
  const fixture = fs.readFileSync(path.join(__dirname, "test.md"), "utf8");
  const docs = {
    fixture: file("test.md", fixture),
    hostile: file("hostile.md", `# x\n\n![a](${host}/md.png) ![b][r] <img src="${host}/html.png">\n\n<img src="${host}/block.png">\n\n[link](${host}/link) ${host}/bare\n\n[r]: ${host}/ref.png\n`),
    txt: file("plain.txt", "# not markdown\n"),
  };

  const profile = path.join(tmp, "profile");
  fs.mkdirSync(profile);
  const prefs = {
    "marionette.port": 0, // any free port, Firefox writes it to MarionetteActivePort
    "extensions.webextensions.fileSchemeAccess.requireOptIn": false, // the "Access local files" switch of about:addons
    "extensions.webextensions.uuids": JSON.stringify({ "simple-md-viewer@icadariu.github.io": UUID }),
    "browser.shell.checkDefaultBrowser": false,
    "datareporting.policy.dataSubmissionEnabled": false,
  };
  fs.writeFileSync(path.join(profile, "user.js"), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});\n`).join(""));
  const firefox = spawn(process.env.FIREFOX || "firefox", ["--headless", "--no-remote", "--marionette", "--profile", profile, "--window-size=1100,900"],
    { stdio: "ignore", env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } }); // for the popup page in step 4
  const gone = new Promise((r) => { firefox.on("exit", r); firefox.on("error", r); });
  cleanup.push(async () => { firefox.kill(); await Promise.race([gone, sleep(5000)]); });

  const portFile = path.join(profile, "MarionetteActivePort");
  for (let k = 0; k < 300 && !(fs.existsSync(portFile) && fs.readFileSync(portFile, "utf8")); k++) await sleep(100);
  const m = connect(Number(fs.readFileSync(portFile, "utf8")));
  cleanup.push(() => m.close());
  await m.hello;
  const session = await m.send("WebDriver:NewSession", { capabilities: {} });
  await m.send("Addon:Install", { addon: fs.readFileSync(path.join(tmp, "simple-md-viewer-0.0.1.xpi")).toString("base64"), temporary: true });

  const js = async (script) => (await m.send("WebDriver:ExecuteScript", { script, args: [] })).value;
  const until = async (what, script) => {
    for (let k = 0; k < 100; k++) { if (await js("return " + script).catch(() => false)) return; await sleep(100); } // a page may be loading
    assert.fail("timed out: " + what);
  };
  const open = (url) => m.send("WebDriver:Navigate", { url });
  const RENDERED = "document.body.classList.contains('mdreader-rendered')";

  // 1. The fixture renders: layout, highlighting, no image element, every contents link has its heading.
  await open(docs.fixture);
  await until("test.md renders", RENDERED);
  const page = await js(`
    const css = (q) => getComputedStyle(document.querySelector(q)), links = [...document.querySelectorAll(".mdreader-toc a")];
    return { headings: document.querySelectorAll("article > :is(h1,h2,h3,h4,h5,h6)").length, links: links.length,
      broken: links.filter((a) => document.querySelector(a.getAttribute("href"))?.textContent !== a.textContent).length,
      images: document.images.length, scripts: document.querySelectorAll("article script").length,
      toc: css(".mdreader-toc").position, article: css("article").fontFamily, pre: css("article pre").fontFamily,
      colors: new Set([...document.querySelectorAll("article pre span")].map((s) => getComputedStyle(s).color)).size,
      boxes: document.querySelectorAll("article input:disabled").length, tables: document.querySelectorAll("article table").length };`);
  assert(page.headings > 10 && page.links === page.headings, JSON.stringify(page));
  assert.deepStrictEqual([page.broken, page.images, page.scripts], [0, 0, 0], JSON.stringify(page));
  assert(page.toc === "fixed" && page.article !== page.pre, "the stylesheet applies: " + JSON.stringify(page));
  assert(page.colors > 2 && page.boxes > 0 && page.tables > 0, JSON.stringify(page));

  // 2. The button shows the original text and goes back.
  const click = "document.querySelector('.mdreader-toggle').click(); return ";
  assert.strictEqual(await js(click + "document.querySelector('body > pre').textContent"), fixture);
  assert.strictEqual(await js(click + RENDERED), true);

  // 3. Opening a document contacts nobody, whatever it links to.
  await open(docs.hostile);
  await until("hostile.md renders", RENDERED);
  assert.strictEqual(await js("return document.querySelectorAll('article a').length"), 4); // an address inside HTML shown as text is a link too
  await sleep(500);
  assert.deepStrictEqual(hits, []);
  await open(host + "/control");
  assert(hits.includes("/control"), "the server sees a request when there is one");

  // 4. A setting saved in the popup page reaches a document.
  await m.send("Marionette:SetContext", { value: "chrome" }); // remote control may not open extension pages from a tab
  await js(`gBrowser.selectedBrowser.loadURI(Services.io.newURI("moz-extension://${UUID}/popup/popup.html"),
    { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });`);
  await m.send("Marionette:SetContext", { value: "content" });
  await until("the popup loads its settings", "document.getElementById('width')?.value === '46'");
  await js("const t = document.getElementById('theme'); t.value = 'dark'; t.dispatchEvent(new Event('change'));");
  await open(docs.fixture);
  await until("the dark theme applies", "document.documentElement.dataset.mdReaderTheme === 'dark' && getComputedStyle(document.documentElement).colorScheme === 'dark'");

  // 5. Other text files stay as Firefox shows them.
  await open(docs.txt);
  await sleep(500);
  assert.strictEqual(await js("return document.body.children.length === 1 && !document.documentElement.dataset.mdReader"), true);

  console.log("[OK] extension works in Firefox " + session.capabilities.browserVersion);
}

(async () => {
  // Inside the repo, not in /tmp: Firefox from a snap has a private /tmp.
  const tmp = fs.mkdtempSync(path.join(root, "firefox-tmp-")), cleanup = [];
  const late = setTimeout(() => { console.error("[ERROR] no result after 90 s"); process.exitCode = 1; finish(); }, 90000);
  let done;
  const finish = () => done || (done = (async () => {
    clearTimeout(late);
    for (const f of cleanup.reverse()) await f();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  })());
  try { await main(tmp, cleanup); } catch (e) { console.error(e); process.exitCode = 1; }
  await finish();
})();
