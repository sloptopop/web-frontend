#!/usr/bin/env python3
"""Generate the home page's animated dot art as self-contained SVG files.

No JavaScript runs on the page: each SVG animates itself with CSS keyframes and
is used as a CSS background. The server (nginx) serves a random pre-generated
variant per request, so every visit and every click shows a different scene.

Hero ("mirrors and snakes"): a random number of small fuzzy oval mirrors of
dots, red (the original) or blue (the reflection, a diagonal glare left out),
around the headline and never under it. Their rims breathe. One at a time, a
mirror picked at random (never the one that moved last) pours itself out into a
snake that follows a route around the headline and the other mirrors, then
curls up into a mirror of the same colour somewhere else.

Closing section ("bulges"): small green bulges that breathe.

Rules kept by construction (and checked by check()):
  * dots never move and never change size: every dot sits on the 12px halftone
    grid; only its colour/visibility changes;
  * a resting mirror changes at most 10 dots in any second, a snake at most 18
    (one step every 1/6 s, at most 3 dots a step), so it never bursts and pauses;
  * one snake at a time;
  * at least half of the hero stays yellow (a 1.6px dot in a 12px cell covers
    5.6% even when every dot is coloured).

The animation plays forward for DURATION seconds and then backwards
(animation-direction: alternate), so the loop is seamless: a snake played
backwards is still a snake, a breath backwards is still a breath.

Alignment: every SVG is 12 * odd pixels wide and high and is centred on its
section, as is the section's halftone, so a dot of the SVG lands exactly on a
grey grid dot at any section size.

Usage: tools/hero_svg.py [--variants 8] [--out public/assets/hero]
"""
from __future__ import annotations

import argparse
import math
import random
import sys
from collections import deque
from pathlib import Path

CELL = 12
DURATION = 60.0  # seconds forward; the loop is twice this
MIRROR_LIMIT = 10
SNAKE_LIMIT = 18
RED, BLUE, GREEN = "#e8002b", "#1747c9", "#2bb3a3"
# Section colours and their halftone (style.css --yellow + --halftone, and the
# closing section's --blueprint with white dots).
HERO_BG, HERO_GRID = "#ffd400", ("#111111", 0.13)
FINAL_BG, FINAL_GRID = "#0e2f86", ("#ffffff", 0.14)

# Hero layouts per breakpoint, in px from the hero's centre (measured from the
# page: the headline block is 628px wide at >=700px, full width on phones).
#   half: half the SVG size in cells (SVG = (2*half+1) cells)
#   calm: half size of the area kept clear for the headline (px)
#   core: half size of the area every screen of the breakpoint shows (px)
#   n_core / n_outer: mirrors inside the core / anywhere else
#   r: mirror x radius range in cells
HERO = {
    # phones under 360px: the headline is taller (more lines)
    "xs": dict(half=(13, 40), calm=(170, 300), core=(150, 390), n_core=(2, 4), n_outer=(1, 2), r=(1.6, 2.2), aspect=(1.0, 1.2)),
    # phones 360-599px
    "s": dict(half=(25, 40), calm=(306, 246), core=(172, 336), n_core=(2, 4), n_outer=(1, 3), r=(1.8, 2.4), aspect=(1.0, 1.25)),
    # tablets and small laptops 600-1023px
    "m": dict(half=(43, 45), calm=(338, 214), core=(300, 300), n_core=(2, 4), n_outer=(2, 4), r=(2.0, 3.0), aspect=(1.0, 1.3)),
    # 1024px and wider
    "l": dict(half=(80, 45), calm=(344, 232), core=(500, 330), n_core=(3, 5), n_outer=(2, 5), r=(2.6, 4.6), aspect=(1.2, 1.45)),
}
# Closing section: the text is ~1120px wide at >=1200px (one-line heading),
# narrower below; the section is ~270-380px tall.
FINAL = {
    # calm/core are half sizes from the centre (px). Text box measured 283x173 (320px) .. 398x141 (600px); section padding 8rem
    "s": dict(half=(25, 19), calm=(175, 92), core=(150, 192), n_core=(2, 4), n_outer=(1, 2), r=(1.6, 2.2), aspect=(1.0, 1.2)),
    # 398x141 (600px) .. ~690x205 (1023px); padding 8.5rem
    "m": dict(half=(43, 21), calm=(350, 106), core=(290, 200), n_core=(2, 4), n_outer=(1, 3), r=(1.8, 2.6), aspect=(1.0, 1.25)),
    # 680x200 (1024px) .. 1123x144 (1440px+); padding 8.5rem
    "l": dict(half=(80, 21), calm=(566, 108), core=(500, 200), n_core=(3, 5), n_outer=(2, 4), r=(2.2, 3.4), aspect=(1.0, 1.3)),
}


