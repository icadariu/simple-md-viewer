# Simple MD Viewer

A tiny, security-focused Firefox extension that renders local `.md` files, and
Markdown files on GitHub, as clean, styled HTML instead of raw text. One button
in the corner flips between the rendered view and the original file. Two
permissions (`storage` for saved settings, `activeTab` for the GitHub click),
access to one website (`raw.githubusercontent.com`), no requests of its own, no
third-party code — a dependency-free Markdown parser, written from scratch, that
never touches `innerHTML`.

| Raw (Firefox default) | Rendered by Simple MD Viewer |
| --- | --- |
| ![Raw Markdown shown as plain monospace text](docs/raw.png) | ![Same file rendered with a table of contents sidebar, headings, list, highlighted code block, table and blockquote](docs/rendered.png) |

Screenshots of `docs/demo.md` rendered by the real `content/` scripts
(regenerate with `make screenshots`).

## Features

- Auto-renders local Markdown files on open.
- On a GitHub file page (`github.com/<owner>/<repo>/blob/.../file.md`), click
  the toolbar button to open that file rendered in a new tab. Raw files on
  `raw.githubusercontent.com` also render on open.
- One **Raw** / **Rendered** button, top-right, present in both views.
- A table of contents on the left for documents with headings. Hidden on
  narrow screens. Drag its right edge to resize it (8-40rem, default 14rem;
  or focus the edge and use the arrow keys); the width is saved.
- Links to a heading in the same document (`[Install](#install)`) work as on
  GitHub.
- Anywhere else, the toolbar button opens a popup with the theme, the reading
  width (30-200rem; default 46rem), a Full width switch and a Syntax
  highlighting switch.
  Settings are saved and apply live to every open Markdown tab.
- Syntax highlighting for bash/sh, YAML (Kubernetes, Helm, Ansible),
  Terraform/HCL, JSON, Go, Python and Dockerfile fenced code; switch it off
  in the popup.
- GitHub-ish typography, code blocks, tables; Auto (follows the OS), Light or
  Dark theme.

## Security

This is the point of the project.

- **Two permissions: `storage` and `activeTab`.** `storage` only remembers the
  settings: the popup's (reading width, Full width switch, theme name and
  highlight switch) and the table of contents width you drag on the page.
  `activeTab` only lets the popup read the address of the tab you clicked it
  on, to recognise a GitHub Markdown file. No background script, no extension
  messaging; the popup and the pages share settings through storage. Settings
  are clamped numbers applied only to two CSS variables, and the theme and
  highlight switch are allowlisted attributes on `<html>`.
- **Highlighting stays inert and bounded.** A from-scratch, linear tokenizer
  (content/highlight.js) emits spans via `textContent` only; at most 20000
  highlighted spans per document, beyond that code blocks stay plain text.
- **One website: `raw.githubusercontent.com`.** It serves files as plain text
  with scripts blocked. `github.com` pages themselves are never read or
  changed; only the address of the tab you click on is used.
- **Narrow scope.** Runs only on local `file://` documents and
  `raw.githubusercontent.com` files ending in `.md`, `.markdown`, `.mdown` or
  `.mkd`, and only when the page is Firefox's plain-text viewer (`text/plain`
  or `text/markdown`, a single `<pre>`). Anything else is left untouched.
- **HTML is inert.** The DOM is built exclusively with `createElement()` and
  `textContent`. Any HTML in your document renders as literal text, never
  markup; only comments (`<!-- ... -->`) are left out, and **Raw** still shows
  them. `test/check.js` fails if an HTML sink (`innerHTML`, `outerHTML`,
  `insertAdjacentHTML`, `document.write`, `DOMParser`, `eval`, ...) appears.
- **No requests from rendering.** No `fetch`, no `XMLHttpRequest`, no `<img>`.
  Images render as `[image: alt]` text, and DNS prefetching is switched off on
  the rendered page, so Firefox does not look up the hosts of your links
  either: rendering a file triggers no requests. The GitHub click opens the
  file's own raw address in a normal tab.
- **Link allowlist.** Applies to inline and reference links alike. Only `#fragment`, relative, `http(s):` and `mailto:`
  links become anchors (`rel="noopener noreferrer nofollow"`). `javascript:`,
  `data:`, `file:`, `vbscript:`, protocol-relative `//`, `/` or `\` paths and
  Windows drive-letter paths (`c|/...`) render as plain text. A relative link
  can still point at another local file (`../notes.md`); nothing is opened
  unless you click it.
- **Raw is the original.** The raw view re-attaches Firefox's original `<pre>`
  node; the text is never rewritten.
- **Bounded cost.** The parser is linear with fixed scan windows and a step
  budget per character; input that exhausts it (crafted to stall the parser)
  is left raw, as are files over 2 MB (characters) and files that would create
  more than 200000 page elements, such as a table with that many cells.
  `test/check.js` times known adversarial inputs.

## Install

Needs Firefox 142 or later on desktop.

**Temporary (resets on browser restart):**

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.

**Then allow local files (once per install; not needed for GitHub files):**
Firefox blocks every extension from `file://` pages until you opt in
(`extensions.webextensions.fileSchemeAccess.requireOptIn`). Open
`about:addons` → **Simple MD Viewer** → **Permissions** and turn on
**Access local files on your computer**, then reload the Markdown tab. Until
then the page stays raw and the extensions menu shows "Can't read and change
data on this site".

