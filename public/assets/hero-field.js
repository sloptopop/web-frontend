/* hero-field.js: the home hero's living dot field, an abstraction of sloptopop.
 *
 * The dots never move and never change size: they are the hero's own halftone
 * grid (one dot per 12px cell, centred like the CSS background, same size as the
 * grey dot). The canvas only colours some of them: ink, red or blue. Colours keep
 * one meaning everywhere: blue = slop, red = found / being worked on, ink = clean.
 *
 * Six worlds, each a different picture of what sloptopop does, drawn beside the
 * headline (above and below it on phones):
 *   code      dotted code lines; a red cursor reads them, blue slop leaks in, is
 *             flagged red and removed; lines get refactored dot by dot
 *   graph     dependency nodes and dotted edges; a red call travels node to node;
 *             a bad blue link appears, is flagged red and removed
 *   layers    architecture layers; calls go down between them in ink; a forbidden
 *             upward call is drawn blue, flagged red and erased
 *   pipeline  the four stages as boxes; items enter blue, turn red when detected,
 *             ink when fixed, and leave
 *   diff      "before" lines (blue) become "after" lines (ink), line by line
 *   checks    a grid of verification dots; red failures are fixed one by one,
 *             with the odd regression
 * The page opens on a random world, drawn with the page. Every click or tap
 * switches to another world: a wave spreads from the click and rewrites the field
 * dot by dot into the new structure, while the new behaviour starts.
 *
 * Speed limit: at most MAX_PER_SECOND dots change in ANY one-second window
 * (checked against the timestamps of the last changes, not just on average).
 * A transition gets 7 of every 10 change slots, the world's behaviour the rest.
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

  var MAX_PER_SECOND = 10;
  var CELL = 12;
  var DOT_R = 1.6; /* the CSS halftone dot: solid to 1.3px, soft edge to 1.7px */
  var NONE = 0, INK = 1, RED = 2, BLUE = 3;
  var FILL = [null, '#111111', '#e8002b', '#1747c9'];
  var TAU = Math.PI * 2;

  function rand(a, b) { return a + Math.random() * (b - a); }
  function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
  function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

  /* ---------- grid ---------- */
  var W = 0, H = 0, COLS = 0, ROWS = 0, N = 0, DPR = 1;
  var calmL = 0, calmR = 0, calmT = 0, calmB = 0;
  var gx, gy, cur, T, panels = [];

  function idx(c, r) { return c < 0 || r < 0 || c >= COLS || r >= ROWS ? -1 : r * COLS + c; }
  function calm(i) { return gx[i] > calmL && gx[i] < calmR && gy[i] > calmT && gy[i] < calmB; }
  /* a usable cell (on the grid, outside the text) or -1 */
  function at(c, r) { var i = idx(c, r); return i >= 0 && !calm(i) ? i : -1; }
  /* cells on a straight line between two grid points, every `gap` cells */
  function line(c0, r0, c1, r1, gap) {
    var n = Math.max(Math.abs(c1 - c0), Math.abs(r1 - r0)), out = [], k, seen = {};
    for (k = 0; k <= n; k += gap) {
      var i = at(Math.round(c0 + ((c1 - c0) * k) / (n || 1)), Math.round(r0 + ((r1 - r0) * k) / (n || 1)));
      if (i >= 0 && !seen[i]) { seen[i] = 1; out.push(i); }
    }
    return out;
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
    gx = new Float32Array(N); gy = new Float32Array(N); cur = new Uint8Array(N); T = new Uint8Array(N);
    var i, c, r;
    for (r = 0, i = 0; r < ROWS; r++) for (c = 0; c < COLS; c++, i++) { gx[i] = c * CELL + CELL / 2; gy[i] = r * CELL + CELL / 2; }

    /* two panels: beside the headline when there is room, else above and below */
    panels = [];
    var m = 3, lw = Math.floor(calmL / CELL) - 2 * m, rc0 = Math.ceil(calmR / CELL) + m, rw = COLS - rc0 - m;
    if (lw >= 12 && rw >= 12) {
      var w = Math.min(30, lw, rw);
      panels.push({ c0: m + (lw - w), r0: m, w: w, h: ROWS - 2 * m });
      panels.push({ c0: rc0, r0: m, w: w, h: ROWS - 2 * m });
    } else {
      var top = Math.floor(calmT / CELL) - m, br0 = Math.ceil(calmB / CELL) + 1, pw = COLS - 2 * m;
      if (top >= 5) panels.push({ c0: m, r0: m - 1, w: pw, h: top });
      if (ROWS - br0 - 1 >= 5) panels.push({ c0: m, r0: br0, w: pw, h: ROWS - br0 - 1 });
    }
  }

  /* ---------- worlds ----------
     A world fills T (its picture) and returns plan(ops): push the next
     [cell, colour] changes of its behaviour. Each op changes one dot. */
  var WORLDS = {};

  /* code: dotted lines with indents and word-like tokens */
  function codeLine(w, indent) {
    var cols = [], c = indent, end = Math.min(w, indent + randInt(4, Math.max(5, w - indent)));
    while (c < end) { var tok = randInt(2, 5); for (var k = 0; k < tok && c < end; k++, c++) cols.push(c); c += 1; }
    return cols;
  }
  WORLDS.code = function () {
    var blocks = [], codeSet = {}, reading = [];
    panels.forEach(function (p) {
      var lines = Math.min(9, Math.floor(p.h / 3)), w = Math.min(16, p.w), indent = 0, b, k;
      b = { c0: p.c0 + Math.floor((p.w - w) / 2), r0: p.r0 + Math.floor((p.h - lines * 3) / 2), w: w, code: [] };
      for (k = 0; k < lines; k++) {
        indent = Math.max(0, Math.min(6, indent + (Math.random() < 0.3 ? 2 : Math.random() < 0.3 ? -2 : 0)));
        b.code.push(Math.random() < 0.1 ? [] : codeLine(w, indent));
      }
      blocks.push(b);
    });
    function cells(b, k, cols) { var out = []; cols.forEach(function (c) { var i = at(b.c0 + c, b.r0 + k * 3); if (i >= 0) out.push(i); }); return out; }
    function rebuild() {
      codeSet = {}; reading = [];
      blocks.forEach(function (b) { b.code.forEach(function (cols, k) { cells(b, k, cols).forEach(function (i) { codeSet[i] = 1; reading.push(i); }); }); });
    }
    rebuild();
    reading.forEach(function (i) { T[i] = INK; });
    var cursorK = 0, cursorOn = -1, slop = [], found = [], beat = 0;
    function slopCell() {
      for (var t = 0; t < 30 && blocks.length; t++) {
        var b = pick(blocks), k = randInt(0, b.code.length - 1);
        var i = at(b.c0 + randInt(0, b.w + 2), b.r0 + k * 3 + (Math.random() < 0.35 ? 1 : 0));
        if (i >= 0 && T[i] === NONE) return i;
      }
      return -1;
    }
    return function plan(ops) {
      beat++;
      if (beat % 2 === 1 && reading.length) {           /* the cursor reads */
        if (cursorOn >= 0) ops.push([cursorOn, codeSet[cursorOn] ? INK : NONE]);
        cursorK = (cursorK + 1) % reading.length; cursorOn = reading[cursorK];
        ops.push([cursorOn, RED]);
        return;
      }
      var act = beat % 12 === 0 ? 'refactor' : pick(['leak', 'leak', 'detect', 'fix']);
      if (act === 'leak' && slop.length + found.length < 24) { var s = slopCell(); if (s >= 0) { slop.push(s); ops.push([s, BLUE]); } }
      else if (act === 'detect' && slop.length) {
        var bi = 0, bd = 1e9, cx = gx[cursorOn] || 0, cy = gy[cursorOn] || 0;
        slop.forEach(function (i, k) { var d = Math.hypot(gx[i] - cx, gy[i] - cy); if (d < bd) { bd = d; bi = k; } });
        var f = slop.splice(bi, 1)[0]; found.push(f); ops.push([f, RED]);
      } else if (act === 'fix' && found.length) ops.push([found.shift(), NONE]);
      else if (act === 'refactor' && blocks.length) {
        var b = pick(blocks), k = randInt(0, b.code.length - 1);
        var oldC = cells(b, k, b.code[k]), nb = codeLine(b.w, b.code[k].length ? b.code[k][0] : 0), newC = cells(b, k, nb);
        b.code[k] = nb; rebuild();
        var inNew = {}; newC.forEach(function (i) { inNew[i] = 1; });
        oldC.forEach(function (i) { if (!inNew[i]) ops.push([i, NONE]); });
        newC.forEach(function (i) { ops.push([i, INK]); });
        slop = slop.filter(function (i) { return !codeSet[i]; }); found = found.filter(function (i) { return !codeSet[i]; });
      }
    };
  };

  /* graph: nodes (plus shapes) joined by dotted edges; a call travels the edges */
  WORLDS.graph = function () {
    var base = {}, nodes = [], edges = [], calls = [], bad = null, beat = 0;
    function plus(c, r) { return [at(c, r), at(c - 1, r), at(c + 1, r), at(c, r - 1), at(c, r + 1)].filter(function (i) { return i >= 0; }); }
    function addEdge(a, b) {
      var e = { a: a, b: b, path: line(a.c, a.r, b.c, b.r, 2) };
      edges.push(e); a.links.push(e); b.links.push(e);
    }
    panels.forEach(function (p, pi) {
      var mine = [], tries = 0;
      while (mine.length < 6 && tries++ < 200) {
        var c = p.c0 + randInt(2, p.w - 3), r = p.r0 + randInt(2, p.h - 3), ok = at(c, r) >= 0;
        mine.forEach(function (n) { if (Math.hypot(n.c - c, n.r - r) < 7) ok = false; });
        if (ok) mine.push({ c: c, r: r, panel: pi, links: [] });
      }
      if (!mine.length) return;
      /* minimum spanning tree */
      var inTree = [mine[0]], rest = mine.slice(1);
      while (rest.length) {
        var best = null, bd = 1e9;
        inTree.forEach(function (a) { rest.forEach(function (b) { var d = Math.hypot(a.c - b.c, a.r - b.r); if (d < bd) { bd = d; best = [a, b]; } }); });
        addEdge(best[0], best[1]); inTree.push(best[1]); rest.splice(rest.indexOf(best[1]), 1);
      }
      nodes = nodes.concat(mine);
    });
    nodes.forEach(function (n) { plus(n.c, n.r).forEach(function (i) { base[i] = INK; }); });
    edges.forEach(function (e) { e.path.forEach(function (i) { if (!base[i]) base[i] = INK; }); });
    Object.keys(base).forEach(function (i) { T[i] = base[i]; });
    nodes.forEach(function (n) {
      if (n.links.length && !calls.some(function (c) { return c.panel === n.panel; })) calls.push({ panel: n.panel, node: n, edge: null, k: 0, on: -1, dir: 1 });
    });
    function callStep(c, ops) {
      if (!c.edge || c.k >= c.edge.path.length) {
        if (c.edge) c.node = c.edge.a === c.node ? c.edge.b : c.edge.a;
        c.edge = pick(c.node.links); c.k = 0;
        c.dir = c.edge.a === c.node ? 1 : -1;
      }
      var p = c.edge.path, i = p[c.dir === 1 ? c.k : p.length - 1 - c.k]; c.k++;
      if (c.on >= 0) ops.push([c.on, base[c.on] || NONE]);
      c.on = i; ops.push([i, RED]);
    }
    return function plan(ops) {
      beat++;
      if (calls.length && beat % 3 !== 0) { callStep(calls[beat % calls.length], ops); return; }
      /* a bad link: drawn blue, flagged red, removed */
      if (!bad && nodes.length > 3) {
        var a = pick(nodes), b = pick(nodes);
        if (a === b || a.panel !== b.panel || a.links.some(function (e) { return e.a === b || e.b === b; })) return;
        var path = line(a.c, a.r, b.c, b.r, 2).filter(function (i) { return !base[i]; });
        if (path.length < 2) return;
        bad = { path: path, stage: 0, k: 0 };
      }
      if (!bad) return;
      ops.push([bad.path[bad.k++], [BLUE, RED, NONE][bad.stage]]);
      if (bad.k >= bad.path.length) { bad.k = 0; bad.stage++; if (bad.stage > 2) bad = null; }
    };
  };

  /* layers: stacked architecture layers; calls go down, a violation goes up */
  WORLDS.layers = function () {
    var bands = [];
    panels.forEach(function (p) {
      var n = 4, gap = Math.floor((p.h - 2) / n), rows = [], k;
      for (k = 0; k < n; k++) rows.push(p.r0 + 1 + k * gap + Math.floor(gap / 2));
      rows.forEach(function (r) { for (var c = p.c0; c < p.c0 + p.w; c += 2) { var i = at(c, r); if (i >= 0) T[i] = INK; } });
      bands.push({ p: p, rows: rows });
    });
    var call = null, beat = 0;
    return function plan(ops) {
      beat++;
      if (!call && bands.length) {
        var b = bands[beat % bands.length], k = randInt(0, b.rows.length - 2), up = Math.random() < 0.3;
        var c = b.p.c0 + 1 + 2 * randInt(0, Math.floor((b.p.w - 3) / 2));
        var path = [];
        for (var r = b.rows[k] + 1; r <= b.rows[k + 1] - 1; r += 2) { var i = at(c, r); if (i >= 0) path.push(i); }
        if (up) path.reverse();
        if (!path.length) return;
        call = { path: path, k: 0, stages: up ? [BLUE, RED, NONE] : [INK, NONE], stage: 0 };
      }
      if (!call) return;
      ops.push([call.path[call.k++], call.stages[call.stage]]);
      if (call.k >= call.path.length) { call.k = 0; call.stage++; if (call.stage >= call.stages.length) call = null; }
    };
  };

  /* pipeline: the four stages as boxes; items flow through and change colour */
  WORLDS.pipeline = function () {
    var lanes = [], base = {};
    panels.forEach(function (p) {
      var vertical = p.h >= p.w, len = vertical ? p.h : p.w, boxes = [], k, s;
      var mid = vertical ? p.c0 + Math.floor(p.w / 2) : p.r0 + Math.floor(p.h / 2);
      var cell = function (along, across) { return vertical ? at(mid + across, p.r0 + along) : at(p.c0 + along, mid + across); };
      var step = Math.floor(len / 4);
      for (k = 0; k < 4; k++) boxes.push(k * step + Math.floor(step / 2));
      boxes.forEach(function (b) {
        for (s = -2; s <= 2; s++) [[b - 2, s], [b + 2, s], [b + s, -2], [b + s, 2]].forEach(function (q) { var i = cell(q[0], q[1]); if (i >= 0) base[i] = INK; });
      });
      for (s = 0; s < len; s += 2) {
        var i = cell(s, 0);
        if (i >= 0 && !base[i] && !boxes.some(function (b) { return Math.abs(s - b) <= 2; })) base[i] = INK;
      }
      var path = [];
      for (s = 0; s < len; s++) { var j = cell(s, 0); if (j >= 0) path.push({ i: j, along: s }); }
      lanes.push({ path: path, boxes: boxes, items: [], since: 0 });
    });
    Object.keys(base).forEach(function (i) { T[i] = base[i]; });
    var beat = 0;
    function colourAt(lane, along) {
      if (along < lane.boxes[0]) return BLUE;     /* slop coming in */
      if (along < lane.boxes[2]) return RED;      /* detected, planned */
      return INK;                                  /* fixed, guarded */
    }
    return function plan(ops) {
      beat++;
      if (!lanes.length) return;
      var lane = lanes[beat % lanes.length];
      lane.since++;
      if (lane.since > 14 && (!lane.items.length || lane.items[lane.items.length - 1].k > 6)) { lane.items.push({ k: -1, on: -1 }); lane.since = 0; }
      if (!lane.items.length) return;
      var it = lane.items[beat % lane.items.length];
      if (it.on >= 0) ops.push([it.on, base[it.on] || NONE]);
      it.k++;
      if (it.k >= lane.path.length) { lane.items.splice(lane.items.indexOf(it), 1); return; }
      var pc = lane.path[it.k]; it.on = pc.i;
      ops.push([pc.i, colourAt(lane, pc.along)]);
    };
  };

  /* diff: "before" lines (blue) on one side become "after" lines (ink) on the other */
  WORLDS.diff = function () {
    if (panels.length < 2) return WORLDS.checks();
    var a = panels[0], b = panels[1], lines = Math.min(9, Math.floor(Math.min(a.h, b.h) / 3)), w = Math.min(16, a.w, b.w);
    var ra = a.r0 + Math.floor((a.h - lines * 3) / 2), rb = b.r0 + Math.floor((b.h - lines * 3) / 2);
    var ca = a.c0 + Math.floor((a.w - w) / 2), cb = b.c0 + Math.floor((b.w - w) / 2);
    var before = [], after = [], k;
    function lineCells(c0, r, cols) { return cols.map(function (c) { return at(c0 + c, r); }).filter(function (i) { return i >= 0; }); }
    function fresh() {
      before = []; after = [];
      for (k = 0; k < lines; k++) {
        var ind = 2 * randInt(0, 2);
        before.push(lineCells(ca, ra + k * 3, codeLine(w, ind)));
        after.push(lineCells(cb, rb + k * 3, codeLine(w, ind)));
      }
    }
    fresh();
    before.forEach(function (l) { l.forEach(function (i) { T[i] = BLUE; }); });
    var ln = 0, stage = 0, j = 0, reset = null;
    return function plan(ops) {
      if (reset) { if (reset.length) ops.push(reset.shift()); else { reset = null; ln = 0; stage = 0; j = 0; } return; }
      var src = before[ln], dst = after[ln];
      if (stage === 0) { if (j < src.length) { ops.push([src[j++], RED]); return; } stage = 1; j = 0; }
      if (stage === 1) { if (j < src.length) { ops.push([src[j++], NONE]); return; } stage = 2; j = 0; }
      if (stage === 2 && j < dst.length) { ops.push([dst[j++], INK]); return; }
      ln++; stage = 0; j = 0;
      if (ln >= lines) {
        /* all transformed: clear the after side, bring in new slop */
        var old = after; fresh(); reset = [];
        old.forEach(function (l) { l.forEach(function (i) { reset.push([i, NONE]); }); });
        before.forEach(function (l) { l.forEach(function (i) { reset.push([i, BLUE]); }); });
      }
    };
  };

  /* checks: a grid of verification dots; failures get fixed, the odd regression */
  WORLDS.checks = function () {
    var cells = [];
    panels.forEach(function (p) {
      var cols = Math.min(9, Math.floor(p.w / 2)), rows = Math.min(14, Math.floor(p.h / 2));
      var c0 = p.c0 + Math.floor((p.w - cols * 2) / 2), r0 = p.r0 + Math.floor((p.h - rows * 2) / 2);
      for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
        var i = at(c0 + c * 2, r0 + r * 2);
        if (i < 0) continue;
        cells.push(i);
        T[i] = Math.random() < 0.3 ? RED : Math.random() < 0.1 ? BLUE : INK;
      }
    });
    return function plan(ops) {
      if (!cells.length) return;
      var reds = cells.filter(function (i) { return T[i] === RED; });
      var blues = cells.filter(function (i) { return T[i] === BLUE; });
      var r = Math.random();
      if (blues.length && r < 0.25) ops.push([pick(blues), Math.random() < 0.5 ? RED : INK]);   /* a new check runs */
      else if (reds.length && r < 0.75) ops.push([pick(reds), INK]);                           /* fixed */
      else if (r < 0.9) ops.push([pick(cells), RED]);                                            /* regression */
      else ops.push([pick(cells), BLUE]);                                                        /* new, unverified */
    };
  };

  var NAMES = Object.keys(WORLDS);

  /* ---------- engine ---------- */
  var world = null, worldName = '', ops = [], trans = [], transK = 0, slotN = 0;
  var recent = [], timer = 0, running = false, ready = false, lastW = 0, lastH = 0;

  function enter(name, fromX, fromY, instant) {
    worldName = name; T = new Uint8Array(N); ops = [];
    world = WORLDS[name]();
    hero.setAttribute('data-field-world', worldName);
    if (instant) { cur.set(T); trans = []; transK = 0; draw(); return; }
    /* the transition: every dot that differs, nearest the click first */
    trans = [];
    for (var i = 0; i < N; i++) if (cur[i] !== T[i]) trans.push(i);
    trans.sort(function (p, q) { return Math.hypot(gx[p] - fromX, gy[p] - fromY) - Math.hypot(gx[q] - fromX, gy[q] - fromY); });
    transK = 0;
  }

  /* At most MAX_PER_SECOND dots change in ANY one-second window: a change is
     allowed only if the MAX_PER_SECOND-th most recent change is >= 1000 ms old. */
  function allowed(now) { return recent.length < MAX_PER_SECOND || now - recent[0] >= 1000; }
  function apply(i, now) {
    if (cur[i] === T[i]) return false;
    cur[i] = T[i];
    recent.push(now); if (recent.length > MAX_PER_SECOND) recent.shift();
    return true;
  }
  /* one slot: at most one dot changes */
  function slot(now) {
    var transTurn = transK < trans.length && slotN++ % 10 < 7;
    for (var guard = 0; guard < 200; guard++) {
      if (transTurn && transK < trans.length) { if (apply(trans[transK++], now)) return true; continue; }
      if (!ops.length) {
        world(ops);
        if (!ops.length) { if (transK < trans.length) { transTurn = true; continue; } return false; }
      }
      var op = ops.shift();
      if (op[0] < 0) continue;
      T[op[0]] = op[1];
      if (apply(op[0], now)) return true;
    }
    return false;
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (var c = 1; c <= 3; c++) {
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

  function tick() {
    timer = 0;
    if (!running) return;
    var now = performance.now();
    if (allowed(now) && slot(now)) draw();
    timer = setTimeout(tick, 1000 / MAX_PER_SECOND + 2);
  }
  function start() {
    if (running || reduced.matches) return;
    running = true;
    if (!timer) timer = setTimeout(tick, 1000 / MAX_PER_SECOND + 2);
  }
  function stop() { running = false; if (timer) { clearTimeout(timer); timer = 0; } }

  function init() {
    layout();
    lastW = W; lastH = H;
    enter(pick(NAMES), 0, 0, true);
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
      pending = setTimeout(function () { layout(); lastW = W; lastH = H; enter(worldName, 0, 0, true); }, 150);
    }).observe(hero);
  }
  hero.addEventListener('pointerdown', function (e) {
    if (!ready || reduced.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest && e.target.closest('a, button, input, select, textarea, summary, label')) return;
    var hr = hero.getBoundingClientRect();
    enter(pick(NAMES.filter(function (n) { return n !== worldName; })), e.clientX - hr.left, e.clientY - hr.top, false);
  });

  if (document.fonts && document.fonts.ready) document.fonts.ready.then(init, init); else init();
})();
