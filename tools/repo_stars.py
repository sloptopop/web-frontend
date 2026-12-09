#!/usr/bin/env python3
"""Put each story's GitHub star count in the top-right corner of its panel.

Finds every story panel (<h3 class="story__title"><a href="https://github.com/
OWNER/REPO">) in pages/index.html and public/lang/*.html, asks GitHub for the
repository's stargazers_count (gh api, so real numbers only), and writes a
badge as the panel's first child:

    <a class="story__stars" href="https://github.com/OWNER/REPO/stargazers"
       title="128,431 GitHub stars on 9 Dec 2026">★ 128k</a>

Running it again refreshes the counts (old badges are replaced). Afterwards
run node tools/home_critical.mjs to rebuild public/index.html.

Usage: python3 tools/repo_stars.py
"""
from __future__ import annotations

import datetime as dt
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = [ROOT / "pages" / "index.html", *sorted((ROOT / "public" / "lang").glob("*.html"))]
TITLE = re.compile(r'(<div class="explorer__panel story" id="[^"]+">\s*)(?:<a class="story__stars"[^>]*>[^<]*</a>\s*)?'
                   r'(<h3 class="story__title"><a href="https://github\.com/([\w.-]+/[\w.-]+)"[^>]*>)')


def short(n: int) -> str:
    if n < 1000:
        return str(n)
    if n < 10_000:
        return f"{n / 1000:.1f}".rstrip("0").rstrip(".") + "k"
    return f"{round(n / 1000)}k"


def stars(repo: str) -> int:
    out = subprocess.run(["gh", "api", f"repos/{repo}", "--jq", ".stargazers_count"],
                         capture_output=True, text=True, check=True)
    return int(out.stdout.strip())


def main() -> int:
    repos = sorted({m.group(3) for f in FILES for m in TITLE.finditer(f.read_text(encoding="utf-8"))})
    if not repos:
        print("no story panels found", file=sys.stderr)
        return 1
    counts = {r: stars(r) for r in repos}
    today = dt.date.today()
    when = f"{today.day} {today:%b %Y}"
    for f in FILES:
        text = f.read_text(encoding="utf-8")

        def badge(m: re.Match) -> str:
            n = counts[m.group(3)]
            return (f'{m.group(1)}<a class="story__stars" href="https://github.com/{m.group(3)}/stargazers" '
                    f'title="{n:,} GitHub stars on {when}">★ {short(n)}</a>\n        {m.group(2)}')

        new = TITLE.sub(badge, text)
        if new != text:
            f.write_text(new, encoding="utf-8")
    print(json.dumps({r: counts[r] for r in repos}, indent=0)[:2000])
    print(f"{len(repos)} repositories, {len(FILES)} files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
