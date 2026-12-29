/* Simple MD Viewer syntax highlighter (plain script, no modules). Tokenizes fenced code for a few
 * SRE languages; parser.js turns the tokens into DOM. INVARIANTS:
 * 1. No DOM here: tokens() returns [cls, str] pairs only (cls "" = plain).
 *    tokens(text, lang, max): null once spans (non-plain pairs) exceed max (default Infinity).
 * 2. Lossless: the strs concatenate exactly to the input text.
 * 3. Linear: one forward pass, every step advances at least one char, no backtracking
 *    regex; lookaheads (yaml key, json/hcl key) rescan each char at most once more.
 * shortcut: heredocs, Python triple quotes and YAML block scalars are tokenized line by line;
 * upgrade to per-language state machines if they render badly in real docs.
 */
var MDHighlight = (function () {
  "use strict";
  function set(words) {
    var o = Object.create(null);
    words.split(" ").forEach(function (w) { o[w] = true; });
    return o;
  }
  // hash: 1 = "#" comment anywhere, 2 = only at line start or after space/tab.
  var LANGS = {
    bash: { hash: 2, sq: true, sqRaw: true, dollar: true,
      kw: set("if then else elif fi for while until do done case esac function in return export local") },
    yaml: { hash: 2, sq: true, yamlKey: true, kw: set("true false null") },
    hcl: { hash: 1, slash: true, hclKey: true,
      kw: set("resource data variable output module provider locals terraform true false null for in if") },
    json: { jsonKey: true, kw: set("true false null") },
    go: { slash: true, sq: true, bt: true,
      kw: set("break case chan const continue default defer else fallthrough for func go goto if import " +
        "interface map package range return select struct switch type var nil true false") },
    python: { hash: 1, sq: true,
      kw: set("False None True and as assert async await break class continue def del elif else except " +
        "finally for from global if import in is lambda nonlocal not or pass raise return try while with yield") },
    dockerfile: { hash: 2, docker: true, kw: Object.create(null),
      ins: set("FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD " +
        "STOPSIGNAL HEALTHCHECK SHELL") },
  };
  var ALIAS = Object.create(null);
  [["bash", "bash sh shell zsh console"], ["yaml", "yaml yml"], ["hcl", "hcl terraform tf"],
    ["json", "json"], ["go", "go golang"], ["python", "python py"], ["dockerfile", "dockerfile docker"]]
    .forEach(function (a) { a[1].split(" ").forEach(function (k) { ALIAS[k] = LANGS[a[0]]; }); });
  var SPECIAL_VARS = "0123456789@#?*$!-";
  function isIdStart(c) { return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95; }
  function isId(c) { return isIdStart(c) || (c >= 48 && c <= 57); }
  function isDigit(c) { return c >= 48 && c <= 57; }
  function blank(c) { return c === 32 || c === 9; }
  function tokens(text, lang, max) {
    var L = lang ? ALIAS[String(lang).toLowerCase()] : null;
    if (!L) return null;
    if (max === undefined) max = Infinity;
    var spans = 0, s = String(text), n = s.length, out = [], from = 0, i = 0, first = true, j, k, d;
    function emit(cls, a, b) { // pending plain [from, a) is merged into one pair
      if (from < a) out.push(["", s.slice(from, a)]);
      out.push([cls, s.slice(a, b)]); from = b; spans++;
    }
    function skipBlank(k) { while (k < n && blank(s.charCodeAt(k))) k++; return k; }
    function yamlKey(i) { // returns the index after "key:" or i when the line has no key
      var k = i;
      while (k < n && s.charCodeAt(k) === 32) k++;
      while (k + 1 < n && s.charCodeAt(k) === 45 && s.charCodeAt(k + 1) === 32) k += 2;
      if (k >= n) return i;
      var c = s.charCodeAt(k);
      if (c === 32 || c === 35 || c === 34 || c === 39 || c === 10) return i;
      var e = k;
      while (e < n && (c = s.charCodeAt(e)) !== 58 && c !== 35 && c !== 10) e++;
      if (e >= n || c !== 58) return i;
      if (e + 1 < n && !blank(s.charCodeAt(e + 1)) && s.charCodeAt(e + 1) !== 10) return i;
      var t = e;
      while (t > k && blank(s.charCodeAt(t - 1))) t--;
      if (t === k) return i; // ":" or "\t:" at line start: empty key
      emit("key", k, t);
      return e + 1;
    }
    while (i < n && spans <= max) { // early bail: never allocate pairs the caller would drop
      var c = s.charCodeAt(i), p = i > 0 ? s.charCodeAt(i - 1) : 10, lead = first;
      if (c === 10) { first = true; i++; continue; }
      if (!blank(c)) first = false;
      if (L.yamlKey && p === 10 && (j = yamlKey(i)) > i) { i = j; continue; }
      // 1-2. comments
      if (c === 35 && L.hash && (L.hash === 1 || p === 10 || blank(p))) {
        j = s.indexOf("\n", i); if (j < 0) j = n;
        emit("com", i, j); i = j; continue;
      }
      if (c === 47 && L.slash && (d = s.charCodeAt(i + 1)) === 47) {
        j = s.indexOf("\n", i); if (j < 0) j = n;
        emit("com", i, j); i = j; continue;
      }
      if (c === 47 && L.slash && d === 42) {
        j = s.indexOf("*/", i + 2); j = j < 0 ? n : j + 2;
        emit("com", i, j); i = j; continue;
      }
      // 3. strings: end at the matching quote or before "\n"; go backticks span lines
      if (c === 34 || (c === 39 && L.sq) || (c === 96 && L.bt)) {
        var raw = c === 96 || (c === 39 && L.sqRaw);
        j = i + 1;
        while (j < n) {
          d = s.charCodeAt(j);
          if (d === c) { j++; break; }
          if (d === 10 && c !== 96) break;
          j += d === 92 && !raw && j + 1 < n && s.charCodeAt(j + 1) !== 10 ? 2 : 1;
        }
        k = skipBlank(j);
        emit(L.jsonKey && k < n && s.charCodeAt(k) === 58 ? "key" : "str", i, j); i = j; continue;
      }
      // 4. bash variables; a lone "$" stays plain
      if (c === 36 && L.dollar && i + 1 < n) {
        d = s.charCodeAt(i + 1);
        if (d === 123) {
          j = i + 2;
          while (j < n && (d = s.charCodeAt(j)) !== 125 && d !== 10) j++;
          if (j < n && d === 125) j++;
          emit("var", i, j); i = j; continue;
        }
        if (isIdStart(d)) {
          j = i + 2;
          while (j < n && isId(s.charCodeAt(j))) j++;
          emit("var", i, j); i = j; continue;
        }
        if (SPECIAL_VARS.indexOf(s.charAt(i + 1)) !== -1) { emit("var", i, i + 2); i += 2; continue; }
      }
      // 5. numbers
      if (isDigit(c) && !isId(p)) {
        j = i + 1;
        while (j < n && (isId(d = s.charCodeAt(j)) || d === 46)) j++;
        emit("num", i, j); i = j; continue;
      }
      // 6. identifiers: keywords, hcl attribute keys, dockerfile instructions
      if (isIdStart(c)) {
        j = i + 1;
        while (j < n && (isId(d = s.charCodeAt(j)) || (d === 45 && L.hclKey))) j++;
        var w = s.slice(i, j);
        if (L.docker) { if (lead && L.ins[w.toUpperCase()]) emit("kw", i, j); }
        else if (L.kw[w]) emit("kw", i, j);
        else if (L.hclKey) {
          k = skipBlank(j);
          if (k < n && s.charCodeAt(k) === 61 && s.charCodeAt(k + 1) !== 61) emit("key", i, j);
        }
        i = j; continue;
      }
      i++; // 8. plain
    }
    if (spans > max) return null;
    if (from < n) out.push(["", s.slice(from)]);
    return out;
  }
  return { tokens: tokens };
})();
