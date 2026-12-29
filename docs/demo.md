# Simple MD Viewer

Renders local and GitHub **Markdown** files in Firefox as clean HTML. Open any
`file:///path/to/notes.md` and it renders automatically.

## Why

1. Two permissions, one website, no background script.
2. HTML in your document stays inert: built with `createElement` only.
3. One button flips back to the raw file, untouched.

## Install

```sh
web-ext build --ignore-files "test/**" "docs/**" Makefile
```

| Extension     | Rendered | Notes             |
|:--------------|:--------:|------------------:|
| `.md`         | yes      | most common       |
| `.markdown`   | yes      | long form         |
| `.mdown/.mkd` | yes      | rare, still works |

> Firefox blocks extensions from `file://` pages until you turn on
> **Access local files on your computer** in `about:addons`.

See the [Firefox extension docs](https://developer.mozilla.org/docs/Mozilla/Add-ons/WebExtensions).
