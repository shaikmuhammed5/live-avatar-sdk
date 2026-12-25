"""Inline shared files (renderer.js, base.css) into every page, so pages also work opened from disk.

A page asks for a file with <script src="renderer.js"></script> or <link rel="stylesheet" href="base.css">.
The first run swaps that tag for a marked inline copy; later runs refresh the copy.
Run after editing a shared file:  python sync_renderer.py
"""
import pathlib
import re

HERE = pathlib.Path(__file__).parent
SHARED = ("renderer.js", "base.css", "clean-controls.css", "clean-controls.js")


def block(name: str, code: str) -> str:
    tag = "style" if name.endswith(".css") else "script"
    return f"<!-- inline:{name}:start -->\n<{tag}>\n{code}</{tag}>\n<!-- inline:{name}:end -->"


def sync(html: str, name: str, code: str) -> str:
    start, end = f"<!-- inline:{name}:start -->", f"<!-- inline:{name}:end -->"
    if start in html:
        pattern = re.compile(re.escape(start) + r".*?" + re.escape(end), re.S)
        return pattern.sub(lambda _: block(name, code), html)
    tag = f'<link rel="stylesheet" href="{name}">' if name.endswith(".css") else f'<script src="{name}"></script>'
    return html.replace(tag, block(name, code))


def main() -> None:
    sources = {n: (HERE / n).read_text(encoding="utf-8") for n in SHARED if (HERE / n).exists()}
    for page in sorted(HERE.glob("*.html")):
        html = page.read_text(encoding="utf-8")
        out = html
        for name, code in sources.items():
            out = sync(out, name, code)
        if out != html:
            page.write_text(out, encoding="utf-8")
            print(f"synced {page.name}")


if __name__ == "__main__":
    main()
