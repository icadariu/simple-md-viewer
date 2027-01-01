/* Simple MD Viewer parser (plain script, no modules). SECURITY INVARIANTS — trust boundary:
 * 1. DOM built ONLY with createElement/createTextNode/createDocumentFragment/appendChild.
 *    NEVER innerHTML/outerHTML/insertAdjacentHTML/document.write/createContextualFragment/
 *    DOMParser/eval — markup in the source is inert text (textContent/createTextNode).
 *    Closed HTML comments outside code are left out; an unclosed one stays visible text.
 * 2. Zero network: no fetch/XHR/WebSocket; <img> is NEVER created — images become an
 *    inert "[image: alt]" span, so viewing a file triggers no requests.
 * 3. hrefs pass a strict allowlist (only ./-style relative, http(s), mailto, #fragment);
 *    javascript:, data:, vbscript:, file:, absolute / or \ paths (resolve to file://UNC),
 *    Windows drive-letter paths ("c|/x" resolves to file:///c:/x),
 *    protocol-relative // and unknown schemes → plain text.
 * 4. Anchors always get rel="noopener noreferrer nofollow"; target="_blank" for absolute
 *    http(s) only.
 * 5. DoS-bound inline scanning: linear code-span runs table, fixed character windows for
 *    link/emphasis matching — no regex retry that can freeze the tab on adversarial input.
 *    A step budget per parse caps the windowed scans, and MAX_ELEMENTS caps the elements
 *    created; exceeding either throws and content.js keeps the raw view.
 * 6. Code highlighting builds spans with textContent only; the tokenizer (highlight.js) is
 *    linear and spans are capped per document (HL_MAX_SPANS) - over the cap a block stays
 *    plain text.
 * 7. Reference links use the same safeUrl/makeAnchor path as inline links. Definitions live
 *    in a prototype-less object, are capped (MAX_REFS), and each use is charged its URL length.
 *    Footnotes are stored the same way (MAX_NOTES); their ids are counters, never the label,
 *    and each note is rendered once, so notes that refer to each other cannot multiply.
 * 8. Task list checkboxes are always disabled and have no listeners.
 * 9. The label of an alert ("> [!NOTE]") only selects a fixed class and title from ALERTS.
 */
