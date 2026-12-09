// Home page dot art: the "mirrors and snakes" of the hero and the closing
// section's green bulges. A port of the original generator (tools/hero_svg.py,
// git history) that runs live instead of pre-recorded: random on every visit,
// and a click steers the snake. Inlined into the page by
// tools/home_critical.mjs (CSP-hashed, no extra request).
//
// Hero: 3 to 9 small fuzzy oval mirrors of dots, red (the original) or blue
// (the reflection, a diagonal glare left out), around the headline and never
// under it. Their rims breathe, one dot at a time. One at a time, a mirror
// (never the one that moved last) pours itself out into a snake that crawls,
// one dot after another, around the headline and the other mirrors, then
// curls up into a mirror of the same colour somewhere else. A click sends the
// current snake there instead (or, when none is out, the nearest mirror); it
// never makes a second snake.
// Closing section: green bulges that breathe.
//
// Dots never move and never change size: every dot sits on the 12px
// background grid (cell (c, r) is the section's centre + 12px * (c - hc,
// r - hr), where background-position: center puts the grid dots); only
// whether a dot is coloured changes. A snake steps every 1/6 s.
(() => {
  const CELL = 12, RED = '#e8002b', BLUE = '#1747c9', GREEN = '#2bb3a3', TAU = Math.PI * 2;
  const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const ri = (a, b) => Math.floor(rnd(a, b + 1));
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  // per section width (px, exclusive): core = half size (px) of the area most
  // mirrors go to, r = mirror x radius (cells), aspect = y / x
  const HERO = [
    [360, { core: [150, 390], r: [1.6, 2.2], aspect: [1.0, 1.2] }],
    [600, { core: [172, 336], r: [1.8, 2.4], aspect: [1.0, 1.25] }],
    [1024, { core: [300, 300], r: [2.0, 3.0], aspect: [1.0, 1.3] }],
    [1e9, { core: [500, 330], r: [2.6, 4.6], aspect: [1.2, 1.45] }],
  ];
  const FINAL = [
    [600, { core: [150, 192], r: [1.6, 2.2], aspect: [1.0, 1.2], n: [3, 5] }],
    [1024, { core: [290, 200], r: [1.8, 2.6], aspect: [1.0, 1.25], n: [3, 6] }],
    [1e9, { core: [500, 200], r: [2.2, 3.4], aspect: [1.0, 1.3], n: [4, 7] }],
  ];

  function art(sec, table, mono, snakes) {
    const cv = sec.querySelector('canvas'), g = cv.getContext('2d');
    let W, H, hc, hr, cols, rows, own, calm, cfg, shapes, snake, lastMover, nextSnake, lastStep, clickTo, dirty;
    let now = 0, k = 0;

    const idx = (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows ? -1 : r * cols + c);
    const cr = (i) => [i % cols, Math.floor(i / cols)];
    const dist = (a, b) => { const [ac, ar] = cr(a), [bc, br] = cr(b); return Math.hypot(ac - bc, ar - br); };
    function calmCell(i) {
      const x = (i % cols - hc) * CELL, y = (Math.floor(i / cols) - hr) * CELL;
      return x > calm[0] && x < calm[2] && y > calm[1] && y < calm[3];
    }
    function free(i, sid, gap) {
      if (i < 0 || calmCell(i)) return false;
      if (own[i] && own[i] !== sid) return false;
      if (!gap) return true;
      const [c, r] = cr(i);
      for (let dc = -gap; dc <= gap; dc++) for (let dr = -gap; dr <= gap; dr++) {
        const j = idx(c + dc, r + dr);
        if (j >= 0 && own[j] && own[j] !== sid) return false;
      }
      return true;
    }
    const put = (i, m) => { own[i] = m ? m.id : 0; dirty = true; };

    // the planned cells of a mirror centred at (x0, y0): a solid core, a fuzzy
    // rim, and for the blue ones two diagonal glare stripes left out
    function shape(m, x0, y0, rx, ry) {
      const solid = rnd(0.62, 0.76), fuzz = rnd(1.08, 1.26);
      const angle = (rnd(22, 44) * Math.PI) / 180, shift = rnd(-0.6, 0.6), s = rx / 9.6;
      const out = [];
      for (let c = Math.floor(x0 - rx * 1.4); c <= Math.ceil(x0 + rx * 1.4); c++) {
        for (let r = Math.floor(y0 - ry * 1.4); r <= Math.ceil(y0 + ry * 1.4); r++) {
          const i = idx(c, r);
          if (i < 0) continue;
          const d = Math.hypot((c - x0) / rx, (r - y0) / ry);
          if (!(d <= solid || (d <= fuzz && Math.random() < 1 - (d - solid) / (fuzz - solid)))) continue;
          if (m.glare) {
            const u = ((c - x0) * Math.cos(angle) + (r - y0) * Math.sin(angle)) / s - shift;
            if ((u >= -3.9 && u <= -2.3) || (u >= 0.7 && u <= 1.3)) continue;
          }
          out.push(i);
        }
      }
      m.solid = solid;
      m.score = (j) => Math.hypot((j % cols - x0) / rx, (Math.floor(j / cols) - y0) / ry);
      return out;
    }
    // every cell a mirror can reach (fuzzy rim and breathing included) is on
    // the grid, out of the text and two cells clear of other shapes
    function fits(sid, x0, y0, rx, ry) {
      for (let c = Math.floor(x0 - rx * 1.2); c <= Math.ceil(x0 + rx * 1.2); c++) {
        for (let r = Math.floor(y0 - ry * 1.2); r <= Math.ceil(y0 + ry * 1.2); r++) {
          if (Math.hypot((c - x0) / rx, (r - y0) / ry) > 1.2) continue;
          if (!free(idx(c, r), sid, 2)) return false;
        }
      }
      return true;
    }
    // a random free centre (cells) inside region (px half size)
    function spot(sid, rx, ry, region) {
      const hx = Math.min(region[0] / CELL - rx, hc - rx - 1.5), hy = Math.min(region[1] / CELL - ry, hr - ry - 1.5);
      if (hx <= 0 || hy <= 0) return null;
      for (let n = 0; n < 600; n++) {
        const x = hc + rnd(-hx, hx), y = hr + rnd(-hy, hy);
        if (fits(sid, x, y, rx, ry)) return [x, y];
      }
      return null;
    }
    // the free centre nearest to (x, y) (cells)
    function near(sid, rx, ry, x, y) {
      for (let r = 0; r < 60; r++) for (let d = 0, n = 8 * r + 1; d < n; d++) {
        const a = (d / n) * TAU, px = x + r * Math.cos(a), py = y + r * Math.sin(a);
        if (px > rx + 1 && px < cols - 2 - rx && py > ry + 1 && py < rows - 2 - ry && fits(sid, px, py, rx, ry)) return [px, py];
      }
      return null;
    }
    const dims = () => { const rx = rnd(...cfg.r); return [rx, rx * rnd(...cfg.aspect)]; };

    function layout() {
      const b = sec.getBoundingClientRect(), cs = getComputedStyle(sec), dpr = devicePixelRatio || 1;
      const bt = parseFloat(cs.borderTopWidth), bl = parseFloat(cs.borderLeftWidth);
      W = b.width - bl - parseFloat(cs.borderRightWidth); H = b.height - bt - parseFloat(cs.borderBottomWidth);
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      hc = Math.floor(W / 2 / CELL); hr = Math.floor(H / 2 / CELL); cols = 2 * hc + 1; rows = 2 * hr + 1;
      own = new Int16Array(cols * rows);
      cfg = table.find(([w]) => W < w)[1];
      // the text, and two cells around it, stays clear
      const ox = b.left + bl + W / 2, oy = b.top + bt + H / 2;
      calm = [1e9, 1e9, -1e9, -1e9];
      for (const e of sec.querySelectorAll('h1,h2,p,ul,a')) {
        const q = e.getBoundingClientRect();
        if (!q.width) continue;
        calm = [Math.min(calm[0], q.left - ox), Math.min(calm[1], q.top - oy), Math.max(calm[2], q.right - ox), Math.max(calm[3], q.bottom - oy)];
      }
      calm = [calm[0] - 24, calm[1] - 24, calm[2] + 24, calm[3] + 24];
      shapes = []; snake = null; lastMover = 0; nextSnake = now + rnd(1.5, 3.5); lastStep = k - 10; clickTo = null;
      const n = mono ? ri(...cfg.n) : ri(3, 9), nCore = Math.min(n, ri(2, 5));
      const colours = [RED, BLUE];
      while (colours.length < n) colours.push(pick([RED, BLUE]));
      colours.length = n;
      colours.sort(() => Math.random() - 0.5);
      colours.forEach((colour, j) => {
        const [rx, ry] = dims(), sid = shapes.length + 1;
        const at = spot(sid, rx, ry, j < nCore ? cfg.core : [hc * CELL, cfg.core[1]]) || spot(sid, rx, ry, [hc * CELL, hr * CELL]);
        if (!at) return;
        const m = { id: sid, colour: mono || colour, glare: colour === BLUE, cx: at[0], cy: at[1], dims: [rx, ry], cells: new Set(), mode: 'rest', body: [] };
        for (const i of shape(m, at[0], at[1], rx, ry)) if (free(i, sid, 1)) { m.cells.add(i); own[i] = sid; }
        m.target = m.cells.size;
        m.breath = now + rnd(0.2, 1.2);
        shapes.push(m);
      });
      dirty = true;
      draw();
    }

    // one dot more or less on the rim, keeping the mirror near its size
    function breathe(m) {
      const rim = [], add = [];
      for (const i of [...m.cells].sort((a, b) => a - b)) {
        const [c, r] = cr(i);
        let edge = false;
        for (const [dc, dr] of N4) {
          const j = idx(c + dc, r + dr);
          if (j < 0 || m.cells.has(j)) continue;
          edge = true;
          if (m.score(j) > m.solid && m.score(j) <= 1.35 && free(j, m.id, 1) && !add.includes(j)) add.push(j);
        }
        if (edge && m.score(i) > m.solid) rim.push(i);
      }
      const limit = Math.max(3, Math.round(m.target * 0.12)), drift = m.cells.size - m.target;
      const grow = drift > limit ? false : drift < -limit ? true : Math.random() < 0.5;
      if (rim.length && (!add.length || !grow)) { const i = pick(rim); m.cells.delete(i); put(i, null); }
      else if (add.length) { const i = pick(add); m.cells.add(i); put(i, m); }
    }

    // steps to dest from every cell, going round the text and other shapes;
    // a snake moves to a direct neighbour only, so every dot is right next to
    // the one before
    function route(m, dest) {
      const field = new Map([[dest, 0]]), q = [dest];
      for (let h = 0; h < q.length; h++) {
        const i = q[h], [c, r] = cr(i);
        for (const [dc, dr] of N4) {
          const j = idx(c + dc, r + dr);
          if (j < 0 || field.has(j) || m.cells.has(j) || !free(j, m.id, 1)) continue;
          field.set(j, field.get(i) + 1);
          q.push(j);
        }
      }
      return field;
    }
    const aim = (m, at) => { m.dest = at; m.field = null; m.steps = 0; };
    function launch(m, to) {
      const [rx, ry] = dims();
      const at = to ? near(m.id, rx, ry, to[0], to[1]) : spot(m.id, rx, ry, Math.random() < 0.75 ? cfg.core : [hc * CELL, cfg.core[1]]);
      if (!at || Math.hypot(at[0] - m.cx, at[1] - m.cy) < (to ? 3 : 8)) return false;
      const dx = at[0] - m.cx, dy = at[1] - m.cy;
      let best = -1, bv = -Infinity;
      for (const i of m.cells) { const v = (i % cols - m.cx) * dx + (Math.floor(i / cols) - m.cy) * dy; if (v > bv) { bv = v; best = i; } }
      if (best < 0) return false;
      m.cells.delete(best);
      m.body = [best];
      m.mode = 'pour';
      m.len = ri(9, 15);
      m.dims = [rx, ry];
      m.phase = rnd(0, TAU); m.wave = rnd(0.7, 1.1);
      aim(m, at);
      return true;
    }
    function nextCell(m) {
      const h = m.body[m.body.length - 1], [c, r] = cr(h), here = m.field.has(h) ? m.field.get(h) : Infinity;
      const want = Math.atan2(m.dest[1] - r, m.dest[0] - c) + Math.sin(m.phase) * m.wave;
      const body = new Set(m.body);
      let best = -1, bd = Infinity;
      for (const [dc, dr] of N4) {
        const j = idx(c + dc, r + dr);
        if (j < 0 || body.has(j) || m.cells.has(j) || !m.field.has(j) || m.field.get(j) >= here || !free(j, m.id, 1)) continue;
        const a = Math.atan2(dr, dc), diff = Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want)));
        if (diff < bd) { best = j; bd = diff; }
      }
      return best;
    }
    function advance(m) {
      const dest = idx(Math.round(m.dest[0]), Math.round(m.dest[1]));
      if (!m.field) m.field = route(m, dest);
      let j = nextCell(m);
      if (j < 0) { m.field = route(m, dest); j = nextCell(m); }
      m.phase += 0.55;
      if (j < 0) return false;
      m.body.push(j); put(j, m);
      return true;
    }
    const dropTail = (m) => put(m.body.shift(), null);

    // one beat of the snake (at most 3 dots); true when it has curled up again
    function snakeStep(m) {
      m.steps++;
      if (m.mode === 'pour') {
        if (!advance(m) && m.body.length > 1) dropTail(m);
        const long = m.body.length > m.len;
        if (long) dropTail(m);
        const h = m.body[m.body.length - 1];
        const rest = [...m.cells].sort((a, b) => dist(b, h) - dist(a, h));
        for (const i of rest.slice(0, long ? 1 : 2)) { m.cells.delete(i); put(i, null); }
        if (!m.cells.size) { m.mode = 'slither'; m.steps = 0; }
        return false;
      }
      if (m.mode === 'slither') {
        const h = m.body[m.body.length - 1], [c, r] = cr(h);
        const arrived = (m.field && m.field.get(h) === 0) || Math.hypot(c - m.dest[0], r - m.dest[1]) <= 1.5 || m.steps > 400;
        if (!arrived && advance(m)) { if (m.body.length > m.len) dropTail(m); return false; }
        curlStart(m);
      }
      if (m.mode === 'curl') {
        let placed = 0;
        while (placed < 2 && m.grow.length) {
          const i = m.grow.shift();
          if (!free(i, m.id, 1)) continue;
          m.cells.add(i); put(i, m); placed++;
        }
        if (m.body.length) dropTail(m);
        if (!m.grow.length && !m.body.length) {
          m.mode = 'rest';
          m.target = Math.max(m.cells.size, 6);
          m.breath = now + 1; // a full second after its last snake step
          return true;
        }
      }
      return false;
    }
    function curlStart(m) {
      const h = m.body[m.body.length - 1], [c, r] = cr(h);
      m.cx = c; m.cy = r;
      const plan = shape(m, c, r, m.dims[0], m.dims[1]), inPlan = new Set(plan), body = new Set(m.body);
      const keep = [];
      for (const i of m.body) if (inPlan.has(i)) m.cells.add(i); else keep.push(i);
      m.body = keep;
      m.grow = plan.filter((i) => !m.cells.has(i) && !body.has(i)).sort((a, b) => dist(a, h) - dist(b, h));
      m.mode = 'curl';
    }

    function draw() {
      if (!dirty) return;
      dirty = false;
      g.clearRect(0, 0, W, H);
      const colour = new Map(shapes.map((m) => [m.id, m.colour]));
      for (let i = 0; i < own.length; i++) {
        if (!own[i]) continue;
        g.fillStyle = colour.get(own[i]);
        g.beginPath();
        g.arc(W / 2 + (i % cols - hc) * CELL, H / 2 + (Math.floor(i / cols) - hr) * CELL, 1.65, 0, TAU);
        g.fill();
      }
    }

    // time runs in ticks of 1/60 s; a snake steps every 10 ticks exactly
    function tick() {
      k++; now = k / 60;
      if (snakes && !snake && (now >= nextSnake || clickTo)) {
        let m = null;
        if (clickTo) {
          const [x, y] = clickTo;
          m = shapes.filter((s) => s.mode === 'rest').sort((a, b) => Math.hypot(a.cx - x, a.cy - y) - Math.hypot(b.cx - x, b.cy - y))[0] || null;
          if (m && !launch(m, clickTo)) m = null;
          clickTo = null;
        } else {
          const idle = shapes.filter((s) => s.mode === 'rest' && s.id !== lastMover);
          if (idle.length) { m = pick(idle); if (!launch(m)) m = null; }
        }
        if (m) { snake = m; lastMover = m.id; }
        else nextSnake = now + 1;
      }
      if (snake && k - lastStep >= 10) {
        lastStep = k;
        if (snakeStep(snake)) {
          const s = snake;
          snake = null;
          nextSnake = now + rnd(2, 5);
          if (s.next) { clickTo = s.next; s.next = null; } // clicked while curling up: off it goes again
        }
      }
      for (const m of shapes) if (m.mode === 'rest' && now >= m.breath) { m.breath = now + (snakes ? rnd(0.7, 1.5) : rnd(0.5, 1.1)); breathe(m); }
      draw();
    }

    if (snakes) sec.addEventListener('click', (e) => {
      if (still || e.target.closest('a,button,summary,label,input')) return;
      const b = sec.getBoundingClientRect(), cs = getComputedStyle(sec);
      const at = [(e.clientX - b.left - parseFloat(cs.borderLeftWidth) - W / 2) / CELL + hc, (e.clientY - b.top - parseFloat(cs.borderTopWidth) - H / 2) / CELL + hr];
      const m = snake;
      if (!m) { clickTo = at; return; }
      if (m.mode === 'curl') { m.next = at; return; }
      const to = near(m.id, m.dims[0], m.dims[1], at[0], at[1]);
      if (to) aim(m, to);
    });

    let timer = 0, raf = 0;
    new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(layout); }).observe(sec);
    if (!still) new IntersectionObserver(([e]) => {
      clearInterval(timer);
      if (e.isIntersecting) timer = setInterval(tick, 1000 / 60);
    }).observe(sec);
  }

  const hero = document.querySelector('[aria-labelledby=hero-title]'), fin = document.querySelector('#start');
  if (hero) art(hero, HERO, null, true);
  if (fin) art(fin, FINAL, GREEN, false);
})();