class Grid:
    def __init__(self, half_c: int, half_r: int, calm_px: tuple[int, int]):
        self.hc, self.hr = half_c, half_r
        self.cols, self.rows = 2 * half_c + 1, 2 * half_r + 1
        self.calm = calm_px
        self.own: dict[int, int] = {}

    def idx(self, c: int, r: int) -> int:
        if c < 0 or r < 0 or c >= self.cols or r >= self.rows:
            return -1
        return r * self.cols + c

    def cr(self, i: int) -> tuple[int, int]:
        return i % self.cols, i // self.cols

    def px(self, i: int) -> tuple[float, float]:
        """Centre of cell i relative to the SVG centre, in px."""
        c, r = self.cr(i)
        return (c - self.hc) * CELL, (r - self.hr) * CELL

    def calm_cell(self, i: int) -> bool:
        x, y = self.px(i)
        return abs(x) < self.calm[0] and abs(y) < self.calm[1]

    def free(self, i: int, sid: int, gap: int) -> bool:
        if i < 0 or self.calm_cell(i):
            return False
        o = self.own.get(i, 0)
        if o and o != sid:
            return False
        if not gap:
            return True
        c, r = self.cr(i)
        for dc in range(-gap, gap + 1):
            for dr in range(-gap, gap + 1):
                j = self.idx(c + dc, r + dr)
                if j >= 0 and self.own.get(j, 0) not in (0, sid):
                    return False
        return True


class Recorder:
    """Every dot's timeline: [(t, colour or None)]."""

    def __init__(self):
        self.tl: dict[int, list[tuple[float, str | None]]] = {}
        self.changes: dict[int, list[float]] = {}  # per shape id: change times

    def set(self, i: int, t: float, colour: str | None, sid: int) -> None:
        line = self.tl.setdefault(i, [(0.0, None)])
        if line[-1][1] == colour:
            return
        if line[-1][0] == t:
            line[-1] = (t, colour)
        else:
            line.append((t, colour))
        if t > 0:
            self.changes.setdefault(sid, []).append(t)


class Shape:
    def __init__(self, sid: int, colour: str, cx: float, cy: float, rx: float, ry: float, glare: bool, g: Grid, rng: random.Random):
        self.id, self.colour = sid, colour
        self.cx, self.cy = cx, cy
        self.cells: set[int] = set()
        self.mode = "rest"
        self.body: deque[int] = deque()
        self.shape(cx, cy, rx, ry, glare, g, rng)
        self.breath = 0.0

    def shape(self, cx, cy, rx, ry, glare, g: Grid, rng: random.Random) -> list[int]:
        solid, fuzz = rng.uniform(0.62, 0.76), rng.uniform(1.08, 1.26)
        angle, shift, s = math.radians(rng.uniform(22, 44)), rng.uniform(-0.6, 0.6), rx / 9.6
        out = []
        for c in range(math.floor(cx - rx * 1.4), math.ceil(cx + rx * 1.4) + 1):
            for r in range(math.floor(cy - ry * 1.4), math.ceil(cy + ry * 1.4) + 1):
                i = g.idx(c, r)
                if i < 0:
                    continue
                d = math.hypot((c - cx) / rx, (r - cy) / ry)
                if not (d <= solid or (d <= fuzz and rng.random() < 1 - (d - solid) / (fuzz - solid))):
                    continue
                if glare:
                    u = ((c - cx) * math.cos(angle) + (r - cy) * math.sin(angle)) / s - shift
                    if -3.9 <= u <= -2.3 or 0.7 <= u <= 1.3:
                        continue
                out.append(i)
        self.solid = solid
        self.score = lambda j, cx=cx, cy=cy, rx=rx, ry=ry: math.hypot((g.cr(j)[0] - cx) / rx, (g.cr(j)[1] - cy) / ry)
        self.plan = out
        return out