var MDParser = (function () {
  "use strict";
  // Invariant 5 covers these too: every line regex must fail without backtracking over a
  // long run. Hence the lookaheads that pin the fence run, the optional info group, and
  // the s flag (a "." that stops at U+2028 sends the item spaces into a retry loop).
  var ITEM_RE = /^( *)([-*+]|\d{1,9}[.)])( +)(.*)$/s,
      FENCE_RE = /^( {0,3})(`{3,}(?!`)(?=[^`]*$)|~{3,}(?!~))[ \t]*(?:(\S+).*)?$/s, // group 3: language, rest ignored
      ATX_RE = /^( {0,3})(#{1,6})(?:[ \t]+(.*))?$/s,
      HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/,
      // [label]: url "title" on one line. "[^" is a footnote, not a reference.
      DEF_RE = /^ {0,3}\[(?!\^)((?:[^\[\]\\]|\\.){1,999})\]:[ \t]*(<[^<>\s]*>|[^<\s]\S*)(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/,
      TASK_RE = /^\[([ xX])\][ \t]+(?=\S)/,
      ALERT_RE = /^ {0,3}\[!([a-z]{1,9})\][ \t]*$/i,
      QUOTE_RE = /^ {0,3}>/, ABS_RE = /^https?:\/\//i,
      ESC_RE = /^\\([\\`*_{}\[\]()#+\-.!~|<>%$])/,
      AUTOLINK_RE = /^(https?:\/\/[^\s<]+|www\.[^\s<]+)/i,
      AUTOLINK_ANGLE_RE = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i,
      NOTE_RE = /^ {0,3}\[\^([^\s\[\]]{1,200})\]:[ \t]*(.*)$/s,
      NOTE_REF_RE = /^\[\^([^\s\[\]]{1,200})\]/,
      COMMENT_RE = /^ {0,3}<!--/,
      LEAD_TAB_RE = /^[^\S\t]*\t/, // a tab somewhere in the indentation
      TRAIL_PUNCT = "),.;:!?'\"`]";
  // Invariant 5: hard bounds on inline scanning (chars) so pathological repetition
  // (20k backticks / brackets / stars) stays linear instead of quadratic.
  var LINK_SPAN = 1000, LINK_WIN = 2100, SPAN_MAX = 2000;
  // Windows above are per opener, so 1 MB of unmatched openers still costs ~1e9 steps.
  // ponytail: flat budget per input char; real documents use far less (see test/check.js).
  var STEPS_PER_CHAR = 32, steps = 0;
  function budget(text) { steps = 32 * 1024 + STEPS_PER_CHAR * String(text).length; elements = 0; }
  function spend(n) { if ((steps -= n) < 0) throw new Error("Simple MD Viewer: parse budget exceeded"); }
  // Steps do not bound layout: a 2 MB file of short lines is a million elements, seconds of work for Firefox.
  var MAX_ELEMENTS = 200000, elements = 0;
  // Invariant 6: cap highlight spans per parse; ~1 span per char of a 2 MB file is the same DOM amplification as an oversized table.
  var HL_MAX_SPANS = 20000, hlLeft = 0;
  // Inline text waits in a queue until all blocks are parsed: a definition may follow its use.
  var MAX_REFS = 10000, refs = Object.create(null), refCount = 0, queue = [];
  function later(node, text) { queue.push([node, text]); }
  // Footnotes by label: {li, queue, uses, n}; n is the position in noteList, set by the first reference.
  var MAX_NOTES = 10000, notes = Object.create(null), noteCount = 0, noteList = [];
  function resetNotes() { notes = Object.create(null); noteCount = 0; noteList = []; }
  function noteId(note, use) { return "mdreader-fnref" + note.n + (use ? "-" + use : ""); }
  function noteRef(note) { // the superscript number
    if (!note.uses) { note.n = noteList.length; noteList.push(note); }
    var sup = el("sup"), a = makeAnchor("#mdreader-fn" + note.n, txt(String(note.n + 1)));
    sup.className = a.className = "md-fn"; // content.js leaves these out of slugs and the contents
    a.id = noteId(note, note.uses++);
    sup.appendChild(a); return sup;
  }
  function noteSection(out) { // the list grows while notes that refer to other notes are rendered
    if (!noteList.length) return;
    var section = el("section"), ol = el("ol");
    section.className = "md-footnotes"; section.setAttribute("aria-label", "Footnotes");
    for (var k = 0; k < noteList.length; k++) {
      noteList[k].li.id = "mdreader-fn" + k;
      inlineQueue(noteList[k].queue); ol.appendChild(noteList[k].li);
    }
    noteList.forEach(function (note) { // all uses are known now
      var last = note.li.children[note.li.children.length - 1], host = last && last.tagName === "P" ? last : note.li;
      for (var u = 0; u < note.uses; u++) {
        var back = makeAnchor("#" + noteId(note, u), txt("\u2191" + (u ? u + 1 : "")));
        back.className = "md-fn"; back.setAttribute("aria-label", "Back to reference " + (note.n + 1) + (u ? "-" + (u + 1) : ""));
        host.appendChild(txt(" ")); host.appendChild(back);
      }
    });
    section.appendChild(ol); out.appendChild(section);
  }
  function inlineQueue(q) { for (var k = 0; k < q.length; k++) inlineInto(q[k][0], q[k][1]); }
  // A link text holds no second link: inLink > 0 makes autolinks plain text, and anchors
  // (a running count) tells the "[" branch that a [..](..) inside its text became a link.
  var anchors = 0, inLink = 0;
  function refKey(label) { // Unicode case fold; only dotless i (U+0131) needs to skip the upper-casing
    return label.trim().replace(/\s+/g, " ").replace(/[^\u0131]+/g, function (x) { return x.toLowerCase().toUpperCase(); });
  }
  function define(line) { // true when the line is a definition (and is dropped from the output)
    var m = DEF_RE.exec(line), key = m && refKey(m[1]);
    if (!key) return false;
    if (key in refs) return true; // the first definition wins
    if (m[2].length > LINK_SPAN || refCount >= MAX_REFS) return false; // stays visible as text
    refs[key] = m[2].replace(/^<(.*)>$/, "$1"); refCount++;
    return true;
  }
  function el(tag) {
    elements += /^h\d$/.test(tag) ? 2 : 1; // content.js adds a contents link for a heading
    if (elements > MAX_ELEMENTS) throw new Error("Simple MD Viewer: too many elements");
    return document.createElement(tag);
  }
  function txt(s) { return document.createTextNode(s); }
  function codeBlock(text, info) {
    var pre = el("pre"), code = el("code");
    if (info) code.className = "language-" + info;
    var t = typeof MDHighlight !== "undefined" && info ? MDHighlight.tokens(text, info, hlLeft) : null, n = 0;
    for (var k = 0; t && k < t.length; k++) if (t[k][0] !== "") n++;
    if (!t || n > hlLeft) code.textContent = text; // verbatim, inert
    else {
      spend(t.length); hlLeft -= n;
      for (k = 0; k < t.length; k++) {
        if (t[k][0] === "") { code.appendChild(txt(t[k][1])); continue; }
        var s = el("span"); s.className = "md-tok-" + t[k][0]; s.textContent = t[k][1];
        code.appendChild(s);
      }
    }
    pre.appendChild(code); return pre;
  }
  function cleanUrl(u) { return String(u).replace(/[\s\u0000-\u001F]/g, ""); }
  function safeUrl(raw) { // URL policy: invariant 3
    var u = cleanUrl(raw);
    if (!u) return false;
    if (u.charAt(0) === "#") return true;
    // "/abs" and "/\evil.com" resolve to file:/// or \\evil.com (UNC/SMB) on Windows.
    if (u.charAt(0) === "/" || u.charAt(0) === "\\") return false;
    if (/^[A-Za-z]\|/.test(u)) return false; // "c|/x" resolves to file:///c:/x (any drive)
    var m = /^([A-Za-z][A-Za-z0-9+.\-]*):/.exec(u);
    if (m) return /^(https?|mailto)$/i.test(m[1]); // also blocks protocol-relative //x
    return u.indexOf("\\") === -1; // schemeless relative must not contain "\" (UNC share)
  }
  function makeAnchor(rawUrl, frag) {
    var url = cleanUrl(rawUrl), a = el("a");
    a.setAttribute("href", url);
    a.setAttribute("rel", "noopener noreferrer nofollow");
    if (ABS_RE.test(url)) a.setAttribute("target", "_blank");
    a.appendChild(frag); anchors++; return a;
  }
  function urlName(url) { return cleanUrl(url).split(/[?#]/)[0].split("/").pop() || "image"; }
  function firstGE(arr, v) { // binary search: first value >= v in sorted arr, else -1
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid] < v) lo = mid + 1; else hi = mid;
    }
    return lo < arr.length ? arr[lo] : -1;
  }
  function findClose(s, delim, from) {
    var d = delim.charAt(0), k = from, end = Math.min(s.length, from + SPAN_MAX), win = s.slice(0, end);
    while (k < end) {
      var c = s.charAt(k);
      if (c === "\\") { k += 2; continue; }
      if (c === "`") {
        var run = (/^`+/.exec(win.slice(k)) || ["`"])[0], e = win.indexOf(run, k + run.length);
        if (e !== -1) { k = e + run.length; continue; }
        spend(end - k); // the missed lookup scanned to the window end
      }
      if (s.startsWith(delim, k)) {
        if (delim.length === 1 && s.charAt(k + 1) === d) { k += 2; continue; }
        if (delim.length === 2 && s.charAt(k + 2) === d) { k += 3; continue; }
        if (k > from && /\s/.test(s.charAt(k - 1))) { k++; continue; }
        spend(k - from);
        return k;
      }
      k++;
    }
    spend(k - from);
    return -1;
  }
  // s starts with "[" — returns {text, url, len} or null. Inline link first, then reference.
  // Scans at most LINK_SPAN chars from the "[" (invariant 5): a farther-away "]" is
  // treated as literal text, which caps the per-"[" retry cost to a constant.
  function parseLinkTarget(s) {
    var k = 1, depth = 0;
    while (k < s.length && k - 1 <= LINK_SPAN) {
      var c = s.charAt(k);
      if (c === "\\") { k += 2; continue; }
      if (c === "[") depth++;
      else if (c === "]") { if (depth === 0) break; depth--; }
      k++;
    }
    spend(k);
    if (k >= s.length || s.charAt(k) !== "]") return null;
    if (s.charAt(k + 1) !== "(") return parseRef(s, k);
    var text = s.slice(1, k), p = k + 2, pd = 0;
    while (p < s.length && p - k <= LINK_SPAN) {
      var c2 = s.charAt(p);
      if (c2 === "\\") { p += 2; continue; }
      if (c2 === "(") pd++;
      else if (c2 === ")") { if (pd === 0) break; pd--; }
      p++;
    }
    spend(p - k);
    if (p >= s.length || s.charAt(p) !== ")") return parseRef(s, k);
    var url = s.slice(k + 2, p).trim();
    if (/^<.*>$/.test(url)) url = url.slice(1, -1);
    var sp = url.search(/\s/);
    if (sp !== -1) url = url.slice(0, sp); // drop optional title
    return { text: text, url: url, len: p + 1 };
  }
  function parseRef(s, k) { // [text][label], [label][] or [label]; s.charAt(k) is the "]" of the first pair
    var text = s.slice(1, k), label = text, len = k + 1;
    if (s.charAt(k + 1) === "[") {
      var e = k + 2;
      while (e < s.length && e - k <= LINK_SPAN && s.charAt(e) !== "]" && s.charAt(e) !== "[") e += s.charAt(e) === "\\" ? 2 : 1;
      spend(e - k);
      if (s.charAt(e) === "]") { label = s.slice(k + 2, e).trim() ? s.slice(k + 2, e) : text; len = e + 1; }
    }
    var url = refs[refKey(label)];
    if (url === undefined) return null;
    spend(url.length); // a short reference to a long URL must not multiply the output
    return { text: text, url: url, len: len };
  }
  // Returns true when s ends inside a comment that a later line closes (closesLater).
  function inlineLine(parent, s, closesLater) {
    var lastClose = -2, buf = "", i = 0, starts = null, bounds = null, bi = 0;
    function flush() { if (buf) { parent.appendChild(txt(buf)); buf = ""; } }
    while (i < s.length) {
      var c = s.charAt(i), m, r;
      if (c === "\\") {
        m = ESC_RE.exec(s.slice(i, i + 2));
        if (m) { buf += m[1]; i += 2; continue; }
        buf += c; i++; continue;
      }
      if (c === "`") { // code span: takes priority, no inline parsing inside.
        // Linear scanner (invariant 5): one pass builds backtick-run bounds + starts per
        // length; a run of k ticks opened at i closes at the NEXT run of exactly k ticks.
        if (!starts) {
          starts = {}; bounds = [];
          var q = 0;
          while (q < s.length) {
            if (s.charAt(q) !== "`") { q++; continue; }
            var z = q;
            while (s.charAt(z) === "`") z++;
            bounds.push([q, z]);
            (starts[z - q] || (starts[z - q] = [])).push(q);
            q = z;
          }
        }
        while (bi < bounds.length && bounds[bi][1] <= i) bi++;
        var openEnd = 0, open = 0, cs = -1;
        if (bi < bounds.length && bounds[bi][0] <= i) {
          openEnd = bounds[bi][1]; open = openEnd - i;
          cs = firstGE(starts[open] || [], openEnd);
        }
        if (cs !== -1) {
          flush();
          var t = s.slice(openEnd, cs);
          if (/^ .* $/.test(t) && /[^\s]/.test(t)) t = t.slice(1, -1);
          var code = el("code"); code.textContent = t; parent.appendChild(code);
          i = cs + open; continue;
        }
        buf += c; i++; continue;
      }
      if (c === "!" && s.charAt(i + 1) === "[") { // invariant 2: never create <img>
        r = parseLinkTarget(s.slice(i + 1, i + 1 + LINK_WIN));
        if (r) {
          flush();
          var span = el("span");
          span.className = "md-img";
          span.textContent = "[image: " + (r.text || urlName(r.url)) + "]";
          parent.appendChild(span); i += 1 + r.len; continue;
        }
        buf += c; i++; continue;
      }
      if (c === "[") {
        r = parseLinkTarget(s.slice(i, i + LINK_WIN));
        if (r) {
          flush();
          if (safeUrl(r.url)) { // unsafe scheme: link text only, no anchor
            var frag = document.createDocumentFragment(), before = anchors;
            inLink++; inlineInto(frag, r.text); inLink--;
            if (anchors !== before) { // the inner link wins, this "[" and its "](url)" are literal
              parent.appendChild(txt("[")); parent.appendChild(frag);
              i += 1 + r.text.length; continue;
            }
            parent.appendChild(makeAnchor(r.url, frag));
          } else inlineInto(parent, r.text);
          i += r.len; continue;
        }
        m = s.charAt(i + 1) === "^" && NOTE_REF_RE.exec(s.slice(i, i + 204)); // stops at the next "[": linear
        var note = m && notes[refKey(m[1])];
        if (note) { flush(); parent.appendChild(noteRef(note)); i += m[0].length; continue; }
        buf += c; i++; continue;
      }
      if (c === "<") {
        if (s.startsWith("<!--", i)) { // "<!-->" and "<!--->" are whole comments
          if (lastClose === -2) lastClose = s.lastIndexOf("-->"); // once per line: many openers stay linear
          if (lastClose >= i + 2) { i = s.indexOf("-->", i + 2) + 3; continue; }
          if (closesLater) { flush(); return true; }
        }
        m = AUTOLINK_ANGLE_RE.exec(s.slice(i, i + 256)); // windowed: bounded scan
        if (m && safeUrl(m[1])) {
          flush();
          var f2 = document.createDocumentFragment();
          f2.appendChild(txt(m[1]));
          parent.appendChild(inLink ? f2 : makeAnchor(m[1], f2)); i += m[0].length; continue;
        }
        buf += c; i++; continue;
      }
      if (!inLink && (c === "h" || c === "H" || c === "w" || c === "W") &&
          !/[A-Za-z0-9/:._-]/.test(i > 0 ? s.charAt(i - 1) : "")) { // bare autolink
        m = AUTOLINK_RE.exec(s.slice(i, i + LINK_WIN));
        var cut = m ? m[0] : "", ce = cut.length;
        while (ce && TRAIL_PUNCT.indexOf(cut.charAt(ce - 1)) !== -1) ce--;
        cut = cut.slice(0, ce);
        if (cut) {
          flush();
          var f3 = document.createDocumentFragment();
          f3.appendChild(txt(cut));
          parent.appendChild(makeAnchor(/^www\./i.test(cut) ? "https://" + cut : cut, f3));
          i += cut.length; continue;
        }
        buf += c; i++; continue;
      }
      if (c === "~" && s.charAt(i + 1) === "~") {
        var sc = findClose(s, "~~", i + 2);
        if (sc > i + 2) {
          flush();
          var del = el("del");
          inlineInto(del, s.slice(i + 2, sc));
          parent.appendChild(del); i = sc + 2; continue;
        }
        buf += c; i++; continue;
      }
      if (c === "*" || (c === "_" && !(i > 0 && /[A-Za-z0-9]/.test(s.charAt(i - 1))))) {
        var n = 0;
        while (n < 4 && s.charAt(i + n) === c) n++; // count capped (invariant 5)
        var dn = Math.min(n, 3), delim = c.repeat(dn);
        var open = i + dn, close = findClose(s, delim, open);
        if (close > open) {
          flush();
          var strong = null, wrap;
          if (dn === 3) { strong = el("strong"); wrap = el("em"); strong.appendChild(wrap); }
          else if (dn === 2) { strong = el("strong"); wrap = strong; }
          else wrap = el("em");
          inlineInto(wrap, s.slice(open, close));
          parent.appendChild(strong || wrap); i = close + dn; continue;
        }
      }
      buf += c; i++;
    }
    flush();
    return false;
  }
  function inlineInto(parent, text) {
    var lines = String(text).split("\n"), lastClose = lines.length - 1, open = false;
    while (lastClose >= 0 && lines[lastClose].indexOf("-->") === -1) lastClose--;
    for (var k = 0; k < lines.length; k++) {
      var line = lines[k], br = false; // two trailing spaces or trailing \ => <br>
      if (open) { // inside a comment; line lastClose ends it at the latest
        var ce = line.indexOf("-->");
        if (ce === -1) continue;
        line = line.slice(ce + 3); open = false;
      }
      if (line.endsWith("  ")) {
        br = true;
        var le = line.length;
        while (line.charAt(le - 1) === " ") le--;
        line = line.slice(0, le);
      }
      else if (/(^|[^\\])\\$/.test(line)) { br = true; line = line.slice(0, -1); }
      if (inlineLine(parent, line, k < lastClose)) { open = true; br = false; }
      if (k < lines.length - 1) parent.appendChild(br ? el("br") : txt(" "));
    }
  }
  function tokenizeInline(text) {
    budget(text); refs = Object.create(null); resetNotes(); inLink = 0;
    var frag = document.createDocumentFragment();
    inlineInto(frag, text); return frag;
  }
  // Indentation is counted in columns: a tab moves to the next multiple of 4. col is the column
  // the line starts at, which is not 0 inside a list item or a quote.
  function indentOf(line, col) { // -1 for a blank line
    var n = line.search(/\S/), w = col;
    if (line.indexOf("\t") === -1) return n;
    for (var k = 0; k < n; k++) w += line.charAt(k) === "\t" ? 4 - w % 4 : 1;
    return n === -1 ? -1 : w - col;
  }
  function dedent(line, n, col) { // drop up to n columns of indentation; a tab cut in half leaves spaces
    var w = col, k = 0, ind = line.search(/\S/);
    if (line.indexOf("\t") === -1) return line.slice(Math.min(n, ind === -1 ? line.length : ind));
    while (w < col + n && /\s/.test(line.charAt(k))) w += line.charAt(k++) === "\t" ? 4 - w % 4 : 1;
    return " ".repeat(Math.max(0, w - col - n)) + line.slice(k);
  }
  function untab(line, col) { // tabs in the indentation become spaces, the rest stays as it is
    return line.indexOf("\t") !== -1 && LEAD_TAB_RE.test(line) && line.trim() ? " ".repeat(indentOf(line, col)) + line.slice(line.search(/\S/)) : line;
  }
  function itemOf(line, col) { // ITEM_RE match with the tabs around the marker as spaces, so lengths are columns
    if (line.indexOf("\t") === -1) return ITEM_RE.exec(line);
    line = untab(line, col);
    var m = /^ *(?:[-*+]|\d{1,9}[.)])(?= *\t)/.exec(line);
    return ITEM_RE.exec(m ? m[0] + untab(line.slice(m[0].length), col + m[0].length) : line);
  }
  function isBlockStart(line, col) {
    line = untab(line, col);
    return line.trim() === "" || FENCE_RE.test(line) || ATX_RE.test(line) ||
      HR_RE.test(line) || QUOTE_RE.test(line) || COMMENT_RE.test(line) || NOTE_RE.test(line) || (indentOf(line, col) < 4 && itemOf(line, col) !== null);
  }
  function splitRow(line) { // pipe-table row -> trimmed cells, honoring \|
    var s = line.trim();
    if (s.charAt(0) === "|") s = s.slice(1);
    if (s.charAt(s.length - 1) === "|" && s.charAt(s.length - 2) !== "\\") s = s.slice(0, -1);
    var cells = [], b = "";
    for (var k = 0; k < s.length; k++) {
      if (s.charAt(k) === "\\" && s.charAt(k + 1) === "|") { b += "\\|"; k++; continue; }
      if (s.charAt(k) === "|") { cells.push(b); b = ""; continue; }
      b += s.charAt(k);
    }
    cells.push(b);
    return cells.map(function (x) { return x.trim(); });
  }
  function isTableSep(line) {
    if (!line || line.indexOf("-") === -1 || line.indexOf("|") === -1) return false;
    var cells = splitRow(line);
    return cells.length > 0 && cells.every(function (c) { return /^:?-{1,}:?$/.test(c); });
  }
  function alignOf(cell) {
    var l = cell.charAt(0) === ":", r = cell.charAt(cell.length - 1) === ":";
    return l && r ? "center" : l ? "left" : r ? "right" : "";
  }
  function blockTable(lines, i, out, col) {
    var aligns = splitRow(lines[i + 1]).map(alignOf);
    var table = el("table"), thead = el("thead"), htr = el("tr");
    splitRow(lines[i]).forEach(function (cell, k) {
      var th = el("th");
      if (aligns[k]) th.className = "md-al-" + aligns[k];
      later(th, cell); htr.appendChild(th);
    });
    thead.appendChild(htr); table.appendChild(thead);
    var body = el("tbody"), j = i + 2;
    while (j < lines.length && lines[j].trim() !== "" && lines[j].indexOf("|") !== -1 && !isBlockStart(lines[j], col)) {
      // A row emits aligns.length cells whatever its length; cap cells at ~1 per input char.
      spend(STEPS_PER_CHAR * aligns.length);
      var cells = splitRow(lines[j]), tr = el("tr");
      for (var k2 = 0; k2 < aligns.length; k2++) {
        var td = el("td");
        if (aligns[k2]) td.className = "md-al-" + aligns[k2];
        later(td, cells[k2] || ""); tr.appendChild(td);
      }
      body.appendChild(tr); j++;
    }
    if (body.children.length) table.appendChild(body);
    out.appendChild(table); return j;
  }
  function blockNote(lines, i, col) { // [^label]: text, lazy lines, then anything indented by 4; returns the next line, or i if over the cap
    var m = NOTE_RE.exec(lines[i]), key = refKey(m[1]), body = [m[2]], j = i + 1;
    if (!(key in notes) && noteCount >= MAX_NOTES) return i;
    while (j < lines.length) {
      var k = j;
      while (k < lines.length && lines[k].trim() === "") k++;
      if (k < lines.length && indentOf(lines[k], col) >= 4) {
        for (; j < k; j++) body.push("");
        body.push(dedent(lines[j++], 4, col)); continue;
      }
      if (k > j || k === lines.length || body[body.length - 1].trim() === "" || isBlockStart(lines[j], col)) break;
      body.push(lines[j++]);
    }
    var outer = queue, li = el("li"); // its own queue: a note nobody refers to must not count as a reference
    queue = [];
    if (!(key in notes)) { noteCount++; notes[key] = { li: li, queue: queue, uses: 0, n: 0 }; } // the first definition wins
    parseBlocks(body, li, col + 4);
    queue = outer; return j;
  }
  function blockList(lines, i, out, col) {
    var first = itemOf(lines[i], col);
    var listIndent = first[1].length, ordered = /\d/.test(first[2]);
    var list = el(ordered ? "ol" : "ul"), j = i;
    while (j < lines.length) {
      var m = itemOf(lines[j], col);
      if (!m || m[1].length !== listIndent || /\d/.test(m[2]) !== ordered) break;
      var prefixLen = m[0].length - m[4].length, itemLines = [m[4]];
      j++;
      while (j < lines.length) { // item continuation: indented, blank, lazy
        var l = lines[j], blank = l.trim() === "", ind = indentOf(l, col);
        if (ind >= prefixLen) { itemLines.push(dedent(l, prefixLen, col)); j++; continue; }
        if (blank) {
          var k = j;
          while (k < lines.length && lines[k].trim() === "") k++;
          if (k < lines.length && indentOf(lines[k], col) >= prefixLen) {
            for (; j < k; j++) itemLines.push("");
            continue;
          }
          break;
        }
        var sm = itemOf(l, col);
        if (sm) {
          if (sm[1].length > listIndent) { itemLines.push(sm[0].slice(listIndent)); j++; continue; }
          break;
        }
        if (isBlockStart(l, col)) break;
        itemLines.push(l.trim()); j++; // lazy continuation
      }
      var li = el("li");
      var needsBlocks = itemLines.some(function (x) { return x.trim() === ""; }) ||
        itemLines.slice(1).some(function (x) { return x.trim() !== ""; });
      var q = queue.length, host = li; // queue[q] will be the text of the item's first paragraph
      if (needsBlocks) { parseBlocks(itemLines, li, col + prefixLen); host = li.firstElementChild; }
      else later(li, itemLines[0]);
      var task = host && /^(LI|P)$/.test(host.tagName) && TASK_RE.exec(queue[q][1]);
      if (task) {
        var box = el("input");
        box.setAttribute("type", "checkbox"); box.setAttribute("disabled", "");
        if (task[1] !== " ") box.setAttribute("checked", "");
        host.appendChild(box);
        queue[q][1] = queue[q][1].replace(TASK_RE, "");
        li.className = "md-task";
      }
      list.appendChild(li);
    }
    var start = parseInt(first[2], 10); // digits only (ITEM_RE, at most 9); NaN for a bullet
    if (ordered && start !== 1) list.setAttribute("start", String(start));
    out.appendChild(list); return j;
  }
  var ALERTS = { NOTE: "Note", TIP: "Tip", IMPORTANT: "Important", WARNING: "Warning", CAUTION: "Caution" };
  function alertOf(inner) { // label of the alert a quote's lines make, else ""; the label line alone is no alert
    var m = ALERT_RE.exec(inner[0] || ""), label = m ? m[1].toUpperCase() : "";
    return Object.prototype.hasOwnProperty.call(ALERTS, label) && inner.slice(1).some(function (x) { return x.trim() !== ""; }) ? label : "";
  }
  function parseBlocks(lines, out, col) {
    var i = 0, cost = lines.length;
    for (var c = 0; c < lines.length; c++) cost += lines[c].length;
    spend(cost); // nested lists/quotes re-copy their lines once per level
    var lastClose = lines.length - 1; // no comment opened after this line can end
    while (lastClose >= 0 && lines[lastClose].indexOf("-->") === -1) lastClose--;
    while (i < lines.length) {
      if (lines[i].trim() === "") { i++; continue; }
      var ind = indentOf(lines[i], col), m;
      if (ind < 4) lines[i] = untab(lines[i], col); // not code: no tab to keep
      var line = lines[i];
      if (FENCE_RE.test(line)) {
        m = FENCE_RE.exec(line);
        var ch = m[2].charAt(0), buf = [], j = i + 1;
        var closeRe = new RegExp("^ {0,3}\\" + ch + "{" + m[2].length + ",}[ \\t]*$");
        while (j < lines.length && !closeRe.test(untab(lines[j], col))) { buf.push(dedent(lines[j], m[1].length, col)); j++; }
        if (j < lines.length) j++;
        out.appendChild(codeBlock(buf.join("\n"), m[3])); i = j; continue;
      }
      if (i <= lastClose && COMMENT_RE.test(line)) { // drop it, then parse what follows "-->"
        var e = i, at = line.indexOf("-->", line.indexOf("<!--") + 2);
        while (at === -1 && ++e <= lastClose) at = lines[e].indexOf("-->");
        if (at !== -1) { lines[e] = lines[e].slice(at + 3).trim(); i = e; continue; }
        lastClose = -1; // only its own line was left, and that "-->" is used up
      }
      if (HR_RE.test(line)) { out.appendChild(el("hr")); i++; continue; }
      if (ATX_RE.test(line)) {
        m = ATX_RE.exec(line);
        var h = el("h" + m[2].length);
        later(h, (m[3] || "").trim().replace(/\s#+$/, "").trim());
        out.appendChild(h); i++; continue;
      }
      if (QUOTE_RE.test(line)) { // recursive: strip one ">" level, re-parse
        var inner = [], qcol = col + line.indexOf(">") + 1;
        while (i < lines.length) {
          var q = untab(lines[i], col), at2 = q.indexOf(">") + 1;
          if (QUOTE_RE.test(q)) { inner.push(dedent(q.slice(at2), 1, col + at2)); i++; continue; }
          if (q.trim() !== "" && inner.length && !isBlockStart(q, col)) { inner.push(q); i++; continue; }
          break;
        }
        var skip = 0;
        while (skip < inner.length && inner[skip].trim() === "") skip++;
        inner = inner.slice(skip); // an alert label may follow blank lines
        var bq = el("blockquote"), label = col === 0 ? alertOf(inner) : ""; // col > 0: inside a list or quote, where GitHub has no alerts
        if (label) {
          bq.className = "md-alert md-alert-" + label.toLowerCase();
          var title = el("p");
          title.className = "md-alert-title"; title.textContent = ALERTS[label];
          bq.appendChild(title); inner.shift();
        }
        parseBlocks(inner, bq, qcol + 1); out.appendChild(bq); continue;
      }
      if (line.indexOf("|") !== -1 && i + 1 < lines.length && isTableSep(lines[i + 1])) { i = blockTable(lines, i, out, col); continue; }
      if (ind >= 4) { // indented code, verbatim
        var buf2 = [];
        while (i < lines.length && (lines[i].trim() === "" || indentOf(lines[i], col) >= 4)) {
          buf2.push(lines[i].trim() === "" ? "" : dedent(lines[i], 4, col)); i++;
        }
        while (buf2.length && buf2[buf2.length - 1] === "") buf2.pop();
        out.appendChild(codeBlock(buf2.join("\n"), "")); continue;
      }
      if (itemOf(line, col)) { i = blockList(lines, i, out, col); continue; }
      if (define(line)) { i++; continue; }
      if (NOTE_RE.test(line)) { var next = blockNote(lines, i, col); if (next !== i) { i = next; continue; } }
      if (i + 1 < lines.length && /^ {0,3}=+ *$/.test(untab(lines[i + 1], col))) { // setext h1
        var h1 = el("h1"); later(h1, line.trim()); out.appendChild(h1); i += 2; continue;
      }
      if (i + 1 < lines.length && /^ {0,3}-+ *$/.test(untab(lines[i + 1], col))) { // setext h2
        var h2 = el("h2"); later(h2, line.trim()); out.appendChild(h2); i += 2; continue;
      }
      var para = [line.replace(/^[ \t]+/, "")]; i++;
      while (i < lines.length && !isBlockStart(lines[i], col)) { para.push(lines[i].replace(/^[ \t]+/, "")); i++; }
      var p = el("p");
      later(p, para.join("\n")); out.appendChild(p);
    }
  }
  function parse(text) {
    budget(text);
    hlLeft = HL_MAX_SPANS; refs = Object.create(null); refCount = 0; queue = []; resetNotes(); inLink = 0;
    var frag = document.createDocumentFragment();
    parseBlocks(String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n"), frag, 0);
    inlineQueue(queue); queue = [];
    noteSection(frag);
    return frag;
  }
  return { parse: parse, tokenizeInline: tokenizeInline, isSafeUrl: safeUrl };
})();
