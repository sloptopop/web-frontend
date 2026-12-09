#!/usr/bin/env python3
"""Random scenes for the home page's dot art (no script, no extra request).

The art is elements in the page, styled by public/assets/style.css
(hero-field). A scene is only custom properties and keyframes: for each of the
hero's 11 mirror columns a home, colour, size, breathing offset and a wander
route; and for the closing section six green blobs. tools/home_critical.mjs
inlines one scene into each page variant; the server picks a variant per
request.

Rules kept from the earlier art:
- every dot on a grid dot (positions are whole 12px steps; CSS rounds too);
- mirrors stay clear of the text (middle columns above or below it);
- one snake at a time, moving one dot per 1/6 s, steady, no pauses;
- a mirror breathes about once a second (CSS hero-breathe, 3 steps / 3.3 s).

Usage: python3 tools/hero_scene.py [--variants 8] [--seed N]
"""
from __future__ import annotations

import argparse
import random
from pathlib import Path

CELL = 12
CYCLE = 120.0  # seconds; the wander animation's length (style.css)
SPEED = 6.0  # cells per second
POUR = 1.2  # seconds for a mirror to pour into a snake / curl up again
RED, BLUE = "#e8002b", "#1747c9"
CENTRAL = (4, 5, 6)  # columns under the text


def px(cells: int) -> str:
    return f"{cells * CELL}px"  # "0px", not "0": it is added to lengths in calc()


def num(v: float) -> str:
    return f"{v:.1f}".rstrip("0").rstrip(".")


def pct(t: float) -> str:
    return f"{100 * t / CYCLE:.2f}".rstrip("0").rstrip(".") + "%"


# Two shared routes, so a scene only names each mirror's direction and start:
# out (x leg, then y leg), and back one minute later (y leg, then x leg).
ROUTES = {"c": (2, 3), "o": (2, 12)}  # cells: middle columns / outer columns
HOLD = 60.0  # seconds between a mirror's out and back moves


def route_css() -> str:
    out = []
    H = "--x:var(--hx);--y:var(--hy)"
    A = "--x:calc(var(--hx) + var(--ax));--y:calc(var(--hy) + var(--ay))"
    X = "--x:calc(var(--hx) + var(--ax));--y:var(--hy)"
    eps = CYCLE * 0.0001
    for name, (dx, dy) in ROUTES.items():
        tx, arrive = dx / SPEED, (dx + dy) / SPEED
        ty = dy / SPEED
        out.append(
            f"@keyframes w{name}{{0%{{{H}}}{pct(tx)}{{{X}}}{pct(arrive)},{pct(HOLD)}{{{A}}}"
            f"{pct(HOLD + ty)}{{{X}}}{pct(HOLD + arrive)},100%{{{H}}}}}"
        )
        # pour within POUR seconds; a keyframe only when the move is longer
        def pour(t0: float) -> str:
            return f"{pct(t0 + POUR)}{{--k:0}}" if POUR < arrive else ""

        out.append(
            f"@keyframes b{name}{{0%{{--k:1;{H}}}{pour(0)}{pct(arrive)}{{--k:0;{H}}}"
            f"{pct(arrive + eps)}{{{A}}}{pct(arrive + POUR)},{pct(HOLD)}{{--k:1}}{pour(HOLD)}"
            f"{pct(HOLD + arrive)}{{--k:0;{A}}}{pct(HOLD + arrive + eps)}{{{H}}}{pct(HOLD + arrive + POUR)},100%{{--k:1}}}}"
        )
    # route and step size per column kind; a mirror only names its signs
    sel = ".home-hero__col{k} .home-hero__mirror"
    for name, k in (("o", ""), ("c", ":nth-child(n + 5):nth-child(-n + 7)")):
        dx, dy = ROUTES[name]
        out.append(f"{sel.format(k=k)}{{--w:w{name};--wb:b{name};--ax:calc(var(--sx) * {dx * CELL}px);--ay:calc(var(--sy) * {dy * CELL}px)}}")
    return "".join(out)