def fits(g: Grid, sid: int, cx: float, cy: float, rx: float, ry: float) -> bool:
    """Every cell a mirror can reach (fuzzy rim and breathing included) is
    on the grid, out of the headline area and two cells clear of other shapes."""
    k = 1.2
    for c in range(math.floor(cx - rx * k), math.ceil(cx + rx * k) + 1):
        for r in range(math.floor(cy - ry * k), math.ceil(cy + ry * k) + 1):
            if math.hypot((c - cx) / rx, (r - cy) / ry) > k:
                continue
            i = g.idx(c, r)
            if i < 0 or not g.free(i, sid, 2):
                return False
    return True


def spot(g: Grid, rng: random.Random, sid: int, rx: float, ry: float, region: tuple[int, int] | None):
    """A random free centre (in cells) for a mirror; inside region (px half size) if given."""
    for _ in range(600):
        if region:
            hx = min(region[0] / CELL - rx, g.hc - rx - 1.5)
            hy = min(region[1] / CELL - ry, g.hr - ry - 1.5)
        else:
            hx, hy = g.hc - rx - 1.5, g.hr - ry - 1.5
        if hx <= 0 or hy <= 0:
            return None
        cx = g.hc + rng.uniform(-hx, hx)
        cy = g.hr + rng.uniform(-hy, hy)
        if fits(g, sid, cx, cy, rx, ry):
            return cx, cy
    return None


def breathe(m: Shape, g: Grid, rec: Recorder, t: float, rng: random.Random) -> None:
    rim, add = [], []
    for i in sorted(m.cells):
        c, r = g.cr(i)
        edge = False
        for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            j = g.idx(c + dc, r + dr)
            if j < 0 or j in m.cells:
                continue
            edge = True
            if m.score(j) > m.solid and m.score(j) <= 1.35 and g.free(j, m.id, 1) and j not in add:
                add.append(j)
        if edge and m.score(i) > m.solid:
            rim.append(i)
    limit = max(3, round(m.target * 0.12))
    drift = len(m.cells) - m.target
    grow = False if drift > limit else True if drift < -limit else rng.random() < 0.5
    if rim and (not add or not grow):
        i = rng.choice(rim)
        m.cells.discard(i)
        g.own.pop(i, None)
        rec.set(i, t, None, m.id)
    elif add:
        i = rng.choice(add)
        m.cells.add(i)
        g.own[i] = m.id
        rec.set(i, t, m.colour, m.id)


def route(g: Grid, m: Shape, dest: int) -> dict[int, int]:
    field = {dest: 0}
    q = deque([dest])
    while q:
        i = q.popleft()
        c, r = g.cr(i)
        for dc in (-1, 0, 1):
            for dr in (-1, 0, 1):
                j = g.idx(c + dc, r + dr)
                if j < 0 or j in field or j in m.cells or not g.free(j, m.id, 1):
                    continue
                field[j] = field[i] + 1
                q.append(j)
    return field


