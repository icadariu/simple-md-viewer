/* Simple MD Viewer popup: edits the saved settings (theme, reading width, highlighting); content.js reads them live from storage.
 * On a GitHub Markdown file page it instead opens the raw file in a new tab, where content.js renders it. */
(function () {
  "use strict";
  function rawUrl(pageUrl) { // github.com/<owner>/<repo>/blob/<ref>/<file>.md -> same path under /raw/, else null
    var u;
    try { u = new URL(pageUrl); } catch (e) { return null; }
    var m = /^(\/[^/]+\/[^/]+)\/blob\/(.+\.(?:md|markdown|mdown|mkd))$/.exec(u.pathname);
    return u.origin === "https://github.com" && m ? u.origin + m[1] + "/raw/" + m[2] : null;
  }
  browser.tabs.query({ active: true, currentWindow: true }).then(function (tabs) {
    var url = tabs[0] && rawUrl(tabs[0].url); // .url is readable through activeTab only
    if (url) return browser.tabs.create({ url: url, index: tabs[0].index + 1 }).then(function () { window.close(); });
  });
  var DEFAULTS = { readingWidth: 46, full: false, theme: "auto", highlight: true }; // keep in sync with content/content.js (popup holds theme, readingWidth, full, highlight)
  var width = document.getElementById("width");
  var full = document.getElementById("full");
  var theme = document.getElementById("theme");
  var hl = document.getElementById("hl");
  browser.storage.local.get(DEFAULTS).then(function (s) {
    width.value = s.readingWidth;
    full.checked = !!s.full;
    theme.value = s.theme;
    hl.checked = s.highlight !== false;
  });
  width.addEventListener("input", function () {
    var s = { readingWidth: Number(width.value) };
    if (full.checked) { full.checked = false; s.full = false; } // dragging means "this width", not full
    browser.storage.local.set(s);
  });
  full.addEventListener("change", function () {
    browser.storage.local.set({ full: full.checked });
  });
  hl.addEventListener("change", function () {
    browser.storage.local.set({ highlight: hl.checked });
  });
  theme.addEventListener("change", function () {
    browser.storage.local.set({ theme: theme.value });
  });
})();
