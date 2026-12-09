/* hero-field.js: the home hero's living dot field.
 *
 * The dots never move and never change size: they are the hero's own halftone
 * grid (one dot per 12px cell, centred like the CSS background, same size as the
 * grey dot). The canvas only colours some of them red or blue.
 *
 * Mirrors: a random number of small fuzzy oval "mirrors" of dots, each red (the
 * original) or blue (the reflection, with a diagonal glare left out), scattered
 * at random around the headline and never under it. Their rims breathe: a rim
 * dot appears or goes now and then.
 *
 * Snakes: now and then a mirror pours itself out into a snake: a dotted line
 * leaves its rim while the mirror drains behind it. The snake slithers across
 * the field to a new free spot and curls up into a new mirror of the same colour
 * there. Only one snake is out at a time. A click or tap sends a mirror
 * slithering to the click (or as near as there is room); while a snake is out
 * the click redirects it.
 *
 * Speed limit, per shape: a resting mirror changes at most MIRROR_PER_SECOND
 * dots in ANY one-second window (checked against the timestamps of its last
 * changes). A snake (pouring, slithering, curling) moves on an even beat: one
 * step every STEP_MS, each step at most STEP_CHANGES dots, so it never changes
 * more than SNAKE_PER_SECOND dots in any second and never bursts and pauses. Each shape decides what it wants;
 * its changes reach the screen one at a time under its own limit, and it plans
 * its next step only once its queue is nearly empty. Each snake comes from a
 * mirror picked at random, never the one that moved last.
 *
 * Yellow rule (at least half of the hero yellow): a dot is a 1.6px circle in a
 * 12px cell, so even with every dot coloured the dots cover pi * 1.6^2 / 144 =
 * 5.6% of the hero. The rule holds by construction.
 *
 * Decorative only (aria-hidden). Paused off screen and in hidden tabs. With
 * prefers-reduced-motion the opening picture stays still. Without JS the plain
 * CSS halftone stays.
 */