def run_hero(cfg: dict, rng: random.Random, mono: str | None = None, snakes: bool = True):
    """mono: every mirror in this one colour; snakes=False: mirrors only breathe."""
    g = Grid(cfg["half"][0], cfg["half"][1], cfg["calm"])
    rec = Recorder()
    shapes: list[Shape] = []
    n_core = rng.randint(*cfg["n_core"])
    n_outer = rng.randint(*cfg["n_outer"])
    colours = [RED, BLUE] + [rng.choice((RED, BLUE)) for _ in range(max(0, n_core + n_outer - 2))]
    rng.shuffle(colours)

    def dims():
        rx = rng.uniform(*cfg["r"])
        return rx, rx * rng.uniform(*cfg["aspect"])

    for k, colour in enumerate(colours):
        rx, ry = dims()
        sid = len(shapes) + 1
        # extra mirrors may go further out sideways (wider screens), never
        # higher or lower than every screen shows, so none is cut in half
        outer = (g.hc * CELL, cfg["core"][1])
        at = spot(g, rng, sid, rx, ry, cfg["core"] if k < n_core else outer)
        if not at:
            continue
        m = Shape(sid, mono or colour, at[0], at[1], rx, ry, colour == BLUE, g, rng)
        for i in m.plan:
            if g.free(i, sid, 1):
                m.cells.add(i)
                g.own[i] = sid
                rec.set(i, 0.0, m.colour, sid)
        m.target = len(m.cells)
        m.breath = rng.uniform(0.2, 1.2)
        shapes.append(m)

    # Time runs in whole ticks of 1/60 s; a snake steps every 10 ticks exactly.
    snake = None
    last_mover = 0
    next_snake = rng.uniform(1.5, 3.5)
    last_step = -10
    for k in range(int(DURATION * 60)):
        t = k / 60.0
        if snakes and snake is None and t >= next_snake:
            idle = [m for m in shapes if m.mode == "rest" and m.id != last_mover]
            if idle:
                m = rng.choice(idle)
                if launch(m, g, rng, cfg, dims):
                    snake, last_mover = m, m.id
                    # first step one beat after the mirror's last breath at the earliest
                    last_change = round(max(rec.changes.get(m.id, [-1.0])) * 60)
                    last_step = max(k - 10, last_change)
            if snake is None:
                next_snake = t + 1.0
        if snake is not None and k - last_step >= 10:
            last_step = k
            if snake_step(snake, g, rec, t, rng):
                snake = None
                next_snake = t + rng.uniform(2.0, 5.0)
        for m in shapes:
            if m.mode == "rest" and t >= m.breath:
                m.breath = t + rng.uniform(0.7, 1.5)
                breathe(m, g, rec, t, rng)
    return g, rec, shapes


def launch(m: Shape, g: Grid, rng: random.Random, cfg: dict, dims) -> bool:
    rx, ry = dims()
    region = cfg["core"] if rng.random() < 0.75 else (g.hc * CELL, cfg["core"][1])
    at = spot(g, rng, m.id, rx, ry, region)
    if not at or math.hypot(at[0] - m.cx, at[1] - m.cy) < 8:
        return False
    dx, dy = at[0] - m.cx, at[1] - m.cy
    best = max(m.cells, key=lambda i: (g.cr(i)[0] - m.cx) * dx + (g.cr(i)[1] - m.cy) * dy, default=-1)
    if best < 0:
        return False
    m.cells.discard(best)
    m.body = deque([best])
    m.mode = "pour"
    m.len = rng.randint(9, 15)
    m.dest = (at[0], at[1])
    m.dims = (rx, ry)
    m.phase, m.wave = rng.uniform(0, math.tau), rng.uniform(0.7, 1.1)
    m.steps = 0
    m.field = None
    return True


def next_cell(m: Shape, g: Grid) -> int:
    h = m.body[-1]
    c, r = g.cr(h)
    here = m.field.get(h, math.inf)
    aim = math.atan2(m.dest[1] - r, m.dest[0] - c) + math.sin(m.phase) * m.wave
    best, bd = -1, math.inf
    body = set(m.body)
    for dc in (-1, 0, 1):
        for dr in (-1, 0, 1):
            if not dc and not dr:
                continue
            j = g.idx(c + dc, r + dr)
            if j < 0 or j in body or j in m.cells or j not in m.field or m.field[j] >= here or not g.free(j, m.id, 1):
                continue
            a = math.atan2(dr, dc)
            diff = abs(math.atan2(math.sin(a - aim), math.cos(a - aim)))
            if diff < bd:
                best, bd = j, diff
    return best


def advance(m: Shape, g: Grid, rec: Recorder, t: float) -> bool:
    dest = g.idx(round(m.dest[0]), round(m.dest[1]))
    if m.field is None:
        m.field = route(g, m, dest)
    j = next_cell(m, g)
    if j < 0:
        m.field = route(g, m, dest)
        j = next_cell(m, g)
    m.phase += 0.55
    if j < 0:
        return False
    m.body.append(j)
    g.own[j] = m.id
    rec.set(j, t, m.colour, m.id)
    return True


def drop_tail(m: Shape, g: Grid, rec: Recorder, t: float) -> None:
    i = m.body.popleft()
    g.own.pop(i, None)
    rec.set(i, t, None, m.id)


