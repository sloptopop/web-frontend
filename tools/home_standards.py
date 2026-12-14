#!/usr/bin/env python3
"""Writes the home page's standards section (pages/index.html, between
`<section class="cover-home"` and its `</section>`) from the built catalogue
overview public/compliance.html, so every number comes from the data
(SITE-STANDARDS-MIX, owner 2026-12-12):
  * the intro counts every framework of every group (regulations, standards,
    control frameworks, catalogues) and every point in them;
  * the cards are a mix of the best-known regulations, standards and
    frameworks; a pick that is not in the catalogue, or has no points, is left
    out, never invented, and so is one with nothing in Free or Detect.
Card labels are cumulative per plan (each plan includes the ones below), bar
segments exclusive, as the home cards always were. The overview's points that
are "Detect, coming" are claimed by no plan yet, so a card counts them only
where everything counts, in Enterprise. Run, then
node tools/home_critical.mjs to rebuild public/index.html.
    python3 -I tools/home_standards.py [--check]"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLANS = ["free", "detect", "transform", "enterprise"]
NAMES = {"free": "Free", "detect": "Detect", "transform": "Transform (beta, invite only)",
         "enterprise": "Enterprise (beta, invite only)"}
# (catalogue key, kind shown on the card), in display order: regulations,
# standards, frameworks, the order the heading cycles through. Owner 2026-12-12:
# no all-zero cards, so a pick shows only when Free + Detect cover at least one point.
PICK = [
    ("us-hipaa-security", "Regulation"), ("eu-cra", "Regulation"), ("eu-dora", "Regulation"),
    ("intl-owasp-top10", "Standard"), ("intl-owasp-asvs", "Standard"), ("intl-cwe", "Standard"),
    ("us-nist-csf", "Framework"), ("us-nist-800-53", "Framework"),
]
ROW = re.compile(r'<tr><th scope="row"><a href="/compliance/([^"]+)">([^<]+)</a>.*?</th>(.*?)</tr>', re.S)


def read_catalogue(text):
    """{key: (short name, [points, free, detect, transform, enterprise], unit)}, frameworks, points.
    Every framework row of the overview counts once, however the page groups
    them (by kind or by region)."""
    rows, frameworks, points = {}, 0, 0
    for key, short, cells in ROW.findall(text):
        if key in rows:
            continue
        nums = [int(x.replace(",", "")) for x in re.findall(r'<td class="num">([\d,]+)', cells)]
        unit = re.search(r'cover__unit">([^<]+)', cells)
        if len(nums) == 6:  # points, Free, Detect, "Detect, coming", Transform, Enterprise
            nums = nums[:3] + [nums[4], nums[5] + nums[3]]
        frameworks += 1
        if len(nums) == 5 and unit:
            points += nums[0]
            if sum(nums[1:]) != nums[0]:
                sys.exit(f"home_standards: {key}: plans do not add up to its points")
            rows[key] = (html.unescape(short), nums, unit.group(1))
    if not rows:
        # fails closed: an overview without per-plan columns (points, Free,
        # Detect, Transform, Enterprise and a unit) leaves the page untouched
        sys.exit("home_standards: no per-plan catalogue rows in public/compliance.html")
    return rows, frameworks, points


def card(key, kind, short, nums, unit):
    pts, ex = nums[0], dict(zip(PLANS, nums[1:]))
    cum, run = {}, 0
    for p in PLANS:
        run += ex[p]
        cum[p] = run
    x, rects = 0, []
    for p in PLANS:
        w = max(round(1000 * ex[p] / pts), 8 if ex[p] else 0)
        if p == "enterprise":
            w = max(1000 - x, 0)
        rects.append(f'<rect class="bar__{p}" x="{x}" width="{w}" height="14"></rect>')
        x += w
    aria = f"Free covers {cum['free']}, Detect {cum['detect']}, {NAMES['transform']} {cum['transform']}, {NAMES['enterprise']} {cum['enterprise']}, of {pts:,} {unit}"
    line = " ".join(f'<span class="key key--{p}"><strong>{cum[p]:,}</strong> {NAMES[p]}</span>' for p in PLANS)
    e = html.escape
    return (f'    <li class="fw-card"><a href="/compliance/{e(key)}"><span class="fw-card__kind">{kind}</span>'
            f'<span class="fw-card__name">{e(short)}</span><span class="fw-card__count">{pts:,} {e(unit)}</span>'
            f'<svg class="bar" viewBox="0 0 1000 14" preserveAspectRatio="none" role="img" aria-label="{aria}">{"".join(rects)}</svg>'
            f'<span class="fw-card__line">{line}</span></a></li>')


def section(rows, frameworks, points):
    cards = "\n".join(card(k, kind, *rows[k]) for k, kind in PICK if k in rows and rows[k][1][1] + rows[k][1][2])
    return f'''<section class="cover-home" id="compliance" aria-labelledby="cover-home-title">
  <div class="section-head">
    <p class="eyebrow">Compliance</p>
    <h2 id="cover-home-title"><span class="visually-hidden">Does your code meet the regulations, standards and frameworks?</span><span aria-hidden="true">Does your code meet the <span class="cover-type"></span></span></h2>
    <p>At sloptopop we utilize a large network of experts and partners in technical and security standards across the world to deliver guarantees. We keep up with the latest standards and our detection can be seen in code with {points:,} requirements from {frameworks} regulations, standards and frameworks.</p>
  </div>
  <ul class="fw-grid">
{cards}
  </ul>
  <p class="cover-home__all"><a class="button button--pop" href="/compliance">See every regulation, standard and framework</a></p>
</section>'''


def main():
    rows, frameworks, points = read_catalogue((ROOT / "public" / "compliance.html").read_text(encoding="utf-8"))
    page_path = ROOT / "pages" / "index.html"
    page = page_path.read_text(encoding="utf-8")
    old = re.search(r'<section class="cover-home" id="compliance".*?</section>', page, re.S)
    if not old:
        sys.exit("home_standards: no standards section in pages/index.html")
    new = page[:old.start()] + section(rows, frameworks, points) + page[old.end():]
    missing = [k for k, _ in PICK if k not in rows or not rows[k][1][1] + rows[k][1][2]]
    print(f"home_standards: {frameworks} frameworks, {points:,} points; cards {len(PICK) - len(missing)}; left out (not in catalogue or Free+Detect 0): {missing or 'none'}", file=sys.stderr)
    if "--check" in sys.argv[1:]:
        sys.exit(0 if new == page else 1)
    page_path.write_text(new, encoding="utf-8")


if __name__ == "__main__":
    main()