(function () {
  'use strict';

  var hero = document.querySelector('.home-hero');
  var canvas = hero && hero.querySelector('.home-hero__field');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;
  var inner = hero.querySelector('.home-hero__inner');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

  var MIRROR_PER_SECOND = 10;
  var SNAKE_PER_SECOND = 18;
  var STEP_CHANGES = 3;
  var STEP_MS = (1000 * STEP_CHANGES) / SNAKE_PER_SECOND; /* ~167 ms: 6 cells a second */
  var BREATH_MS = 300; /* a resting mirror breathes a rim dot about 3 times a second */
  var CELL = 12;
  var DOT_R = 1.6; /* the CSS halftone dot: solid to 1.3px, soft edge to 1.7px */
  var NONE = 0, RED = 1, BLUE = 2;
  var FILL = [null, '#e8002b', '#1747c9'];
  var TAU = Math.PI * 2;
  var MAX_SNAKES = 1; /* one snake at a time */

  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

  /* ---------- grid ---------- */
  var W = 0, H = 0, COLS = 0, ROWS = 0, N = 0, DPR = 1;
  var calmL = 0, calmR = 0, calmT = 0, calmB = 0;
  var gx, gy, cur, want, own;

  function idx(c, r) { return c < 0 || r < 0 || c >= COLS || r >= ROWS ? -1 : r * COLS + c; }
  function calm(i) { return gx[i] > calmL && gx[i] < calmR && gy[i] > calmT && gy[i] < calmB; }
  function colOf(i) { return i % COLS; }
  function rowOf(i) { return Math.floor(i / COLS); }
  function dist(p, q) { return Math.hypot(gx[p] - gx[q], gy[p] - gy[q]); }
  /* usable by shape `id`: on the grid, outside the text, not another shape's,
     and (with gap) not touching another shape either */
  function free(i, id, gap) {
    if (i < 0 || calm(i) || (own[i] && own[i] !== id)) return false;
    if (!gap) return true;
    var c = colOf(i), r = rowOf(i), dc, dr, j;
    for (dc = -gap; dc <= gap; dc++) for (dr = -gap; dr <= gap; dr++) {
      j = idx(c + dc, r + dr);
      if (j >= 0 && own[j] && own[j] !== id) return false;
    }
    return true;
  }

  function layout() {
    var hr = hero.getBoundingClientRect();
    W = Math.max(1, Math.round(hr.width)); H = Math.max(1, Math.round(hr.height));
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    COLS = Math.ceil(W / CELL); ROWS = Math.ceil(H / CELL); N = COLS * ROWS;
    var ir = inner ? inner.getBoundingClientRect() : { left: hr.left + W / 2, right: hr.left + W / 2, top: hr.top + H / 2, bottom: hr.top + H / 2 };
    calmL = ir.left - hr.left - 24; calmR = ir.right - hr.left + 24;
    calmT = ir.top - hr.top - 24; calmB = ir.bottom - hr.top + 24;
    gx = new Float32Array(N); gy = new Float32Array(N);
    cur = new Uint8Array(N); want = new Uint8Array(N); own = new Uint16Array(N);
    var i, c, r;
    for (r = 0, i = 0; r < ROWS; r++) for (c = 0; c < COLS; c++, i++) { gx[i] = c * CELL + CELL / 2; gy[i] = r * CELL + CELL / 2; }
  }

  /* ---------- changes ----------
     set() records what a cell should become; the shape's own queue carries it
     to the screen one dot at a time under the shape's own speed limit. */
  function set(m, i, id, colour) { own[i] = id; want[i] = colour; m.queue.push(i); }
  function limit(m) { return m.mode === 'rest' ? MIRROR_PER_SECOND : SNAKE_PER_SECOND; }
  /* At most limit(m) of m's dots change in ANY one-second window: a change is
     allowed only if m's limit(m)-th most recent change is >= 1000 ms old. */
  function allowed(m, now) { var k = limit(m); return m.recent.length < k || now - m.recent[m.recent.length - k] >= 1000; }
  /* one slot of shape m: at most one dot changes */
  function flushOne(m, now) {
    while (m.queue.length) {
      var i = m.queue.shift();
      if (cur[i] === want[i]) continue;
      cur[i] = want[i];
      m.recent.push(now); if (m.recent.length > SNAKE_PER_SECOND) m.recent.shift();
      return true;
    }
    return false;
  }

  /* ---------- mirrors ----------
     A fuzzy oval of dots like the old hero mirrors, only small. Blue ones are
     reflections: a diagonal glare band is left out. */
  var shapes = [], nextId = 1;

  function oval(cx, cy, rx, ry, glare) {
    var solid = rand(0.62, 0.76), fuzz = rand(1.08, 1.26), cells = [];
    var angle = rand(22, 44) * Math.PI / 180, shift = rand(-0.6, 0.6), s = rx / 9.6;
    var c, r, d, u, i;
    for (c = Math.floor(cx - rx * 1.4); c <= Math.ceil(cx + rx * 1.4); c++) {
      for (r = Math.floor(cy - ry * 1.4); r <= Math.ceil(cy + ry * 1.4); r++) {
        i = idx(c, r); if (i < 0) continue;
        d = Math.hypot((c - cx) / rx, (r - cy) / ry);
        if (!(d <= solid || (d <= fuzz && Math.random() < 1 - (d - solid) / (fuzz - solid)))) continue;
        if (glare) {
          u = ((c - cx) * Math.cos(angle) + (r - cy) * Math.sin(angle)) / s - shift;
          if ((u >= -3.9 && u <= -2.3) || (u >= 0.7 && u <= 1.3)) continue;
        }
        cells.push(i);
      }
    }
    return { cells: cells, solid: solid, score: function (j) { return Math.hypot((colOf(j) - cx) / rx, (rowOf(j) - cy) / ry); } };
  }
  function size() {
    var short = Math.min(COLS, ROWS);
    var rx = rand(2.6, 4.6) * Math.min(1, Math.max(0.65, short / 50));
    return { rx: rx, ry: rx * rand(1.2, 1.45) };
  }
  /* a mirror of this size fits here: all its cells usable, with a gap */
  function fits(id, cx, cy, rx, ry) {
    var c, r, i;
    for (c = Math.floor(cx - rx * 1.3); c <= Math.ceil(cx + rx * 1.3); c++) {
      for (r = Math.floor(cy - ry * 1.3); r <= Math.ceil(cy + ry * 1.3); r++) {
        if (Math.hypot((c - cx) / rx, (r - cy) / ry) > 1.3) continue;
        i = idx(c, r);
        if (i < 0 || !free(i, id, 2)) return false;
      }
    }
    return true;
  }
  /* a random free spot, or the free spot nearest (nearC, nearR) */
  function spot(id, rx, ry, nearC, nearR) {
    var best = null, bd = Infinity, k, cx, cy, d;
    for (k = 0; k < 400; k++) {
      cx = rand(rx + 1, COLS - rx - 2); cy = rand(ry + 1, ROWS - ry - 2);
      if (!fits(id, cx, cy, rx, ry)) continue;
      if (nearC === undefined) return { c: cx, r: cy };
      d = Math.hypot(cx - nearC, cy - nearR);
      if (d < bd) { bd = d; best = { c: cx, r: cy }; }
    }
    return best;
  }

  /* a resting mirror's rim breathes: one dot in or out, never far from its size */
  function breathe(m) {
    var rim = [], add = [], seen = {}, k, i, c, r, j, dir, edge;
    var cells = Object.keys(m.cells);
    for (k = 0; k < cells.length; k++) {
      i = +cells[k]; c = colOf(i); r = rowOf(i); edge = false;
      for (dir = 0; dir < 4; dir++) {
        j = idx(c + [1, -1, 0, 0][dir], r + [0, 0, 1, -1][dir]);
        if (j < 0 || m.cells[j]) continue;
        edge = true;
        if (!seen[j] && m.shape.score(j) > m.shape.solid && m.shape.score(j) <= 1.35 && free(j, m.id, 1)) { seen[j] = 1; add.push(j); }
      }
      if (edge && m.shape.score(i) > m.shape.solid) rim.push(i);
    }
    var limit = Math.max(3, Math.round(m.target * 0.12)), drift = m.n - m.target;
    var grow = drift > limit ? false : drift < -limit ? true : Math.random() < 0.5;
    if (rim.length && (!add.length || !grow)) { i = pick(rim); delete m.cells[i]; m.n--; set(m, i, 0, NONE); }
    else if (add.length) { i = pick(add); m.cells[i] = 1; m.n++; set(m, i, m.id, m.colour); }
  }

  /* ---------- snakes ----------
     pour:    the head leaves the rim on the side facing the target while the
              mirror drains from its far side (2 dots a step)
     slither: head forward, tail behind, weaving towards the target
     curl:    the new mirror grows out from the head (2 dots a step) while the
              tail follows in */
  function toSnake(m, nearC, nearR) {
    var dims = size();
    var dest = spot(m.id, dims.rx, dims.ry, nearC, nearR);
    if (!dest) return false;
    if (nearC === undefined && Math.hypot(dest.c - m.cx, dest.r - m.cy) < 8) return false;
    var dx = dest.c - m.cx, dy = dest.r - m.cy, best = -1, bd = -Infinity;
    Object.keys(m.cells).forEach(function (k) {
      var i = +k, score = (colOf(i) - m.cx) * dx + (rowOf(i) - m.cy) * dy;
      if (score > bd) { bd = score; best = i; }
    });
    if (best < 0) return false;
    delete m.cells[best]; m.n--;
    m.mode = 'pour'; m.body = [best];
    m.len = randInt(9, 15); m.dest = dest; m.dims = dims;
    m.phase = rand(0, TAU); m.wave = rand(0.7, 1.1); m.steps = 0; m.field = null;
    return true;
  }

  function head(m) { return m.body[m.body.length - 1]; }
  /* Route: a distance field (8-neighbour steps) from the target over every
     cell the snake may use, so the head always has a next cell that is
     strictly closer and never runs into the headline or a mirror. */
  function route(m) {
    var field = new Int32Array(N).fill(-1), q = [], qi = 0, i, c, r, dc, dr, j;
    var t = idx(Math.round(m.dest.c), Math.round(m.dest.r));
    if (t < 0) return false;
    field[t] = 0; q.push(t);
    while (qi < q.length) {
      i = q[qi++]; c = colOf(i); r = rowOf(i);
      for (dc = -1; dc <= 1; dc++) for (dr = -1; dr <= 1; dr++) {
        j = idx(c + dc, r + dr);
        if (j < 0 || field[j] >= 0 || m.cells[j] || !free(j, m.id, 1)) continue;
        field[j] = field[i] + 1; q.push(j);
      }
    }
    m.field = field;
    return field[head(m)] >= 0 || neighbourOnRoute(m) >= 0;
  }
  function neighbourOnRoute(m) {
    var h = head(m), c = colOf(h), r = rowOf(h), here = m.field[h] >= 0 ? m.field[h] : Infinity;
    var aim = Math.atan2(m.dest.r - r, m.dest.c - c) + Math.sin(m.phase) * m.wave;
    var best = -1, bd = Infinity, dc, dr, j, a, diff, inBody = {};
    m.body.forEach(function (i) { inBody[i] = 1; });
    for (dc = -1; dc <= 1; dc++) for (dr = -1; dr <= 1; dr++) {
      if (!dc && !dr) continue;
      j = idx(c + dc, r + dr);
      if (j < 0 || inBody[j] || m.cells[j] || m.field[j] < 0 || m.field[j] >= here || !free(j, m.id, 1)) continue;
      /* among the cells that get closer, the one nearest the weaving aim */
      a = Math.atan2(dr, dc);
      diff = Math.abs(Math.atan2(Math.sin(a - aim), Math.cos(a - aim)));
      if (diff < bd) { bd = diff; best = j; }
    }
    return best;
  }
  /* one cell forward along the route, weaving */
  function advance(m) {
    if (!m.field) route(m);
    var j = neighbourOnRoute(m);
    if (j < 0 && route(m)) j = neighbourOnRoute(m); /* something moved in the way: re-route */
    m.phase += 0.55;
    if (j < 0) return false;
    m.body.push(j); set(m, j, m.id, m.colour);
    return true;
  }
  function dropTail(m) { set(m, m.body.shift(), 0, NONE); }

  function snakeStep(m) {
    m.steps++;
    if (m.mode === 'pour') {
      /* head + drain = at most STEP_CHANGES: drain 2, or drain 1 and the tail */
      if (!advance(m) && m.body.length > 1) dropTail(m);
      var long = m.body.length > m.len;
      if (long) dropTail(m);
      var rest = Object.keys(m.cells), h = head(m);
      rest.sort(function (p, q) { return dist(+q, h) - dist(+p, h); });
      for (var k = 0; k < (long ? 1 : 2) && k < rest.length; k++) { delete m.cells[rest[k]]; m.n--; set(m, +rest[k], 0, NONE); }
      if (m.n <= 0) { m.mode = 'slither'; m.steps = 0; }
      return;
    }
    if (m.mode === 'slither') {
      var hh = head(m);
      if ((m.field && m.field[hh] === 0) || Math.hypot(colOf(hh) - m.dest.c, rowOf(hh) - m.dest.r) <= 1.5 || m.steps > 400) curlStart(m);
      else if (advance(m)) { if (m.body.length > m.len) dropTail(m); return; }
      else curlStart(m); /* no way on at all: curl up right here rather than stall */
    }
    if (m.mode === 'curl') {
      for (var g = 0; g < 2 && m.grow.length;) {
        var i = m.grow.shift();
        if (!free(i, m.id, 1)) continue;
        m.cells[i] = 1; m.n++; set(m, i, m.id, m.colour); g++;
      }
      if (m.body.length) dropTail(m);
      if (!m.grow.length && !m.body.length) { m.mode = 'rest'; m.target = Math.max(m.n, 6); }
    }
  }
  function curlStart(m) {
    var h = head(m), c = colOf(h), r = rowOf(h);
    m.cx = c; m.cy = r;
    m.shape = oval(c, r, m.dims.rx, m.dims.ry, m.colour === BLUE);
    var inShape = {}, inBody = {};
    m.shape.cells.forEach(function (i) { inShape[i] = 1; });
    m.body.forEach(function (i) { inBody[i] = 1; });
    /* body cells inside the new mirror simply become part of it */
    m.body = m.body.filter(function (i) {
      if (inShape[i]) { m.cells[i] = 1; m.n++; return false; }
      return true;
    });
    m.grow = m.shape.cells.filter(function (i) { return !m.cells[i] && !inBody[i]; });
    m.grow.sort(function (p, q) { return dist(p, h) - dist(q, h); });
    m.mode = 'curl';
  }

  /* ---------- scene ---------- */
  function populate() {
    shapes = [];
    var area = 0, i;
    for (i = 0; i < N; i++) if (!calm(i)) area++;
    var max = Math.max(2, Math.min(9, Math.round(area / 900)));
    var count = randInt(Math.max(2, Math.ceil(max / 2)), max);
    var colours = [];
    for (i = 0; i < count; i++) colours.push(Math.random() < 0.5 ? RED : BLUE);
    colours[0] = RED; colours[1] = BLUE; /* always at least one of each */
    colours.sort(function () { return Math.random() - 0.5; });
    colours.forEach(function (colour) {
      var d = size(), id = nextId++, at = spot(id, d.rx, d.ry);
      if (!at) return;
      var m = { id: id, colour: colour, cx: at.c, cy: at.r, cells: {}, n: 0, mode: 'rest', queue: [], recent: [], breath: 0 };
      m.shape = oval(at.c, at.r, d.rx, d.ry, colour === BLUE);
      m.shape.cells.forEach(function (j) {
        if (!free(j, id, 1)) return;
        m.cells[j] = 1; m.n++; own[j] = id; want[j] = colour; cur[j] = colour;
      });
      m.target = m.n;
      shapes.push(m);
    });
  }

  var nextSnake = 0, lastMover = 0;
  function moving() { return shapes.filter(function (m) { return m.mode !== 'rest'; }); }
  function resting() { return shapes.filter(function (m) { return m.mode === 'rest'; }); }
  /* a resting mirror picked at random, never the one that moved last */
  function chooseMirror() {
    var idle = resting(), fresh = idle.filter(function (m) { return m.id !== lastMover; });
    return fresh.length ? pick(fresh) : null;
  }
  function launch(m, nearC, nearR) {
    if (!m || !toSnake(m, nearC, nearR)) return false;
    lastMover = m.id;
    return true;
  }
  /* each shape plans its own next step once its queue is nearly empty */
  function plan(m, now) {
    if (m.mode !== 'rest') {
      /* a snake: one whole step on the beat, shown at once */
      if (now - (m.lastStep || 0) < STEP_MS) return;
      m.lastStep = now;
      snakeStep(m);
      return;
    }
    if (m.queue.length >= 3) return;
    if (now >= m.breath) { m.breath = now + BREATH_MS * rand(0.6, 1.4); breathe(m); }
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (var c = 1; c < FILL.length; c++) {
      ctx.fillStyle = FILL[c];
      ctx.beginPath();
      for (var i = 0; i < N; i++) {
        if (cur[i] !== c) continue;
        ctx.moveTo(gx[i] + DOT_R, gy[i]);
        ctx.arc(gx[i], gy[i], DOT_R, 0, TAU);
      }
      ctx.fill();
    }
  }

  var running = false, timer = 0, ready = false, lastW = 0, lastH = 0;
  var TICK_MS = 8;
  function tick() {
    timer = 0;
    if (!running) return;
    var now = performance.now(), changed = false;
    if (moving().length < MAX_SNAKES && now >= nextSnake) {
      nextSnake = launch(chooseMirror()) ? now + rand(5000, 11000) : now + 2000;
    }
    shapes.forEach(function (m) {
      var snake = m.mode !== 'rest';
      plan(m, now);
      if (snake) { while (flushOne(m, now)) changed = true; }
      else if (allowed(m, now) && flushOne(m, now)) changed = true;
    });
    if (changed) draw();
    timer = setTimeout(tick, TICK_MS);
  }
  function start() {
    if (running || reduced.matches) return;
    running = true;
    if (!timer) timer = setTimeout(tick, TICK_MS);
  }
  function stop() { running = false; if (timer) { clearTimeout(timer); timer = 0; } }

  function reset() {
    layout();
    lastW = W; lastH = H;
    populate();
    hero.setAttribute('data-field-shapes', String(shapes.length));
    nextSnake = performance.now() + rand(2500, 5000);
    draw();
  }
  function init() {
    reset();
    hero.classList.add('home-hero--field');
    ready = true;
    if (!reduced.matches) start();
  }

  var visible = true;
  function sync() {
    if (!ready) return;
    if (reduced.matches) { stop(); return; }
    if (visible && !document.hidden) start(); else stop();
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) { visible = entries[entries.length - 1].isIntersecting; sync(); }).observe(hero);
  }
  document.addEventListener('visibilitychange', sync);
  if (reduced.addEventListener) reduced.addEventListener('change', sync);
  if ('ResizeObserver' in window) {
    var pending = 0;
    new ResizeObserver(function () {
      if (!ready) return;
      var hr = hero.getBoundingClientRect();
      if (Math.round(hr.width) === lastW && Math.round(hr.height) === lastH) return;
      clearTimeout(pending);
      pending = setTimeout(reset, 150);
    }).observe(hero);
  }
  /* a click sends a mirror picked at random (never the one that moved last)
     slithering to it; while a snake is out it sends that snake there instead */
  hero.addEventListener('pointerdown', function (e) {
    if (!ready || reduced.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest && e.target.closest('a, button, input, select, textarea, summary, label')) return;
    var hr = hero.getBoundingClientRect();
    var c = (e.clientX - hr.left) / CELL, r = (e.clientY - hr.top) / CELL;
    var snakes = moving(), m = snakes.length < MAX_SNAKES ? chooseMirror() : null;
    if (m) { launch(m, c, r); return; }
    var s = snakes[snakes.length - 1];
    if (s && s.mode !== 'curl') { var d = spot(s.id, s.dims.rx, s.dims.ry, c, r); if (d) { s.dest = d; s.field = null; } }
  });

  if (document.fonts && document.fonts.ready) document.fonts.ready.then(init, init); else init();
})();