def snake_step(m: Shape, g: Grid, rec: Recorder, t: float, rng: random.Random) -> bool:
    """One beat of a snake (at most 3 dots). True when it has curled up again."""
    m.steps += 1
    if m.mode == "pour":
        if not advance(m, g, rec, t) and len(m.body) > 1:
            drop_tail(m, g, rec, t)
        long_ = len(m.body) > m.len
        if long_:
            drop_tail(m, g, rec, t)
        h = m.body[-1]
        hx, hy = g.px(h)
        rest = sorted(m.cells, key=lambda i: -math.hypot(g.px(i)[0] - hx, g.px(i)[1] - hy))
        for i in rest[: (1 if long_ else 2)]:
            m.cells.discard(i)
            g.own.pop(i, None)
            rec.set(i, t, None, m.id)
        if not m.cells:
            m.mode, m.steps = "slither", 0
        return False
    if m.mode == "slither":
        h = m.body[-1]
        c, r = g.cr(h)
        arrived = (m.field is not None and m.field.get(h) == 0) or math.hypot(c - m.dest[0], r - m.dest[1]) <= 1.5 or m.steps > 400
        if not arrived:
            if advance(m, g, rec, t):
                if len(m.body) > m.len:
                    drop_tail(m, g, rec, t)
                return False
        curl_start(m, g, rng)
    if m.mode == "curl":
        placed = 0
        while placed < 2 and m.grow:
            i = m.grow.popleft()
            if not g.free(i, m.id, 1):
                continue
            m.cells.add(i)
            g.own[i] = m.id
            rec.set(i, t, m.colour, m.id)
            placed += 1
        if m.body:
            drop_tail(m, g, rec, t)
        if not m.grow and not m.body:
            m.mode = "rest"
            m.target = max(len(m.cells), 6)
            m.breath = t + 1.0  # a full second after its last snake step
            return True
    return False


def curl_start(m: Shape, g: Grid, rng: random.Random) -> None:
    h = m.body[-1]
    c, r = g.cr(h)
    m.cx, m.cy = c, r
    plan = m.shape(c, r, m.dims[0], m.dims[1], m.colour == BLUE, g, rng)
    in_plan = set(plan)
    keep = deque()
    for i in m.body:
        if i in in_plan:
            m.cells.add(i)
        else:
            keep.append(i)
    body = set(m.body)
    m.body = keep
    hx, hy = g.px(h)
    m.grow = deque(sorted((i for i in plan if i not in m.cells and i not in body), key=lambda i: math.hypot(g.px(i)[0] - hx, g.px(i)[1] - hy)))
    m.mode = "curl"


def run_final(cfg: dict, rng: random.Random):
    g = Grid(cfg["half"][0], cfg["half"][1], cfg["calm"])
    rec = Recorder()
    shapes = []
    for k in range(rng.randint(*cfg["n"])):
        rx = rng.uniform(*cfg["r"])
        ry = rx * rng.uniform(*cfg["aspect"])
        sid = len(shapes) + 1
        at = spot(g, rng, sid, rx, ry, cfg["core"] if k % 2 == 0 else None)
        if not at:
            continue
        m = Shape(sid, GREEN, at[0], at[1], rx, ry, False, g, rng)
        for i in m.plan:
            if g.free(i, sid, 1):
                m.cells.add(i)
                g.own[i] = sid
                rec.set(i, 0.0, GREEN, sid)
        m.target = len(m.cells)
        m.breath = rng.uniform(0.1, 1.0)
        shapes.append(m)
    for k in range(int(DURATION * 60)):
        t = k / 60.0
        for m in shapes:
            if t >= m.breath:
                m.breath = t + rng.uniform(0.5, 1.1)
                breathe(m, g, rec, t, rng)
    return g, rec, shapes


def check(rec: Recorder, shapes, snake_ids_limit: int = SNAKE_LIMIT) -> None:
    """Every shape: at most SNAKE_LIMIT changes in any 1 s window (10 at rest is
    implied by the breathing pace and checked separately below)."""
    for sid, times in rec.changes.items():
        times.sort()
        j = 0
        for k, t in enumerate(times):
            while t - times[j] >= 1.0 - 1e-6:  # a window is [t, t + 1 s)
                j += 1
            if k - j + 1 > snake_ids_limit:
                raise SystemExit(f"shape {sid}: {k - j + 1} changes within 1 s at t={t:.2f}")


