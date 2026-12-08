// Dot shapes drawn only in a section's own halftone dots: the two hero mirrors,
// and small green bulges in the closing blue section. Every page load draws a
// new random, fuzzy-edged configuration; after that exactly one dot on the
// whole page changes at a time (appears beside a rim or disappears from it).
(() => {
  "use strict";

  const CELL = 12;
  const DOT_R = 2.4;
  const STEP_MS = 33;
  const NS = "http://www.w3.org/2000/svg";
  const rnd = Math.random;
  const key = (c, r) => c * 1000 + r;
  const cellOf = (k) => [Math.floor(k / 1000), k % 1000];
  const neighbours = (c, r) => [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]];

  // A fuzzy oval of whole dots inside one SVG. Each dot owns its 12px cell (a
  // square in the section's background colour hides the grey grid dot), so no
  // dot is ever two colours.
  function blob(svg, opts) {
    const { cols, rows, cx, cy, rx, ry, bg, glare } = opts;
    const solid = 0.64 + rnd() * 0.12;
    const fuzz = 1.1 + rnd() * 0.18;
    const score = (c, r) => Math.hypot((c + 0.5 - cx) / rx, (r + 0.5 - cy) / ry);
    const blocked = new Set();
    if (glare) {
      const angle = ((22 + rnd() * 22) * Math.PI) / 180;
      const shift = (rnd() - 0.5) * 2;
      for (let c = 0; c < cols; c += 1) {
        for (let r = 0; r < rows; r += 1) {
          const u = (c + 0.5 - cx) * Math.cos(angle) + (r + 0.5 - cy) * Math.sin(angle) - shift;
          const core = (u >= -3.9 && u <= -2.3) || (u >= 0.7 && u <= 1.3);
          const edge = (u >= -4.6 && u <= -1.6) || (u >= 0.2 && u <= 1.8);
          if (core || (edge && rnd() < 0.5)) {
            blocked.add(key(c, r));
          }
        }
      }
    }
    const shape = { svg, bg, cols, rows, score, solid, blocked, cells: new Map(), size: 0 };
    const c0 = Math.max(0, Math.floor(cx - rx * 1.5));
    const c1 = Math.min(cols - 1, Math.ceil(cx + rx * 1.5));
    const r0 = Math.max(0, Math.floor(cy - ry * 1.5));
    const r1 = Math.min(rows - 1, Math.ceil(cy + ry * 1.5));
    for (let c = c0; c <= c1; c += 1) {
      for (let r = r0; r <= r1; r += 1) {
        const d = score(c, r);
        const on =
          d <= solid ||
          (d <= fuzz && rnd() < 1 - (d - solid) / (fuzz - solid)) ||
          (d <= 1.45 && rnd() < 0.05);
        if (on && !blocked.has(key(c, r))) {
          add(shape, c, r);
        }
      }
    }
    shape.size = shape.cells.size;
    return shape;
  }

  function add(shape, c, r) {
    const g = document.createElementNS(NS, "g");
    const square = document.createElementNS(NS, "rect");
    square.setAttribute("x", String(c * CELL));
    square.setAttribute("y", String(r * CELL));
    square.setAttribute("width", String(CELL));
    square.setAttribute("height", String(CELL));
    square.setAttribute("fill", shape.bg);
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("cx", String(c * CELL + CELL / 2));
    dot.setAttribute("cy", String(r * CELL + CELL / 2));
    dot.setAttribute("r", String(DOT_R));
    g.append(square, dot);
    shape.svg.append(g);
    shape.cells.set(key(c, r), g);
  }

  function sizeSvg(svg, cols, rows) {
    svg.replaceChildren();
    svg.setAttribute("width", String(cols * CELL));
    svg.setAttribute("height", String(rows * CELL));
    svg.setAttribute("viewBox", `0 0 ${cols * CELL} ${rows * CELL}`);
  }

  let shapes = [];

  // Hero mirrors: fixed 22 x 29 cells, positioned by CSS.
  const mirrorShapes = Array.from(document.querySelectorAll(".home-hero__mirror")).map((svg) => {
    const cols = 22;
    const rows = 29;
    sizeSvg(svg, cols, rows);
    return blob(svg, {
      cols,
      rows,
      cx: cols / 2 + (rnd() - 0.5) * 1.6,
      cy: rows / 2 + (rnd() - 0.5) * 1.6,
      rx: 9.6 * (0.9 + rnd() * 0.14),
      ry: 13 * (0.9 + rnd() * 0.14),
      bg: "#ffd400",
      glare: svg.classList.contains("home-hero__mirror--reflection"),
    });
  });

  // Closing section: small green bulges scattered around the text, never under it.
  const field = document.querySelector(".home-final__dots");
  let bulgeShapes = [];

  function drawBulges() {
    if (!field) {
      return;
    }
    const section = field.parentElement;
    const box = section.getBoundingClientRect();
    const cols = Math.ceil(box.width / CELL);
    const rows = Math.ceil(box.height / CELL);
    sizeSvg(field, cols, rows);
    const keepOut = Array.from(section.children)
      .filter((el) => el !== field)
      .map((el) => {
        // The rendered text, not the full-width block box.
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect();
      })
      .reduce(
        (a, b) => ({ l: Math.min(a.l, b.left), t: Math.min(a.t, b.top), r: Math.max(a.r, b.right), b: Math.max(a.b, b.bottom) }),
        { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity },
      );
    const out = {
      l: (keepOut.l - box.left) / CELL - 1,
      t: (keepOut.t - box.top) / CELL - 1,
      r: (keepOut.r - box.left) / CELL + 1,
      b: (keepOut.b - box.top) / CELL + 1,
    };
    const count = Math.max(6, Math.min(22, Math.round((cols * rows) / 320)));
    bulgeShapes = [];
    for (let tries = 0; bulgeShapes.length < count && tries < 600; tries += 1) {
      const rx = 1.6 + rnd() * 2.8;
      const ry = rx * (0.8 + rnd() * 0.4);
      const cx = rx + 1 + rnd() * (cols - 2 * rx - 2);
      const cy = ry + 1 + rnd() * (rows - 2 * ry - 2);
      const overlapsText = cx + rx * 1.3 > out.l && cx - rx * 1.3 < out.r && cy + ry * 1.3 > out.t && cy - ry * 1.3 < out.b;
      const overlapsBulge = bulgeShapes.some((s) => Math.hypot(s.cx - cx, s.cy - cy) < (s.rx + rx) * 1.25);
      if (overlapsText || overlapsBulge) {
        continue;
      }
      const shape = blob(field, { cols, rows, cx, cy, rx, ry, bg: "#0e2f86", glare: false });
      Object.assign(shape, { cx, cy, rx });
      bulgeShapes.push(shape);
    }
    shapes = mirrorShapes.concat(bulgeShapes);
  }

  drawBulges();
  shapes = mirrorShapes.concat(bulgeShapes);
  if (shapes.length === 0) {
    return;
  }

  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(drawBulges, 250);
  });

  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  // One change per tick on the whole page, fully random: a random shape, and a
  // coin flip between adding a dot beside its rim and removing a rim dot. Only a
  // shape that has drifted far from its starting size is nudged back.
  // Only shapes on screen take part, so the visible ones change often.
  const onScreen = new Set();
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        onScreen.add(e.target);
      } else {
        onScreen.delete(e.target);
      }
    }
  });
  for (const svg of new Set(shapes.map((o) => o.svg))) {
    seen.observe(svg);
  }

  function tick() {
    const live = shapes.filter((o) => onScreen.has(o.svg));
    const s = live[Math.floor(rnd() * live.length)];
    if (!s || window.getComputedStyle(s.svg).display === "none") {
      return;
    }
    const limit = Math.max(4, Math.round(s.size * 0.12));
    const drift = s.cells.size - s.size;
    const grow = drift > limit ? false : drift < -limit ? true : rnd() < 0.5;
    const removable = [];
    const addable = new Set();
    for (const k of s.cells.keys()) {
      const [c, r] = cellOf(k);
      let edge = false;
      for (const [nc, nr] of neighbours(c, r)) {
        const nk = key(nc, nr);
        if (!s.cells.has(nk)) {
          edge = true;
          const inside = nc >= 0 && nr >= 0 && nc < s.cols && nr < s.rows;
          if (inside && !s.blocked.has(nk) && s.score(nc, nr) > s.solid && s.score(nc, nr) <= 1.5 && !taken(s, nk)) {
            addable.add(nk);
          }
        }
      }
      if (edge && s.score(c, r) > s.solid) {
        removable.push(k);
      }
    }
    if (removable.length > 0 && (addable.size === 0 || !grow)) {
      const k = removable[Math.floor(rnd() * removable.length)];
      s.cells.get(k)?.remove();
      s.cells.delete(k);
    } else if (addable.size > 0) {
      const list = Array.from(addable);
      const [c, r] = cellOf(list[Math.floor(rnd() * list.length)]);
      add(s, c, r);
    }
  }

  // Bulges share one SVG: a cell owned by one bulge cannot be added by another.
  function taken(shape, k) {
    return shapes.some((o) => o !== shape && o.svg === shape.svg && o.cells.has(k));
  }

  // At most one change per animation frame, at most one every STEP_MS.
  let last = 0;
  function frame(now) {
    if (now - last >= STEP_MS) {
      last = now;
      tick();
    }
    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);
})();
