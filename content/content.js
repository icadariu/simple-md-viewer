/* Simple MD Viewer content script.
 * SECURITY INVARIANTS:
 *  1. It mutates the page ONLY when the document is exactly Firefox's plain-text
 *     viewer (text/plain or text/markdown, body with a single <pre> child).
 *     Anything else → silent no-op. text/html is refused even with a lone <pre>:
 *     such a page can run its own scripts next to our DOM.
 *  2. All markdown rendering goes through MDParser (see parser.js): DOM built only
 *     with createElement/createTextNode, no innerHTML here either, no URLs fetched.
 *  3. The raw view is the original <pre> node re-attached: byte-identical text,
 *     nothing rewritten, only swapped.
 *  4. Settings come only from the extension's own storage and are applied as
 *     clamped numbers to two CSS custom properties, plus allowlisted theme and
 *     highlight on/off attributes on <html>; nothing else reads them.
 */
(function () {
  "use strict";
  // ponytail: parser is linear (~6us/char); above 2 MB stay raw rather than freeze the tab.
  var MAX_CHARS = 2 * 1024 * 1024;
  var root = document.documentElement, body = document.body;
  if (!root || root.dataset.mdReader === "1") return; // never run twice (e.g. web-ext reload)
  if (!/^text\/(plain|markdown)$/.test(document.contentType)) return;
  // Match patterns also see the query string: "/evil.txt?x=.md" matches "*.md". The path decides.
  if (!/\.(md|markdown|mdown|mkd)$/.test(location.pathname)) return;
  if (!body || body.childElementCount !== 1) return;
  var pre = body.firstElementChild;
  if (!pre || pre.tagName !== "PRE") return; // not the plain-text viewer: do nothing
  var raw = pre.textContent || "";
  if (raw.length > MAX_CHARS) return;
  root.dataset.mdReader = "1";
  // Firefox looks up the host of every <a href> on a non-HTTPS page ahead of a click, so
  // opening a local file would tell each linked domain's name server about it. Off, before any link exists.
  var meta = document.createElement("meta");
  meta.setAttribute("http-equiv", "x-dns-prefetch-control");
  meta.setAttribute("content", "off");
  (document.head || root).appendChild(meta);
  var rendered = false, article = null, toc = null;
  var DEFAULTS = { readingWidth: 46, full: false, tocWidth: 14, theme: "auto", highlight: true }; // keep in sync with popup/popup.js and the var() fallbacks in style.css
  function clamp(v, min, max, def) {
    v = Number(v);
    return isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  }
  var tocWidth = DEFAULTS.tocWidth;
  var splitter = document.createElement("div");
  function setToc(w) {
    tocWidth = w;
    body.style.setProperty("--mdreader-toc-width", w + "rem");
    splitter.setAttribute("aria-valuenow", String(w));
  }
  function apply(s) {
    body.style.setProperty("--mdreader-width", s.full === true ? "none" : clamp(s.readingWidth, 30, 200, 46) + "rem");
    setToc(clamp(s.tocWidth, 8, 40, 14));
    root.dataset.mdReaderTheme = /^(light|dark)$/.test(s.theme) ? s.theme : "auto";
    root.dataset.mdReaderHl = s.highlight === false ? "off" : "on";
  }
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mdreader-toggle";
  btn.addEventListener("click", function () { setView(!rendered); });
  splitter.className = "mdreader-splitter";
  splitter.setAttribute("role", "separator");
  splitter.setAttribute("aria-orientation", "vertical");
  splitter.setAttribute("tabindex", "0");
  splitter.setAttribute("aria-label", "Resize table of contents");
  splitter.setAttribute("aria-valuemin", "8");
  splitter.setAttribute("aria-valuemax", "40");
  var dragging = false;
  function endDrag() { // save on release only; storage.onChanged re-applies the same value
    if (!dragging) return;
    dragging = false;
    browser.storage.local.set({ tocWidth: tocWidth });
  }
  splitter.addEventListener("pointerdown", function (ev) {
    ev.preventDefault();
    splitter.setPointerCapture(ev.pointerId);
    dragging = true;
  });
  splitter.addEventListener("pointermove", function (ev) {
    if (!dragging) return;
    var px = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    setToc(clamp(Math.round(ev.clientX / px * 10) / 10, 8, 40, tocWidth));
  });
  splitter.addEventListener("pointerup", endDrag);
  splitter.addEventListener("pointercancel", endDrag);
  splitter.addEventListener("keydown", function (ev) {
    var step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (!step) return;
    ev.preventDefault();
    setToc(clamp(tocWidth + step, 8, 40, tocWidth));
    browser.storage.local.set({ tocWidth: tocWidth });
  });
  var bar = document.createElement("div");
  bar.className = "mdreader-bar";
  bar.appendChild(btn);
  // "#slug" links: GitHub's slug of a heading, looked up to the id we generated. Ids never
  // contain document text, so a heading cannot shadow a page global (DOM clobbering).
  function slugify(text) {
    return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]|\ufe0f/gu, "").replace(/ /g, "-");
  }
  function textWithout(n, skip) { // the text of n without the elements whose class matches skip
    if (skip.test(n.className || "")) return "";
    if (!n.childNodes || !n.childNodes.length) return n.textContent || n.data || "";
    return Array.prototype.map.call(n.childNodes, function (c) { return textWithout(c, skip); }).join("");
  }
  function addSlug(slugs, slug, id) { // repeated headings get -1, -2, ... like on GitHub
    var s = slug;
    while (s in slugs) s = slug + "-" + ++slugs[slug].n;
    slugs[s] = { id: id, n: 0 };
  }
  function linkHeadings(frag, slugs) {
    Array.prototype.forEach.call(frag.querySelectorAll("a"), function (a) {
      var href = a.getAttribute("href") || "", slug;
      if (href.charAt(0) !== "#" || a.className === "md-fn") return; // a footnote link already has its target
      try { slug = slugify(decodeURIComponent(href.slice(1))); } catch (e) { return; } // malformed %
      if (slug && slug in slugs) a.setAttribute("href", "#" + slugs[slug].id);
    });
  }
  function setView(next) {
    if (next && !article) {
      try {
        article = document.createElement("article");
        article.className = "md-viewer";
        var frag = MDParser.parse(raw);
        var nav = document.createElement("nav"), n = 0, slugs = Object.create(null); // collect before append: it empties frag
        nav.className = "mdreader-toc";
        nav.setAttribute("aria-label", "Table of contents");
        Array.prototype.forEach.call(frag.children, function (h) {
          if (!/^H[1-6]$/.test(h.tagName) || !h.textContent.trim()) return; // bare "#" would be an unlabeled link
          var a = document.createElement("a");
          h.id = "mdreader-h" + n;
          addSlug(slugs, slugify(textWithout(h, /^md-(img|fn)$/)), h.id); // GitHub's slug has neither images nor footnote numbers
          a.setAttribute("href", "#mdreader-h" + n++);
          a.className = "mdreader-toc-l" + h.tagName.charAt(1);
          a.textContent = textWithout(h, /^md-fn$/);
          nav.appendChild(a);
        });
        linkHeadings(frag, slugs);
        article.appendChild(frag);
        if (n) toc = nav;
      } catch (e) { // parser missing or pathological input: keep the raw view
        article = null;
        toc = null;
        next = false;
      }
    }
    if (next && toc) body.replaceChildren(toc, splitter, article, bar);
    else body.replaceChildren(next ? article : pre, bar);
    body.classList.toggle("mdreader-rendered", next);
    btn.textContent = next ? "Raw" : "Rendered";
    rendered = next;
  }
  // render by default, once settings are applied (defaults if storage fails)
  browser.storage.local.get(DEFAULTS).then(apply, function () { apply(DEFAULTS); }).then(function () { setView(true); });
  browser.storage.onChanged.addListener(function (changes, area) {
    if (area === "local") browser.storage.local.get(DEFAULTS).then(apply);
  });
})();