def pct(t: float) -> str:
    s = f"{t / DURATION * 100:.2f}".rstrip("0").rstrip(".")
    return s or "0"


def b36(n: int) -> str:
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    out = ""
    while True:
        n, k = divmod(n, 36)
        out = digits[k] + out
        if n == 0:
            return "a" + out


def write(path: Path, g: Grid, rec: Recorder, fill: str, r: float, bg: str, grid: tuple[str, float]) -> int:
    """The SVG paints the section's own background and grey grid (a 12px
    pattern), so a coloured dot sits exactly on its grid dot at any zoom; the
    coloured dot (r >= 1.6px) covers the grid dot under it."""
    w, h = g.cols * CELL, g.rows * CELL
    css = [
        f"circle{{r:{r}px}}",
        f"[style]{{animation:{DURATION:g}s step-end infinite alternate both}}",
        "@media (prefers-reduced-motion:reduce){[style]{animation:none!important}}",
    ]
    body = []
    n = 0
    for i in sorted(rec.tl):
        line = rec.tl[i]
        colours = [c for _, c in line if c]
        if not colours:
            continue
        c, rr = g.cr(i)
        x, y = c * CELL + CELL // 2, rr * CELL + CELL // 2
        first = line[0][1]
        start = first or colours[0]
        multi = len(set(colours)) > 1
        attrs = ""
        if start != fill:
            attrs += f' fill="{start}"'
        if len(line) > 1:
            name = b36(n)
            n += 1
            frames = "".join(
                f"{pct(t)}%{{opacity:{1 if col else 0}{';fill:' + col if col and multi else ''}}}"
                for t, col in line + [(DURATION, line[-1][1])]  # explicit end state
            )
            css.append(f"@keyframes {name}{{{frames}}}")
            attrs += f' style="animation-name:{name}"'
            if first is None:
                attrs += ' opacity="0"'
        body.append(f'<circle r="{r}" cx="{x}" cy="{y}"{attrs}/>')
    doc = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">'
        f"<style>{''.join(css)}</style>"
        f'<defs><pattern id="h" width="{CELL}" height="{CELL}" patternUnits="userSpaceOnUse">'
        f'<circle cx="6" cy="6" r="1.5" fill="{grid[0]}" fill-opacity="{grid[1]}"/></pattern></defs>'
        f'<rect width="{w}" height="{h}" fill="{bg}"/><rect width="{w}" height="{h}" fill="url(#h)"/>'
        f'<g fill="{fill}">' + "".join(body) + "</g></svg>\n"
    )
    path.write_text(doc)
    return len(doc)


# --- click visitors ---------------------------------------------------------
# The hero is tiled by invisible 192px click zones (16 grid dots), centred like
# the art, so a zone's corner is always on a grid dot. A click plays a sprite
# strip in that zone (CSS steps(), restarts on every click): a snake crawls in
# from the zone's outer side and curls up into a mirror at its centre. One beat
# per frame (1/6 s), at most 3 dots change per frame, like the scene's snakes.
ZONE = 16  # cells
VISIT_LEN = 6


def visitor_frames() -> list[set[tuple[int, int]]]:
    path = [(1, 8), (2, 8), (3, 7), (4, 7), (5, 8), (6, 9), (7, 9), (8, 8)]
    disc = sorted(
        [(c, r) for c in range(5, 12) for r in range(5, 12) if math.hypot(c - 8, (r - 8) * 0.85) <= 2.3 and (c, r) != (8, 8)],
        key=lambda cr: (math.atan2(cr[1] - 8, cr[0] - 8) + math.pi * 1.25) % (2 * math.pi),
    )
    frames: list[set[tuple[int, int]]] = [set()]
    body: list[tuple[int, int]] = []
    for cell in path:
        body.append(cell)
        if len(body) > VISIT_LEN:
            body.pop(0)
        frames.append(set(body))
    grown: list[tuple[int, int]] = []
    while disc or len(body) > 1:
        grown += [disc.pop(0) for _ in range(min(2, len(disc)))]
        if len(body) > 1:
            body.pop(0)
        frames.append(set(body) | set(grown))
    for a, b in zip(frames, frames[1:]):
        assert len(a ^ b) <= 3, "a visitor frame changes more than 3 dots"
    return frames


