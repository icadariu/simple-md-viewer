"use strict";
// Run: node test/check.js -- exits non-zero on any security/behavior regression.
// ponytail: hand-rolled fake DOM covering only what parser.js/content.js touch; swap for jsdom if it grows.
const assert = require("assert"), fs = require("fs"), path = require("path"), vm = require("vm");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

function el(tag) {
  return {
    tagName: tag.toUpperCase(), childNodes: [], attrs: {}, dataset: {}, listeners: {}, className: "", _t: "",
    style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    classList: { set: new Set(), toggle(c, on) { on ? this.set.add(c) : this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    appendChild(c) { this.childNodes.push(c); return c; },
    replaceChildren(...c) { this.childNodes = c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(t, f) { this.listeners[t] = f; },
    setPointerCapture(id) { this.captured = id; },
    // Like the real DOM: getter concatenates own text + descendants; setter replaces all children.
    get textContent() { return this._t + this.childNodes.map((n) => n.data !== undefined ? n.data : n.textContent).join(""); },
    set textContent(v) { this._t = String(v); this.childNodes = []; },
    get childElementCount() { return this.childNodes.length; },
    get firstElementChild() { return this.childNodes[0]; },
    get children() { return this.childNodes.filter((n) => n.tagName); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    querySelectorAll(tag) { // tag names only
      return this.children.flatMap((n) => [...(n.tagName === tag.toUpperCase() ? [n] : []), ...n.querySelectorAll(tag)]);
    },
  };
}
const text = (n) => n.data !== undefined ? n.data : n.textContent;
function newDoc(raw, contentType = "text/markdown") {
  const pre = el("pre"), body = el("body");
  pre.textContent = raw; body.appendChild(pre);
  const root = el("html");
  globalThis.document = {
    createElement: el, createTextNode: (s) => ({ data: s }), createDocumentFragment: () => el("#frag"),
    documentElement: root, body, contentType, head: el("head"),
  };
  return { pre, body, root };
}

newDoc("");
vm.runInThisContext(read("content/parser.js"));
vm.runInThisContext(read("content/highlight.js"));
const parser = globalThis.MDParser;

// 1. URL allowlist: only #frag, relative, http(s), mailto.
for (const u of ["javascript:alert(1)", "JaVa\tScRiPt:x", " javascript:x", "\u0001javascript:x", "data:text/html,x",
  "vbscript:x", "file:///etc/passwd", "//evil.com", "/\\evil", "/etc/passwd", "a\\b", "c|/Windows/System32", "D|/x", "c|"]) assert.strictEqual(parser.isSafeUrl(u), false, u);
for (const u of ["#x", "./a.md", "a.md", "https://x", "HTTP://x", "mailto:a@b", "./c|/x"]) assert.strictEqual(parser.isSafeUrl(u), true, u);
// 1b. A bare www. autolink gets https:// whatever its case; without it the href is a relative or odd-scheme URL that skipped the allowlist.
for (const [md, href] of [["www.x.io", "https://www.x.io"], ["WWW.X.io", "https://WWW.X.io"], ["Www.b:c", "https://Www.b:c"]])
  assert.strictEqual(parser.parse(md).childNodes[0].childNodes[0].attrs.href, href, md);

// 2. Images become plain-text placeholders (no <img>, no pictographs).
assert.strictEqual(text(parser.parse("![logo](x.png)")), "[image: logo]");
assert.strictEqual(text(parser.parse("![](a/b.png)")), "[image: b.png]");

// 2a. HTML comments are not shown, except in code; an unclosed one stays visible, so it cannot hide the rest.
const shape = (n) => n.data !== undefined ? n.data : n.tagName + "(" + n._t + n.childNodes.map(shape).join("") + ")";
for (const [md, want] of [
  ["<!--ts-->\n- a\n- b\n<!--te-->\n\nc", "UL(LI(a)LI(b))P(c)"],
  ["a\n<!-- x -->\nb", "P(a)P(b)"],
  ["<!-- x\n\n# y\n```\n-->\nb", "P(b)"],
  ["<!-- x --> b", "P(b)"],
  ["<!-- x --><!-- y -->", ""],
  ["a <!-- x --> b", "P(a  b)"],
  ["a <!-- x\ny\nz --> b", "P(a   b)"],
  ["a <!-- x  \ny --> b", "P(a   b)"],
  ["## T <!-- omit in toc -->", "H2(T )"],
  ["- a <!-- x -->\n- <!-- y --> b", "UL(LI(a )LI( b))"],
  ["- a\n  <!-- x -->\n  b", "UL(LI(P(a)P(b)))"],
  ["> <!-- x\n> y -->\n> b", "BLOCKQUOTE(P(b))"],
  ["| a |\n|---|\n| b<!-- x --> |", "TABLE(THEAD(TR(TH(a)))TBODY(TR(TD(b))))"],
  ["a <!--> b <!---> c", "P(a  b  c)"],
  ["```\n<!-- x -->\n```", "PRE(CODE(<!-- x -->))"],
  ["    <!-- x -->", "PRE(CODE(<!-- x -->))"],
  ["`<!-- x -->` \\<!-- y -->", "P(CODE(<!-- x -->) <!-- y -->)"],
  ["<!-- x\n\n# b", "P(<!-- x)H1(b)"],
  ["a <!-- x\nb\n\nc -->", "P(a <!-- x b)P(c -->)"],
  ["<b>a</b> <!DOCTYPE x> -->", "P(<b>a</b> <!DOCTYPE x> -->)"],
]) assert.strictEqual(parser.parse(md).childNodes.map(shape).join(""), want, JSON.stringify(md));

// 2a2. An ordered list keeps its first number; 1 is the default and needs no attribute.
for (const [md, want] of [["3. a\n4. b", "3"], ["1. a\n2. b", undefined], ["01. a", undefined], ["0. a", "0"], ["007) a", "7"],
  ["999999999. a", "999999999"], ["- a", undefined]]) {
  const list = parser.parse(md).childNodes[0];
  assert.strictEqual(list.tagName, md[0] === "-" ? "UL" : "OL", md);
  assert.strictEqual(list.attrs.start, want, md);
}
assert.deepStrictEqual(parser.parse("1. a\n\n```\nx\n```\n\n2. b").childNodes.map((n) => n.tagName + (n.attrs.start || "")), ["OL", "PRE", "OL2"]);

// 2b. Bounded cost: adversarial input either renders or throws (content.js falls back to
// raw) quickly; before the fix these took seconds to hours. Real documents never throw.
// The best of 3 runs counts, so a stall on a busy CI runner does not fail the check; quadratic input is slow every time.
const fast = (name, s) => {
  let best = Infinity;
  for (let k = 0; k < 3 && best >= 1000; k++) {
    const t = Date.now();
    try { parser.parse(s); } catch (e) { /* budget exceeded: raw view */ }
    best = Math.min(best, Date.now() - t);
  }
  assert(best < 1000, name + ": " + best + "ms");
};
fast("list + blank lines", "- a" + "\n".repeat(60000) + "  b");
fast("ATX heading spaces", "# a" + " ".repeat(60000) + "b");
fast("trailing-space regex", "a" + " ".repeat(200000) + "b  ");
fast("url trailing punct", ("http://" + ")".repeat(2000) + "a ").repeat(1000));
fast("tildes", "a" + "~".repeat(1000000));
fast("unclosed comments", "a <!-- ".repeat(100000));
fast("unclosed comment lines", "<!--\n".repeat(50000));
fast("unclosed comments, paragraph lines", "a <!-- b\n".repeat(50000));
fast("comments", "<!-- a -->\n".repeat(50000) + "a <!-- b\n--> c\n".repeat(30000));
fast("brackets", "[".repeat(1000000));
fast("image brackets", "![".repeat(500000));
fast("nested list staircase", Array.from({ length: 2000 }, (_, k) => " ".repeat(k) + "- x").join("\n"));
fast("table amplification", "|" + "a|".repeat(500) + "\n|" + "-|".repeat(500) + "\n" + "|\n".repeat(500));
fast("emphasis over unmatched backticks", "*a ".repeat(500) + "`".repeat(1000) + "a".repeat(100000));
// Regex backtracking is not charged to the step budget: these lines made FENCE_RE and ITEM_RE quadratic.
fast("fence tildes + backtick", "~".repeat(100000) + "`");
fast("fence info after spaces", "```" + " ".repeat(100000) + "x y");
fast("fence long info + backtick", "```" + "x ".repeat(100000) + "`");
fast("fence info spaces + U+2028", "~~~" + " ".repeat(100000) + "\u2028x");
fast("list item + U+2028", "-" + " ".repeat(100000) + "\u2028x");
for (const [md, tag, cls] of [["~~~\na\n~~~", "PRE", ""], ["````  js  \na\n````", "PRE", "language-js"], ["~~~ a~b\nx\n~~~", "PRE", "language-a~b"],
  ["~~~~~\na\n~~~~~", "PRE", ""], ["```a`b", "P"], ["``` a b`", "P"], ["- a\u2028b", "UL"],
  // The first word of the info string is the language, the rest is ignored; only a backtick fence refuses backticks in it.
  ['```yaml title="x"\na\n```', "PRE", "language-yaml"], ["``` js\t{1,3} \na\n```", "PRE", "language-js"], ["~~~ sh `x`\na\n~~~", "PRE", "language-sh"]]) {
  const n = parser.parse(md).childNodes[0];
  assert.strictEqual(n.tagName, tag, JSON.stringify(md));
  if (tag === "PRE") assert.strictEqual(n.childNodes[0].className, cls, JSON.stringify(md));
}
assert.deepStrictEqual(parser.parse('```yaml title="x"\na: 1\n```\n\nafter').childNodes.map((n) => n.tagName + ":" + text(n)), ["PRE:a: 1", "P:after"]);
const docs = read("test/test.md") + "\n\n" + read("README.md") + "\n\n" + read("docs/demo.md") + "\n\n";
assert.doesNotThrow(() => parser.parse(docs.repeat(Math.floor(2000000 / docs.length))));
// Every short line can become an element and Firefox needs seconds to lay out a million of them: past the cap the file stays raw.
for (const [name, unit, max] of [["rules", "***\n", 200000], ["headings, which also get a contents link", "# a\n", 100000], ["inline", "`a` ", 199999]]) {
  assert.doesNotThrow(() => parser.parse(unit.repeat(max)), name);
  assert.throws(() => parser.parse(unit.repeat(max + 1)), /too many elements/, name);
}
assert.doesNotThrow(() => parser.parse("***\n".repeat(200000)), "the count starts again for each document");
assert.strictEqual(text(parser.parse("# Title ##")), "Title");
assert.strictEqual(text(parser.parse("# a#")), "a#");
assert.strictEqual(parser.parse("# a\u2028b").childNodes[0].tagName, "H1"); // U+2028 is not a line ending
assert.strictEqual(parser.parse("a  \nb").childNodes[0].childNodes.map((n) => n.tagName || n.data).join("|"), "a|BR|b");
assert.strictEqual(parser.parse("see http://x.io/a).").childNodes[0].childNodes[1].attrs.href, "http://x.io/a");

// 2c. A tab moves to the next multiple of 4 columns, as in CommonMark: in front of a block, after a list marker and after ">".
for (const [md, want] of [
  ["p\n\n\tcode", "P(p)PRE(CODE(code))"],
  ["p\n\n  \tcode", "P(p)PRE(CODE(code))"],
  ["\ta\n\n\t\tb\tc\n    d", "PRE(CODE(a\n\n\tb\tc\nd))"], // tabs inside the code stay tabs
  ["p\n\tq", "P(p q)"],
  ["p\n\t- q", "P(p - q)"],
  ["\t# h", "PRE(CODE(# h))"],
  ["- a\n\t- b\n\t\t- c\n\t\t\t- d\n\t- e", "UL(LI(P(a)UL(LI(P(b)UL(LI(P(c)UL(LI(d)))))LI(e))))"],
  ["1. a\n\t1. b\n\t\t- c\n2. d", "OL(LI(P(a)OL(LI(P(b)UL(LI(c)))))LI(d))"],
  ["10. a\n\t- b", "OL(LI(P(a)UL(LI(b))))"],
  ["100. a\n\t- b", "OL(LI(P(a - b)))"],
  ["- a\n\n\tb", "UL(LI(P(a)P(b)))"],
  ["- a\n\n  \tb", "UL(LI(P(a)P(b)))"], // the tab is 2 columns wide here
  ["- a\n\n\t\tb", "UL(LI(P(a)PRE(CODE(  b))))"],
  ["- a\n\n\t```\n\tx\n\t\ty\n\t```\n\n\tb", "UL(LI(P(a)PRE(CODE(x\n\ty))P(b)))"], // content also loses the indent of its fence
  ["- a\n  ```\n  \tx\n  ```", "UL(LI(P(a)PRE(CODE(\tx))))"],
  ["-\ta\n-\tb\n\n\tc", "UL(LI(a)LI(P(b)P(c)))"],
  ["- a\n  \t---", "UL(LI(H2(a)))"],
  ["1.\ta\n\t-\tb", "OL(LI(P(a)UL(LI(b))))"],
  [">\ta\n>\n>\t\tb", "BLOCKQUOTE(P(a)PRE(CODE(  b)))"],
  ["```\n\tx\n```", "PRE(CODE(\tx))"],
  ["  ```\n    x\n y\n  ```", "PRE(CODE(  x\ny))"],
]) assert.strictEqual(parser.parse(md).childNodes.map(shape).join(""), want, JSON.stringify(md));
fast("tab staircase", Array.from({ length: 1000 }, (_, k) => "\t".repeat(k) + "- x").join("\n"));
fast("tabs", "\t".repeat(1000000) + "a");
fast("tabs after markers", ("-" + "\t".repeat(1000) + "a\n").repeat(1000));
fast("tab lines", "- a\n" + ("\t".repeat(50) + "b\n").repeat(20000));

// 2c2. GitHub alerts: a quote whose first line is only a known label. The class comes from a fixed list, never from the document.
const alertOf = (md) => { const q = parser.parse(md).childNodes[0]; return [q.tagName, q.className, q.childNodes.map(shape).join("")].join("|"); };
for (const [label, title] of [["NOTE", "Note"], ["TIP", "Tip"], ["IMPORTANT", "Important"], ["WARNING", "Warning"], ["CAUTION", "Caution"]]) {
  const want = "BLOCKQUOTE|md-alert md-alert-" + label.toLowerCase() + "|P(" + title + ")P(a EM(b))";
  assert.strictEqual(alertOf("> [!" + label + "]\n> a *b*"), want);
  assert.strictEqual(alertOf(">[!" + label.toLowerCase() + "]  \n>\n> a *b*"), want, "any case, no space after >, blank line after the label");
}
assert.strictEqual(parser.parse("> [!NOTE]\n> a").childNodes[0].childNodes[0].className, "md-alert-title");
assert.strictEqual(alertOf(">\n> [!NOTE]\n> a"), "BLOCKQUOTE|md-alert md-alert-note|P(Note)P(a)");
assert.strictEqual(alertOf("> [!TIP]\n> - a\n>\n> > b\nc"), "BLOCKQUOTE|md-alert md-alert-tip|P(Tip)UL(LI(a))BLOCKQUOTE(P(b c))");
for (const md of ["> [!NOPE]\n> a", "> [!__proto__]\n> a", "> [!constructor]\n> a", "> [!NOTE] a\n> b", "> a\n> [!NOTE]", "> [!NOTE]", "> [!NOTE]\n>\n> ",
  "> \\[!NOTE]\n> a", "> [NOTE]\n> a", "> [!NOTE]x\n> a", ">     [!NOTE]\n> a", "> > [!NOTE]\n> > a"]) {
  const q = parser.parse(md).childNodes[0];
  assert.strictEqual(q.tagName + q.className, "BLOCKQUOTE", JSON.stringify(md));
  assert(!/^(P|BLOCKQUOTE\(P)\(Note\)/.test(shape(q.childNodes[0])), JSON.stringify(md));
}
assert.strictEqual(parser.parse("- a\n\n  > [!NOTE]\n  > b").childNodes[0].childNodes[0].childNodes[1].className, "", "not inside a list, as on GitHub");
fast("alerts", "> [!NOTE]\n> a\n\n".repeat(40000));
fast("alert after blank lines", ">\n".repeat(500000) + "> [!NOTE]\n> a");
fast("alert label", "> [!" + "N".repeat(1000000) + "]\n> a");

// 2d. Reference links: same allowlist as inline links, definitions are removed, unknown labels stay literal.
const flat = (n) => n.data !== undefined ? n.data : n.tagName === "#FRAG" || n.tagName === "P" ? n.childNodes.map(flat).join("")
  : n.tagName === "A" ? "<" + n.attrs.href + "|" + n.childNodes.map(flat).join("") + ">"
  : n.tagName === "INPUT" ? (n.attrs.checked === undefined ? "{ }" : "{x}") : "(" + n.tagName + ":" + n.childNodes.map(flat).join("") + n._t + ")";
const D = "\n\n[a]: https://a.io \"t\"\n[B  c]: <./b.md>";
for (const [md, want] of [
  ["[t][a] [a][] [a] [A]" + D, "<https://a.io|t> <https://a.io|a> <https://a.io|a> <https://a.io|A>"],
  ["[*t*][b C]" + D, "<./b.md|(EM:t)>"],
  ["[t][nope] [nope][] [nope] [ ] [] [t](" + D, "[t][nope] [nope][] [nope] [ ] [] [t]("],
  ["[a](./i.md) [a](x" + D, "<./i.md|a> <https://a.io|a>(x"], // inline link first, then the reference
  ["[x][a][nope]" + D, "<https://a.io|x>[nope]"],
  ["[nope][a]" + D, "<https://a.io|nope>"],
  ["[a][nope]" + D, "[a][nope]"], // a full reference with an unknown label is not a shortcut
  ["\\[a] `[a]`" + D, "[a] (CODE:[a])"],
  ["![logo][a] ![a] [![i][a]][b c]" + D, "(SPAN:[image: logo]) (SPAN:[image: a]) <./b.md|(SPAN:[image: i])>"],
  ["[a]: ./1\n[a]: ./2\n\n[a]", "<./1|a>"], // first definition wins
  ["[a]\n[a]: ./1", "[a] [a]: ./1"], // a definition cannot interrupt a paragraph
  ["> [q]: ./q\n\n[q]", "(BLOCKQUOTE:)<./q|q>"],
  ["```\n[c]: ./c\n```\n\n[c]", "(PRE:(CODE:[c]: ./c))[c]"],
  ["[a]: ./x y\n\n[a]", "[a]: ./x y[a]"],
  ["[j]: javascript:alert(1)\n[d]: data:text/html,x\n[p]: //evil.com\n[f]: file:///etc/passwd\n[w]: c|/x\n\n[j] [t][d] [p][] [f] [w]", "j t p f w"],
  ["[j]: <javascript:alert(1)>\n\n![j] [j]", "(SPAN:[image: j]) j"],
  ["[__proto__] [constructor] [t][toString]", "[(STRONG:proto)] [constructor] [t][toString]"],
  ["[__proto__]: ./p\n[constructor]: ./c\n\n[__proto__] [constructor] [toString]", "<./p|(STRONG:proto)> <./c|constructor> [toString]"],
  // A link never contains a link: an inner link wins and the outer brackets stay literal, an autolink in a link text is just text.
  ["[[a]](./u)" + D, "[<https://a.io|a>](./u)"],
  ["[[x](./y)][a] [[a]][b c]" + D, "[<./y|x>]<https://a.io|a> [<https://a.io|a>]<./b.md|b c>"],
  ["[*[x](./y)*](./z) [[[x](./1)](./2)](./3)", "[(EM:<./y|x>)](./z) [[<./1|x>](./2)](./3)"],
  ["[https://x.io](./y) [<https://x.io>](./y) https://x.io", "<./y|https://x.io> <./y|https://x.io> <https://x.io|https://x.io>"],
  ["[a]: ./1\n[a]: <" + "x".repeat(5000) + ">\n\n[a]", "<./1|a>"], // a later duplicate is dropped even when its url is too long
  // Labels compare as written, without unescaping (CommonMark example 545), and a blank second label counts as [].
  ["[t][a!b]\n\n[a\\!b]: ./x", "[t][a!b]"],
  ["[a][ ]" + D, "<https://a.io|a>"],
  ["[i] [I] [\u0131]\n\n[\u0131]: ./x", "[i] [I] <./x|\u0131>"],
  ["[\u1e9e] [\u03c2]\n\n[SS]: ./s\n[\u03a3]: ./g", "<./s|\u1e9e> <./g|\u03c2>"],
]) assert.strictEqual(flat(parser.parse(md)), want, JSON.stringify(md));
assert.deepStrictEqual(parser.parse("[a]" + D).childNodes[0].childNodes[0].attrs, { href: "https://a.io", rel: "noopener noreferrer nofollow", target: "_blank" });
assert.strictEqual(flat(parser.parse("[a]")), "[a]", "definitions do not leak into the next document");
assert.strictEqual(flat(parser.parse("# [a]\n\n| [a] |\n|-|\n\n- [a]" + D)).split("<https://a.io|a>").length, 4, "headings, cells and items");
fast("many definitions", Array.from({ length: 100000 }, (_, k) => "[" + k + "]: x").join("\n"));
fast("many references", "[a]: x\n\n" + "[a]".repeat(50000));
fast("many references to a long url", "[a]: " + "x".repeat(900) + "\n\n" + "[a]".repeat(100000));
fast("unclosed reference labels", "[a]: x\n\n" + "[a][".repeat(100000));
fast("unclosed definition labels", ("[" + "a".repeat(3000) + "\n\n").repeat(300));
fast("definition url then spaces", "[a]: x" + " ".repeat(200000) + "y");
fast("definition unclosed title", "[a]: x \"" + "a ".repeat(200000));
assert.strictEqual(flat(parser.parse("[a]: " + "x".repeat(5000) + "\n\n[a]")).slice(-3), "[a]", "an oversized url is not a definition");
fast("nested links", ("[".repeat(300) + "x" + "](y)".repeat(170) + " ").repeat(100));
{
  const over = flat(parser.parse(Array.from({ length: 10001 }, (_, k) => "[" + k + "]: x").join("\n") + "\n\n[9999]"));
  assert.strictEqual(over, "[10000]: x<x|9999>", "definitions over the cap stay visible");
}

// 2d2. Footnotes, numbered by first use and listed at the end. Ids are counters, never the label.
const fn = (n) => n.data !== undefined ? n.data : n.tagName === "A" ? "<" + n.attrs.href + (n.id ? " " + n.id : "") + "|" + n.childNodes.map(fn).join("") + ">"
  : (/^(#FRAG|P|SUP)$/.test(n.tagName) ? "" : n.tagName + (n.id ? " " + n.id : "")) + (n.tagName === "P" || n.tagName === "#FRAG" || n.tagName === "SUP" ? n.childNodes.map(fn).join("") : "(" + n._t + n.childNodes.map(fn).join("") + ")");
const R = (n, k) => "<#mdreader-fn" + n + " mdreader-fnref" + n + (k ? "-" + k : "") + "|" + (n + 1) + ">", B = (n, k) => " <#mdreader-fnref" + n + (k ? "-" + k : "") + "|\u2191" + (k ? k + 1 : "") + ">";
const NOTES = (...li) => "SECTION(OL(" + li.map((t, n) => "LI mdreader-fn" + n + "(" + t + ")").join("") + "))";
for (const [md, want] of [
  ["a[^1] b[^x] c[^1]\n\n[^x]: X\n[^1]: one", "a" + R(0) + " b" + R(1) + " c" + R(0, 1) + NOTES("one" + B(0) + B(0, 1), "X" + B(1))],
  ["a[^nope]\n\n[^u]: unused[^u]", "a[^nope]"],
  ["a[^A]\n[^a]: *case*", "a" + R(0) + NOTES("EM(case)" + B(0))],
  ["a[^1]\n\n[^1]: p\nlazy\n\n    q\n\n  not", "a" + R(0) + "not" + NOTES("p lazyq" + B(0))],
  ["a[^1]\n\n[^1]: see[^2]\n[^2]: two[^1]", "a" + R(0) + NOTES("see" + R(1) + B(0) + B(0, 1), "two" + R(0, 1) + B(1))],
  ["[t[^1]](https://x.io)\n\n[^1]: n", "[t" + R(0) + "](<https://x.io|https://x.io>)" + NOTES("n" + B(0))], // no link inside a link
  ["[^1](https://x.io)\n\n[^1]: n", "<https://x.io|^1>"],
  ["a[^1]\n\n[^1]: first\n[^1]: second", "a" + R(0) + NOTES("first" + B(0))],
  ["> [^1]: q\n\na[^1]", "BLOCKQUOTE()a" + R(0) + NOTES("q" + B(0))],
  ["a[^1]\n\n[^1]:\n    - l", "a" + R(0) + NOTES("UL(LI(l))" + B(0))],
  ["a[^1]\n\n[^1]:\tt\n\n\tq", "a" + R(0) + NOTES("tq" + B(0))],
  ["# h[^1]\n\n| [^1] |\n|-|\n\n[^1]: n", "H1(h" + R(0) + ")TABLE(THEAD(TR(TH(" + R(0, 1) + "))))" + NOTES("n" + B(0) + B(0, 1))],
  ["`[^1]` \\[^1] ![^1]\n\n[^1]: n", "CODE([^1]) [^1] !" + R(0) + NOTES("n" + B(0))],
  ["a[^__proto__] b[^constructor] c[^\"><b>]\n\n[^__proto__]: p\n[^\"><b>]: q", "a" + R(0) + " b[^constructor] c" + R(1) + NOTES("p" + B(0), "q" + B(1))],
  ["a[^1]\n\n[^1]: [x](javascript:alert) ![i](https://x.io/i.png)", "a" + R(0) + NOTES("x SPAN([image: i])" + B(0))],
  ["a[^b c] d[^]\n\n[^b c]: x", "a[^b c] d[^][^b c]: x"],
]) assert.strictEqual(parser.parse(md).childNodes.map(fn).join(""), want, JSON.stringify(md));
assert.strictEqual(parser.parse("a").childNodes.length, 1, "no notes left over from the document before");
assert.strictEqual(flat(parser.parse(Array.from({ length: 10001 }, (_, k) => "[^" + k + "]: n\n").join("") + "\na[^10000]")).slice(-9), "a[^10000]", "a definition over the cap shows as text");
fast("footnote references", "[^1]: n\n\n" + "[^1]".repeat(49000));
fast("footnote openers", "[^".repeat(500000));
fast("footnote labels", ("[^" + "a".repeat(199) + " ").repeat(5000));
fast("footnote definitions", Array.from({ length: 20000 }, (_, k) => "[^" + k + "]: [^" + (k + 1) + "]\n").join("") + "\n[^0]");
fast("nested footnotes", Array.from({ length: 900 }, (_, k) => " ".repeat(4 * k) + "[^" + k + "]: a\n\n").join("") + "[^0]");
fast("footnote blank lines", "[^1]: a" + "\n".repeat(200000) + "b");

// 2e. Task lists: a disabled checkbox, only at the start of an item's first paragraph.
for (const [md, want] of [
  ["- [ ] a\n- [x] b\n- [X] c\n- d", "(UL:(LI:{ }a)(LI:{x}b)(LI:{x}c)(LI:d))"],
  ["1. [x] a", "(OL:(LI:{x}a))"],
  ["- [ ] a\n\n  b\n  - [x] c", "(UL:(LI:{ }ab(UL:(LI:{x}c))))"],
  ["- [ ]a\n- [y] b\n- [ ]\n- a [ ] b", "(UL:(LI:[ ]a)(LI:[y] b)(LI:[ ])(LI:a [ ] b))"],
  ["- \n  [x] a", "(UL:(LI:{x}a))"], // the marker may follow an empty first line
  ["[ ] a", "[ ] a"],
  ["- [ ] # a\n\n  b", "(UL:(LI:{ }# ab))"],
  ["- [x] [a]\n\n[a]: ./1\n[x]: ./2", "(UL:(LI:{x}<./1|a>))"],
]) assert.strictEqual(flat(parser.parse(md)), want, JSON.stringify(md));
{
  const li = parser.parse("- [x] a").childNodes[0].childNodes[0];
  assert.strictEqual(li.className, "md-task");
  assert.deepStrictEqual(li.childNodes[0].attrs, { type: "checkbox", disabled: "", checked: "" });
  assert.deepStrictEqual(Object.keys(li.childNodes[0].listeners), []);
}

// 2c. Syntax highlighting: exact token sequences, lossless, inert, bounded.
const toks = (md) => {
  const code = parser.parse(md).childNodes[0].childNodes[0]; // PRE > CODE
  return code.childNodes.map((n) => [n.tagName === "SPAN" ? n.className.replace(/^md-tok-/, "") : "", text(n)]);
};
const fence = (lang, body) => "```" + lang + "\n" + body + "\n```";
for (const [lang, body, want] of [
  ["bash", 'export FOO="a $B" # c', [["kw", "export"], ["", " FOO="], ["str", '"a $B"'], ["", " "], ["com", "# c"]]],
  ["bash", "echo ${X} $1 a#b", [["", "echo "], ["var", "${X}"], ["", " "], ["var", "$1"], ["", " a#b"]]],
  ["yaml", "- name: web # c", [["", "- "], ["key", "name"], ["", ": web "], ["com", "# c"]]],
  ["yaml", "  replicas: 3", [["", "  "], ["key", "replicas"], ["", ": "], ["num", "3"]]],
  ["yaml", 'url: "http://x"', [["key", "url"], ["", ": "], ["str", '"http://x"']]],
  ["hcl", 'resource "aws_s3_bucket" "b" {', [["kw", "resource"], ["", " "], ["str", '"aws_s3_bucket"'], ["", " "], ["str", '"b"'], ["", " {"]]],
  ["hcl", '  acl = "private" // c', [["", "  "], ["key", "acl"], ["", " = "], ["str", '"private"'], ["", " "], ["com", "// c"]]],
  ["json", '{"a": 1, "b": [true, "x"]}', [["", "{"], ["key", '"a"'], ["", ": "], ["num", "1"], ["", ", "], ["key", '"b"'], ["", ": ["], ["kw", "true"], ["", ", "], ["str", '"x"'], ["", "]}"]]],
  ["go", "func main() { s := `a` /* c */ }", [["kw", "func"], ["", " main() { s := "], ["str", "`a`"], ["", " "], ["com", "/* c */"], ["", " }"]]],
  ["python", "def f(x): return 'a' # c", [["kw", "def"], ["", " f(x): "], ["kw", "return"], ["", " "], ["str", "'a'"], ["", " "], ["com", "# c"]]],
  ["dockerfile", "FROM alpine:3.20", [["kw", "FROM"], ["", " alpine:"], ["num", "3.20"]]],
  ["dockerfile", 'RUN echo "hi" # c', [["kw", "RUN"], ["", " echo "], ["str", '"hi"'], ["", " "], ["com", "# c"]]],
]) {
  const got = toks(fence(lang, body));
  assert.deepStrictEqual(got, want, lang + ": " + body);
  assert.strictEqual(got.map((t) => t[1]).join(""), body, lang + ": lossless");
}
{ // inert: only text nodes and spans, text unchanged
  const body = "<script>alert(1)</script> echo $X";
  const code = parser.parse(fence("bash", body)).childNodes[0].childNodes[0];
  assert(code.childNodes.every((n) => n.data !== undefined || n.tagName === "SPAN"));
  assert.strictEqual(text(code), body);
}
{ // unknown or missing language: plain text, no spans
  const pc = (md) => parser.parse(md).childNodes[0].childNodes[0];
  const ruby = pc(fence("ruby", "def x; end # c"));
  assert.strictEqual(ruby.className, "language-ruby");
  assert.strictEqual(ruby.childNodes.length <= 1 ? text(ruby) : null, "def x; end # c");
  assert(!ruby.childNodes.some((n) => n.tagName === "SPAN"));
  const none = pc(fence("", "echo $X"));
  assert.strictEqual(none.className, "");
  assert.strictEqual(text(none), "echo $X");
  assert(!none.childNodes.some((n) => n.tagName === "SPAN"));
}
{ // span cap: an oversized block falls back to plain and leaves the allowance for later blocks
  const frag = parser.parse(fence("yaml", "a: 1\n".repeat(29999) + "a: 1") + "\n\n" + fence("bash", "echo $X"));
  const [big, small] = frag.childNodes.map((p) => p.childNodes[0]);
  assert(!big.childNodes.some((n) => n.tagName === "SPAN"));
  assert(small.childNodes.some((n) => n.tagName === "SPAN" && n.className === "md-tok-var"));
}
// "x" prefix keeps a backtick run from being read as a closing fence
fast("hl bash quotes", fence("bash", '"'.repeat(1e6)));
fast("hl bash ${", fence("bash", "${".repeat(5e5)));
fast("hl bash $", fence("bash", "$".repeat(1e6)));
fast("hl go /*", fence("go", "/*".repeat(5e5)));
fast("hl go backticks", fence("go", "x" + "`".repeat(1e6)));
fast("hl yaml a:", fence("yaml", "a:".repeat(1e6)));
fast("hl yaml dashes", fence("yaml", "- - - \n".repeat(3e5)));
fast("hl json", fence("json", "1,".repeat(1e6)));
fast("hl hcl", fence("hcl", "a=".repeat(1e6)));

// 3. Source invariants: no HTML sinks, no pictographs.
for (const f of ["content/parser.js", "content/highlight.js", "content/content.js", "content/style.css", "manifest.json", "popup/popup.js", "popup/popup.html"]) {
  const src = read(f);
  assert(!/\.(innerHTML|outerHTML)\b|insertAdjacentHTML\(|document\.write\(|createContextualFragment\(|new DOMParser|\beval\(|new Function/.test(src), f + ": HTML/code sink");
  assert(!/\p{Extended_Pictographic}/u.test(src), f + ": pictograph");
}

// 3b. Theme CSS contract: every color is light-dark(); the data attribute (not a media query) picks the scheme.
const css = read("content/style.css");
assert(!css.includes("prefers-color-scheme"), "style.css: media query");
assert(css.includes("light-dark("), "style.css: light-dark()");
assert(/html\[data-md-reader="1"\]\s*\{[^}]*color-scheme:\s*light dark/.test(css), "style.css: auto scheme");
assert(/html\[data-md-reader-theme="light"\]\s*\{[^}]*color-scheme:\s*light\s*;/.test(css), "style.css: light scheme");
assert(/html\[data-md-reader-theme="dark"\]\s*\{[^}]*color-scheme:\s*dark\s*;/.test(css), "style.css: dark scheme");

assert(/html\[data-md-reader-hl="off"\]/.test(css) && css.includes(".md-tok-kw"), "style.css: highlight toggle + tokens");

// 4. Manifest: key allowlist (no background, no host_permissions), Markdown-only scope: local files plus one web host.
const m = JSON.parse(read("manifest.json"));
assert.deepStrictEqual(Object.keys(m).sort(),
  ["action", "browser_specific_settings", "content_scripts", "description", "icons", "manifest_version", "name", "permissions", "version"]);
// A "gecko_android" key makes addons.mozilla.org list the version for Android, where it is not tested.
assert.deepStrictEqual(Object.keys(m.browser_specific_settings), ["gecko"]);
assert.deepStrictEqual(m.permissions, ["activeTab", "storage"]);
assert.strictEqual(m.action.default_popup, "popup/popup.html");
assert.deepStrictEqual(Object.keys(m.icons), ["48", "96", "128"]); // 128: the size store listings show
for (const [size, file] of [...Object.entries(m.icons), ...Object.entries(m.action.default_icon)]) {
  const png = fs.readFileSync(path.join(__dirname, "..", file)); // width and height of the PNG header
  assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [Number(size), Number(size)], file);
}
assert.deepStrictEqual(m.content_scripts.map((c) => c.matches),
  [["file://*/*.md", "file://*/*.markdown", "file://*/*.mdown", "file://*/*.mkd",
    // "?*" twins: match patterns see the query string, and private files carry ?token=
    ...["md", "markdown", "mdown", "mkd"].flatMap((x) => ["", "?*"].map((q) => "https://raw.githubusercontent.com/*." + x + q))]]);
assert.deepStrictEqual(m.content_scripts[0].js, ["content/parser.js", "content/highlight.js", "content/content.js"]);

// Fake browser.storage.local: get() resolves defaults overlaid with the store; reset() per case.
const fake = {
  store: {}, calls: [], fail: false, changed: null,
  reset(store = {}) { this.store = { ...store }; this.calls = []; this.fail = false; this.changed = null; },
};
globalThis.browser = { storage: { local: {
  get: (defaults) => fake.fail ? Promise.reject(new Error("storage down")) : Promise.resolve({ ...defaults, ...fake.store }),
  set: (o) => { Object.assign(fake.store, o); fake.calls.push(o); return Promise.resolve(); },
}, onChanged: { addListener: (f) => { fake.changed = f; } } } };
globalThis.getComputedStyle = () => ({ fontSize: "16px" });
globalThis.location = { pathname: "/notes.md" };
const settle = () => new Promise(setImmediate);

(async () => {
// 5. content.js: renders by default, one button toggles to the original <pre> node and back.
const content = read("content/content.js");
const ev = (o) => ({ pointerId: 1, prevented: false, preventDefault() { this.prevented = true; }, ...o });
const run = async (raw, store) => { fake.reset(store); const r = newDoc(raw); vm.runInThisContext(content); await settle(); return r; };
let d = await run("# Hi");
const [toc, splitter, article, bar] = d.body.childNodes;
assert.deepStrictEqual(bar.children.map((n) => n.tagName), ["BUTTON"]); // widths live in the toolbar popup
const btn = bar.childNodes[0];
assert.strictEqual(article.tagName, "ARTICLE");
assert.strictEqual(text(btn), "Raw");
assert(d.body.classList.contains("mdreader-rendered"));
btn.listeners.click();
assert.deepStrictEqual(d.body.childNodes, [d.pre, bar]);
assert.strictEqual(d.pre.textContent, "# Hi");
assert.strictEqual(text(btn), "Rendered");
assert(!d.body.classList.contains("mdreader-rendered"));
btn.listeners.click();
assert.deepStrictEqual(d.body.childNodes, [toc, splitter, article, bar]);

// 5a. DNS prefetch is switched off on a page we render: Firefox would otherwise look up the host of every link in a local file.
assert.deepStrictEqual(document.head.childNodes.map((n) => [n.tagName, n.attrs["http-equiv"], n.attrs.content]), [["META", "x-dns-prefetch-control", "off"]]);

// 5b. Stored settings drive the CSS vars: defaults, values, full width, clamping, live update, storage failure.
const vars = (d) => [d.body.style.props["--mdreader-width"], d.body.style.props["--mdreader-toc-width"]];
assert.deepStrictEqual(vars(d), ["46rem", "14rem"]);
assert.strictEqual(d.root.dataset.mdReaderTheme, "auto");
d = await run("# Hi", { readingWidth: 120, tocWidth: 20 });
assert.deepStrictEqual(vars(d), ["120rem", "20rem"]);
d = await run("# Hi", { full: true });
assert.strictEqual(d.body.style.props["--mdreader-width"], "none");
d = await run("# Hi", { readingWidth: "x", tocWidth: 9999 });
assert.deepStrictEqual(vars(d), ["46rem", "40rem"]);
d = await run("# Hi", { readingWidth: 1, tocWidth: 1 });
assert.deepStrictEqual(vars(d), ["30rem", "8rem"]);
for (const [theme, want] of [["dark", "dark"], ["light", "light"], ["evil", "auto"], [1, "auto"]]) {
  d = await run("# Hi", { theme });
  assert.strictEqual(d.root.dataset.mdReaderTheme, want, String(theme));
}
d = await run("# Hi");
fake.store = { theme: "dark" };
fake.changed({ theme: { newValue: "dark" } }, "local");
await settle();
assert.strictEqual(d.root.dataset.mdReaderTheme, "dark");
fake.store = { readingWidth: 80 };
fake.changed({ readingWidth: { newValue: 80 } }, "local");
await settle();
assert.strictEqual(d.body.style.props["--mdreader-width"], "80rem");
assert.strictEqual(d.root.dataset.mdReaderHl, "on");
d = await run("# Hi", { highlight: false });
assert.strictEqual(d.root.dataset.mdReaderHl, "off");
d = await run("# Hi");
assert.strictEqual(d.root.dataset.mdReaderHl, "on");
fake.store = { highlight: false };
fake.changed({ highlight: { newValue: false } }, "local");
await settle();
assert.strictEqual(d.root.dataset.mdReaderHl, "off");
fake.reset(); fake.fail = true;
d = newDoc("# Hi");
vm.runInThisContext(content);
await settle();
assert.strictEqual(d.body.childNodes[0].tagName, "NAV");
assert.strictEqual(d.body.childNodes[1].className, "mdreader-splitter");
assert.strictEqual(d.body.childNodes[2].tagName, "ARTICLE");
assert(d.body.classList.contains("mdreader-rendered"));
assert.deepStrictEqual(vars(d), ["46rem", "14rem"]);
assert.strictEqual(d.root.dataset.mdReaderTheme, "auto");

// 5c. ToC: nav of heading links, ids on headings.
d = await run("# A\n## B");
{
  const [toc, , article] = d.body.childNodes;
  assert.strictEqual(toc.tagName, "NAV");
  assert.strictEqual(toc.className, "mdreader-toc");
  assert.strictEqual(toc.attrs["aria-label"], "Table of contents");
  assert.strictEqual(toc.childNodes.length, 2);
  toc.childNodes.forEach((a, i) => {
    assert.strictEqual(a.tagName, "A");
    assert.strictEqual(a.attrs.href, "#mdreader-h" + i);
    assert.strictEqual(text(a), ["A", "B"][i]);
    assert(a.className.includes("mdreader-toc-l" + (i + 1)), a.className);
  });
  const heads = article.childNodes[0].children; // fake appendChild keeps the fragment as one child
  assert.strictEqual(heads[0].id, "mdreader-h0");
  assert.strictEqual(heads[1].id, "mdreader-h1");
}

// 5d. "#slug" links point at the generated heading ids, by the slug GitHub gives each heading.
for (const [md, want] of [
  ["[x](#last-part)\n\n# One\n\n## Last part", "#mdreader-h1"],
  ["# A\n\n# A\n\n# A-1\n\n# A\n\n[x](#a) [x](#a-1) [x](#a-1-1) [x](#a-2)", "#mdreader-h0 #mdreader-h1 #mdreader-h2 #mdreader-h3"],
  ["# What's `new` in v1.2_x?\n\n[x](#whats-new-in-v12_x)", "#mdreader-h0"],
  ["# A \u2014 b & c\n\n[x](#a--b--c)", "#mdreader-h0"],
  ["# \u00dcber \u65e5\u672c\n\n[x](#\u00fcber-\u65e5\u672c) [x](#%C3%BCber-%E6%97%A5%E6%9C%AC) [x](#\u00dcber-\u65e5\u672c)", "#mdreader-h0 #mdreader-h0 #mdreader-h0"],
  ["# \u2699\ufe0f Setup\n\n[x](#-setup) [x](#\ufe0f-setup)", "#mdreader-h0 #mdreader-h0"],
  ["# Logo ![alt](x.png)\n\n[x](#logo-)", "#mdreader-h0"],
  ["# A\n\n> - [x](#a)", "#mdreader-h0"],
  ["# A[^1]\n\n# mdreader-fn0\n\n[x](#a)\n\n[^1]: n", "#mdreader-fn0 #mdreader-h0 #mdreader-fnref0"], // a heading cannot take over a footnote link
  ["# A\n\n[x](#nope) [x](#) [x](#%E0) [x](#__proto__) [x](#constructor) [x](./b.md#a) [x](https://x.io/#a)",
    "#nope # #%E0 #__proto__ #constructor ./b.md#a https://x.io/#a"],
  ["# __proto__\n\n# constructor\n\n[x](#proto) [x](#constructor)", "#mdreader-h0 #mdreader-h1"],
]) {
  d = await run(md);
  const art = d.body.children.find((n) => n.tagName === "ARTICLE");
  assert.strictEqual(art.querySelectorAll("a").map((a) => a.attrs.href).join(" "), want, JSON.stringify(md));
  assert(art.querySelectorAll("h1").every((h) => /^mdreader-h\d+$/.test(h.id)), "ids never come from the document");
}
for (const [name, md] of [["same headings", "# a\n".repeat(20000)], ["numbered headings", Array.from({ length: 20000 }, (_, k) => "# a-" + k + "\n# a\n").join("")]]) {
  const t = Date.now();
  await run(md + "\n[x](#a)");
  assert(Date.now() - t < 2000, name + ": " + (Date.now() - t) + "ms");
}

d = await run("# A[^1] b\n\n[^1]: n");
assert.strictEqual(text(d.body.childNodes[0]), "A b", "the contents leave out footnote numbers");

// 5d2. A document over the element cap stays raw, like one over the step budget.
d = await run("# a\n".repeat(100001));
assert.strictEqual(d.body.childNodes[0], d.pre);
assert(!d.body.classList.contains("mdreader-rendered"));

// 5e. Splitter: ARIA attrs, pointer drag (save on release only), keyboard.
d = await run("# Hi");
{
  const sp = d.body.childNodes[1], tw = () => d.body.style.props["--mdreader-toc-width"];
  assert.strictEqual(sp.className, "mdreader-splitter");
  assert.deepStrictEqual(sp.attrs, { role: "separator", "aria-orientation": "vertical", tabindex: "0",
    "aria-label": "Resize table of contents", "aria-valuemin": "8", "aria-valuemax": "40", "aria-valuenow": "14" });
  sp.listeners.pointermove(ev({ clientX: 999 })); // not dragging
  assert.strictEqual(tw(), "14rem");
  const down = ev({ clientX: 224 });
  sp.listeners.pointerdown(down);
  assert.strictEqual(down.prevented, true);
  assert.strictEqual(sp.captured, 1);
  sp.listeners.pointermove(ev({ clientX: 320 }));
  assert.strictEqual(tw(), "20rem");
  assert.strictEqual(sp.attrs["aria-valuenow"], "20");
  assert.strictEqual(fake.calls.length, 0);
  sp.listeners.pointerup(ev({}));
  assert.strictEqual(fake.calls.length, 1);
  assert.deepStrictEqual(fake.calls[0], { tocWidth: 20 });
  sp.listeners.pointermove(ev({ clientX: 480 }));
  assert.strictEqual(tw(), "20rem");
  sp.listeners.pointerdown(ev({ clientX: 320 }));
  sp.listeners.pointermove(ev({ clientX: 10000 }));
  assert.strictEqual(tw(), "40rem");
  sp.listeners.pointermove(ev({ clientX: 0 }));
  assert.strictEqual(tw(), "8rem");
  sp.listeners.pointercancel(ev({}));
  assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { tocWidth: 8 });
  sp.listeners.pointerdown(ev({ clientX: 128 }));
  sp.listeners.pointermove(ev({ clientX: 250 }));
  assert.strictEqual(tw(), "15.6rem");
  sp.listeners.pointerup(ev({}));
}
d = await run("# Hi", { tocWidth: 20 });
assert.strictEqual(d.body.childNodes[1].attrs["aria-valuenow"], "20");
d = await run("# Hi");
{
  const sp = d.body.childNodes[1], tw = () => d.body.style.props["--mdreader-toc-width"];
  const right = ev({ key: "ArrowRight" });
  sp.listeners.keydown(right);
  assert.strictEqual(tw(), "15rem");
  assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { tocWidth: 15 });
  assert.strictEqual(right.prevented, true);
  sp.listeners.keydown(ev({ key: "ArrowLeft" }));
  assert.strictEqual(tw(), "14rem");
  assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { tocWidth: 14 });
  const n = fake.calls.length;
  sp.listeners.keydown(ev({ key: "a" }));
  assert.strictEqual(fake.calls.length, n);
  assert.strictEqual(tw(), "14rem");
}
d = await run("# Hi", { tocWidth: 40 });
d.body.childNodes[1].listeners.keydown(ev({ key: "ArrowRight" }));
assert.strictEqual(d.body.style.props["--mdreader-toc-width"], "40rem");

// 5d. No headings: no ToC.
d = await run("plain text");
{
  const [article, bar] = d.body.childNodes;
  assert.strictEqual(d.body.childNodes.length, 2);
  assert.strictEqual(article.tagName, "ARTICLE");
  assert.deepStrictEqual(bar.children.map((n) => n.tagName), ["BUTTON"]);
}
d = await run("#\n\ntext"); // empty heading: no unlabeled ToC link
assert.strictEqual(d.body.childNodes[0].tagName, "ARTICLE");

// 6. Oversized file: page left untouched.
d = await run("x".repeat(2 * 1024 * 1024 + 1));
assert.deepStrictEqual(d.body.childNodes, [d.pre]);
assert.deepStrictEqual(document.head.childNodes, []);

// 6b. Content type gate: a text/html page with a lone <pre> can run its own scripts, so never touch it.
for (const [type, want] of [["text/plain", true], ["text/markdown", true], ["text/html", false], ["application/xhtml+xml", false]]) {
  fake.reset();
  d = newDoc("# Hi", type);
  vm.runInThisContext(content);
  await settle();
  assert.strictEqual(d.body.classList.contains("mdreader-rendered"), want, type);
  if (!want) assert.deepStrictEqual(d.body.childNodes, [d.pre], type);
}

// 6c. Path gate: match patterns also see the query string ("/evil.txt?x=.md" matches "*.md"), so the path itself must end in a Markdown extension.
for (const [pathname, want] of [["/a/notes.md", true], ["/a.markdown", true], ["/a.mdown", true], ["/a.mkd", true],
  ["/evil.txt", false], ["/a.md.html", false], ["/md", false], ["/a.MD", false]]) {
  location.pathname = pathname;
  d = await run("# Hi");
  assert.strictEqual(d.body.classList.contains("mdreader-rendered"), want, pathname);
  if (!want) assert.deepStrictEqual(d.body.childNodes, [d.pre], pathname);
}
location.pathname = "/notes.md";

// 7. Parser throws: stay on raw.
globalThis.MDParser = { parse() { throw new Error("boom"); } };
d = await run("# Hi");
assert.strictEqual(d.body.childNodes[0], d.pre);
assert(!d.body.classList.contains("mdreader-rendered"));

// 8. Popup: controls load from storage, write back on change, Full disables the width slider.
fake.reset({ readingWidth: 90, full: true, theme: "dark" });
const ctl = { width: el("input"), full: el("input"), theme: el("select"), hl: el("input") };
newDoc("");
globalThis.document.getElementById = (id) => ctl[id];
const popup = { opened: [], closed: 0 };
globalThis.window = { close() { popup.closed++; } };
const openPopup = async (url) => {
  popup.opened = []; popup.closed = 0;
  browser.tabs = {
    query: (q) => { assert.deepStrictEqual(q, { active: true, currentWindow: true }); return Promise.resolve([{ url, index: 3 }]); },
    create: (o) => { popup.opened.push(o); return Promise.resolve(); },
  };
  vm.runInThisContext(read("popup/popup.js"));
  await settle();
};
await openPopup("file:///tmp/a.md");
assert.strictEqual(String(ctl.width.value), "90");
assert.strictEqual(ctl.full.checked, true);
assert(!ctl.width.disabled); // slider stays usable under Full width
assert.strictEqual(ctl.theme.value, "dark");
assert.strictEqual(ctl.hl.checked, true); // no stored highlight key: default on
fake.calls.length = 0;
ctl.width.value = "100"; ctl.width.listeners.input(); // moving it leaves Full width in one write
assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { readingWidth: 100, full: false });
assert.strictEqual(ctl.full.checked, false);
ctl.width.value = "110"; ctl.width.listeners.input();
assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { readingWidth: 110 });
ctl.full.checked = true; ctl.full.listeners.change();
assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { full: true });
assert(!ctl.width.disabled);
ctl.full.checked = false; ctl.full.listeners.change();
assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { full: false });
ctl.theme.value = "light"; ctl.theme.listeners.change();
assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { theme: "light" });
ctl.hl.checked = false; ctl.hl.listeners.change();
assert.deepStrictEqual(fake.calls[fake.calls.length - 1], { highlight: false });

// 9. Popup on a GitHub Markdown file page: opens the raw file next to it and closes; anywhere else stays a settings popup.
const gh = "https://github.com/o/r/";
for (const [url, want] of [
  [gh + "blob/main/SECURITY.md", gh + "raw/main/SECURITY.md"],
  [gh + "blob/feat/x/docs/a%20b.markdown", gh + "raw/feat/x/docs/a%20b.markdown"],
  [gh + "blob/main/blob/a.md", gh + "raw/main/blob/a.md"],
  [gh + "blob/main/a.md?plain=1#L10", gh + "raw/main/a.md"],
  [gh + "blob/main/a.mdown", gh + "raw/main/a.mdown"],
  [gh + "blob/main/a.mkd", gh + "raw/main/a.mkd"],
]) {
  await openPopup(url);
  assert.deepStrictEqual(popup.opened, [{ url: want, index: 4 }], url);
  assert.strictEqual(popup.closed, 1, url);
}
for (const url of [undefined, "about:addons", "file:///o/r/blob/main/a.md", gh, gh + "blob/main/a.go", gh + "blob/main/a.go?x=.md", gh + "blob/main/a.go#.md",
  gh + "tree/main/a.md", gh + "raw/main/a.md", "https://github.com/blob/main/a.md", "http://github.com/o/r/blob/main/a.md",
  "https://github.com.example.org/o/r/blob/main/a.md", "https://github.com@example.org/o/r/blob/main/a.md", "https://gist.github.com/o/r/blob/main/a.md"]) {
  await openPopup(url);
  assert.deepStrictEqual(popup.opened, [], String(url));
  assert.strictEqual(popup.closed, 0, String(url));
}

console.log("[OK] all checks passed");
})().catch((e) => { console.error(e); process.exit(1); });
