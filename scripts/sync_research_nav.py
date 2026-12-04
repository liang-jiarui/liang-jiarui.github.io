#!/usr/bin/env python3
"""Render the same navigation on every ResearchStarter gallery that shares a header."""

import argparse
import json
import re
from html import escape
from pathlib import Path

NAV_ROOT = "/research-starter/"
MANIFEST = "research-starter/hub-nav.json"
STYLESHEET = f'  <link rel="stylesheet" href="{NAV_ROOT}hub-nav.css?v=shared-menu" data-research-nav>\n'
NAV = re.compile(r'<nav\b[^>]*\bclass="research-nav"[^>]*>[\s\S]*?</nav>')
INLINE_STYLE = re.compile(r'[ \t]*<style\s+data-research-nav\b[^>]*>[\s\S]*?</style>\s*\n?')
STYLE_LINK = re.compile(r'[ \t]*<link\b[^>]*href="[^"]*hub-nav\.css(?:\?[^"]*)?"[^>]*>\s*\n?')
GALLERIES = {
    "home": "research-starter/index.html",
    "emh": "EarthModelHub/docs/simulations/index.html",
    "obshub": "ObservationHub/docs/observations/index.html",
    "mlhub": "MachineLearningHub/docs/gallery/index.html",
    "papers": "research-starter/papers/index.html",
    "paper-replicates": "research-starter/paper-replicates/index.html",
    "reports": "EarthModelHub/docs/simulations/reports/index.html",
}


def navigation(items, active):
    def anchor(item):
        attrs = [f'href="{escape(item["url"], quote=True)}"', f'data-hub="{escape(item["id"], quote=True)}"']
        if item["id"] == "home":
            attrs.append('class="research-nav__home"')
        if item["id"] == "papers":
            attrs.append('data-paper-library')
        if item["id"] == active:
            attrs.append('aria-current="page"')
        return f'<a {" ".join(attrs)}>{escape(item["label"])}</a>'

    links = "\n".join("      " + anchor(item) for item in items[1:])
    return (
        f'<nav data-research-nav class="research-nav" data-page="{active}" aria-label="Research galleries">\n'
        f'  <div class="research-nav__inner">\n    {anchor(items[0])}\n'
        f'    <div class="research-nav__hubs">\n{links}\n    </div>\n  </div>\n</nav>'
    )


def synchronize(root, check):
    items = json.loads((root / MANIFEST).read_text(encoding="utf-8"))
    ids = [item["id"] for item in items]
    if len(ids) != len(GALLERIES) or set(ids) != set(GALLERIES) or ids[0] != "home":
        raise ValueError("The navigation must start with ResearchStarter and list each gallery once.")
    pages = [(root / path, key) for key, path in GALLERIES.items()]
    pages.extend((page, "paper-replicates") for page in sorted(
        (root / "research-starter/paper-replicates/reports").glob("*/index.html")
    ))
    pending = []
    for path, active in pages:
        original = path.read_text(encoding="utf-8")
        updated, matches = NAV.subn(lambda _: navigation(items, active), original)
        if matches != 1 or updated.count("</head>") != 1:
            raise ValueError(f"Expected one gallery header in {path.relative_to(root)}")
        updated = INLINE_STYLE.sub("", updated)
        updated = STYLE_LINK.sub("", updated)
        updated = updated.replace("</head>", STYLESHEET + "</head>", 1)
        if updated != original:
            pending.append((path, updated))
    if check and pending:
        for path, _ in pending:
            print(f"Navigation differs in {path.relative_to(root)}")
        return 1
    for path, content in pending:
        path.write_text(content, encoding="utf-8")
    print(f"Shared navigation verified on {len(pages)} pages.")
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Check gallery pages without making changes")
    args = parser.parse_args()
    raise SystemExit(synchronize(Path(__file__).resolve().parents[1], args.check))
