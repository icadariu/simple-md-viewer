#!/usr/bin/env bash
# Regenerate docs/raw.png and docs/rendered.png from docs/demo.md.
# A page mimicking Firefox's plain-text viewer (body > single pre) loads the real
# content/ scripts and CSS, so the shots show exactly what the extension renders,
# without needing web-ext or a signed build. A local server hands the page out as
# /<name>/demo.md: content.js only acts on a path that ends in a Markdown extension.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=$PWD
# ponytail: temp dir inside the repo, not /tmp: snap Firefox has a private /tmp and no dot-dir access.
tmp=$(mktemp -d "$repo/shots-tmp.XXX")
server=
trap '[ -z "$server" ] || kill "$server"; rm -rf "$tmp"' EXIT

md=$(sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' docs/demo.md)
# Outside the extension there is no browser.storage: stand in with the defaults content.js asks for.
cat > "$tmp/storage.js" <<'JS'
window.browser = { storage: {
  local: { get: (d) => Promise.resolve(d), set: () => Promise.resolve() },
  onChanged: { addListener() {} },
} };
// content.js refuses text/html; the real viewer reports the type of the file.
Object.defineProperty(document, "contentType", { value: "text/markdown" });
JS
# content.js renders only after the async settings read, so wait for it before clicking Raw.
cat > "$tmp/raw.js" <<'JS'
const toRaw = () => document.querySelector(".mdreader-toggle").click();
if (document.body.classList.contains("mdreader-rendered")) toRaw();
else new MutationObserver((_, o) => {
  if (!document.body.classList.contains("mdreader-rendered")) return;
  o.disconnect();
  toRaw();
}).observe(document.body, { attributes: true });
JS

page() { # $1 = page name, $2 = extra <head> markup
  cat > "$tmp/$1.html" <<HTML
<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="/content/style.css">
<script src="/storage.js"></script>
<script defer src="/content/parser.js"></script>
<script defer src="/content/highlight.js"></script>
<script defer src="/content/content.js"></script>
$2
</head><body><pre style="white-space: pre-wrap">$md</pre></body></html>
HTML
}
page rendered ""
page raw "<script defer src=\"/raw.js\"></script>"

# Loopback only, on a free port: /<name>/demo.md is the page, plus the scripts it loads.
python3 - "$tmp" "$repo" <<'PY' &
import http.server, pathlib, sys
tmp, repo = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
FILES = {"/raw/demo.md": (tmp / "raw.html", "text/html; charset=utf-8"),
         "/rendered/demo.md": (tmp / "rendered.html", "text/html; charset=utf-8"),
         "/storage.js": (tmp / "storage.js", "text/javascript"), "/raw.js": (tmp / "raw.js", "text/javascript"),
         "/content/style.css": (repo / "content/style.css", "text/css"),
         **{"/content/" + f: (repo / "content" / f, "text/javascript") for f in ("parser.js", "highlight.js", "content.js")}}
class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in FILES:
            return self.send_error(404)
        body = FILES[self.path][0].read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", FILES[self.path][1])
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *args):
        pass
srv = http.server.HTTPServer(("127.0.0.1", 0), Handler)
(tmp / "port").write_text(str(srv.server_port))
srv.serve_forever()
PY
server=$!
for _ in $(seq 50); do [ -s "$tmp/port" ] && break; sleep 0.1; done
port=$(cat "$tmp/port")

for name in raw rendered; do
  mkdir "$tmp/profile-$name"
  firefox --headless --no-remote --profile "$tmp/profile-$name" --window-size=1100,820 \
    --screenshot "$repo/docs/$name.png" "http://127.0.0.1:$port/$name/demo.md"
done