**Permanent:** Firefox release builds only install signed add-ons. Signing your
own copy needs a (free) addons.mozilla.org account. Copies submitted as
**On your own** are never public and do not update themselves: repeat the steps
for a new version.

1. Download `simple-md-viewer-X.Y.Z.xpi` from the
   [latest release](https://github.com/icadariu/simple-md-viewer/releases/latest).
2. Submit it at <https://addons.mozilla.org/developers/addon/submit/distribution>,
   choosing **On your own**, then download the signed `.xpi`.
3. In `about:addons`, open the gear menu, choose **Install Add-on From File…**
   and pick the signed `.xpi`.
4. Allow local files as described above.

Firefox Developer Edition, Nightly or ESR can instead install the unsigned
`.xpi` from the GitHub release, or from `make build`
(`dist/simple-md-viewer-<version>.xpi`), after setting
`xpinstall.signatures.required` to `false` in `about:config`.

Run `make` to list all targets.

## Versions

The git tag is the version: `make build` on a `vX.Y.Z` tag stamps `X.Y.Z` into
the packaged manifest. `manifest.json` in the repo always says `0.0.0`, so an
add-on showing 0.0.0 in `about:addons` is a development build. Release notes
are on the GitHub releases page; see [RELEASING.md](RELEASING.md) for the steps.

## Usage

1. Open a local Markdown file (`file:///path/to/notes.md`).
2. It renders automatically. Click **Raw** to see the original file, then
   **Rendered** to go back. When the file has headings, a table of contents
   appears on the left; drag its right edge to resize it. Click the
   Simple MD Viewer toolbar button to open the popup and set the theme, reading width or Full
   width; open Markdown tabs reflow live and the settings are remembered.

For a file on GitHub, open its page and click the Simple MD Viewer toolbar
button: the rendered file opens in a new tab. In private repos you need to be signed in to
GitHub, and relative links from the rendered file may not open. If the new tab
stays raw, check that `raw.githubusercontent.com` is allowed under
`about:addons` → **Simple MD Viewer** → **Permissions**.

(If you reload the add-on in `about:debugging`, reload already-open tabs too.)

## Test

```sh
make test          # or: node test/check.js && node test/release.js
make test-firefox  # the packaged extension in a headless Firefox
make lint          # Mozilla's add-on linter; downloads web-ext
```

Checks the link allowlist, image placeholders, the no-HTML-sink and
permission and site-access invariants, the render/raw toggle and the popup
against a minimal fake DOM, then the release scripts and the packaged version.
`make test-firefox` installs the package in a throwaway Firefox profile and
opens real local files: rendering, the Raw button, a popup setting, and that
opening a file makes no request. CI runs both.

## Supported Markdown

- Headings (`#` … `######`, setext), paragraphs, thematic breaks (`---`)
- Bold, italic, bold+italic, strikethrough (`~~text~~`)
- Inline code, fenced (```` ``` ```` / `~~~`) and indented code blocks
  (fenced blocks are highlighted for the languages listed above)
- Blockquotes, ordered and unordered lists (nestable)
- GitHub alerts (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`); as on
  GitHub, not inside a list or another quote
- Task lists (`- [ ]`, `- [x]`) as read-only checkboxes
- Tables (GFM pipe syntax, with alignment)
- Links `[text](url)`, autolinks, images (as `[image: alt]` text)
- Reference links `[text][label]`, `[label][]`, `[label]`, and the same forms
  for images (`![alt][label]`). A label, and a `[label]: url "title"`
  definition, must fit on one line; titles are ignored. Past 10000
  definitions, or with a URL over 1000 characters, a definition shows as text
- Footnotes (`[^label]` and `[^label]: text`), numbered by first use and listed
  at the end with links both ways; indent further paragraphs by four spaces
- Hard line breaks (two trailing spaces or backslash)

## Not supported

By design:

- Raw HTML passthrough — HTML tags stay visible as text, comments are hidden.
- Export.

Not yet:

- Images — they show as `[image: alt]` text; nothing is loaded from disk or
  network ([#5](https://github.com/icadariu/simple-md-viewer/issues/5)).

## Files

```
simple-md-viewer/
├── manifest.json        MV3 manifest: content script + toolbar popup, permissions, matched pages
├── content/
│   ├── parser.js        Markdown parser; DOM via createElement/textContent only
│   ├── highlight.js     Code tokenizer for fenced blocks; spans via textContent only
│   ├── content.js       Swaps in the rendered tree; Raw/Rendered toggle, ToC
│   └── style.css        Light/dark styling, scoped to pages it transformed
├── popup/
│   └── popup.html / popup.js  Toolbar popup: saved settings, GitHub file click
├── icons/               Add-on icons (48, 96, 128)
├── docs/                README screenshots, demo.md and the script that takes them
├── Makefile             make build / lint / test / release / screenshots
├── .github/             CI and release workflows and their scripts
└── test/
    ├── check.js         Zero-dependency regression check (node)
    ├── firefox.js       The packaged extension in a real headless Firefox (node, firefox)
    ├── release.js       Release scripts and packaging check (node, git, make, zip)
    └── test.md          Fixture: every supported construct, incl. syntax highlighting
```

## License

MIT, see [LICENSE](LICENSE).
