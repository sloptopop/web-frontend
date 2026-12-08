/* hero-field.js: the home hero's living dot field, an abstraction of sloptopop.
 *
 * One halftone field acts out the product, in a loop (CYCLE seconds):
 *   slop       dots drift, clump and print out of register (ink, red and blue apart)
 *   detect     a scan beam sweeps round; the worst dots get a red ring (findings)
 *   architect  the findings link up into a dependency graph
 *   implement  a fix front spreads from the centre; dots snap into register and
 *              their sizes draw the sloptopop burst (red star, ink outline, rays)
 *   guide      the clean burst holds while guard pulses run outward
 *   decay      slop creeps back in from one edge, and a new burst is drawn next time
 * A click or tap sends a shockwave whose wavefront is a symbol, different each
 * time (burst, check, arrow, code tag, braces, graph, layers, spiral, loop...);
 * the dots it crosses flash and snap into register.
 *
 * Rule: at least half of the hero stays yellow at every moment. Each frame sums
 * the area of every dot about to be drawn (an upper bound: overlaps only cover
 * less) and scales all radii down if that sum would exceed the budget left after
 * the hero's own text and buttons.
 *
 * Decorative only (aria-hidden). Paused off screen and in hidden tabs. With
 * prefers-reduced-motion it draws one still, clean frame. Without JS the CSS
 * halftone stays.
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

  var INK = '#111111';
  var RED = '#e8002b';
  var BLUE = '#1747c9';
  var COLORS = [INK, RED, BLUE];
  var TAU = Math.PI * 2;
  var CYCLE = 18;
  var P_DETECT = 4.5;
  var P_ARCH = 7.5;
  var P_IMPL = 9.5;
  var P_GUIDE = 11.5;
  var P_DECAY = 15;
  var YELLOW_MIN = 0.5;
  var MARGIN = 0.03;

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

  /* ---------- field state ---------- */
  var W = 0, H = 0, S = 14, N = 0, DPR = 1, CX = 0, CY = 0, MAXR = 1, DIAG = 1;
  var budget = 0.38;
  var gx, gy, dr, dth, calm, reg, flag, flagCycle, flash, flashCol, kx, ky, kvx, kvy, hold, ph, popV, popC;
  var mx, my, mr, mc, rx, ry, rr, bx, by, br;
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
  function computePop() {
    var i, sr, o, v;
    for (i = 0; i < N; i++) {
      sr = starR(dth[i]);
      o = dr[i] - sr.s;
      if (Math.abs(o) < S * 0.9) { v = 0.95; popC[i] = 0; }
      else if (o < 0) { v = 0.32 + 0.5 * (dr[i] / sr.s); popC[i] = 1; }
      else {
        v = 0.5 * Math.exp(-o / (0.1 * star0.rout)) + 0.4 * Math.pow(sr.tri, 6) * Math.exp(-o / (0.45 * star0.rout));
        popC[i] = 0;
      }
      popV[i] = v > 1 ? 1 : v;
    }
  }
  function pickDecayEdge() {
    var side = randInt(0, 3);
    decayX = side === 0 ? 0 : side === 1 ? W : rand(0, W);
    decayY = side === 2 ? 0 : side === 3 ? H : rand(0, H);
  }

  function measureBudget() {
    var hr = hero.getBoundingClientRect(), area = hr.width * hr.height, used = 0, k, r;
    if (!inner || area <= 0) { budget = 0.38; return; }
    var solid = inner.querySelectorAll('.button, .home-hero__kicker');
    for (k = 0; k < solid.length; k++) { r = solid[k].getBoundingClientRect(); used += r.width * r.height; }
    var text = inner.querySelectorAll('h1, .home-hero__lede, .home-hero__facts');
    for (k = 0; k < text.length; k++) { r = text[k].getBoundingClientRect(); used += 0.35 * r.width * r.height; }
    budget = Math.max(0.15, Math.min(0.4, 1 - YELLOW_MIN - used / area - MARGIN));
  }

  function layout() {
    var hr = hero.getBoundingClientRect();
    W = Math.max(1, Math.round(hr.width)); H = Math.max(1, Math.round(hr.height));
    DPR = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    var maxDots = W < 700 ? 2200 : 6500;
    S = Math.max(12, Math.ceil(Math.sqrt((W * H) / maxDots)));
    var cols = Math.floor(W / S), rows = Math.floor(H / S);
    var ox = (W - (cols - 1) * S) / 2, oy = (H - (rows - 1) * S) / 2;
    N = cols * rows;
    var ir = inner ? inner.getBoundingClientRect() : { left: hr.left + W / 2, right: hr.left + W / 2, top: hr.top + H / 2, bottom: hr.top + H / 2 };
    var L = ir.left - hr.left - 18, R = ir.right - hr.left + 18, Tp = ir.top - hr.top - 18, B = ir.bottom - hr.top + 18;
    CX = (L + R) / 2; CY = (Tp + B) / 2;
    DIAG = Math.hypot(W, H);
    MAXR = Math.max(Math.hypot(CX, CY), Math.hypot(W - CX, CY), Math.hypot(CX, H - CY), Math.hypot(W - CX, H - CY));
    var F = function () { return new Float32Array(N); };
    gx = F(); gy = F(); dr = F(); dth = F(); calm = F(); reg = F(); flag = F(); flash = F();
    kx = F(); ky = F(); kvx = F(); kvy = F(); hold = F(); ph = F(); popV = F();
    flagCycle = new Int32Array(N).fill(-1); flashCol = new Uint8Array(N); popC = new Uint8Array(N);
    mx = F(); my = F(); mr = F(); mc = new Uint8Array(N); rx = F(); ry = F(); rr = F(); bx = F(); by = F(); br = F();
    var i = 0, c, r, x, y, dx, dy, d;
    for (r = 0; r < rows; r++) {
      for (c = 0; c < cols; c++, i++) {
        x = ox + c * S; y = oy + r * S;
        gx[i] = x; gy[i] = y;
        dr[i] = Math.hypot(x - CX, y - CY); dth[i] = Math.atan2(y - CY, x - CX);
        dx = Math.max(L - x, 0, x - R); dy = Math.max(Tp - y, 0, y - B); d = Math.hypot(dx, dy);
        calm[i] = 0.26 + 0.74 * Math.min(1, d / 70);
        ph[i] = Math.random() * TAU;
      }
    }
    if (!star0) newStar(); else star0.rout = Math.min(star0.rout, 0.95 * MAXR);
    computePop();
    pickDecayEdge();
    measureBudget();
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
    var echoes = randInt(1, 3), col = randInt(0, 2), rot = rand(0, TAU);
    var twist = Math.random() < 0.5 ? 0 : rand(-1.4, 1.4), maxScale = rand(0.14, 0.22) * DIAG;
    for (var e = 0; e < echoes; e++) {
      waves.push({ x: x, y: y, t0: T + e * 0.16, life: 1.8, segs: shape.segs, bound: shape.bound,
        rot: rot, twist: twist, max: maxScale * (1 - e * 0.22), col: col, band: S * 1.25 });
    }
    while (waves.length > 6) waves.shift();
  }

  /* ---------- simulation + drawing ---------- */
  function step(dt, still) {
    var t = still ? P_GUIDE + 1.6 : T - cycleStart;
    if (!still && t >= CYCLE) {
      cycleStart += CYCLE * Math.floor(t / CYCLE); t = T - cycleStart; cycleId++;
      newStar(); computePop(); pickDecayEdge(); flagged = []; edges = [];
      beam0 = rand(0, TAU);
    }
    var detecting = t >= P_DETECT && t < P_ARCH;
    var sweepPrev = detecting ? Math.max(0, (t - dt - P_DETECT) / (P_ARCH - P_DETECT)) * TAU : 0;
    var sweep = detecting ? ((t - P_DETECT) / (P_ARCH - P_DETECT)) * TAU : 0;
    if (!still && t >= P_ARCH && edges.length === 0 && flagged.length > 1) buildEdges();
    var implFront = Math.min(1, Math.max(0, (t - P_IMPL) / (P_GUIDE - P_IMPL))) * MAXR * 1.02;
    var decayFront = Math.max(0, (t - P_DECAY) / (CYCLE - P_DECAY)) * DIAG * 1.05;
    var pulseR = t >= P_GUIDE && t < P_DECAY ? (((t - P_GUIDE) % 1.2) / 1.2) * MAXR * 1.1 : -1e9;
    var regRate = still ? 1 : Math.min(1, dt * 4.5), fDecay = Math.max(0, 1 - dt * 5), flDecay = Math.max(0, 1 - dt * 0.55);
    var i, w, k, target, sr, n2, ang, disp, fx, fy, v, m, a2, ca, sa, r, inDetect, rel;
    /* the slop quiets down while the architecture graph is shown */
    var hush = still ? 1 : t < P_ARCH ? 1 : t < P_ARCH + 0.6 ? 1 - 0.55 * (t - P_ARCH) / 0.6 : t < P_IMPL ? 0.45 : t < P_IMPL + 1 ? 0.45 + 0.55 * (t - P_IMPL) : 1;

    /* shockwaves */
    var live = [];
    for (k = 0; k < waves.length; k++) {
      w = waves[k];
      var age = T - w.t0;
      if (age > w.life) continue;
      live.push(w);
      if (age < 0) continue;
      var u = age / w.life, sc = w.max * (1 - Math.pow(1 - u, 2.2)) + 1;
      var rot = w.rot + w.twist * age, cr = Math.cos(-rot), sn = Math.sin(-rot);
      var reach = sc * w.bound + w.band, strength0 = Math.pow(1 - u, 0.7);
      for (i = 0; i < N; i++) {
        var px = gx[i] - w.x, py = gy[i] - w.y;
        if (px > reach || px < -reach || py > reach || py < -reach) continue;
        var d = segDist((px * cr - py * sn) / sc, (px * sn + py * cr) / sc, w.segs) * sc;
        if (d >= w.band) continue;
        var s = (1 - d / w.band) * strength0, len = Math.hypot(px, py) || 1;
        if (s > flash[i]) { flash[i] = s; flashCol[i] = w.col; }
        kvx[i] += (px / len) * s * 2600 * dt; kvy[i] += (py / len) * s * 2600 * dt;
        hold[i] = T + 1.6;
      }
    }
    waves = live;

    for (i = 0; i < N; i++) {
      r = dr[i];
      /* registration target from the cycle */
      if (still) target = 1;
      else if (t >= P_DECAY) target = Math.hypot(gx[i] - decayX, gy[i] - decayY) < decayFront ? 0 : 1;
      else if (t >= P_IMPL) target = r < implFront ? 1 : 0;
      else target = 0;
      if (!still && flagCycle[i] === cycleId && t > P_ARCH + 0.8 && t < P_DECAY) target = 1;
      if (hold[i] > T) target = 1;
      reg[i] += (target - reg[i]) * regRate;

      /* slop: clumped size, flow drift, misregistration */
      sr = noise(gx[i] * 0.012 + T * 0.06, gy[i] * 0.012 - T * 0.04);
      sr = 0.12 + 0.8 * sr * sr;
      if (reg[i] < 0.999) {
        n2 = noise(gx[i] * 0.006 + T * 0.05 + 40, gy[i] * 0.006 + 17);
        ang = n2 * TAU * 2; disp = S * 0.6 * n2;
        fx = Math.cos(ang) * disp; fy = Math.sin(ang) * disp;
      } else { fx = 0; fy = 0; }

      /* detector beam */
      if (detecting && calm[i] > 0.9) {
        rel = ((((dth[i] - beam0) % TAU) + TAU) % TAU);
        inDetect = rel >= sweepPrev && rel < sweep;
        if (inDetect && sr > 0.7 && hash(i, i >> 8) < 0.32 && flagCycle[i] !== cycleId) {
          flag[i] = 1; flagCycle[i] = cycleId; if (flagged.length < 420) flagged.push(i);
        }
      }
      flag[i] *= flDecay;

      /* kick spring */
      kvx[i] += (-60 * kx[i] - 10 * kvx[i]) * dt; kvy[i] += (-60 * ky[i] - 10 * kvy[i]) * dt;
      kx[i] += kvx[i] * dt; ky[i] += kvy[i] * dt;
      flash[i] *= fDecay;

      var g = reg[i];
      var node = !still && flagCycle[i] === cycleId && t >= P_ARCH && t < P_IMPL + 1;
      v = node ? 0.9 : (1 - g) * sr * 0.7 * hush + g * popV[i];
      if (pulseR > 0) { m = Math.abs(r - pulseR); if (m < 2.2 * S) v += 0.22 * (1 - m / (2.2 * S)) * g; }
      mx[i] = gx[i] + (1 - g) * fx + kx[i];
      my[i] = gy[i] + (1 - g) * fy + ky[i];
      mr[i] = Math.max(v * S * 0.5 * calm[i], flash[i] * S * 0.6 * Math.sqrt(calm[i]));
      mc[i] = flash[i] > 0.4 ? flashCol[i] : g > 0.5 && popC[i] === 1 ? 1 : 0;
      a2 = ph[i] + T * 0.35; ca = Math.cos(a2); sa = Math.sin(a2);
      m = (1 - g) * S * 0.36 * (0.4 + sr);
      rx[i] = mx[i] + ca * m; ry[i] = my[i] + sa * m;
      bx[i] = mx[i] - ca * m; by[i] = my[i] - sa * m;
      rr[i] = br[i] = (1 - g) * sr * S * 0.36 * calm[i] * (node ? 0 : hush);
      if (node) mc[i] = flash[i] > 0.4 ? flashCol[i] : 0;
    }
    return t;
  }

  function draw(t, still) {
    var i, k, sum = 0;
    for (i = 0; i < N; i++) sum += mr[i] * mr[i] + rr[i] * rr[i] + br[i] * br[i];
    sum *= Math.PI;
    var ringArea = 0;
    for (i = 0; i < N; i++) if (flag[i] > 0.15) ringArea += TAU * S * 0.75 * 1.5;
    var limit = budget * W * H - ringArea;
    var scale = sum > limit && sum > 0 ? Math.sqrt(Math.max(0, limit) / sum) : 1;

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    var passes = [[BLUE, 2], [RED, 1], [INK, 0]];
    for (k = 0; k < passes.length; k++) {
      ctx.fillStyle = passes[k][0];
      ctx.beginPath();
      var col = passes[k][1], r;
      for (i = 0; i < N; i++) {
        if (col === 2) { r = br[i] * scale; if (r > 0.35) { ctx.moveTo(bx[i] + r, by[i]); ctx.arc(bx[i], by[i], r, 0, TAU); } }
        if (col === 1) { r = rr[i] * scale; if (r > 0.35) { ctx.moveTo(rx[i] + r, ry[i]); ctx.arc(rx[i], ry[i], r, 0, TAU); } }
        if (mc[i] === col) { r = mr[i] * scale; if (r > 0.35) { ctx.moveTo(mx[i] + r, my[i]); ctx.arc(mx[i], my[i], r, 0, TAU); } }
      }
      ctx.fill();
    }
    if (still) return;

    /* findings: red rings */
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = RED;
    for (i = 0; i < N; i++) {
      if (flag[i] <= 0.15) continue;
      ctx.globalAlpha = Math.min(1, flag[i]);
      ctx.beginPath();
      ctx.arc(mx[i], my[i], S * 0.62 * (1 + (1 - flag[i]) * 0.4), 0, TAU);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    /* detector beam */
    if (t >= P_DETECT && t < P_ARCH) {
      var a = beam0 + ((t - P_DETECT) / (P_ARCH - P_DETECT)) * TAU;
      ctx.strokeStyle = INK; ctx.globalAlpha = 0.45; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(CX, CY); ctx.lineTo(CX + Math.cos(a) * DIAG, CY + Math.sin(a) * DIAG); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    /* architecture: findings linked into a graph */
    if (edges.length && t >= P_ARCH && t < P_GUIDE) {
      var env = t < P_ARCH + 0.6 ? (t - P_ARCH) / 0.6 : t < P_IMPL + 0.4 ? 1 : Math.max(0, 1 - (t - P_IMPL - 0.4) / 1.2);
      ctx.strokeStyle = INK; ctx.globalAlpha = 0.8 * env; ctx.lineWidth = 2;
      ctx.beginPath();
      for (k = 0; k < edges.length; k += 2) {
        ctx.moveTo(mx[edges[k]], my[edges[k]]); ctx.lineTo(mx[edges[k + 1]], my[edges[k + 1]]);
      }
      ctx.stroke(); ctx.globalAlpha = 1;
    }
  }

  function frame(now) {
    raf = 0;
    if (!running) return;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now; T += dt;
    draw(step(dt, false), false);
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (running || reduced.matches) return;
    running = true; last = 0;
    if (!raf) raf = requestAnimationFrame(frame);
  }
  function stop() { running = false; if (raf) { cancelAnimationFrame(raf); raf = 0; } }
  function drawStill() { draw(step(0, true), true); }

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
