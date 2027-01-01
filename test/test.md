# Simple MD Viewer — syntax fixture

This page exercises **every** supported construct. Open it via `file://` in Firefox
with the extension loaded (`about:debugging` → Load Temporary Add-on).

## Heading level 2

### Heading level 3

#### Heading level 4

##### Heading level 5

###### Heading level 6

Setext heading 1
================

Setext heading 2
----------------

## Emphasis

**bold stars**, __bold underscores__, *italic stars*, _italic underscores_,
***bold italic***, ~~struck through~~, and `inline code` with a literal ** inside.

Escapes (must show backslash content literally): \*not italic\*, \`not code\`,
\[not a link\], \#not a heading\_, 25\% off, \$50 and \| are literal too.

## Links (security checks)

- Absolute: [MDN](https://developer.mozilla.org/)
- Fragment: [back to top](#simple-md-viewer--syntax-fixture)
- Mailto: [email](mailto:someone@example.com)
- Relative: [sibling doc](./other.md)
- Bare autolinks: https://example.com/bare-link and www.example.com/www
- Angle autolink: <https://example.com/angled>
- **Must render as plain text, no anchor:** [click me](javascript:alert(1))
- **Must render as plain text, no anchor:** [xss](data:text/html,<script>alert(1)</script>)
- **Must render as plain text, no anchor:** [local](file:///etc/passwd)
- Reference links: [full][mdn], [mdn][], [MDN], and ![a badge][mdn] as a placeholder
- **Must render as plain text, no anchor:** [reference to javascript][bad]
- **Must stay literal:** [no such label][nope]

[mdn]: https://developer.mozilla.org/ "definitions are not shown"
[bad]: javascript:alert(1)

## Images (must become 🖼 placeholders — zero network requests)

![Sunset over hills](https://example.invalid/track-pixel.png)
![](./images/diagram.png)

## Raw HTML must be inert literal text

<script>alert('xss')</script>
<b>this is not bold</b> & <img src="x" onerror="alert(1)">

<!-- must not show -->
Comments are hidden<!-- must not show -->, except in code: `<!-- shown -->`.

## Lists

- Item one
- Item two
  - Nested bullet a
    - Double nested b
  - Nested bullet c
- Item three with continuation line
  merged into the same paragraph.

- [ ] Open task
- [x] Done task with **bold**
  - [ ] Nested task

- [x] Task with a second paragraph

  The second paragraph.

1. First
2. Second
   1. Nested ordered
   2. Nested ordered two
3. Third with **bold**

- Indented with tabs
	- Nested with one tab
		- Nested with two tabs

	A second paragraph of the first item.

	```sh
	make	# the tab before this comment stays
	```

Text between the list and the code.

	A tab-indented code block.

## Code

```js
const dangerous = "<script>alert(1)</script>";
// verbatim, no highlighting, no parsing
```

~~~
tilde fence, no info string
~~~

```yaml title="values.yaml" {1,3}
replicas: 3 # only the first word of the info string is used: yaml
```

Indented code block:

    function indented() {
      return "<b>literal</b>";
    }

## Blockquote

> Quoted paragraph with **bold** and a [link](https://example.com).
>
> > Deeply nested quote.
>
> Back to level one.

## Alerts

> [!NOTE]
> A note with **bold** and a [link](https://example.com).

> [!TIP]
> A tip with a list:
>
> - one
> - two

> [!IMPORTANT]
> An important point.

> [!WARNING]
> A warning with `code`.

> [!CAUTION]
> A caution.

**Must stay a plain quote** (unknown label):

> [!OTHER]
> Not an alert.

## Table (alignment)

| Left | Center | Right | Default |
|:-----|:------:|------:|---------|
| a | b | c | d |
| longer cell here | ✨ | 12345 | `code` |

## Footnotes

A first footnote[^one], a second[^two], and the first again[^one]. Undefined stays text: [^nope].

[^one]: The first note, with **bold** and a [link](https://example.com).
[^two]: The second note.

    Its second paragraph, with `code`.

## Horizontal rules

---

***

___

## Line break

This line ends with two spaces (break below).  
This is a backslash break at EOL.\
Next line.

## Syntax highlighting

Every block below should show colored comments, strings, numbers, keywords,
keys and variables. Blocks under "Must stay plain" must render uncolored.

### bash

```bash
#!/usr/bin/env bash
set -euo pipefail
export KUBECONFIG="${HOME}/.kube/config" # comment after a space
for ns in default kube-system; do
  if kubectl get pods -n "$ns" | grep -q CrashLoop; then
    echo "bad pods in $ns: $1 $# $?"
  fi
done
echo 'single $quotes stay literal' a#b not-a-comment
retries=3; timeout=30.5
```

```sh
curl -sSf -H "Authorization: Bearer $TOKEN" https://example.com/api # sh alias
```

```console
$ terraform plan -out=tfplan # console alias
```

### yaml (Kubernetes)

```yaml
# Deployment
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
  labels:
    app: web
spec:
  replicas: 3
  template:
    spec:
      containers:
        - name: web
          image: "nginx:1.27"
          ports:
            - containerPort: 8080
          env:
            - name: DEBUG
              value: 'false'
          readinessProbe: null
          enabled: true # keyword values
```

### yml (GitHub Actions / Ansible)

```yml
on:
  push:
    branches: [main]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: make test
- hosts: web
  become: true
  tasks:
    - name: Install nginx
      ansible.builtin.apt: { name: nginx, state: present }
```

### hcl / terraform

```hcl
terraform {
  required_version = ">= 1.6"
}

resource "aws_s3_bucket" "logs" {
  bucket        = "my-logs-${var.env}"
  force_destroy = false
  tags = {
    Owner = "sre" # hash comment
  }
}

/* block
   comment */
variable "replicas" {
  type    = number
  default = 3 // slash comment
}
```

```tf
output "bucket_arn" {
  value = aws_s3_bucket.logs.arn
}
```

### json

```json
{
  "name": "simple-md-viewer",
  "version": 1,
  "ratio": 0.75,
  "tags": ["sre", "k8s"],
  "enabled": true,
  "parent": null,
  "nested": { "key": "value" }
}
```

### go

```go
package main

import "fmt"

// main prints a greeting.
func main() {
	n := 42
	raw := `multi
line raw string`
	r := 'x' /* rune */
	if n > 0 && r != 0 {
		fmt.Println("hello", n, raw)
	}
}
```

### python

```python
import os

def handler(event, context=None):
    """Docstring: shortcut, tokenized line by line."""
    retries = 3
    if event.get("debug") is True:  # comment
        return {'status': 200, "env": os.environ.get("ENV")}
    return None
```

### dockerfile

```dockerfile
FROM alpine:3.20 AS build
ARG VERSION=1.2.0
RUN apk add --no-cache curl \
    && echo "built $VERSION" # comment
COPY --from=build /out /app
ENTRYPOINT ["/app/server", "--port", "8080"]
```

### Known shortcuts (tokenized line by line)

```bash
cat <<EOF > /tmp/x
heredoc body with "quotes" and # hash
EOF
```

```yaml
script: |
  echo "block scalar line"
  key: looks like a key but is text
```

### Must stay plain

```ruby
puts "unknown language: no colors"
```

```
no info string: no colors
```