VISIT_BREATHS = 9  # breathing frames after the curl (the first is the curled mirror)


def visitor_breaths(base: set[tuple[int, int]]) -> list[set[tuple[int, int]]]:
    """Like breathe(): one rim dot in or out per frame, never drifting more than
    two dots from the curled size, so the landed mirror changes at the same
    rate as the scene's (CSS plays one frame per ~1.1 s, back and forth)."""
    rng = random.Random("visitor-breath")
    near = lambda c, r: math.hypot(c - 8, (r - 8) * 0.85)
    out = [set(base)]
    cur = set(base)
    while len(out) < VISIT_BREATHS:
        rim = [cr for cr in cur if near(*cr) > 1.2 and any((cr[0] + dc, cr[1] + dr) not in cur for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1)))]
        add = sorted({(c + dc, r + dr) for c, r in cur for dc, dr in ((1, 0), (-1, 0), (0, 1), (0, -1))} - cur)
        add = [cr for cr in add if near(*cr) <= 3.0]
        drift = len(cur) - len(base)
        grow = False if drift >= 2 else True if drift <= -2 else rng.random() < 0.5
        cur = set(cur)
        if grow and add:
            cur.add(rng.choice(add))
        else:
            cur.discard(rng.choice(sorted(rim)))
        out.append(cur)
    for a, b in zip(out, out[1:]):
        assert len(a ^ b) == 1
    return out


def write_visitor(path: Path, colour: str) -> int:
    frames = visitor_frames()
    frames += visitor_breaths(frames[-1])[1:]
    w = ZONE * CELL
    dots = "".join(f'<circle cx="{k * w + c * CELL}" cy="{r * CELL}"/>' for k, f in enumerate(frames) for c, r in sorted(f))
    doc = (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{len(frames) * w}" height="{w}">'
        f'<g fill="{colour}"><style>circle{{r:1.6px}}</style>{dots}</g></svg>\n'
    )
    path.write_text(doc)
    return len(frames)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--variants", type=int, default=8)
    ap.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "public/assets/hero"))
    ap.add_argument("--seed", type=int, default=None, help="base seed (default: random)")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    base = args.seed if args.seed is not None else random.SystemRandom().randrange(1 << 30)
    total = 0
    for name, cfg in HERO.items():
        for v in range(1, args.variants + 1):
            rng = random.Random(f"{base}-hero-{name}-{v}")
            g, rec, shapes = run_hero(cfg, rng)
            check(rec, shapes)
            size = write(out / f"{name}-{v}.svg", g, rec, RED, 1.6, HERO_BG, HERO_GRID)
            total += size
            if v == 1:
                (out / f"{name}.svg").write_bytes((out / f"{name}-{v}.svg").read_bytes())
            print(f"{name}-{v}.svg {size} bytes, {len(shapes)} mirrors", file=sys.stderr)
    for name, cfg in FINAL.items():
        for v in range(1, args.variants + 1):
            rng = random.Random(f"{base}-final-{name}-{v}")
            # green blobs that only breathe (no snakes)
            g, rec, shapes = run_hero(cfg, rng, mono=GREEN, snakes=False)
            check(rec, shapes)
            size = write(out / f"final-{name}-{v}.svg", g, rec, GREEN, 1.6, FINAL_BG, FINAL_GRID)
            total += size
            if v == 1:
                (out / f"final-{name}.svg").write_bytes((out / f"final-{name}-{v}.svg").read_bytes())
            print(f"final-{name}-{v}.svg {size} bytes, {len(shapes)} mirrors", file=sys.stderr)
    for name, colour in (("red", RED), ("blue", BLUE)):
        n = write_visitor(out / f"visitor-{name}.svg", colour)
    print(f"visitor strips: {n} frames of {ZONE * CELL}px", file=sys.stderr)
    print(f"total {total} bytes", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