class Mirror:
    def __init__(self, k: int, rng: random.Random, colour: str):
        self.k = k
        self.colour = colour
        self.rx = rng.uniform(2.0, 3.4)
        self.ry = self.rx * rng.uniform(1.0, 1.3)
        self.central = k in CENTRAL
        self.route = "c" if self.central else "o"
        self.side = rng.choice((-1, 1))
        lo, hi = (-3, 0) if k == 3 else (0, 3) if k == 7 else (-3, 3)  # beside the text: outwards
        self.x = rng.randint(lo, hi)
        dx, dy = ROUTES[self.route]
        self.ax = rng.choice([s for s in (-dx, dx) if lo <= self.x + s <= hi])
        if self.central:  # y = cells past the band, on the mirror's side of the text
            self.y = rng.choice((0, 1, 3, 4))
            self.ay = dy if self.y + dy <= 4 else -dy
        else:
            self.y = rng.randint(-18, 18)
            self.ay = rng.choice([s for s in (-dy, dy) if -18 <= self.y + s <= 18])

    def ycss(self) -> str:
        if not self.central:
            return px(self.y)
        if self.side < 0:
            return f"calc(-1 * (var(--band) + {36 + self.y * CELL}px))"
        return f"calc(var(--band) + {36 + self.y * CELL}px)"

    def duration(self) -> float:
        dx, dy = ROUTES[self.route]
        return (dx + dy) / SPEED + POUR


def hero_css(rng: random.Random) -> str:
    colours = [RED, BLUE] + [rng.choice((RED, BLUE)) for _ in range(9)]
    rng.shuffle(colours)
    mirrors = [Mirror(k, rng, colours[k]) for k in range(11)]
    order = mirrors[:]
    rng.shuffle(order)
    # out moves one at a time inside the first minute; back moves repeat that
    # order a minute later, so they never overlap either
    start: dict[int, float] = {}
    t = rng.uniform(0.5, 2.0)
    for m in order:
        if t + m.duration() > HOLD - 0.5:
            break
        start[m.k] = t
        t += m.duration() + rng.uniform(1.0, 2.5)
    out = [route_css()]
    for m in mirrors:
        props = [
            f"--hx:{px(m.x)}", f"--hy:{m.ycss()}", f"--c:{m.colour}",
            f"--rx:{num(m.rx)}", f"--ry:{num(m.ry)}", f"--bd:-{rng.uniform(0, 3.3):.1f}s",
        ]
        if m.k in start:
            ay = m.ay * (m.side if m.central else 1)
            props += [f"--sx:{1 if m.ax > 0 else -1}", f"--sy:{1 if ay > 0 else -1}", f"--d:{start[m.k]:.1f}s"]
        else:  # its move did not fit in the minute: it stays a mirror
            props += ["--w:none", "--wb:none"]
        out.append(f".home-hero__col:nth-child({m.k + 1}) .home-hero__mirror{{{';'.join(props)}}}")
    return "".join(out)


def final_css(rng: random.Random) -> str:
    """Six green blobs: two above and two below the text (every screen), two
    beside it (wide screens; cut off on narrow ones, never over the text)."""
    out = []
    spots = [
        (rng.randint(-10, -2), -1), (rng.randint(2, 10), -1),
        (rng.randint(-10, -2), 1), (rng.randint(2, 10), 1),
    ]
    for n, (x, side) in enumerate(spots, 1):
        r = rng.uniform(1.6, 2.4)
        dy = rng.randint(0, 2) * CELL
        out.append(
            f".home-final__blobs s:nth-child({n}){{--x:{x * CELL}px;--y:{f"calc(-1 * (var(--band) + {dy}px))" if side < 0 else f"calc(var(--band) + {dy}px)"};"
            f"--rx:{num(r)};--ry:{num(r * rng.uniform(1.0, 1.2))};--bd:-{rng.uniform(0, 3.3):.1f}s}}"
        )
    for n, sx in ((5, -1), (6, 1)):
        r = rng.uniform(1.8, 2.6)
        out.append(
            f".home-final__blobs s:nth-child({n}){{--x:{sx * rng.randint(52, 62) * CELL}px;--y:{rng.randint(-4, 4) * CELL}px;"
            f"--rx:{num(r)};--ry:{num(r * rng.uniform(1.0, 1.2))};--bd:-{rng.uniform(0, 3.3):.1f}s}}"
        )
    return "".join(out)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--variants", type=int, default=8)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "pages" / "scenes"))
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("scene-*.css"):
        old.unlink()
    base = a.seed if a.seed is not None else random.SystemRandom().randrange(1 << 30)
    for v in range(1, a.variants + 1):
        rng = random.Random(f"{base}-{v}")
        (out / f"scene-{v}.css").write_text(hero_css(rng) + final_css(rng) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
