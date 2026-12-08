/* hero-field.js: the home hero's living dot field, an abstraction of sloptopop.
 *
 * The dots never move and never change size: a coloured dot is exactly as big as
 * the grey halftone dot it covers. They are the hero's own halftone
 * grid (one dot per 12px cell, centred like the CSS background), and the canvas
 * only decides which of them is coloured, and in which colour (ink, red, blue).
 * Every pattern is drawn that way, in a loop (CYCLE seconds):
 *   slop       noisy clumps of mixed-colour dots crawl over the grid
 *   detect     a scan line of dots sweeps round; the worst clumps get a red ring
 *   architect  the slop quietens and the findings link up into a dotted graph
 *   implement  a fix front spreads from the centre and the dots form the
 *              sloptopop burst (red star, ink outline, dithered rays)
 *   guide      the burst holds while blue guard rings run outward
 *   decay      slop creeps back in from one edge; the next burst differs
 * A click or tap sends a shockwave whose wavefront is a symbol drawn in dots,
 * different each time (burst, check, arrow, code tag, braces, graph, layers,
 * spiral, loop...).
 *
 * Yellow rule (at least half of the hero yellow at all times): a dot is a circle
 * of radius 1.6px (the CSS halftone dot) in a 12px cell, so even with every dot
 * coloured the dots cover pi * 1.6^2 / 144 = 5.6% of the hero. The rule holds by
 * construction.
 *
 * Decorative only (aria-hidden). Paused off screen and in hidden tabs. With
 * prefers-reduced-motion it draws one still frame of the burst. Without JS the
 * plain CSS halftone stays.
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

  var CELL = 12;
  var DOT_R = 1.6; /* the CSS halftone dot: solid to 1.3px, soft edge to 1.7px */
  var INK = '#111111';
  var RED = '#e8002b';
  var BLUE = '#1747c9';
  var FILL = [null, INK, RED, BLUE];
  var TAU = Math.PI * 2;
  var CYCLE = 18;
  var P_DETECT = 4.5;
  var P_ARCH = 7.5;
  var P_IMPL = 9.5;
  var P_GUIDE = 11.5;
  var P_DECAY = 15;
  /* 4x4 ordered dither: turns a 0..1 value into a fixed-size dot or none */
  var BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(function (v) { return (v + 0.5) / 16; });

  /* ---------- value noise ---------- */
  var perm = new Uint8Array(256);
  (function () {
    var i, j, t;
    for (i = 0; i < 256; i++) perm[i] = i;
    for (i = 255; i > 0; i--) {
      j = Math.floor(Math.random() * (i + 1));
      t = perm[i]; perm[i] = perm[j]; perm[j] = t;
    }
  })();
  function hash(ix, iy) { return perm[(perm[ix & 255] + iy) & 255] / 255; }
  function noise(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y);
    var fx = x - ix, fy = y - iy;
    var ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    var a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }

  /* ---------- shockwave symbols (polylines in unit space) ---------- */
  function ring(cx, cy, r, n, rot) {
    var pts = [], k, a;
    for (k = 0; k <= n; k++) { a = rot + (k / n) * TAU; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
    return pts;
  }
  function star(n, inRatio, jag) {
    var pts = [], k, a, r;
    for (k = 0; k <= 2 * n; k++) {
      a = -Math.PI / 2 + (k / (2 * n)) * TAU;
      r = k % 2 === 0 ? 1 - Math.random() * jag : inRatio;
      if (k === 2 * n) { pts.push(pts[0]); break; }
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    return [pts];
  }
  var SYMBOLS = {
    burst: function () { return star(randInt(5, 11), rand(0.42, 0.6), 0.25); },
    polygon: function () { return [ring(0, 0, 1, randInt(3, 6), rand(0, TAU))]; },
    nested: function () {
      var n = randInt(3, 6), r0 = rand(0, TAU);
      return [ring(0, 0, 1, n, r0), ring(0, 0, 0.55, n, r0 + Math.PI / n)];
    },
    check: function () { return [[[-0.75, 0.05], [-0.2, 0.6], [0.8, -0.55]]]; },
    arrow: function () { return [[[-0.9, 0], [0.9, 0]], [[0.4, -0.5], [0.9, 0], [0.4, 0.5]]]; },
    tag: function () {
      return [[[-0.35, -0.55], [-0.9, 0], [-0.35, 0.55]], [[0.35, -0.55], [0.9, 0], [0.35, 0.55]],
        [[0.18, -0.7], [-0.18, 0.7]]];
    },
    braces: function () {
      var l = [[-0.3, -0.85], [-0.55, -0.75], [-0.55, -0.15], [-0.8, 0], [-0.55, 0.15], [-0.55, 0.75], [-0.3, 0.85]];
      return [l, l.map(function (p) { return [-p[0], p[1]]; })];
    },
    cross: function () { return [[[-0.75, -0.75], [0.75, 0.75]], [[0.75, -0.75], [-0.75, 0.75]]]; },
    graph: function () {
      var n = randInt(4, 6), nodes = [], lines = [], k, j, best, bd, d;
      for (k = 0; k < n; k++) {
        var a = (k / n) * TAU + rand(-0.4, 0.4), r = k === 0 ? 0 : rand(0.45, 0.9);
        nodes.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      for (k = 0; k < n; k++) {
        lines.push(ring(nodes[k][0], nodes[k][1], 0.13, 6, 0));
        if (k === 0) continue;
        best = 0; bd = 1e9;
        for (j = 0; j < k; j++) {
          d = Math.hypot(nodes[k][0] - nodes[j][0], nodes[k][1] - nodes[j][1]);
          if (d < bd) { bd = d; best = j; }
        }
        lines.push([nodes[k], nodes[best]]);
      }
      return lines;
    },
    layers: function () {
      var out = [], k, y;
      for (k = 0; k < 3; k++) {
        y = -0.7 + k * 0.55;
        out.push([[-0.85, y], [0.85, y], [0.85, y + 0.32], [-0.85, y + 0.32], [-0.85, y]]);
      }
      return out;
    },
    spiral: function () {
      var pts = [], k, u, a, turns = rand(1.8, 2.8), dir = Math.random() < 0.5 ? -1 : 1;
      for (k = 0; k <= 28; k++) { u = k / 28; a = dir * u * turns * TAU; pts.push([Math.cos(a) * (0.08 + 0.92 * u), Math.sin(a) * (0.08 + 0.92 * u)]); }
      return [pts];
    },
    loop: function () {
      var pts = [], k, t, s;
      for (k = 0; k <= 24; k++) { t = (k / 24) * TAU; s = 1 + Math.sin(t) * Math.sin(t); pts.push([Math.cos(t) / s, (Math.sin(t) * Math.cos(t)) / s]); }
      return [pts];
    },
    bang: function () {
      return [[[-0.12, -0.9], [0.12, -0.9], [0.06, 0.35], [-0.06, 0.35], [-0.12, -0.9]], ring(0, 0.68, 0.14, 6, 0)];
    }
  };
  var SYMBOL_NAMES = Object.keys(SYMBOLS);
  var recentSymbols = [];

  function toSegments(lines, sx, sy) {
    var segs = [], bound = 0, k, j, a, b;
    for (k = 0; k < lines.length; k++) {
      for (j = 0; j + 1 < lines[k].length; j++) {
        a = lines[k][j]; b = lines[k][j + 1];
        segs.push(a[0] * sx, a[1] * sy, b[0] * sx, b[1] * sy);
        bound = Math.max(bound, Math.hypot(a[0] * sx, a[1] * sy), Math.hypot(b[0] * sx, b[1] * sy));
      }
    }
    return { segs: new Float32Array(segs), bound: bound };
  }
  function segDist(qx, qy, segs) {
    var best = 1e9, k, ax, ay, bx, by, px, py, l, h, dx, dy, d;
    for (k = 0; k < segs.length; k += 4) {
      ax = segs[k]; ay = segs[k + 1]; bx = segs[k + 2] - ax; by = segs[k + 3] - ay;
      px = qx - ax; py = qy - ay; l = bx * bx + by * by;
      h = l > 0 ? (px * bx + py * by) / l : 0;
      h = h < 0 ? 0 : h > 1 ? 1 : h;
      dx = px - bx * h; dy = py - by * h; d = dx * dx + dy * dy;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }

  /* ---------- grid state ---------- */
  var W = 0, H = 0, COLS = 0, ROWS = 0, N = 0, DPR = 1, CX = 0, CY = 0, MAXR = 1, DIAG = 1;
  var gx, gy, dr, dth, calm, reg, flag, flagCycle, flash, flashCol, hold, dith, popV, popC, over, col;
  var star0 = null, decayX = 0, decayY = 0, cycleId = 0, beam0 = 0;
  var flagged = [], edges = [], waves = [];
  var T = 0, cycleStart = -(P_DETECT - 1.5), last = 0, running = false, raf = 0, ready = false;

  function newStar() {
    var n = randInt(7, 12), tips = new Float32Array(n), k;
    for (k = 0; k < n; k++) tips[k] = rand(0.78, 1.08);
    star0 = { n: n, rot: rand(0, TAU), inner: rand(0.4, 0.56), tips: tips, rout: rand(0.78, 0.95) * MAXR };
  }
  function starR(th) {
    var a = ((((th - star0.rot) % TAU) + TAU) % TAU) / TAU * star0.n;
    var k = Math.floor(a), f = a - k, n = star0.n;
    var tri = Math.abs(f - 0.5) * 2;
    var tip = f < 0.5 ? star0.tips[k % n] : star0.tips[(k + 1) % n];
    var rin = star0.rout * star0.inner;
    return { s: rin + (star0.rout * tip - rin) * tri, tri: tri };
  }
  /* the burst as dot colours: solid red inside, an ink outline,
     dithered ink rays and a fading ink halo outside */
  function computePop() {
    var i, sr, o, v;
    for (i = 0; i < N; i++) {
      sr = starR(dth[i]);
      o = dr[i] - sr.s;
      if (Math.abs(o) < CELL * 0.75) { popV[i] = 1; popC[i] = 1; continue; }
      if (o < 0) { v = 1; popC[i] = 2; }
      else {
        v = 0.55 * Math.exp(-o / (0.08 * star0.rout)) + 0.6 * Math.pow(sr.tri, 8) * Math.exp(-o / (0.4 * star0.rout));
        popC[i] = 1;
      }
      popV[i] = v > 1 ? 1 : v;
    }
  }
  function pickDecayEdge() {
    var side = randInt(0, 3);
    decayX = side === 0 ? 0 : side === 1 ? W : rand(0, W);
    decayY = side === 2 ? 0 : side === 3 ? H : rand(0, H);
  }

  function layout() {
    var hr = hero.getBoundingClientRect();
    W = Math.max(1, Math.round(hr.width)); H = Math.max(1, Math.round(hr.height));
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    COLS = Math.ceil(W / CELL); ROWS = Math.ceil(H / CELL); N = COLS * ROWS;
    var ir = inner ? inner.getBoundingClientRect() : { left: hr.left + W / 2, right: hr.left + W / 2, top: hr.top + H / 2, bottom: hr.top + H / 2 };
    var L = ir.left - hr.left - 18, R = ir.right - hr.left + 18, Tp = ir.top - hr.top - 18, B = ir.bottom - hr.top + 18;
    CX = (L + R) / 2; CY = (Tp + B) / 2;
    DIAG = Math.hypot(W, H);
    MAXR = Math.max(Math.hypot(CX, CY), Math.hypot(W - CX, CY), Math.hypot(CX, H - CY), Math.hypot(W - CX, H - CY));
    var F = function () { return new Float32Array(N); };
    gx = F(); gy = F(); dr = F(); dth = F(); calm = F(); reg = F(); flag = F(); flash = F(); hold = F(); dith = F(); popV = F();
    flagCycle = new Int32Array(N).fill(-1); flashCol = new Uint8Array(N); popC = new Uint8Array(N);
    over = new Uint8Array(N); col = new Uint8Array(N);
    var i = 0, c, r, x, y, dx, dy;
    for (r = 0; r < ROWS; r++) {
      for (c = 0; c < COLS; c++, i++) {
        x = c * CELL + CELL / 2; y = r * CELL + CELL / 2; /* same centres as the CSS halftone */
        gx[i] = x; gy[i] = y;
        dr[i] = Math.hypot(x - CX, y - CY); dth[i] = Math.atan2(y - CY, x - CX);
        dx = Math.max(L - x, 0, x - R); dy = Math.max(Tp - y, 0, y - B);
        calm[i] = 0.22 + 0.78 * Math.min(1, Math.hypot(dx, dy) / 70);
        dith[i] = BAYER[(r & 3) * 4 + (c & 3)];
      }
    }
    if (!star0) newStar(); else star0.rout = Math.min(star0.rout, 0.95 * MAXR);
    computePop();
    pickDecayEdge();
    flagged = []; edges = []; waves = [];
  }

  function buildEdges() {
    edges = [];
    var k, j, a, b, d, n = flagged.length, b1, b2, d1, d2;
    for (k = 0; k < n; k++) {
      a = flagged[k]; b1 = -1; b2 = -1; d1 = 1e9; d2 = 1e9;
      for (j = 0; j < n; j++) {
        if (j === k) continue;
        b = flagged[j];
        d = Math.hypot(gx[a] - gx[b], gy[a] - gy[b]);
        if (d > 260) continue;
        if (d < d1) { d2 = d1; b2 = b1; d1 = d; b1 = b; } else if (d < d2) { d2 = d; b2 = b; }
      }
      if (b1 >= 0 && a < b1) edges.push(a, b1);
      if (b2 >= 0 && a < b2) edges.push(a, b2);
      if (edges.length > 1200) break;
    }
  }

  function spawnWave(x, y) {
    var pool = SYMBOL_NAMES.filter(function (n) { return recentSymbols.indexOf(n) < 0; });
    var name = pool[Math.floor(Math.random() * pool.length)];
    recentSymbols.push(name); if (recentSymbols.length > 4) recentSymbols.shift();
    var aspect = rand(0.85, 1.2), flip = Math.random() < 0.5 ? -1 : 1;
    var shape = toSegments(SYMBOLS[name](), aspect * flip, 1 / aspect);
    var echoes = randInt(1, 3), c = randInt(1, 3), rot = rand(0, TAU);
    var twist = Math.random() < 0.5 ? 0 : rand(-1.4, 1.4), maxScale = rand(0.14, 0.22) * DIAG;
    for (var e = 0; e < echoes; e++) {
      waves.push({ x: x, y: y, t0: T + e * 0.16, life: 1.8, segs: shape.segs, bound: shape.bound,
        rot: rot, twist: twist, max: maxScale * (1 - e * 0.22), col: c, band: CELL * 0.9 });
    }
    while (waves.length > 6) waves.shift();
  }

  /* colour one grid cell by pixel position (overlays: beam, rings, graph) */
  function mark(x, y, c) {
    var cc = Math.floor(x / CELL), rr = Math.floor(y / CELL);
    if (cc < 0 || rr < 0 || cc >= COLS || rr >= ROWS) return;
    over[rr * COLS + cc] = c;
  }
  function dottedLine(x0, y0, x1, y1, c) {
    var len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(len / CELL)), k;
    for (k = 0; k <= n; k++) mark(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, c);
  }

  /* ---------- simulation: decide every dot's colour ---------- */
  function step(dt, still) {
    var t = still ? P_GUIDE + 1.6 : T - cycleStart;
    if (!still && t >= CYCLE) {
      cycleStart += CYCLE * Math.floor(t / CYCLE); t = T - cycleStart; cycleId++;
      newStar(); computePop(); pickDecayEdge(); flagged = []; edges = [];
      beam0 = rand(0, TAU);
    }
    var detecting = !still && t >= P_DETECT && t < P_ARCH;
    var sweepPrev = detecting ? Math.max(0, (t - dt - P_DETECT) / (P_ARCH - P_DETECT)) * TAU : 0;
    var sweep = detecting ? ((t - P_DETECT) / (P_ARCH - P_DETECT)) * TAU : 0;
    if (!still && t >= P_ARCH && edges.length === 0 && flagged.length > 1) buildEdges();
    var implFront = Math.min(1, Math.max(0, (t - P_IMPL) / (P_GUIDE - P_IMPL))) * MAXR * 1.02;
    var decayFront = Math.max(0, (t - P_DECAY) / (CYCLE - P_DECAY)) * DIAG * 1.05;
    var pulseR = !still && t >= P_GUIDE && t < P_DECAY ? (((t - P_GUIDE) % 1.4) / 1.4) * MAXR * 1.1 : -1e9;
    var hush = still ? 1 : t < P_ARCH ? 1 : t < P_ARCH + 0.6 ? 1 - 0.6 * (t - P_ARCH) / 0.6 : t < P_IMPL ? 0.4 : t < P_IMPL + 1 ? 0.4 + 0.6 * (t - P_IMPL) : 1;
    var regRate = still ? 1 : Math.min(1, dt * 4.5), fDecay = Math.max(0, 1 - dt * 5), flDecay = Math.max(0, 1 - dt * 0.55);
    var i, w, k, target, sv, sc, rel, v;

    over.fill(0);

    /* shockwaves: dots on the moving symbol outline light up */
    var live = [];
    for (k = 0; k < waves.length; k++) {
      w = waves[k];
      var age = T - w.t0;
      if (age > w.life) continue;
      live.push(w);
      if (age < 0) continue;
      var u = age / w.life, scale = w.max * (1 - Math.pow(1 - u, 2.2)) + 1;
      var rot = w.rot + w.twist * age, cr = Math.cos(-rot), sn = Math.sin(-rot);
      var reach = scale * w.bound + w.band, s0 = Math.pow(1 - u, 0.7);
      for (i = 0; i < N; i++) {
        var px = gx[i] - w.x, py = gy[i] - w.y;
        if (px > reach || px < -reach || py > reach || py < -reach) continue;
        var d = segDist((px * cr - py * sn) / scale, (px * sn + py * cr) / scale, w.segs) * scale;
        if (d >= w.band) continue;
        var s = (1 - d / w.band) * s0;
        if (s > flash[i]) { flash[i] = s; flashCol[i] = w.col; }
        hold[i] = T + 1.6;
      }
    }
    waves = live;

    for (i = 0; i < N; i++) {
      /* registration target from the cycle: 0 = slop, 1 = clean burst */
      if (still) target = 1;
      else if (t >= P_DECAY) target = Math.hypot(gx[i] - decayX, gy[i] - decayY) < decayFront ? 0 : 1;
      else if (t >= P_IMPL) target = dr[i] < implFront ? 1 : 0;
      else target = 0;
      if (!still && flagCycle[i] === cycleId && t > P_ARCH + 0.8 && t < P_DECAY) target = 1;
      if (hold[i] > T) target = 1;
      reg[i] += (target - reg[i]) * regRate;

      /* slop: crawling clumps of mixed colours */
      sv = noise(gx[i] * 0.011 + T * 0.09, gy[i] * 0.011 - T * 0.07);
      sc = 1 + Math.floor(noise(gx[i] * 0.05 - T * 0.4 + 31, gy[i] * 0.05 + 7) * 2.999);

      /* detector beam: flag the worst clumps it passes */
      if (detecting && calm[i] > 0.9) {
        rel = ((((dth[i] - beam0) % TAU) + TAU) % TAU);
        if (rel >= sweepPrev && rel < sweep && sv > 0.74 && hash(i, i >> 8) < 0.3 && flagCycle[i] !== cycleId) {
          flag[i] = 1; flagCycle[i] = cycleId; if (flagged.length < 420) flagged.push(i);
        }
      }
      flag[i] *= flDecay;
      flash[i] *= fDecay;

      /* crossfade slop -> burst by dither, so every dot is either on or off */
      if (reg[i] > dith[i]) {
        v = popV[i];
        if (pulseR > 0 && Math.abs(dr[i] - pulseR) < CELL * 0.8) { col[i] = 3; continue; }
        col[i] = v * calm[i] > dith[i] ? popC[i] : 0;
      } else {
        v = Math.max(0, (sv - 0.45) / 0.4) * hush;
        col[i] = v * calm[i] > dith[i] ? sc : 0;
      }
      if (flash[i] > 0.35) col[i] = flashCol[i];
    }

    if (still) return t;

    /* findings: a ring of red dots round each one, plus the node dot itself */
    for (k = 0; k < flagged.length; k++) {
      i = flagged[k];
      var showRing = flag[i] > 0.2 && t < P_IMPL;
      var showNode = t >= P_ARCH && t < P_IMPL + 1;
      if (showRing) {
        var rr0 = CELL * 1.6;
        for (var a = 0; a < 10; a++) mark(gx[i] + Math.cos((a / 10) * TAU) * rr0, gy[i] + Math.sin((a / 10) * TAU) * rr0, 2);
      }
      if (showNode || showRing) mark(gx[i], gy[i], 1);
    }
    /* detector beam: a line of ink dots from the centre */
    if (detecting) {
      var ba = beam0 + ((t - P_DETECT) / (P_ARCH - P_DETECT)) * TAU;
      dottedLine(CX + Math.cos(ba) * 40, CY + Math.sin(ba) * 40, CX + Math.cos(ba) * DIAG, CY + Math.sin(ba) * DIAG, 1);
    }
    /* architecture: the findings joined by dotted ink lines */
    if (edges.length && t >= P_ARCH + 0.3 && t < P_IMPL + 0.8) {
      for (k = 0; k < edges.length; k += 2) dottedLine(gx[edges[k]], gy[edges[k]], gx[edges[k + 1]], gy[edges[k + 1]], 1);
    }
    for (i = 0; i < N; i++) if (over[i] && !(flash[i] > 0.35)) col[i] = over[i];
    return t;
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (var c = 1; c <= 3; c++) {
      ctx.fillStyle = FILL[c];
      ctx.beginPath();
      for (var i = 0; i < N; i++) {
        if (col[i] !== c) continue;
        ctx.moveTo(gx[i] + DOT_R, gy[i]);
        ctx.arc(gx[i], gy[i], DOT_R, 0, TAU);
      }
      ctx.fill();
    }
  }

  function frame(now) {
    raf = 0;
    if (!running) return;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now; T += dt;
    step(dt, false); draw();
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (running || reduced.matches) return;
    running = true; last = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stop() { running = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } }
  function drawStill() { step(0, true); draw(); }

  function init() {
    layout();
    hero.classList.add('home-hero--field');
    ready = true;
    if (reduced.matches) drawStill(); else start();
  }

  var visible = true;
  function sync() {
    if (!ready) return;
    if (reduced.matches) { stop(); drawStill(); return; }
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
      clearTimeout(pending);
      pending = setTimeout(function () { layout(); if (reduced.matches) drawStill(); }, 120);
    }).observe(hero);
  }
  hero.addEventListener('pointerdown', function (e) {
    if (!ready || reduced.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest && e.target.closest('a, button, input, select, textarea, summary, label')) return;
    var hr = hero.getBoundingClientRect();
    spawnWave(e.clientX - hr.left, e.clientY - hr.top);
    start();
  });

  if (document.fonts && document.fonts.ready) document.fonts.ready.then(init, init); else init();
})();
