// Scene layouts: fireworks, slot, holo, comic, arcade, newyear, globe, aurora (styles in scenes.css).
// A scene is a fixed-size picture around the widget's own parts: while one is on, the
// numbers, icons and rank are moved into its panel (and put back when it goes), so their
// counts, fills and rank animations stay the widget's. The scene adds its own layers
// behind (.sc) and in front (.sc-front) and reacts to a counted win / loss through
// WidgetScenes.react, which widget.js calls from its layout reactions. Never on a rank
// change. Canvases draw in "design pixels" (18 per em), so every scene scales with the
// widget font size and zoom.
(() => {
  const R = (a, b) => a + Math.random() * (b - a);
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const TAU = Math.PI * 2;
  const DESIGN_PX = 18;
  const NS = 'http://www.w3.org/2000/svg';

  // ---------- sprites ----------
  const SPR = {};
  function softDot(color, size = 64, core = 0.25) {
    const k = `${color}|${size}|${core}`;
    if (SPR[k]) return SPR[k];
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gr.addColorStop(0, color);
    gr.addColorStop(core, color);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, size, size);
    return (SPR[k] = c);
  }
  function starSprite(color, size = 64) {
    const k = `star|${color}|${size}`;
    if (SPR[k]) return SPR[k];
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const m = size / 2;
    g.drawImage(softDot(color, size, 0.08), 0, 0);
    g.globalCompositeOperation = 'lighter';
    for (const [w, h] of [[size, size * 0.06], [size * 0.06, size]]) {
      const gr = g.createRadialGradient(m, m, 0, m, m, m);
      gr.addColorStop(0, color);
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(m - w / 2, m - h / 2, w, h);
    }
    return (SPR[k] = c);
  }
  // Any CSS colour to [r, g, b].
  const probe = document.createElement('canvas').getContext('2d');
  function rgbOf(css, fallback = [255, 255, 255]) {
    probe.fillStyle = '#000';
    probe.fillStyle = String(css || '').trim() || '#000';
    const v = probe.fillStyle;
    if (v.startsWith('#')) return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
    const m = v.match(/[\d.]+/g);
    return m ? m.slice(0, 3).map(Number) : fallback;
  }
  const hexOf = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

  // ---------- runtime ----------
  let widget = null;
  let cur = null; // { key, theme, api, ctx, marks, observers, timers, ticks, root, front }
  let has = () => true;
  let lang = 'ru';
  let view = { wins: 0, losses: 0, streak: 0 };
  let raf = 0;
  let last = 0;

  function visible() {
    return !!widget && (widget.classList.contains('visible')
      || document.body.classList.contains('always-visible')
      || document.documentElement.classList.contains('preview-mode'));
  }
  function loop(t) {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    if (!cur || !visible()) return;
    cur.ticks.forEach((f) => f(dt, t / 1000));
  }
  const fontPx = () => parseFloat(getComputedStyle(widget).fontSize) || 16;

  function makeCtx(c) {
    const ctx = {
      w: widget,
      R, pick, TAU, softDot, starSprite, rgbOf, hexOf,
      has: (id) => has(id),
      en: () => lang === 'en',
      $: (q) => widget.querySelector(q),
      $$: (q) => [...widget.querySelectorAll(q)],
      fontPx,
      u: () => fontPx() / DESIGN_PX,
      later(fn, ms) {
        const id = setTimeout(() => { c.timers.delete(id); fn(); }, ms);
        c.timers.add(id);
        return id;
      },
      tick(fn) { c.ticks.add(fn); },
      flag(el, cls, ms) {
        if (!el) return;
        el.classList.remove(cls);
        void el.offsetWidth;
        el.classList.add(cls);
        clearTimeout(el[`_sc${cls}`]);
        el[`_sc${cls}`] = setTimeout(() => el.classList.remove(cls), ms);
      },
      // A canvas sized to its box, drawing in design pixels at screen resolution.
      canvas(host, cls) {
        const cv = document.createElement('canvas');
        if (cls) cv.className = cls;
        host.appendChild(cv);
        const g = cv.getContext('2d');
        const o = { c: cv, g, w: 0, h: 0 };
        o.fit = () => {
          const w = cv.offsetWidth;
          const h = cv.offsetHeight;
          const z = w ? cv.getBoundingClientRect().width / w : 1;
          const k = fontPx() / DESIGN_PX;
          const d = (window.devicePixelRatio || 1) * (z || 1);
          o.w = w / k;
          o.h = h / k;
          cv.width = Math.max(1, Math.round(w * d));
          cv.height = Math.max(1, Math.round(h * d));
          g.setTransform(d * k, 0, 0, d * k, 0, 0);
        };
        o.fit();
        if (typeof ResizeObserver === 'function') {
          const ro = new ResizeObserver(() => o.fit());
          ro.observe(cv);
          c.observers.push(ro);
        }
        c.canvases.push(o);
        return o;
      },
      // Position of an element in the widget's own (layout) pixels.
      offset(el) {
        let x = 0;
        let y = 0;
        let n = el;
        while (n && n !== widget) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
        return { x, y, w: el.offsetWidth, h: el.offsetHeight };
      },
      view: () => view,
      pal: () => c.pal,
    };
    return ctx;
  }

  function mount(key, theme) {
    const def = DEFS[key];
    const c = { key, theme, marks: [], observers: [], timers: new Set(), ticks: new Set(), canvases: [], pal: null };
    c.root = document.createElement('div');
    c.root.className = 'sc';
    c.root.setAttribute('aria-hidden', 'true');
    c.root.innerHTML = def.back || '';
    c.front = document.createElement('div');
    c.front.className = 'sc-front';
    c.front.setAttribute('aria-hidden', 'true');
    const holder = document.createElement('div');
    holder.innerHTML = def.body;
    c.body = holder.firstElementChild;
    widget.prepend(c.root);
    c.root.after(c.body);
    widget.appendChild(c.front);
    // The widget's own parts go into the scene's panel; a marker keeps their place.
    const slot = c.body.matches('[data-slot]') ? c.body : c.body.querySelector('[data-slot]');
    ['.stats', '#roleBadge', '#rankSection'].forEach((q) => {
      const el = widget.querySelector(q);
      if (!el) return;
      const mark = document.createComment('scene');
      el.before(mark);
      c.marks.push([mark, el]);
      slot.appendChild(el);
    });
    c.ctx = makeCtx(c);
    cur = c;
    c.pal = paletteFor(key, cur.theme);
    c.api = def.init(c.ctx, c) || {};
    if (!raf) raf = requestAnimationFrame((t) => { last = t; loop(t); });
  }

  function unmount() {
    if (!cur) return;
    const c = cur;
    cur = null;
    c.api.destroy?.();
    c.timers.forEach((id) => clearTimeout(id));
    c.observers.forEach((ro) => ro.disconnect());
    c.marks.forEach(([mark, el]) => mark.replaceWith(el));
    c.root.remove();
    c.body.remove();
    c.front.remove();
    widget.querySelectorAll('.sl-spin').forEach((el) => el.classList.remove('sl-spin'));
    widget.querySelectorAll('.sl-strip, .cm-ghost').forEach((el) => el.remove());
    widget.removeAttribute('data-sct');
    ['--lc', '--li', '--ho-rgb'].forEach((p) => widget.style.removeProperty(p));
    ['ho-win', 'ho-loss', 'gl-shake', 'gl-shakeS'].forEach((cls) => widget.classList.remove(cls));
    [widget.querySelector('#wins'), widget.querySelector('#losses')].forEach((n) => {
      n?.getAnimations?.().forEach((a) => a.cancel());
      n?.removeAttribute('data-one');
    });
    document.body.classList.remove('scene');
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
  }

  // ---------- themes ----------
  // First theme is the default. Palettes feed the canvases; the CSS has the rest.
  const THEMES = {
    fireworks: ['night', 'gold', 'neon', 'frost', 'crimson', 'skin'],
    slot: ['ruby', 'emerald', 'sapphire', 'noir', 'candy', 'skin'],
    holo: ['cyan', 'emerald', 'amber', 'violet', 'red', 'skin'],
    comic: ['classic', 'pop', 'noir', 'sky', 'lime', 'skin'],
    arcade: ['retro', 'gameboy', 'synth', 'amber', 'cga', 'skin'],
    newyear: ['classic', 'gold', 'frost', 'candy', 'multi', 'skin'],
    globe: ['night', 'dusk', 'ebony', 'day', 'skin'],
    aurora: ['green', 'violet', 'ice', 'rose', 'skin'],
  };
  const skinColors = () => {
    const cs = getComputedStyle(widget);
    return {
      w: rgbOf(cs.getPropertyValue('--wins-color'), [80, 255, 120]),
      l: rgbOf(cs.getPropertyValue('--losses-color'), [255, 80, 80]),
      r: rgbOf(cs.getPropertyValue('--rank-text-color'), [255, 255, 255]),
    };
  };
  function paletteFor(key, theme) {
    const s = theme === 'skin' ? skinColors() : null;
    switch (key) {
      case 'fireworks':
        return {
          night: [[255, 205, 90], [255, 80, 140], [80, 220, 255], [170, 110, 255], [120, 255, 140], [255, 120, 60]],
          gold: [[255, 205, 90], [255, 230, 160], [255, 176, 60], [255, 250, 225], [255, 196, 110]],
          neon: [[255, 60, 220], [60, 230, 255], [170, 90, 255], [90, 255, 210], [255, 120, 240]],
          frost: [[170, 225, 255], [255, 255, 255], [120, 180, 255], [210, 240, 255], [150, 200, 255]],
          crimson: [[255, 60, 60], [255, 205, 90], [255, 120, 40], [255, 230, 160], [255, 90, 110]],
          skin: s && [s.w, s.l, s.r, [255, 205, 90]],
        }[theme];
      case 'slot':
        return {
          idle: { ruby: '#ffd75e', emerald: '#ffe9a0', sapphire: '#cfeaff', noir: '#ffd75e', candy: '#ff9de6', skin: s && hexOf(s.w) }[theme],
        };
      case 'holo': {
        const t = {
          cyan: [[63, 230, 255], [120, 255, 170]],
          emerald: [[80, 255, 160], [200, 255, 90]],
          amber: [[255, 184, 70], [255, 230, 110]],
          violet: [[186, 120, 255], [255, 140, 240]],
          red: [[255, 70, 90], [255, 176, 112]],
          skin: s && [s.w, s.r],
        }[theme];
        return { tint: t[0].join(','), win: t[1].join(','), led: hexOf(t[0]), ledWin: hexOf(t[1]) };
      }
      case 'comic':
        return { stars: { classic: ['#ffe14d', '#ff3b3b', '#38dc6c', '#4db8ff'], pop: ['#19d3ff', '#ff2a8a', '#ffe600', '#fff'], noir: ['#fff', '#ff3030', '#bdbdbd'], sky: ['#ffd21f', '#ff5a3c', '#1d6fe0', '#fff'], lime: ['#ff8a00', '#8a3cff', '#c4f56e', '#fff'], skin: s && [hexOf(s.w), hexOf(s.l), hexOf(s.r), '#ffe14d'] }[theme] };
      default:
        return {};
    }
  }

  // ---------- public ----------
  const LAYOUTS = Object.keys(THEMES);
  // Switches (settings.layoutFx) of the scenes; false = off out of the box.
  const FX = {
    'fw-win': true, 'fw-loss': true, 'fw-idle': true, 'fw-light': true, 'fw-city': true,
    'sl-win': true, 'sl-loss': true, 'sl-reel': true, 'sl-bulbs': true, 'sl-tag': true,
    'ho-win': true, 'ho-loss': true, 'ho-float': true, 'ho-motes': true, 'ho-scan': true, 'ho-flicker': true,
    'cm-win': true, 'cm-loss': true, 'cm-knock': true, 'cm-sticker': true, 'cm-tilt': true, 'cm-font': true,
    'ar-win': true, 'ar-loss': true, 'ar-hud': true, 'ar-crt': true, 'ar-pad': true, 'ar-font': true,
    'ny-win': true, 'ny-loss': true, 'ny-lights': true, 'ny-snow': true, 'ny-bauble': true, 'ny-decor': true,
    'gl-win': true, 'gl-loss': true, 'gl-snow': true, 'gl-smoke': true, 'gl-house': true,
    'au-win': true, 'au-loss': true, 'au-stars': true, 'au-land': true, 'au-lake': true,
  };

  function set(layout, opts = {}) {
    widget = widget || document.getElementById('widget');
    if (!widget) return;
    if (typeof opts.has === 'function') has = opts.has;
    lang = opts.lang === 'en' ? 'en' : 'ru';
    if (cur && cur.key !== layout) unmount();
    if (!DEFS[layout]) return;
    const list = THEMES[layout];
    const theme = list.includes(opts.theme) ? opts.theme : list[0];
    document.body.classList.add('scene');
    widget.dataset.sct = theme;
    const fresh = !cur;
    if (fresh) mount(layout, theme);
    cur.theme = theme;
    cur.pal = paletteFor(layout, theme);
    cur.api.theme?.(cur.pal);
    cur.api.options?.();
    cur.canvases.forEach((o) => o.fit());
  }

  function react(kind, o = {}) {
    if (!cur) return;
    const fn = kind === 'win' ? cur.api.win : cur.api.loss;
    if (fn) fn(o);
  }

  function state(v) {
    view = { ...view, ...v };
    cur?.api.state?.(view);
  }

  // ===================== Fireworks =====================
  // A glass plate with a night city along its foot; real fireworks burst above it and
  // light the plate and the numbers in their colour. A loss: a dud rocket stalls,
  // sputters, pops, and the city goes dark for a moment.
  const CITY = 'M0 34V20h14v-6h10v6h8V8h12v12h10v-8h16v4h8V2h4v-2h3v2h4v16h12V10h14v10h8v-6h18v6h8V6h10v14h14v-4h14V8h12v12h8v-6h16v8h10V12h8v10h14v-6h12v10h16V14h10v6h12V10h14v10h8v14Z';
  const DEFS = {};
  DEFS.fireworks = {
    back: '',
    body: `<div class="fw-bar" data-slot>
      <div class="fw-clip"><svg class="fw-city" viewBox="0 0 380 34" preserveAspectRatio="none">
        <defs><linearGradient id="scFwCity" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky"/><stop offset="1" class="ground"/></linearGradient></defs>
        <path fill="url(#scFwCity)" d="${CITY}"/><g class="fw-win"></g></svg></div>
    </div>`,
    init(x, c) {
      const bar = c.body;
      const sm = x.canvas(c.root, 'smoke');
      const cv = x.canvas(c.root);
      const g = cv.g;
      const winEls = [];
      const winG = bar.querySelector('.fw-win');
      for (let i = 0; i < 26; i++) {
        const r = document.createElementNS(NS, 'rect');
        r.setAttribute('x', R(6, 372).toFixed(0));
        r.setAttribute('y', R(14, 30).toFixed(0));
        r.setAttribute('width', 2);
        r.setAttribute('height', 2.4);
        r.setAttribute('opacity', R(0.3, 0.9).toFixed(2));
        winG.appendChild(r);
        winEls.push(r);
      }
      const ps = [];
      const sticks = [];
      const rockets = [];
      const lights = [];
      const colors = () => c.pal || [[255, 205, 90]];
      const light = (l) => { if (x.has('fw-light')) lights.push(l); };

      function spark(px, py, vx, vy, col, o = {}) {
        ps.push({ x: px, y: py, px, py, vx, vy, col, life: 0, max: o.max || R(1.1, 1.6), drag: o.drag ?? 0.985, grav: o.grav ?? 60, size: o.size || R(1.4, 2.2), glitter: o.glitter || 0, smoke: o.smoke || 0, crackle: o.crackle || 0, ember: o.ember || 0, lit: o.lit || 0 });
      }
      function burst(bx, by, kind, col) {
        light({ c: col, i: kind === 'willow' ? 1.1 : 1 });
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = 0.32;
        g.drawImage(softDot(`rgba(${col},1)`, 128, 0.05), bx - 60, by - 60, 120, 120);
        g.globalAlpha = 1;
        if (kind === 'peony') {
          for (let i = 0; i < 80; i++) { const a = R(0, TAU); const s = R(70, 125) * Math.sqrt(R(0.55, 1)); spark(bx, by, Math.cos(a) * s, Math.sin(a) * s, Math.random() < 0.15 ? [255, 255, 255] : col, { crackle: Math.random() < 0.35 ? 1 : 0 }); }
        } else if (kind === 'ring') {
          const n = 56; const tilt = R(0.35, 0.6); const rot = R(-0.5, 0.5);
          for (let i = 0; i < n; i++) { const a = (i / n) * TAU; const vx = Math.cos(a) * 110; const vy = Math.sin(a) * 110 * tilt; spark(bx, by, vx * Math.cos(rot) - vy * Math.sin(rot), vx * Math.sin(rot) + vy * Math.cos(rot), col, { max: 1.2 }); }
          for (let i = 0; i < 14; i++) { const a = R(0, TAU); spark(bx, by, Math.cos(a) * 30, Math.sin(a) * 30, [255, 255, 255], { max: 0.6 }); }
        } else {
          for (let i = 0; i < 70; i++) { const a = R(0, TAU); const s = R(60, 105); spark(bx, by, Math.cos(a) * s, Math.sin(a) * s - 10, [255, 196, 90], { max: R(2, 2.6), drag: 0.965, grav: 42, glitter: 1, size: R(1.2, 1.8) }); }
        }
      }
      function launch(lx, ty, kind, col) {
        rockets.push({ x: lx, y: cv.h - 30, vx: R(-12, 12), vy: -R(230, 260), ty, kind, col, dud: false, t: 0 });
      }
      function fizzle(fx, fy) {
        light({ c: [255, 70, 50], i: 0.55 });
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = 0.3;
        g.drawImage(softDot('rgba(255,110,50,1)', 64, 0), fx - 26, fy - 26, 52, 52);
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'source-over';
        for (let k = 0; k < 22; k++) { const a = R(0, TAU); const v = R(35, 90); const d0 = R(3, 9); spark(fx + Math.cos(a) * d0, fy + Math.sin(a) * d0, Math.cos(a) * v, Math.sin(a) * v - 15, [255, 160, 70], { ember: 1, max: R(1.1, 1.8), grav: 140, drag: 0.968, size: R(1.4, 2.1) }); }
        for (let k = 0; k < 18; k++) spark(fx + R(-8, 8), fy + R(-6, 6), R(-16, 16), R(-18, 2), [110, 110, 120], { smoke: 1, lit: 1, max: R(1.8, 2.6), grav: -9, drag: 0.96, size: R(10, 17) });
        sticks.push({ x: fx, y: fy, vx: R(-25, 25), vy: -40, a: R(-0.4, 0.4), va: R(-7, 7), t: 0 });
        x.flag(bar, 'dim', 1700);
        const byX = [...winEls].sort((a, b) => a.getAttribute('x') - b.getAttribute('x'));
        byX.forEach((w, i) => x.later(() => { w.dataset.o = w.dataset.o || w.getAttribute('opacity'); w.setAttribute('opacity', 0.04); }, 120 + i * 18));
        x.later(() => [...winEls].sort(() => Math.random() - 0.5).forEach((w, i) => x.later(() => w.setAttribute('opacity', w.dataset.o || 0.7), i * 55)), 1900);
      }
      let idleT = R(5, 8);
      x.tick((dt, t) => {
        sm.g.clearRect(0, 0, sm.w, sm.h);
        // Old trails fade out (the game stays visible underneath).
        g.globalCompositeOperation = 'destination-out';
        g.fillStyle = 'rgba(0,0,0,0.22)';
        g.fillRect(0, 0, cv.w, cv.h);
        g.globalCompositeOperation = 'lighter';
        for (let i = rockets.length - 1; i >= 0; i--) {
          const r = rockets[i];
          r.t += dt;
          r.vy += (r.dud ? 260 : 120) * dt;
          r.x += r.vx * dt;
          r.y += r.vy * dt;
          for (let k = 0; k < (r.dud && r.t > 0.35 ? 1 : 3); k++) spark(r.x + R(-1, 1), r.y + R(0, 4), R(-14, 14), R(10, 40), [255, 190, 110], { max: R(0.25, 0.5), size: R(0.8, 1.4), grav: 30 });
          g.globalAlpha = r.stall ? 0.3 : 1;
          g.drawImage(softDot('rgba(255,235,190,1)', 32, 0.3), r.x - 4, r.y - 4, 8, 8);
          g.globalAlpha = 1;
          if (r.dud) {
            if (!r.stall && r.vy > -25) { r.stall = 1; r.st = 0; }
            if (r.stall) {
              r.st += dt; r.vy = 0; r.vx = 0; r.y += Math.sin(r.st * 40) * 0.4; r.x += R(-0.6, 0.6);
              if (Math.random() < dt * 16) for (let k = 0; k < 7; k++) spark(r.x, r.y, R(-70, 70), R(-80, 10), [255, 180, 100], { max: R(0.18, 0.35), size: R(1.2, 1.8) });
              g.globalAlpha = 0.05 + 0.07 * Math.random();
              g.drawImage(softDot('rgba(255,140,60,1)', 64, 0), r.x - 12, r.y - 12, 24, 24);
              g.globalAlpha = 1;
              if (r.st > 0.6) { rockets.splice(i, 1); fizzle(r.x, r.y); continue; }
            }
          } else if (r.vy > -40 || r.y < r.ty) {
            rockets.splice(i, 1);
            burst(r.x, r.y, r.kind, r.col);
          }
        }
        for (let i = sticks.length - 1; i >= 0; i--) {
          const k2 = sticks[i];
          k2.t += dt; k2.vy += 420 * dt; k2.x += k2.vx * dt; k2.y += k2.vy * dt; k2.a += k2.va * dt;
          if (k2.y > cv.h + 20) { sticks.splice(i, 1); continue; }
          if (Math.random() < dt * 30) spark(k2.x, k2.y, R(-6, 6), R(-10, 0), [120, 120, 130], { smoke: 1, max: R(0.6, 1), grav: -5, drag: 0.95, size: R(3, 5) });
          g.save();
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = 1;
          g.translate(k2.x, k2.y);
          g.rotate(k2.a);
          g.fillStyle = '#3a2a22'; g.fillRect(-1.6, -7, 3.2, 10);
          g.fillStyle = '#6b5a4a'; g.fillRect(-0.5, 3, 1, 14);
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = Math.max(0, 1 - k2.t * 1.5);
          g.drawImage(softDot('rgba(255,110,50,1)', 32, 0.3), -4, -10, 8, 8);
          g.restore();
          g.globalCompositeOperation = 'lighter';
        }
        for (let i = ps.length - 1; i >= 0; i--) {
          const p = ps[i];
          p.life += dt;
          if (p.life > p.max) {
            if (p.crackle && !p.done) { p.done = 1; for (let k = 0; k < 3; k++) spark(p.x, p.y, R(-25, 25), R(-25, 25), [255, 255, 230], { max: 0.18, size: 1.2 }); }
            ps.splice(i, 1);
            continue;
          }
          p.px = p.x; p.py = p.y;
          p.vx *= Math.pow(p.drag, dt * 60); p.vy *= Math.pow(p.drag, dt * 60);
          p.vy += p.grav * dt; p.x += p.vx * dt; p.y += p.vy * dt;
          const k = 1 - p.life / p.max;
          if (p.smoke) {
            const q = sm.g;
            q.globalCompositeOperation = 'source-over';
            q.globalAlpha = (p.lit ? 0.3 : 0.2) * k;
            q.drawImage(softDot('rgba(120,120,130,1)', 64, 0.2), p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
            if (p.lit && p.life < 0.6) {
              q.globalCompositeOperation = 'lighter';
              q.globalAlpha = 0.35 * (1 - p.life / 0.6);
              q.drawImage(softDot('rgba(255,70,40,1)', 64, 0), p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
              q.globalCompositeOperation = 'source-over';
            }
            p.size += dt * (p.lit ? 14 : 8);
            p.vx += 6 * dt;
            continue;
          }
          if (p.ember) { const q = 1 - k; p.col = [255, Math.round(150 - 110 * q), Math.round(60 - 50 * q)]; }
          let a = Math.min(1, k * 1.6);
          if (p.glitter) a *= 0.45 + 0.55 * (Math.sin(t * 40 + i) > 0 ? 1 : 0.2);
          const [cr, cg, cb] = p.col;
          g.globalAlpha = a;
          g.strokeStyle = `rgb(${cr},${cg},${cb})`;
          g.lineWidth = p.size;
          g.lineCap = 'round';
          g.beginPath(); g.moveTo(p.px, p.py); g.lineTo(p.x, p.y); g.stroke();
          g.globalAlpha = a * (p.ember ? 0.22 : 0.38);
          const s = p.size * 3.2;
          g.drawImage(softDot(`rgba(${cr},${cg},${cb},1)`, 32, 0.15), p.x - s, p.y - s, s * 2, s * 2);
        }
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'source-over';
        // The plate takes the colour of the recent bursts.
        let li = 0; let lr = 0; let lg = 0; let lb = 0;
        for (let i = lights.length - 1; i >= 0; i--) {
          const l = lights[i];
          l.i *= Math.pow(0.12, dt);
          if (l.i < 0.02) { lights.splice(i, 1); continue; }
          li += l.i; lr += l.c[0] * l.i; lg += l.c[1] * l.i; lb += l.c[2] * l.i;
        }
        if (li > 0) x.w.style.setProperty('--lc', `${Math.round(lr / li)},${Math.round(lg / li)},${Math.round(lb / li)}`);
        x.w.style.setProperty('--li', Math.min(1, li).toFixed(3));
        if (Math.random() < dt * 2) pick(winEls).setAttribute('opacity', R(0.2, 0.95).toFixed(2));
        // At rest: a small far-off shell now and then.
        idleT -= dt;
        if (idleT < 0) {
          idleT = R(7, 11);
          if (x.has('fw-idle')) {
            const col = pick(colors());
            const ix = R(60, cv.w - 60);
            const iy = R(40, 70);
            for (let i = 0; i < 30; i++) { const a = R(0, TAU); const s = R(26, 42); spark(ix, iy, Math.cos(a) * s, Math.sin(a) * s, col, { max: 1, size: 1 }); }
            light({ c: col, i: 0.25 });
          }
        }
      });
      return {
        win(o) {
          if (!x.has('fw-win')) return;
          const plan = [['peony', 0.22], ['ring', 0.75], ['willow', 0.5], ['peony', 0.32]];
          plan.forEach(([kind, fx], i) => x.later(() => launch(cv.w * fx + R(-30, 30), R(30, 80), kind, pick(colors())), (o.delay || 0) + i * 420));
        },
        loss(o) {
          if (!x.has('fw-loss')) return;
          x.later(() => rockets.push({ x: cv.w * R(0.38, 0.62), y: cv.h - 30, vx: R(-10, 10), vy: -R(272, 284), ty: 0, kind: 'peony', col: [255, 205, 90], dud: true, t: 0 }), o.delay || 0);
        },
        options() { if (!x.has('fw-light')) lights.length = 0; },
      };
    },
  };

  // ===================== Slot machine =====================
  // Lacquered cabinet, chrome trim, marquee bulbs, curved reels; a win spins the reel to
  // the new number and showers coins from the tray, a loss blinks the bulbs red.
  DEFS.slot = {
    back: '',
    body: `<div class="sl-cab"><div class="sl-tag">JACKPOT</div><div class="sl-reels" data-slot></div><div class="sl-tray"></div></div>`,
    init(x, c) {
      const cab = c.body;
      const bc = x.canvas(cab, 'bulbs');
      const S = 5;
      const BD = 15;
      const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
      const mix = (a, b, k) => `rgb(${hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * k)).join(',')})`;
      function bulbSprite(col, lit) {
        const cc = document.createElement('canvas');
        cc.width = cc.height = BD * S;
        const g = cc.getContext('2d');
        g.scale(S, S);
        g.translate(BD / 2, BD / 2);
        const cg = g.createConicGradient(-0.6, 0, 0);
        [['#ffffff', 0], ['#5a5a5a', 0.12], ['#e8e8e8', 0.27], ['#3c3c3c', 0.42], ['#f4f4f4', 0.58], ['#6a6a6a', 0.74], ['#d8d8d8', 0.88], ['#ffffff', 1]].forEach(([c2, o]) => cg.addColorStop(o, c2));
        g.fillStyle = cg; g.beginPath(); g.arc(0, 0, 6.6, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = 0.5; g.stroke();
        g.fillStyle = '#0c0c0c'; g.beginPath(); g.arc(0, 0, 5, 0, TAU); g.fill();
        if (lit) {
          const gr = g.createRadialGradient(0, 0, 0.2, 0, 0, 4.7);
          gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.42, mix(col, '#ffffff', 0.7)); gr.addColorStop(0.78, col); gr.addColorStop(1, mix(col, '#000000', 0.2));
          g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 4.7, 0, TAU); g.fill();
        } else {
          const gr = g.createRadialGradient(0.6, 0.8, 0.3, 0, 0, 4.7);
          gr.addColorStop(0, mix(col, '#1a1a1a', 0.78)); gr.addColorStop(0.75, mix(col, '#0e0e0e', 0.86)); gr.addColorStop(1, mix(col, '#2a2a2a', 0.6));
          g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 4.7, 0, TAU); g.fill();
          g.strokeStyle = 'rgba(150,150,150,.6)'; g.lineWidth = 0.3;
          g.beginPath(); g.moveTo(-1.4, 3); g.lineTo(-1.3, 0.6); g.moveTo(1.4, 3); g.lineTo(1.3, 0.6); g.stroke();
          g.strokeStyle = mix(col, '#a08060', 0.5); g.lineWidth = 0.45;
          g.beginPath(); g.moveTo(-1.3, 0.6); for (let i = 0; i <= 8; i++) g.lineTo(-1.3 + i * 0.325, 0.6 + (i % 2 ? -0.5 : 0)); g.stroke();
          g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 0.5; g.beginPath(); g.arc(0, 0, 4.3, Math.PI * 0.15, Math.PI * 0.6); g.stroke();
        }
        g.fillStyle = lit ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.75)';
        g.beginPath(); g.ellipse(-1.7, -2, 1.4, 0.75, -0.6, 0, TAU); g.fill();
        g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(-2.5, -1.1, 0.35, 0, TAU); g.fill();
        return cc;
      }
      const RAIN = ['#ff4d6d', '#ffe14d', '#4dffb8', '#4dc3ff', '#c77dff'];
      const RED = '#ff2a2a';
      const sprites = {};
      const sprite = (col) => (sprites[col] = sprites[col] || { on: bulbSprite(col, true), off: bulbSprite(col, false) });
      const idleCol = () => (c.pal && c.pal.idle) || '#ffd75e';
      const bulbs = [];
      let laidW = 0;
      let laidH = 0;
      function layoutBulbs() {
        const k = x.u();
        const W = cab.offsetWidth / k;
        const H = cab.offsetHeight / k;
        laidW = cab.offsetWidth; laidH = cab.offsetHeight;
        bulbs.length = 0;
        const n = 17; const x0 = 24; const x1 = W - 24;
        for (let i = 0; i < n; i++) bulbs.push({ x: x0 + ((x1 - x0) * i) / (n - 1), y: 13, b: 0, c: idleCol() });
        for (let i = 0; i < n; i++) bulbs.push({ x: x1 - ((x1 - x0) * i) / (n - 1), y: H - 14, b: 0, c: idleCol() });
      }
      layoutBulbs();
      let mode = 'idle'; let modeT = 0; let step = 0; let acc = 0;

      // Coins: a struck gold face (rim, reeding, beads, embossed star) turned in 3D.
      const cv = x.canvas(c.front);
      const coins = [];
      const glints = [];
      let flash = 0;
      const face = document.createElement('canvas');
      face.width = face.height = 128;
      (() => {
        const g = face.getContext('2d');
        g.translate(64, 64);
        const rim = g.createLinearGradient(-60, -60, 60, 60);
        rim.addColorStop(0, '#fff3b8'); rim.addColorStop(0.35, '#f1c445'); rim.addColorStop(0.7, '#a86d02'); rim.addColorStop(1, '#5e3a00');
        g.fillStyle = rim; g.beginPath(); g.arc(0, 0, 63, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(90,55,0,.35)'; g.lineWidth = 1.4;
        for (let i = 0; i < 72; i++) { const a = (i / 72) * TAU; g.beginPath(); g.moveTo(Math.cos(a) * 58, Math.sin(a) * 58); g.lineTo(Math.cos(a) * 63, Math.sin(a) * 63); g.stroke(); }
        const bev = g.createLinearGradient(-52, -52, 52, 52);
        bev.addColorStop(0, '#7a4c00'); bev.addColorStop(0.5, '#c99210'); bev.addColorStop(1, '#fff0a8');
        g.fillStyle = bev; g.beginPath(); g.arc(0, 0, 54, 0, TAU); g.fill();
        const fld = g.createRadialGradient(-16, -20, 4, 0, 0, 52);
        fld.addColorStop(0, '#ffe680'); fld.addColorStop(0.5, '#f0b828'); fld.addColorStop(1, '#c58a0c');
        g.fillStyle = fld; g.beginPath(); g.arc(0, 0, 50.5, 0, TAU); g.fill();
        for (let i = 0; i < 28; i++) {
          const a = (i / 28) * TAU; const bx = Math.cos(a) * 44; const by = Math.sin(a) * 44;
          g.fillStyle = '#9a6400'; g.beginPath(); g.arc(bx + 0.8, by + 0.8, 2.3, 0, TAU); g.fill();
          g.fillStyle = '#ffe58a'; g.beginPath(); g.arc(bx, by, 2.2, 0, TAU); g.fill();
          g.fillStyle = 'rgba(255,255,255,.8)'; g.beginPath(); g.arc(bx - 0.7, by - 0.7, 0.8, 0, TAU); g.fill();
        }
        const star = (dx, dy, R1, R2) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5; const r = i % 2 ? R2 : R1; g.lineTo(dx + Math.cos(a) * r, dy + 2 + Math.sin(a) * r); } g.closePath(); };
        star(2.6, 2.6, 31, 13); g.fillStyle = 'rgba(110,65,0,.85)'; g.fill();
        star(-1.6, -1.6, 31, 13); g.fillStyle = '#fff6c8'; g.fill();
        star(0, 0, 31, 13);
        const sgr = g.createLinearGradient(-26, -26, 26, 26);
        sgr.addColorStop(0, '#ffeb94'); sgr.addColorStop(0.5, '#f2b928'); sgr.addColorStop(1, '#b77c06');
        g.fillStyle = sgr; g.fill();
        g.strokeStyle = 'rgba(255,250,210,.55)'; g.lineWidth = 1;
        for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5; g.beginPath(); g.moveTo(0, 2); g.lineTo(Math.cos(a) * 29, 2 + Math.sin(a) * 29); g.stroke(); }
      })();
      function drawCoin(g, cn) {
        const w = Math.cos(cn.spin); const sn = Math.sin(cn.spin);
        const aw = Math.max(0.04, Math.abs(w));
        const th = cn.r * 0.17; const e = th * sn;
        g.save(); g.globalAlpha = cn.a; g.translate(cn.x, cn.y); g.rotate(cn.tilt);
        const eg = g.createLinearGradient(0, -cn.r, 0, cn.r);
        eg.addColorStop(0, '#ffe7a0'); eg.addColorStop(0.45, '#b07a10'); eg.addColorStop(1, '#5a3800');
        g.fillStyle = eg;
        g.beginPath(); g.ellipse(e / 2, 0, cn.r * aw, cn.r, 0, -Math.PI / 2, Math.PI / 2, sn < 0); g.lineTo(-e / 2, cn.r);
        g.ellipse(-e / 2, 0, cn.r * aw, cn.r, 0, Math.PI / 2, -Math.PI / 2, sn >= 0); g.closePath(); g.fill();
        if (Math.abs(e) > 0.6) {
          g.strokeStyle = 'rgba(60,35,0,.35)'; g.lineWidth = 0.5;
          for (let y = -cn.r + 1.5; y < cn.r; y += 1.6) { const k = Math.sqrt(1 - (y / cn.r) ** 2) * cn.r * aw; g.beginPath(); g.moveTo(-e / 2 + Math.sign(e) * k, y); g.lineTo(e / 2 + Math.sign(e) * k, y); g.stroke(); }
        }
        g.save(); g.translate(-e / 2, 0); g.scale(w < 0 ? -aw : aw, 1);
        g.drawImage(face, -cn.r, -cn.r, cn.r * 2, cn.r * 2);
        g.restore();
        g.translate(-e / 2, 0);
        g.fillStyle = `rgba(40,20,0,${((1 - aw) * 0.45).toFixed(2)})`;
        g.beginPath(); g.ellipse(0, 0, cn.r * aw, cn.r, 0, 0, TAU); g.fill();
        const spec = Math.max(0, Math.cos(cn.spin - 0.5)) ** 18;
        if (spec > 0.02) {
          g.globalCompositeOperation = 'lighter';
          const sp = g.createLinearGradient(-cn.r * aw, -cn.r, cn.r * aw, cn.r);
          sp.addColorStop(0, 'rgba(255,255,230,0)'); sp.addColorStop(0.45, `rgba(255,255,230,${(spec * 0.75).toFixed(2)})`); sp.addColorStop(0.6, 'rgba(255,255,230,0)');
          g.fillStyle = sp; g.beginPath(); g.ellipse(0, 0, cn.r * aw, cn.r, 0, 0, TAU); g.fill();
          g.globalCompositeOperation = 'source-over';
          if (spec > 0.7 && !cn.gl) { cn.gl = 1; glints.push({ x: cn.x - cn.r * 0.35, y: cn.y - cn.r * 0.45, t: 0 }); }
        } else cn.gl = 0;
        g.restore();
      }

      x.tick((dt) => {
        modeT += dt; acc += dt;
        if (cab.offsetWidth !== laidW || cab.offsetHeight !== laidH) layoutBulbs();
        const chase = x.has('sl-bulbs');
        const rate = mode === 'win' ? 0.05 : mode === 'loss' ? 0.14 : 0.12;
        if (acc > rate) {
          acc = 0; step++;
          bulbs.forEach((b, i) => {
            if (mode === 'win') { b.on = (i + step) % 3 !== 0; b.c = RAIN[Math.floor((i + step) / 3) % RAIN.length]; }
            else if (mode === 'loss') { b.on = step % 2 === 0; b.c = RED; }
            else { b.on = chase ? (i + step) % 3 !== 0 : true; b.c = idleCol(); }
          });
        }
        if (mode !== 'idle' && modeT > (mode === 'win' ? 3 : 1.6)) mode = 'idle';
        const g2 = bc.g;
        g2.clearRect(0, 0, bc.w, bc.h);
        g2.save(); g2.translate(20, 20);
        for (const b of bulbs) {
          b.b += ((b.on ? 1 : 0) - b.b) * Math.min(1, dt * 30);
          const sp = sprite(b.c);
          g2.globalAlpha = 1; g2.drawImage(sp.off, b.x - BD / 2, b.y - BD / 2, BD, BD);
          g2.globalAlpha = b.b; g2.drawImage(sp.on, b.x - BD / 2, b.y - BD / 2, BD, BD);
        }
        g2.globalCompositeOperation = 'lighter';
        for (const b of bulbs) {
          if (b.b < 0.05) continue;
          const hc = b.c === '#ffd75e' ? 'rgba(255,196,80,1)' : b.c;
          g2.globalAlpha = 0.22 * b.b; g2.drawImage(softDot(hc, 64, 0), b.x - 22, b.y - 22, 44, 44);
          g2.globalAlpha = 0.6 * b.b; g2.drawImage(softDot(hc, 64, 0.15), b.x - 11, b.y - 11, 22, 22);
          g2.globalAlpha = 0.9 * b.b; g2.drawImage(softDot('rgba(255,253,240,1)', 32, 0.45), b.x - 4.2, b.y - 4.2, 8.4, 8.4);
        }
        g2.globalCompositeOperation = 'source-over'; g2.globalAlpha = 1;
        g2.restore();
        const g = cv.g;
        g.clearRect(0, 0, cv.w, cv.h);
        if (flash > 0) {
          flash = Math.max(0, flash - dt * 2.5);
          g.globalCompositeOperation = 'lighter'; g.globalAlpha = flash * 0.8;
          g.drawImage(softDot('rgba(255,200,80,1)', 64, 0), cv.w / 2 - 80, cv.h / 2 + 40, 160, 80);
          g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
        }
        for (let i = coins.length - 1; i >= 0; i--) {
          const cn = coins[i];
          cn.vy += 900 * dt; cn.x += cn.vx * dt; cn.y += cn.vy * dt; cn.spin += cn.vs * dt; cn.tilt += cn.vt * dt;
          if (cn.y > cv.h - 30) cn.a -= dt * 4;
          if (cn.a <= 0) { coins.splice(i, 1); continue; }
          drawCoin(g, cn);
        }
        g.globalCompositeOperation = 'lighter';
        for (let i = glints.length - 1; i >= 0; i--) {
          const q = glints[i]; q.t += dt;
          if (q.t > 0.3) { glints.splice(i, 1); continue; }
          g.globalAlpha = Math.sin((q.t / 0.3) * Math.PI);
          g.drawImage(starSprite('rgba(255,250,220,1)', 48), q.x - 10, q.y - 10, 20, 20);
        }
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      });

      // The number's reel spins from the old value through a blur to the new one.
      const ICON = {
        w: '<svg viewBox="0 0 576 512"><use href="#trophyPath"/></svg>',
        l: '<svg viewBox="0 0 512 512"><use href="#skullPath"/></svg>',
      };
      const SPIN_MS = 1500;
      function spin(key, from, to, delay) {
        const item = x.$(key === 'w' ? '#wins' : '#losses')?.closest('.stat-item');
        if (!item || typeof item.animate !== 'function') return 0;
        item.querySelector('.sl-strip')?.remove();
        const seq = [from];
        for (let i = 0; i < 12; i++) seq.push(Math.floor(R(0, 99)));
        seq.push(to);
        const st = document.createElement('div');
        st.className = `sl-strip ${key}`;
        st.innerHTML = seq.map((n) => `<span>${ICON[key]}<b>${n}</b></span>`).join('');
        item.appendChild(st);
        item.classList.add('sl-spin');
        const H = 4.89;
        const end = -(seq.length - 1) * H;
        const an = st.animate([
          { transform: 'translateY(0)', filter: 'blur(0)' },
          { transform: `translateY(${-H * 0.25}em)`, filter: 'blur(0)', offset: 0.06 },
          { filter: 'blur(3px)', offset: 0.2 },
          { filter: 'blur(3px)', offset: 0.78 },
          { transform: `translateY(${end - 0.78}em)`, filter: 'blur(.5px)', offset: 0.9 },
          { transform: `translateY(${end}em)`, filter: 'blur(0)' },
        ], { duration: SPIN_MS, delay, easing: 'cubic-bezier(.45,.05,.3,1)', fill: 'both' });
        const done = () => { st.remove(); item.classList.remove('sl-spin'); };
        an.finished.then(done, done);
        return SPIN_MS;
      }
      function shower() {
        const tx = cv.w / 2; const ty = cv.h / 2 + 80;
        flash = 1;
        for (let i = 0; i < 34; i++) x.later(() => coins.push({ x: tx + R(-34, 34), y: ty, vx: R(-170, 170), vy: R(-520, -330), r: R(9, 13), spin: R(0, TAU), vs: R(9, 20) * (Math.random() < 0.5 ? -1 : 1), tilt: R(-0.35, 0.35), vt: R(-2, 2), a: 1 }), i * 32);
      }
      const reel = (o, key) => (x.has('sl-reel') && Number.isFinite(o.from) && Number.isFinite(o.to) ? spin(key, o.from, o.to, o.delay || 0) - 50 : 0);
      return {
        win(o) {
          const wait = (o.delay || 0) + reel(o, 'w');
          if (!x.has('sl-win')) return;
          x.later(() => { mode = 'win'; modeT = 0; }, o.delay || 0);
          x.later(() => { if (x.has('sl-tag')) x.flag(cab.querySelector('.sl-tag'), 'flash', 1700); shower(); }, wait);
        },
        loss(o) {
          const wait = (o.delay || 0) + reel(o, 'l');
          if (!x.has('sl-loss')) return;
          x.later(() => { mode = 'loss'; modeT = 0; x.flag(cab, 'shake', 500); }, wait);
        },
        theme() { bulbs.forEach((b) => { b.c = idleCol(); }); },
      };
    },
  };

  // ===================== Hologram =====================
  // The score floats in a beam over a metal projector with an LED ring; dust rises in the
  // light. Win: the ring races, waves roll off the lens. Loss: sparks, the beam stutters,
  // the picture tears.
  DEFS.holo = {
    back: `<div class="ho-pool"></div>
      <svg class="ho-emit" viewBox="0 0 200 56">
        <defs>
          <linearGradient id="scHoSide" x1="0" x2="1"><stop offset="0" stop-color="#15191f"/><stop offset=".3" stop-color="#5b6470"/><stop offset=".5" stop-color="#9aa6b3"/><stop offset=".7" stop-color="#4a525c"/><stop offset="1" stop-color="#101318"/></linearGradient>
          <radialGradient id="scHoTop" cx="50%" cy="40%" r="60%"><stop offset="0" stop-color="#3a4450"/><stop offset=".7" stop-color="#1c2229"/><stop offset="1" stop-color="#0b0e12"/></radialGradient>
          <radialGradient id="scHoLens" cx="50%" cy="50%" r="50%"><stop offset="0" class="lens0"/><stop offset=".25" class="lens1"/><stop offset=".6" class="lens2"/><stop offset="1" class="lens3"/></radialGradient>
          <filter id="scHoBlur" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="2.4"/></filter>
        </defs>
        <path d="M8 22 V36 Q100 62 192 36 V22 Z" fill="url(#scHoSide)"/>
        <path d="M8 36 Q100 62 192 36" stroke="#000" stroke-opacity=".5" fill="none"/>
        <ellipse cx="100" cy="22" rx="92" ry="17" fill="url(#scHoTop)" stroke="#7b8794" stroke-width="1"/>
        <ellipse cx="100" cy="22" rx="78" ry="13" fill="none" stroke="#06090c" stroke-width="2"/>
        <g class="leds"></g>
        <ellipse cx="100" cy="21" rx="26" ry="6.5" fill="url(#scHoLens)" filter="url(#scHoBlur)"/>
        <ellipse cx="100" cy="21" rx="18" ry="4.4" fill="url(#scHoLens)"/>
        <ellipse cx="94" cy="19.6" rx="5" ry="1.2" fill="#fff" opacity=".9"/>
      </svg>`,
    body: `<div class="ho-float"><div class="ho-panel" data-slot><i class="c c1"></i><i class="c c2"></i><i class="c c3"></i><i class="c c4"></i></div></div>`,
    init(x, c) {
      const beam = x.canvas(c.root, 'beam');
      const pool = c.root.querySelector('.ho-pool');
      pool.after(beam.c);
      const fx = x.canvas(c.front);
      const leds = [];
      const ledG = c.root.querySelector('.leds');
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU;
        const e = document.createElementNS(NS, 'ellipse');
        e.setAttribute('cx', (100 + Math.cos(a) * 85).toFixed(1));
        e.setAttribute('cy', (22 + Math.sin(a) * 15.5).toFixed(1));
        e.setAttribute('rx', 2.6);
        e.setAttribute('ry', 1.4);
        ledG.appendChild(e);
        leds.push({ e, a });
      }
      const motes = [];
      for (let i = 0; i < 40; i++) motes.push({ x: R(-1, 1), y: R(0, 1), s: R(0.6, 1.8), v: R(0.05, 0.14), ph: R(0, TAU) });
      const shafts = [];
      for (let i = 0; i < 7; i++) shafts.push({ x: R(-0.8, 0.8), w: R(0.05, 0.16), ph: R(0, TAU), sp: R(0.3, 0.9) });
      const waves = [];
      const sparks = [];
      let mode = 'idle'; let modeT = 0; let ledSpin = 0;
      x.tick((dt, t) => {
        const pal = c.pal;
        modeT += dt;
        if (mode !== 'idle' && modeT > 1.8) mode = 'idle';
        const W = beam.w; const H = beam.h;
        const ex = W / 2; const ey = H - 41;
        const topY = 40; const topHalf = 170; const botHalf = 22;
        const g = beam.g;
        g.clearRect(0, 0, W, H);
        let alpha = 1;
        if (mode === 'loss' && modeT < 0.9) alpha = Math.random() < 0.5 ? 0.25 : 1;
        const tint = mode === 'win' ? pal.win : pal.tint;
        g.globalCompositeOperation = 'lighter';
        const grad = g.createLinearGradient(0, ey, 0, topY);
        grad.addColorStop(0, `rgba(${tint},${0.32 * alpha})`); grad.addColorStop(0.6, `rgba(${tint},${0.1 * alpha})`); grad.addColorStop(1, `rgba(${tint},0)`);
        g.fillStyle = grad;
        g.beginPath(); g.moveTo(ex - botHalf, ey); g.lineTo(ex + botHalf, ey); g.lineTo(ex + topHalf, topY); g.lineTo(ex - topHalf, topY); g.closePath(); g.fill();
        if (x.has('ho-motes')) {
          for (const s of shafts) {
            const k = (0.5 + 0.5 * Math.sin(t * s.sp + s.ph)) * 0.18 * alpha;
            const x0 = ex + s.x * botHalf; const x1 = ex + s.x * topHalf;
            const sg = g.createLinearGradient(0, ey, 0, topY);
            sg.addColorStop(0, `rgba(${tint},${k})`); sg.addColorStop(1, `rgba(${tint},0)`);
            g.fillStyle = sg; g.beginPath();
            g.moveTo(x0 - 2, ey); g.lineTo(x0 + 2, ey); g.lineTo(x1 + s.w * topHalf, topY); g.lineTo(x1 - s.w * topHalf, topY); g.closePath(); g.fill();
          }
          for (const m of motes) {
            m.y += m.v * dt * (mode === 'win' ? 4 : 1);
            if (m.y > 1) { m.y = 0; m.x = R(-1, 1); }
            const y = ey - m.y * (ey - topY); const half = botHalf + (topHalf - botHalf) * m.y;
            const mx = ex + m.x * half * 0.9 + Math.sin(t + m.ph) * 3;
            g.globalAlpha = Math.sin(m.y * Math.PI) * 0.8 * alpha;
            g.drawImage(softDot(`rgba(${tint},1)`, 32, 0.3), mx - m.s * 2, y - m.s * 2, m.s * 4, m.s * 4);
          }
        }
        g.globalAlpha = 1;
        const f = fx.g;
        f.clearRect(0, 0, fx.w, fx.h);
        f.globalCompositeOperation = 'lighter';
        for (let i = waves.length - 1; i >= 0; i--) {
          const w = waves[i]; w.t += dt;
          if (w.t > 1.1) { waves.splice(i, 1); continue; }
          const k = w.t / 1.1;
          f.strokeStyle = `rgba(${pal.win},${(1 - k) * 0.9})`; f.lineWidth = 2;
          f.beginPath(); f.ellipse(ex, ey - k * 120, 22 + k * 150, 5 + k * 26, 0, 0, TAU); f.stroke();
        }
        for (let i = sparks.length - 1; i >= 0; i--) {
          const s = sparks[i]; s.t += dt;
          if (s.t > s.max) { sparks.splice(i, 1); continue; }
          s.vy += 400 * dt; const px = s.x; const py = s.y; s.x += s.vx * dt; s.y += s.vy * dt;
          f.globalAlpha = 1 - s.t / s.max; f.strokeStyle = '#ffcf7a'; f.lineWidth = 1.4;
          f.beginPath(); f.moveTo(px, py); f.lineTo(s.x, s.y); f.stroke();
          f.drawImage(softDot('rgba(255,180,90,1)', 32, 0.2), s.x - 4, s.y - 4, 8, 8);
        }
        f.globalAlpha = 1;
        ledSpin += dt * (mode === 'win' ? 14 : 2.2);
        for (const l of leds) {
          let b = 0.25 + 0.75 * Math.max(0, Math.cos(l.a - ledSpin)) ** 3;
          let col = mode === 'win' ? pal.ledWin : pal.led;
          if (mode === 'loss' && modeT < 1.2) { col = '#ff4060'; b = Math.random() < 0.4 ? 0.1 : b; }
          l.e.setAttribute('fill', col);
          l.e.setAttribute('opacity', b.toFixed(2));
        }
      });
      return {
        win(o) {
          if (!x.has('ho-win')) return;
          x.later(() => {
            mode = 'win'; modeT = 0;
            x.flag(x.w, 'ho-win', 1600);
            for (let i = 0; i < 3; i++) x.later(() => waves.push({ t: 0 }), i * 240);
          }, o.delay || 0);
        },
        loss(o) {
          if (!x.has('ho-loss')) return;
          x.later(() => {
            mode = 'loss'; modeT = 0;
            x.flag(x.w, 'ho-loss', 900);
            const ex = fx.w / 2; const ey = fx.h - 41;
            for (let i = 0; i < 26; i++) { const a = R(0, TAU); x.later(() => sparks.push({ x: ex + Math.cos(a) * 85, y: ey + 6 + Math.sin(a) * 15, vx: Math.cos(a) * R(40, 120), vy: R(-180, -60), t: 0, max: R(0.4, 0.8) }), R(0, 500)); }
          }, o.delay || 0);
        },
        // Skin colours: the beam, ring and glass take the skin's win colour.
        theme(pal) {
          if (c.theme === 'skin') x.w.style.setProperty('--ho-rgb', pal.tint);
          else x.w.style.removeProperty('--ho-rgb');
        },
      };
    },
  };

  // ===================== Comic =====================
  // An inked panel with halftone. Win: the panel takes a hit, the old number is knocked
  // out and the new one drops in, speed lines and a "POW" burst. Loss: the panel sags and
  // fades, an "OOPS" cloud, sweat drops, the skull shakes.
  const starPts = (cx, cy, r1, r2, n, rot, squash = 0.78) => {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = rot + (i * Math.PI) / n;
      const r = i % 2 ? r2 : r1 * R(0.9, 1.08);
      pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r * squash).toFixed(1)}`);
    }
    return pts.join(' ');
  };
  DEFS.comic = {
    back: '<svg class="cm-lines" viewBox="-260 -260 520 520"></svg>',
    body: '<div class="cm-panel" data-slot></div>',
    init(x, c) {
      const panel = c.body;
      const lines = c.root.querySelector('.cm-lines');
      let s = '';
      for (let i = 0; i < 40; i++) {
        const a = (i / 40) * TAU + R(-0.05, 0.05); const w = R(0.018, 0.04); const r0 = R(120, 150);
        const p = (r, aa) => `${(Math.cos(aa) * r).toFixed(1)},${(Math.sin(aa) * r).toFixed(1)}`;
        s += `<polygon points="${p(r0, a)} ${p(260, a - w)} ${p(260, a + w)}"/>`;
      }
      lines.innerHTML = s;
      c.front.innerHTML = `
        <svg class="cm-burst" viewBox="0 0 132 104"><polygon class="o" points="${starPts(66, 52, 66, 40, 12, 0.1)}"/><polygon class="f" points="${starPts(66, 52, 59, 35, 12, 0.1)}"/><polygon class="h" points="${starPts(60, 46, 34, 22, 12, 0.35)}"/><text x="66" y="62" text-anchor="middle" font-size="28" stroke-width="3" transform="rotate(-8 66 56)">POW!</text></svg>
        <svg class="cm-cloud" viewBox="0 0 118 84"><path d="M22 60 C6 60 4 40 18 36 C14 18 36 10 46 20 C52 6 76 6 80 22 C96 14 112 30 102 44 C116 52 104 70 90 64 C84 76 60 78 54 66 C44 74 26 72 22 60Z" stroke-width="3.5"/><circle cx="30" cy="76" r="4" stroke-width="2.5"/><circle cx="20" cy="82" r="2.4" stroke-width="2"/><text x="60" y="52" text-anchor="middle" font-size="26" stroke-width="2.5">ОЙ!</text></svg>`;
      const burst = c.front.querySelector('.cm-burst');
      const burstText = burst.querySelector('text');
      const cloud = c.front.querySelector('.cm-cloud');
      const cloudText = cloud.querySelector('text');
      const winsItem = () => x.$('#wins')?.closest('.stat-item');
      const lossItem = () => x.$('#losses')?.closest('.stat-item');
      // The +1 sticker and the shake marks ride on the stat items (they tilt with the panel).
      const sticker = document.createElementNS(NS, 'svg');
      sticker.setAttribute('class', 'cm-sticker');
      sticker.setAttribute('viewBox', '0 0 40 40');
      sticker.innerHTML = '<circle cx="20" cy="20" r="17" stroke-width="3"/><text x="20" y="27" text-anchor="middle" font-size="17" stroke-width="1">+1</text>';
      const shake = document.createElementNS(NS, 'svg');
      shake.setAttribute('class', 'cm-shake');
      shake.setAttribute('viewBox', '0 0 30 40');
      shake.innerHTML = '<path d="M6 6 q6 4 0 8 q-6 4 0 8" stroke-width="2.5" fill="none" stroke-linecap="round"/><path d="M18 2 q6 4 0 8 q-6 4 0 8 q6 4 0 8" stroke-width="2.5" fill="none" stroke-linecap="round"/>';
      winsItem()?.appendChild(sticker);
      // A mirrored pair: the marks tremble on both sides of the skull.
      const shake2 = shake.cloneNode(true);
      shake2.classList.add('l');
      lossItem()?.append(shake, shake2);
      const base = () => `translate(-50%, -50%) rotate(${x.has('cm-tilt') ? -1.5 : 0}deg)`;
      const em = (px) => `${(px / 18).toFixed(3)}em`;

      function inkStars(px, py, n, colors) {
        const k = x.u();
        for (let i = 0; i < n; i++) {
          const el = document.createElementNS(NS, 'svg');
          el.setAttribute('viewBox', '-10 -10 20 20');
          el.setAttribute('class', 'cm-ink');
          el.innerHTML = `<polygon points="${starPts(0, 0, 9, 3.6, 5, -Math.PI / 2, 1)}" fill="${pick(colors)}" stroke="#111" stroke-width="1.6"/>`;
          el.style.left = `${px}px`;
          el.style.top = `${py}px`;
          c.front.appendChild(el);
          const a = R(-Math.PI, 0.3); const d = R(50, 110) * k;
          el.animate([
            { transform: 'translate(-50%,-50%) scale(.2) rotate(0deg)', opacity: 1 },
            { transform: `translate(calc(-50% + ${Math.cos(a) * d * 0.7}px),calc(-50% + ${Math.sin(a) * d * 0.7}px)) scale(1.1) rotate(${R(90, 200)}deg)`, opacity: 1, offset: 0.5 },
            { transform: `translate(calc(-50% + ${Math.cos(a) * d}px),calc(-50% + ${Math.sin(a) * d + 30 * k}px)) scale(.6) rotate(${R(200, 360)}deg)`, opacity: 0 },
          ], { duration: R(700, 1000), easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => el.remove();
        }
      }
      // The old number flies out of the panel, the new one drops in with squash and stretch.
      function knock(key, from, delay) {
        const num = x.$(key === 'w' ? '#wins' : '#losses');
        const item = num?.closest('.stat-item');
        if (!num || !item || typeof num.animate !== 'function') return;
        const ghost = document.createElement('span');
        ghost.className = `cm-ghost ${key}`;
        ghost.textContent = from;
        ghost.style.left = `${num.offsetLeft}px`;
        ghost.style.top = `${num.offsetTop}px`;
        item.appendChild(ghost);
        const dir = key === 'w' ? -1 : 1;
        ghost.animate([
          { transform: 'translate(0,0) rotate(0) scale(1)', opacity: 1 },
          { transform: `translate(${em(dir * 18)},${em(-34)}) rotate(${dir * 35}deg) scale(1.1)`, opacity: 1, offset: 0.4 },
          { transform: `translate(${em(dir * 40)},${em(-10)}) rotate(${dir * 80}deg) scale(.7)`, opacity: 0 },
        ], { duration: 520, delay, easing: 'cubic-bezier(.2,.7,.4,1)', fill: 'both' }).onfinish = () => ghost.remove();
        num.animate([
          { transform: 'translateY(-0.9em) scale(.8,1.35)', opacity: 0 },
          { transform: 'translateY(-0.9em) scale(.8,1.35)', opacity: 1, offset: 0.25 },
          { transform: 'translateY(0) scale(1.3,.7)', offset: 0.55 },
          { transform: 'translateY(-0.12em) scale(.92,1.1)', offset: 0.72 },
          { transform: 'translateY(0) scale(1.04,.97)', offset: 0.86 },
          { transform: 'none', opacity: 1 },
        ], { duration: 700, delay: delay + 120, easing: 'ease-out', fill: 'backwards' });
      }
      return {
        win(o) {
          const d = o.delay || 0;
          if (x.has('cm-knock') && Number.isFinite(o.from)) knock('w', o.from, d);
          if (x.has('cm-sticker')) {
            sticker.animate([
              { opacity: 0, transform: 'scale(0) rotate(-90deg)' },
              { opacity: 1, transform: 'scale(1.3) rotate(10deg)', offset: 0.2 },
              { opacity: 1, transform: 'scale(1) rotate(-6deg)', offset: 0.35 },
              { opacity: 1, transform: 'scale(1) rotate(-6deg)', offset: 0.8 },
              { opacity: 0, transform: 'scale(.6) translateY(-0.78em) rotate(-6deg)' },
            ], { duration: 1500, delay: d + 150, easing: 'ease-out' });
          }
          if (!x.has('cm-win')) return;
          panel.animate([
            { transform: base() },
            { transform: `${base()} rotate(2.5deg) scale(1.1,.9)`, offset: 0.15 },
            { transform: `${base()} rotate(-1deg) scale(.95,1.06)`, offset: 0.4 },
            { transform: `${base()} rotate(.5deg) scale(1.02,.99)`, offset: 0.65 },
            { transform: base() },
          ], { duration: 650, delay: d, easing: 'ease-out' });
          lines.animate([
            { opacity: 0, transform: 'scale(.5) rotate(0deg)' },
            { opacity: 0.55, transform: 'scale(.95) rotate(4deg)', offset: 0.25 },
            { opacity: 0, transform: 'scale(1.25) rotate(8deg)' },
          ], { duration: 800, delay: d, easing: 'ease-out' });
          burstText.textContent = pick(x.en() ? ['POW!', 'BAM!', 'WOW!', 'BOOM!'] : ['БАХ!', 'ЕСТЬ!', 'ВАУ!', 'БУМ!']);
          burst.animate([
            { opacity: 1, transform: 'scale(0) rotate(-40deg)' },
            { opacity: 1, transform: 'scale(1.25) rotate(8deg)', offset: 0.18 },
            { opacity: 1, transform: 'scale(.92) rotate(-3deg)', offset: 0.3 },
            { opacity: 1, transform: 'scale(1.04) rotate(2deg)', offset: 0.42 },
            { opacity: 1, transform: 'scale(1) rotate(0deg)', offset: 0.5 },
            { opacity: 1, transform: 'scale(1.03) rotate(1.5deg)', offset: 0.7 },
            { opacity: 0, transform: 'scale(.2) rotate(30deg)' },
          ], { duration: 1600, delay: d, easing: 'ease-out', fill: 'backwards' });
          x.later(() => {
            const b = x.offset(burst);
            inkStars(b.x + b.w / 2, b.y + b.h / 2, 9, (c.pal && c.pal.stars) || ['#ffe14d']);
          }, d + 160);
        },
        loss(o) {
          const d = o.delay || 0;
          if (x.has('cm-knock') && Number.isFinite(o.from)) knock('l', o.from, d);
          if (!x.has('cm-loss')) return;
          x.later(() => x.flag(panel, 'sad', 1800), d);
          panel.animate([
            { transform: base() },
            { transform: `${base()} rotate(-3.5deg) translateY(0.44em) scale(1.02,.96)`, offset: 0.3 },
            { transform: `${base()} rotate(-2.5deg) translateY(0.33em)`, offset: 0.7 },
            { transform: base() },
          ], { duration: 1300, delay: d, easing: 'ease-in-out' });
          cloudText.textContent = x.en() ? 'OOPS!' : 'ОЙ!';
          cloud.animate([
            { opacity: 0, transform: 'translateY(0.89em) scale(.4)' },
            { opacity: 1, transform: 'translateY(-0.22em) scale(1.08)', offset: 0.18 },
            { opacity: 1, transform: 'translateY(0) scale(1)', offset: 0.3 },
            { opacity: 1, transform: 'translateY(0.11em) scale(1)', offset: 0.8 },
            { opacity: 0, transform: 'translateY(0.56em) scale(.9)' },
          ], { duration: 1700, delay: d, easing: 'ease-out', fill: 'backwards' });
          {
            const it = lossItem();
            const ic = it?.querySelector('.icon-fill-container');
            if (ic) {
              shake.style.left = `${ic.offsetLeft + ic.offsetWidth * 0.92}px`;
              shake2.style.left = `${ic.offsetLeft - ic.offsetWidth * 0.62}px`;
              shake.style.top = shake2.style.top = `${ic.offsetTop + ic.offsetHeight * 0.05}px`;
            }
            [shake, shake2].forEach((m, i) => m.animate([{ opacity: 0 }, { opacity: 1, translate: `${i ? 2 : -2}px 0`, offset: 0.1 }, { translate: `${i ? -2 : 2}px 0`, offset: 0.2 }, { translate: `${i ? 2 : -2}px 0`, offset: 0.3 }, { translate: `${i ? -2 : 2}px 0`, offset: 0.4 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 1400, delay: d }));
          }
          const skull = lossItem()?.querySelector('.icon-fill-container');
          skull?.animate([{ transform: 'none' }, { transform: 'translateX(-3px) rotate(-6deg)' }, { transform: 'translateX(3px) rotate(6deg)' }, { transform: 'none' }], { duration: 160, delay: d, iterations: 4, composite: 'add' });
          x.later(() => {
            // Inside the loss side itself, so the drops tilt and sag with the panel.
            const it = lossItem();
            if (!it) return;
            const ic = it.querySelector('.icon-fill-container') || it;
            const k = x.u();
            for (let i = 0; i < 3; i++) {
              const el = document.createElementNS(NS, 'svg');
              el.setAttribute('viewBox', '0 0 14 20');
              el.setAttribute('class', 'cm-ink drop');
              el.innerHTML = '<path d="M7 1 C10 7 13 10 13 13.5 A6 6 0 0 1 1 13.5 C1 10 4 7 7 1Z" fill="#7cc8ff" stroke="#111" stroke-width="1.6"/><ellipse cx="5" cy="13" rx="1.4" ry="2.4" fill="#fff"/>';
              // Sweat flies off the top corners of the head and drips down beside it.
              const side = i === 1 ? -1 : 1;
              el.style.left = `${ic.offsetLeft + ic.offsetWidth * (side > 0 ? 0.78 : 0.02)}px`;
              el.style.top = `${ic.offsetTop + ic.offsetHeight * 0.02}px`;
              it.appendChild(el);
              const dx = side * (6 + i * 3) * k;
              el.animate([
                { transform: 'translate(0,0) rotate(0) scale(.3)', opacity: 0 },
                { transform: `translate(${dx * 0.6}px,${-8 * k}px) rotate(${side * 20}deg) scale(1)`, opacity: 1, offset: 0.3 },
                { transform: `translate(${dx}px,${14 * k}px) rotate(${side * 10}deg) scale(.95)`, opacity: 1, offset: 0.75 },
                { transform: `translate(${dx}px,${22 * k}px) rotate(0) scale(.8)`, opacity: 0 },
              ], { duration: 1000, delay: i * 140, easing: 'ease-in', fill: 'backwards' }).onfinish = () => el.remove();
            }
          }, d);
        },
        options() {
          if (x.has('cm-font') && typeof window.loadWidgetFont === 'function') window.loadWidgetFont("'Bangers', system-ui");
        },
        destroy() { sticker.remove(); shake.remove(); shake2.remove(); },
      };
    },
  };

  // ===================== Arcade =====================
  // An 8-bit screen: pixel trophy and skull, leading-zero counts, CRT lines, a blinking
  // 1UP. Win: a pixel coin hops out of the score, "+1 UP". Loss: the screen jerks, "OUCH!".
  const PX_T = ['00111111100', '11111111111', '10111111101', '01111111110', '00111111100', '00011111000', '00001110000', '00001110000', '00111111100', '00111111100'];
  const PX_S = ['001111100', '011111110', '111111111', '110010011', '110010011', '111111111', '011101110', '011111110', '010101010'];
  const pxIcon = (map, col) => {
    const rects = map.map((r, y) => [...r].map((v, x) => (v === '1' ? `<rect x='${x}' y='${y}' width='1' height='1'/>` : '')).join('')).join('');
    const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${map[0].length} ${map.length}' shape-rendering='crispEdges' fill='${col}'>${rects}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  };
  DEFS.arcade = {
    back: '',
    body: `<div class="ar-box"><div class="ar-hud"><span class="b">1UP</span><span class="mid">STATS</span><span class="wr">WR --</span></div><div class="ar-row" data-slot></div><div class="ar-flash"></div></div>`,
    init(x, c) {
      const box = c.body;
      const PAL = { o: '#5a3200', b: '#ffc21a', h: '#fff4a6', s: '#c27a00', m: '#9a5c00' };
      const frames = [12, 10, 6, 2, 6, 10].map((w, fi) => {
        const cc = document.createElement('canvas');
        cc.width = cc.height = 12;
        const g = cc.getContext('2d');
        const cx = 6; const rx = w / 2; const ry = 6;
        for (let y = 0; y < 12; y++) {
          for (let xx = 0; xx < 12; xx++) {
            const dx = (xx + 0.5 - cx) / Math.max(rx, 0.6); const dy = (y + 0.5 - 6) / ry;
            if (dx * dx + dy * dy > 1) continue;
            const ex = (xx + 1.5 - cx) / Math.max(rx, 0.6); const exl = (xx - 0.5 - cx) / Math.max(rx, 0.6);
            const ey = (y + 1.5 - 6) / ry; const eyu = (y - 0.5 - 6) / ry;
            const edge = ex * ex + dy * dy > 1 || exl * exl + dy * dy > 1 || dx * dx + ey * ey > 1 || dx * dx + eyu * eyu > 1;
            let col = PAL.b;
            if (edge) col = PAL.o;
            else if (w <= 2) col = PAL.s;
            else if (xx - cx < -rx + 2.2 && y < 8) col = PAL.h;
            else if (xx - cx > rx - 2.2 || y > 8.5) col = PAL.s;
            if (!edge && w >= 10 && xx >= 5 && xx <= 6 && y >= 3 && y <= 8) col = fi === 0 ? PAL.m : PAL.s;
            g.fillStyle = col;
            g.fillRect(xx, y, 1, 1);
          }
        }
        return cc.toDataURL();
      });
      const twinkle = (() => {
        const cc = document.createElement('canvas');
        cc.width = cc.height = 5;
        const g = cc.getContext('2d');
        [[2, 0], [2, 1], [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [2, 3], [2, 4]].forEach(([px, py]) => { g.fillStyle = px === 2 && py === 2 ? '#fff' : '#ffe14d'; g.fillRect(px, py, 1, 1); });
        return cc.toDataURL();
      })();
      // Leading zero: a single digit gets a "0" in front (the count itself stays the widget's).
      const nums = [x.$('#wins'), x.$('#losses')].filter(Boolean);
      const pad = () => nums.forEach((n) => n.toggleAttribute('data-one', x.has('ar-pad') && n.textContent.trim().length === 1));
      let mo = null;
      if (typeof MutationObserver === 'function') {
        mo = new MutationObserver(pad);
        nums.forEach((n) => mo.observe(n, { childList: true, characterData: true, subtree: true }));
      }
      function paintIcons() {
        const cs = getComputedStyle(x.w);
        const items = [x.$('#wins')?.closest('.stat-item'), x.$('#losses')?.closest('.stat-item')];
        items[0]?.style.setProperty('--ar-px', pxIcon(PX_T, cs.getPropertyValue('--ar-tro').trim() || '#ffd24d'));
        items[1]?.style.setProperty('--ar-px', pxIcon(PX_S, cs.getPropertyValue('--ar-sku').trim() || '#e9e9e9'));
      }
      function say(text, col, delay) {
        const e = document.createElement('div');
        e.className = 'ar-pix';
        e.textContent = text;
        e.style.color = col;
        e.style.left = '50%';
        e.style.top = '46%';
        e.style.opacity = '0';
        box.appendChild(e);
        e.animate([{ transform: 'translate(-50%,0)', opacity: 1 }, { transform: 'translate(-50%,-1.44em)', opacity: 1, offset: 0.6 }, { transform: 'translate(-50%,-1.9em)', opacity: 0 }], { duration: 1300, delay, easing: 'steps(6)' }).onfinish = () => e.remove();
      }
      function coin() {
        const side = x.$('#wins')?.closest('.stat-item');
        if (!side) return;
        const k = x.u();
        const x0 = side.offsetLeft + side.offsetWidth * 0.55; const y0 = side.offsetTop + 6 * k;
        const img = document.createElement('img');
        img.className = 'ar-coin';
        img.src = frames[0];
        img.style.left = `${x0}px`;
        img.style.top = `${y0 - 18 * k}px`;
        box.appendChild(img);
        let f = 0; let t = 0;
        const tm = setInterval(() => {
          if (!img.isConnected) { clearInterval(tm); return; }
          t += 1; f = (f + 1) % frames.length; img.src = frames[f];
          const kk = t / 18;
          const y = y0 - Math.round((Math.sin(Math.min(kk, 1) * Math.PI) * 54) / 4) * 4 * k;
          img.style.top = `${y - 18 * k}px`;
          if (t === 9) {
            for (const [dx, dy] of [[-14, -6], [30, -12], [10, -26]]) {
              const s = document.createElement('img');
              s.className = 'ar-twk';
              s.src = twinkle;
              s.style.left = `${x0 + (dx + 10) * k}px`;
              s.style.top = `${y + (dy - 18) * k}px`;
              box.appendChild(s);
              s.animate([{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(1.2)', opacity: 1 }, { transform: 'scale(.4)', opacity: 0 }], { duration: 420, easing: 'steps(3)' }).onfinish = () => s.remove();
            }
          }
          if (t >= 18) { clearInterval(tm); img.remove(); }
        }, 55);
      }
      const css = (v) => getComputedStyle(x.w).getPropertyValue(v).trim();
      return {
        win(o) {
          if (!x.has('ar-win')) return;
          say('+1 UP', css('--ar-w') || '#59ff59', o.delay || 0);
          x.later(() => { x.flag(box, 'win', 900); coin(); }, o.delay || 0);
        },
        loss(o) {
          if (!x.has('ar-loss')) return;
          say('OUCH!', css('--ar-l') || '#ff5959', o.delay || 0);
          x.later(() => x.flag(box, 'loss', 900), o.delay || 0);
        },
        state(v) {
          const n = (v.wins || 0) + (v.losses || 0);
          box.querySelector('.wr').textContent = n ? `WR ${Math.round(((v.wins || 0) / n) * 100)}%` : 'WR --';
          pad();
        },
        theme() { paintIcons(); },
        options() {
          pad();
          if (x.has('ar-font') && typeof window.loadWidgetFont === 'function') window.loadWidgetFont("'Press Start 2P', system-ui");
        },
        destroy() {
          mo?.disconnect();
          nums.forEach((n) => n.removeAttribute('data-one'));
          [x.$('#wins'), x.$('#losses')].forEach((n) => n?.closest('.stat-item')?.style.removeProperty('--ar-px'));
        },
      };
    },
  };

  // ===================== New Year =====================
  // A glass plate under a lush garland: fir sprigs in three depths (the back ones soft),
  // frosted tips, and a string of lights wound through it, some glowing from inside the
  // needles. Every theme is its own garland: fir with warm fairy lights, cones and berries;
  // gold tinsel and baubles; a snowy bough with icicles; candy canes and peppermints; retro
  // glass bulbs. A glass bauble hangs from the end. Snow falls in three depths with wind.
  // Win: the lights run and two sparklers burn at the sides. Loss: the lights go out one
  // by one, a clump of snow drops off, then the lights come back.
  const NY_FIR = { ramp: ['#071a0d', '#0d2815', '#14381d', '#1c4a26', '#285e30', '#36733b', '#4a8a48', '#66a25a'], tip: ['#4f8f45', '#86bd6c'], hi: 'rgba(200,240,170,.22)', stem: '#3a2c18', core: '#163a1e', shade: ['rgba(2,10,6,.5)', 'rgba(2,10,6,.22)'] };
  const NY_BLUE = { ramp: ['#0b1f22', '#11302f', '#1a413e', '#25524d', '#33665f', '#467b72', '#5f948a', '#86b3a8'], tip: ['#6e9f95', '#a8d0c4'], hi: 'rgba(220,250,245,.25)', stem: '#3a3326', core: '#1d3a3a', shade: ['rgba(4,12,22,.5)', 'rgba(4,12,22,.22)'] };
  const NY_RED = { bow: ['#ff5a64', '#d0162a', '#6a0612', 'rgba(255,190,190,.7)'], ball: ['#ff98a2', '#e3172f', '#8c0418', '#360007'] };
  const NY_GOLD = { bow: ['#ffe9a8', '#d9a23a', '#6e4a0c', 'rgba(255,248,220,.8)'], ball: ['#fff1c0', '#e0aa38', '#8a5e10', '#3a2604'] };
  const NY_THEMES = {
    classic: { kind: 'fairy', fir: NY_FIR, frost: 0.5, snow: 0.12, lights: ['#ffa646', '#ffb85c', '#ff9a3c'], core: '#ffe6b0', cones: 1, berries: ['#ff8a8a', '#d4121f', '#58000a'], bows: 0, ...NY_RED, glit: '255,205,90' },
    gold: { kind: 'fairy', fir: NY_FIR, frost: 0.2, snow: 0.12, lights: ['#ffc65c', '#ffd47a', '#ffb847'], core: '#fff1c8', tinsel: ['#fff3c4', '#f0c95a', '#c8922a', '#7a5410'], balls: [['#fff1c0', '#e0aa38', '#6a4508'], ['#ffd0d0', '#c8202c', '#4a0408']], bows: 1, ...NY_GOLD, glit: '255,250,225' },
    frost: { kind: 'fairy', fir: NY_BLUE, frost: 0.45, snow: 0.9, lights: ['#6fbcff', '#9ad4ff', '#58a6ff'], core: '#e8f6ff', icicles: 1, cones: 1, berries: ['#ffffff', '#d6e6f5', '#7c96b4'], bows: 0, bow: ['#f2f8ff', '#9fbfe0', '#3d5a7a', 'rgba(255,255,255,.85)'], ball: ['#cfe9ff', '#4a9be8', '#14498c', '#061f45'], glit: '230,245,255' },
    candy: { kind: 'fairy', fir: NY_FIR, frost: 0.3, snow: 0.25, lights: ['#ff5fb8', '#ff8fd0', '#5fffc8', '#ff5fb8'], core: '#fff0f8', canes: 1, mints: 1, bows: 1, bow: ['#ff9ad8', '#e0409e', '#7a0f52', 'rgba(255,220,240,.85)'], ball: ['#ffd0ee', '#ff4fb0', '#a0105e', '#45042a'], glit: '255,255,255' },
    multi: { kind: 'bulbs', fir: NY_FIR, frost: 0.3, snow: 0.6, lights: ['#ff3b30', '#2fbf4a', '#ffb627', '#2f7bff', '#ff7a1a'], core: '#ffffff', cones: 1, bows: 1, ...NY_RED, glit: '255,205,90' },
  };
  const mixHex = (a, b, k) => hexOf(rgbOf(a).map((v, i) => v + (rgbOf(b)[i] - v) * k));
  function nyPalette(theme, s) {
    if (theme !== 'skin' || !s) return NY_THEMES[theme] || NY_THEMES.classic;
    const w = hexOf(s.w), l = hexOf(s.l);
    return {
      ...NY_THEMES.classic,
      lights: [mixHex(w, '#ffffff', 0.3), w, mixHex(w, '#ffffff', 0.55)], core: mixHex(w, '#ffffff', 0.85),
      berries: [mixHex(l, '#ffffff', 0.5), l, mixHex(l, '#000000', 0.6)],
      bow: [mixHex(l, '#ffffff', 0.35), l, mixHex(l, '#000000', 0.55), 'rgba(255,255,255,.6)'],
      ball: [mixHex(l, '#ffffff', 0.55), l, mixHex(l, '#000000', 0.45), mixHex(l, '#000000', 0.8)], glit: s.r.join(','),
    };
  }

  DEFS.newyear = {
    back: '',
    body: `<div class="ny-panel" data-slot><div class="ny-cast"><b class="l"></b><b class="r"></b></div></div>`,
    init(x, c) {
      const panel = c.body;
      const rgba = (h, a) => `rgba(${rgbOf(h).join(',')},${a})`;
      const back = x.canvas(c.root, 'ny-snow');
      const gar = x.canvas(panel, 'ny-gar');
      const front = x.canvas(c.front, 'ny-snow');
      const fx = x.canvas(c.front, 'ny-spk');
      const castHost = panel.querySelector('.ny-cast');
      const spkCast = [castHost.querySelector('b.l'), castHost.querySelector('b.r')];
      const S = 5;

      // ---------- bauble ----------
      const BAW = 44, BAH = 82;
      function makeBauble(p) {
        const cb = document.createElement('canvas'); cb.width = BAW * S; cb.height = BAH * S;
        const g = cb.getContext('2d'); g.scale(S, S);
        const cx = 22, cy = 59, r = 19;
        g.strokeStyle = '#d8c27a'; g.lineWidth = 0.8;
        g.beginPath(); g.moveTo(22, 0); g.lineTo(22, 26); g.stroke();
        g.beginPath(); g.ellipse(22, 29, 2.4, 3.2, 0, Math.PI, TAU); g.stroke();
        const rg = g.createRadialGradient(cx - 7, cy - 8, 1, cx, cy, r);
        rg.addColorStop(0, p.ball[0]); rg.addColorStop(0.32, p.ball[1]); rg.addColorStop(0.72, p.ball[2]); rg.addColorStop(1, p.ball[3]);
        g.fillStyle = rg; g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.fill();
        g.save(); g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.clip();
        const bl = g.createRadialGradient(cx + 6, cy + 18, 1, cx + 6, cy + 18, 14);
        bl.addColorStop(0, 'rgba(255,190,140,.45)'); bl.addColorStop(1, 'rgba(255,190,140,0)');
        g.fillStyle = bl; g.fillRect(0, 30, 44, 52);
        const fr = g.createRadialGradient(cx, cy, r * 0.62, cx, cy, r);
        fr.addColorStop(0, 'rgba(0,0,0,0)'); fr.addColorStop(1, 'rgba(0,0,0,.45)');
        g.fillStyle = fr; g.fillRect(0, 30, 44, 52);
        for (let i = 0; i < 260; i++) {
          const gx = R(cx - r, cx + r);
          const gy = cy + 2 + Math.sin((gx - cx) / 7) * 3 + R(-2.6, 2.6);
          const k = 1 - Math.abs(gx - cx) / r;
          g.fillStyle = Math.random() < 0.3 ? `rgba(255,255,240,${0.5 + k * 0.5})` : `rgba(${p.glit},${0.45 + k * 0.5})`;
          g.fillRect(gx, gy, R(0.35, 0.8), R(0.35, 0.8));
        }
        p.lights.slice(0, 4).forEach((col, i) => { g.fillStyle = col; g.globalAlpha = 0.85; g.beginPath(); g.arc(17 + i * 4, 46 - Math.sin(i) * 1.2, 0.75, 0, TAU); g.fill(); });
        g.globalAlpha = 1;
        g.filter = 'blur(0.7px)';
        g.fillStyle = 'rgba(255,255,255,.62)';
        g.beginPath(); g.ellipse(cx - 8.5, cy - 8, 3.4, 6.2, 0.55, 0, TAU); g.fill();
        g.filter = 'none';
        g.fillStyle = 'rgba(255,255,255,.95)'; g.beginPath(); g.arc(cx - 9.6, cy - 10.4, 1.3, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 0.8;
        g.beginPath(); g.arc(cx, cy, r - 1.6, 0.25, 1.25); g.stroke();
        g.restore();
        const cg = g.createLinearGradient(16, 0, 28, 0);
        cg.addColorStop(0, '#6a4c0e'); cg.addColorStop(0.35, '#ffe9a0'); cg.addColorStop(0.55, '#d7a83c'); cg.addColorStop(1, '#5a3e08');
        g.fillStyle = cg; g.beginPath(); g.roundRect(16.2, 31, 11.6, 9.4, [2, 2, 1, 1]); g.fill();
        g.strokeStyle = 'rgba(70,45,5,.55)'; g.lineWidth = 0.5;
        for (let gx = 17.6; gx < 27.5; gx += 1.6) { g.beginPath(); g.moveTo(gx, 32); g.lineTo(gx, 40); g.stroke(); }
        g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(16.2, 39.6, 11.6, 0.9);
        return cb;
      }

      // ---------- garland path (panel coordinates) ----------
      const GW = 604, GH = 274, GX = 116, GY = 88;
      const SEGS = [
        [[-20, 46], [-23, 14], [-10, 3]],
        [[-10, 3], [88, 46], [186, 0]],
        [[186, 0], [284, 46], [382, 3]],
        [[382, 3], [395, 14], [393, 46]],
      ];
      const qp = ([a, cc, b], t) => [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * cc[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * cc[1] + t * t * b[1]];
      const pts = [];
      SEGS.forEach((sg, si) => {
        const n = 400;
        let prev = qp(sg, 0); let acc = 0;
        for (let i = 1; i <= n; i++) {
          const p = qp(sg, i / n);
          acc += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
          if (acc >= 0.9 || i === 1) {
            acc = 0;
            const q = qp(sg, Math.min(1, i / n + 0.002));
            let tx = q[0] - p[0]; let ty = q[1] - p[1];
            const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
            let nx = -ty; let ny = tx; if (ny < 0) { nx = -nx; ny = -ny; }
            pts.push({ x: p[0], y: p[1], tx, ty, nx, ny, seg: si, u: i / n });
          }
          prev = p;
        }
      });
      const along = (si, u) => pts.filter((p) => p.seg === si).reduce((b, p) => (Math.abs(p.u - u) < Math.abs(b.u - u) ? p : b));
      // fixed random layout, so a rebuild (theme, details) keeps the same garland
      let seed = 7;
      const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
      const RS = (a, b) => a + rnd() * (b - a);

      // Needles are batched by colour into one path each: thousands of strokes, a few calls.
      function batch(order) {
        const m = new Map();
        order.forEach((k) => m.set(k, null));
        return {
          line(key, x0, y0, x1, y1) {
            let p = m.get(key);
            if (!p) { p = new Path2D(); m.set(key, p); }
            p.moveTo(x0, y0); p.lineTo(x1, y1);
          },
          flush(gg) {
            for (const [k, p] of m) {
              if (!p) continue;
              const [col, w] = k.split('|');
              gg.strokeStyle = col; gg.lineWidth = +w; gg.stroke(p);
            }
            m.clear();
          },
        };
      }
      // ---------- fir branches ----------
      // A branch is drawn once, large: a twig with side shoots and needles all round every
      // shoot (a little bottle brush seen in 3D), sorted far to near and lit from above, so
      // the near needles are bright and glossy and the far ones dark. Shading deepens towards
      // the twig, so a branch is darker inside and fresh at its tips. The garland is many of
      // these stamped along the rope in three depths, each casting a soft shadow on the one
      // behind it.
      const BRS = 6; const BRL = 30; const BRX = 3; const BRH = 30; const BRW = BRL + BRX + 5;
      const branchSets = new Map();
      function needle(g, bx, by, ex, ey, w) {
        const dx = ex - bx; const dy = ey - by; const l = Math.hypot(dx, dy) || 1;
        const nx = (-dy / l) * w * 0.5; const ny = (dx / l) * w * 0.5;
        g.beginPath(); g.moveTo(bx + nx, by + ny);
        g.quadraticCurveTo(bx + dx * 0.55 + nx * 1.1, by + dy * 0.55 + ny * 1.1, ex, ey);
        g.quadraticCurveTo(bx + dx * 0.55 - nx * 1.1, by + dy * 0.55 - ny * 1.1, bx - nx, by - ny);
        g.closePath(); g.fill();
      }
      function makeBranch(F, frost, v, snow) {
        let sd = 1009 + v * 7919;
        const rn = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
        const rs = (a, b) => a + rn() * (b - a);
        const cv = document.createElement('canvas'); cv.width = BRW * BRS; cv.height = BRH * BRS;
        const g = cv.getContext('2d'); g.scale(BRS, BRS); g.translate(BRX, BRH / 2); g.lineCap = 'round'; g.lineJoin = 'round';
        const shoot = (x0, y0, a, len, bend, lw, nl) => {
          const pp = []; const n = Math.max(4, Math.ceil(len / 0.28));
          let px = x0; let py = y0; let pa = a;
          for (let i = 0; i <= n; i++) { pp.push([px, py, pa]); px += Math.cos(pa) * len / n; py += Math.sin(pa) * len / n; pa += bend / n; }
          return { pp, lw, nl };
        };
        const main = shoot(0, 0, rs(-0.06, 0.06), BRL * rs(0.86, 0.98), rs(-0.3, 0.3), 0.8, 3.4);
        const shoots = [main];
        let side = rn() < 0.5 ? 1 : -1;
        for (let t = rs(0.08, 0.14); t < 0.78; t += rs(0.1, 0.14)) {
          const q = main.pp[Math.round(t * (main.pp.length - 1))];
          shoots.push(shoot(q[0], q[1], q[2] + side * rs(0.55, 0.9), BRL * (0.44 - 0.34 * t) * rs(0.8, 1.12), -side * rs(0.05, 0.35), 0.5, 2.9 - t * 0.9));
          side = -side;
        }
        const nd = [];
        for (const s of shoots) {
          const n = s.pp.length;
          for (let i = 1; i < n; i++) {
            const [px, py, pa] = s.pp[i]; const t = i / (n - 1);
            const ax = Math.cos(pa); const ay = Math.sin(pa);
            const len = s.nl * (1 - 0.5 * t ** 2.2) * (t < 0.08 ? 0.7 : 1);
            const ph = rn() * TAU;
            for (let j = 0; j < 7; j++) {
              const phi = ph + (j * TAU) / 7 + rs(-0.35, 0.35);
              // fir needles part to the sides and the top: the far (underside) ones are short
              const sw = rs(0.8, 1.2) - 0.3 * t;
              const cp = Math.cos(phi); const cz = Math.sin(phi);
              const dx = ax * Math.cos(sw) - ay * cp * Math.sin(sw);
              const dy = ay * Math.cos(sw) + ax * cp * Math.sin(sw);
              const z = cz * Math.sin(sw);
              const L = len * rs(0.82, 1.12) * (z < 0 ? 0.85 : 1);
              const up = -dy / (Math.hypot(dx, dy) || 1);
              nd.push({ bx: px, by: py, ex: px + dx * L, ey: py + dy * L, z, up, t, w: rs(0.48, 0.62) * (1 - 0.25 * t),
                lum: 0.42 + 0.32 * z + 0.14 * up + 0.1 * t + rs(-0.1, 0.1), tip: s === main ? t > 0.9 : t > 0.8, fr: rn() });
            }
          }
        }
        nd.sort((a, b) => a.z - b.z);
        const R0 = F.ramp; const NR = R0.length - 1;
        let stems = false;
        for (const q of nd) {
          if (!stems) {
            stems = true;
            for (const s of shoots) {
              g.strokeStyle = F.stem; g.lineWidth = s.lw * 0.6;
              g.beginPath(); s.pp.forEach(([px, py], i) => g[i ? 'lineTo' : 'moveTo'](px, py)); g.stroke();
            }
          }
          const lum = Math.max(0, Math.min(1, q.lum));
          g.fillStyle = q.tip ? (q.z > 0 ? F.tip[1] : F.tip[0]) : R0[Math.round(lum * NR)];
          needle(g, q.bx, q.by, q.ex, q.ey, q.w);
          if (q.z > 0.45 && lum > 0.6 && !q.tip) {
            g.strokeStyle = F.hi; g.lineWidth = 0.14;
            g.beginPath(); g.moveTo(q.bx + (q.ex - q.bx) * 0.25, q.by + (q.ey - q.by) * 0.25); g.lineTo(q.bx + (q.ex - q.bx) * 0.85, q.by + (q.ey - q.by) * 0.85); g.stroke();
          }
          // hoarfrost: the upper needles pale towards their tips
          if (frost && q.up > 0.15 && q.z > -0.1 && q.fr < frost * 0.6) {
            const k = 0.3 + q.fr * 0.25;
            const sx = q.bx + (q.ex - q.bx) * k; const sy = q.by + (q.ey - q.by) * k;
            const fg2 = g.createLinearGradient(sx, sy, q.ex, q.ey);
            const a = (0.35 + 0.5 * Math.min(1, q.up)) * (0.6 + 0.4 * frost);
            fg2.addColorStop(0, 'rgba(225,240,255,0)'); fg2.addColorStop(0.6, `rgba(232,244,255,${(a * 0.7).toFixed(2)})`); fg2.addColorStop(1, `rgba(248,252,255,${a.toFixed(2)})`);
            g.fillStyle = fg2; needle(g, sx, sy, q.ex, q.ey, q.w * 0.95);
          }
        }
        // deeper inside, fresher at the tips
        g.globalCompositeOperation = 'source-atop';
        const sh = g.createRadialGradient(0, 0, 0, 0, 0, BRL * 0.95);
        sh.addColorStop(0, 'rgba(0,6,2,.55)'); sh.addColorStop(0.45, 'rgba(0,6,2,.15)'); sh.addColorStop(1, 'rgba(0,6,2,0)');
        g.fillStyle = sh; g.fillRect(-BRX, -BRH / 2, BRW, BRH);
        const lt = g.createLinearGradient(0, -BRH / 2, 0, BRH / 2);
        lt.addColorStop(0, 'rgba(255,255,230,.08)'); lt.addColorStop(0.5, 'rgba(0,0,0,0)'); lt.addColorStop(1, 'rgba(0,8,4,.3)');
        g.fillStyle = lt; g.fillRect(-BRX, -BRH / 2, BRW, BRH);
        // snow resting on the shoots: soft pads along their upper side
        if (snow) {
          g.globalCompositeOperation = 'source-over';
          for (const s of shoots) {
            const n = s.pp.length;
            for (let i = 2; i < n - 2; i += 2) {
              if (rn() > snow * 0.3 * (s === shoots[0] ? 1.6 : 1)) continue;
              const [px, py, pa] = s.pp[i]; const t = i / (n - 1);
              const rx = (s === shoots[0] ? 1.9 : 1.3) * (1 - 0.45 * t) * rs(0.75, 1.15); const ry = rx * rs(0.45, 0.6);
              const cx = px + rs(-0.4, 0.4); const cy = py - ry * 0.7;
              g.save(); g.translate(cx, cy); g.rotate(pa * 0.5);
              g.fillStyle = 'rgba(60,90,130,.3)'; g.beginPath(); g.ellipse(0.15, ry * 0.55, rx, ry * 0.75, 0, 0, TAU); g.fill();
              const sg = g.createRadialGradient(-rx * 0.3, -ry * 0.5, 0.05, 0, 0, rx);
              sg.addColorStop(0, '#ffffff'); sg.addColorStop(0.6, '#eef4fb'); sg.addColorStop(1, '#bccee3');
              g.fillStyle = sg; g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.fill();
              g.restore();
            }
          }
        }
        return cv;
      }
      function tinted(src, col) {
        const cv = document.createElement('canvas'); cv.width = src.width; cv.height = src.height;
        const g = cv.getContext('2d'); g.drawImage(src, 0, 0);
        if (col) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = col; g.fillRect(0, 0, cv.width, cv.height); }
        return cv;
      }
      function branchSet(F, frost, snow) {
        const key = `${F.ramp.join()}|${frost}|${snow}`;
        if (!branchSets.has(key)) {
          const base = Array.from({ length: 7 }, (_, v) => makeBranch(F, frost, v, snow));
          branchSets.set(key, { back: base.map((b) => tinted(b, F.shade[0])), mid: base.map((b) => tinted(b, F.shade[1])), front: base });
        }
        return branchSets.get(key);
      }
      // A branch on the garland: flipped when it points left, so its light still comes from above.
      function stamp(gg, spr, x, y, a, s) {
        gg.save(); gg.translate(x, y);
        if (Math.cos(a) < 0) { gg.scale(-1, 1); a = Math.PI - a; }
        gg.rotate(a); gg.scale(s, s);
        gg.drawImage(spr, -BRX, -BRH / 2, BRW, BRH);
        gg.restore();
      }

      // ---------- pine cone ----------
      // Rows of woody scales on a spiral, each scale foreshortened round the body, lit from
      // the upper left, with a pale worn lip and a dark gap under it.
      const CNW = 11; const CNH = 17; const CNS = 8;
      const coneSprites = new Map();
      function makeCone(snowy) {
        const cv = document.createElement('canvas'); cv.width = CNW * CNS; cv.height = CNH * CNS;
        const g = cv.getContext('2d'); g.scale(CNS, CNS); g.translate(CNW / 2, 1.2);
        const LEN = 14.6;
        const prof = (u) => 4.6 * Math.sin(Math.PI * Math.min(1, 0.1 + u * 0.86)) ** 0.7 * (1 - 0.3 * u) + 0.3;
        const body = () => {
          g.beginPath(); g.moveTo(0, 0);
          for (let u = 0; u <= 1.001; u += 0.05) g.lineTo(-prof(u), u * LEN);
          for (let u = 1; u >= 0; u -= 0.05) g.lineTo(prof(u), u * LEN);
          g.closePath();
        };
        g.save(); g.filter = 'blur(0.4px)'; body(); g.fillStyle = '#1e0f06'; g.fill(); g.restore();
        let sd = 4242;
        const rn = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
        const rows = 9; const per = 8;
        for (let r = rows - 1; r >= 0; r--) {
          const u = 0.07 + (r / (rows - 1)) * 0.86;
          const cy = u * LEN; const rad = prof(u);
          const row = [];
          for (let j = 0; j < per; j++) {
            const th = (j / per) * TAU + r * 0.55;
            const z = Math.cos(th);
            if (z < -0.15) continue;
            row.push({ x: rad * Math.sin(th), z, th });
          }
          row.sort((a, b) => a.z - b.z);
          for (const sc of row) {
            const w = ((TAU * rad) / per) * 0.62 * (0.25 + 0.75 * Math.max(0, sc.z)) + 0.35;
            const h = 2.3 + 0.6 * Math.sin(Math.PI * u);
            const lum = Math.max(0, Math.min(1, 0.5 + 0.45 * sc.z - 0.3 * (sc.x / (rad + 0.01)) + (rn() - 0.5) * 0.15));
            const x0 = sc.x; const y0 = cy;
            // the scale: a rounded shield hanging down from its row
            const shp = () => {
              g.beginPath(); g.moveTo(x0 - w / 2, y0 - h * 0.45);
              g.bezierCurveTo(x0 - w * 0.55, y0 + h * 0.35, x0 - w * 0.2, y0 + h * 0.62, x0, y0 + h * 0.62);
              g.bezierCurveTo(x0 + w * 0.2, y0 + h * 0.62, x0 + w * 0.55, y0 + h * 0.35, x0 + w / 2, y0 - h * 0.45);
              g.closePath();
            };
            g.save(); g.translate(0.25, 0.45); shp(); g.fillStyle = 'rgba(15,6,2,.7)'; g.fill(); g.restore();
            const gr = g.createLinearGradient(0, y0 - h * 0.45, 0, y0 + h * 0.62);
            gr.addColorStop(0, mixCone(lum * 0.35));
            gr.addColorStop(0.55, mixCone(lum * 0.8));
            gr.addColorStop(0.85, mixCone(Math.min(1, lum * 1.05 + 0.15)));
            gr.addColorStop(1, mixCone(lum * 0.55));
            shp(); g.fillStyle = gr; g.fill();
            g.strokeStyle = `rgba(255,225,180,${(0.12 + 0.35 * lum * Math.max(0, sc.z)).toFixed(2)})`; g.lineWidth = 0.16;
            g.beginPath(); g.moveTo(x0 - w * 0.32, y0 + h * 0.42); g.quadraticCurveTo(x0, y0 + h * 0.66, x0 + w * 0.32, y0 + h * 0.42); g.stroke();
          }
        }
        // round body shading and the stem
        g.globalCompositeOperation = 'source-atop';
        const sh = g.createLinearGradient(-5, 0, 5, 0);
        sh.addColorStop(0, 'rgba(255,220,170,.1)'); sh.addColorStop(0.4, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(10,4,0,.5)');
        g.fillStyle = sh; g.fillRect(-CNW, -2, CNW * 2, CNH + 2);
        g.globalCompositeOperation = 'source-over';
        g.strokeStyle = '#3a2412'; g.lineWidth = 0.9; g.lineCap = 'round';
        g.beginPath(); g.moveTo(0, 0.6); g.lineTo(0.3, -1); g.stroke();
        if (snowy) {
          g.filter = 'blur(0.15px)';
          const sn = g.createLinearGradient(0, -0.5, 0, 3);
          sn.addColorStop(0, '#ffffff'); sn.addColorStop(1, '#cfdff0');
          g.fillStyle = sn;
          g.beginPath(); g.moveTo(-3.9, 2.6); g.quadraticCurveTo(-3.2, -0.2, 0, 0); g.quadraticCurveTo(3, -0.3, 3.6, 2.2);
          g.quadraticCurveTo(2.2, 1.6, 1.4, 2.6); g.quadraticCurveTo(0, 1.8, -1.2, 2.9); g.quadraticCurveTo(-2.6, 2.1, -3.9, 2.6); g.fill();
          g.filter = 'none';
        }
        return cv;
      }
      const CONE_RAMP = ['#140802', '#2a1407', '#43230e', '#603616', '#7e4c24', '#9d6638', '#bf8a58'];
      const mixCone = (k) => CONE_RAMP[Math.max(0, Math.min(CONE_RAMP.length - 1, Math.round(k * (CONE_RAMP.length - 1))))];
      const coneOf = (snowy) => { if (!coneSprites.has(snowy)) coneSprites.set(snowy, makeCone(snowy)); return coneSprites.get(snowy); };

      // ---------- holly ----------
      // A spiny holly leaf, glossy, with a pale midrib.
      function hollyLeaf(gg, x0, y0, a, s, dark, icy) {
        gg.save(); gg.translate(x0, y0); gg.rotate(a); gg.scale(s, s);
        const L = 9;
        const half = (u) => 2.5 * Math.sin(Math.PI * u) ** 0.7;
        const outline = () => {
          gg.beginPath(); gg.moveTo(0, 0);
          for (const sg of [-1, 1]) {
            const ks = sg < 0 ? [1, 3, 5, 7] : [7, 5, 3, 1];
            ks.forEach((k, i) => {
              const sp = [(k / 8) * L, sg * (half(k / 8) + 0.55)];
              if (i === 0) { gg.lineTo(...sp); return; }
              const m = (k + ks[i - 1]) / 16;
              gg.quadraticCurveTo(m * L, sg * (half(m) - 1.1), ...sp);
            });
            gg.lineTo(sg < 0 ? L + 0.9 : 0, 0);
          }
          gg.closePath();
        };
        gg.save(); gg.translate(0.3, 0.6); outline(); gg.fillStyle = 'rgba(0,10,3,.45)'; gg.fill(); gg.restore();
        const lg = gg.createLinearGradient(0, -2.6, 0, 2.6);
        if (icy) { lg.addColorStop(0, '#d8ece8'); lg.addColorStop(0.48, dark ? '#6f9a94' : '#8fb7b0'); lg.addColorStop(0.52, dark ? '#55807b' : '#6d9a93'); lg.addColorStop(1, '#2f5552'); }
        else { lg.addColorStop(0, dark ? '#2f6a35' : '#4f9a4a'); lg.addColorStop(0.48, dark ? '#1a4a22' : '#2a6d31'); lg.addColorStop(0.52, dark ? '#123a1a' : '#1d5526'); lg.addColorStop(1, '#0b2a12'); }
        outline(); gg.fillStyle = lg; gg.fill();
        gg.strokeStyle = 'rgba(200,240,190,.55)'; gg.lineWidth = 0.22;
        gg.beginPath(); gg.moveTo(0.3, 0); gg.quadraticCurveTo(L * 0.5, -0.25, L, 0); gg.stroke();
        gg.fillStyle = 'rgba(255,255,255,.28)';
        gg.beginPath(); gg.ellipse(L * 0.38, -1.1, 1.9, 0.45, -0.08, 0, TAU); gg.fill();
        gg.restore();
      }
      function berry(gg, bx, by, r, cols) {
        gg.fillStyle = 'rgba(0,0,0,.35)'; gg.beginPath(); gg.arc(bx + 0.3, by + 0.5, r, 0, TAU); gg.fill();
        const gr = gg.createRadialGradient(bx - r * 0.35, by - r * 0.4, r * 0.08, bx, by, r);
        gr.addColorStop(0, cols[0]); gr.addColorStop(0.45, cols[1]); gr.addColorStop(1, cols[2]);
        gg.fillStyle = gr; gg.beginPath(); gg.arc(bx, by, r, 0, TAU); gg.fill();
        gg.fillStyle = 'rgba(255,255,255,.9)'; gg.beginPath(); gg.ellipse(bx - r * 0.38, by - r * 0.42, r * 0.26, r * 0.17, -0.6, 0, TAU); gg.fill();
        gg.fillStyle = 'rgba(40,0,0,.6)'; gg.beginPath(); gg.arc(bx + r * 0.25, by + r * 0.3, r * 0.12, 0, TAU); gg.fill();
      }

      let glints = [];
      let bokeh = [];
      function buildGarland(p, decor, GS) {
        seed = 7;
        glints = [];
        const canvas = () => {
          const cs = document.createElement('canvas');
          cs.width = Math.round(GW * GS); cs.height = Math.round(GH * GS);
          const gg = cs.getContext('2d');
          gg.scale(GS, GS); gg.translate(GX, GY); gg.lineCap = 'round'; gg.lineJoin = 'round';
          return [cs, gg];
        };
        const path = (gg) => { gg.beginPath(); gg.moveTo(SEGS[0][0][0], SEGS[0][0][1]); for (const [, cc, b] of SEGS) gg.quadraticCurveTo(cc[0], cc[1], b[0], b[1]); };
        const F = p.fir;
        const spr = branchSet(F, p.frost, p.snow >= 0.5 ? p.snow : 0);
        // A depth of branches on its own canvas: [layer, tips].
        const branches = (set, n, spread, lr, sd) => {
          seed = sd;
          const [lc, lg] = canvas(); const tips = [];
          lg.imageSmoothingQuality = 'high';
          for (let k = 0; k < n; k++) {
            const q = pts[Math.floor(rnd() * pts.length)];
            const off = RS(-spread, spread);
            const dir = rnd() < 0.5 ? 1 : -1;
            const vx = q.tx * dir + q.nx * (off / spread) * 1.1 + RS(-0.5, 0.5);
            const vy = q.ty * dir + q.ny * (off / spread) * 1.1 + RS(-0.5, 0.5);
            const a = Math.atan2(vy, vx); const len = RS(lr[0], lr[1]);
            const x0 = q.x + q.nx * off * 0.5 - Math.cos(a) * len * 0.3; const y0 = q.y + q.ny * off * 0.5 - Math.sin(a) * len * 0.3;
            stamp(lg, set[Math.floor(rnd() * set.length)], x0, y0, a, len / BRL);
            tips.push({ x: x0 + Math.cos(a) * len * 0.9, y: y0 + Math.sin(a) * len * 0.9 });
          }
          return [lc, tips];
        };
        // a depth over what is already drawn, with its soft shadow first
        const put = (dst, lc, blur, alpha, dy) => {
          dst.save(); dst.setTransform(1, 0, 0, 1, 0, 0);
          dst.filter = `brightness(0) blur(${(blur * GS).toFixed(1)}px)`; dst.globalAlpha = alpha;
          dst.drawImage(lc, 0, dy * GS);
          dst.filter = 'none'; dst.globalAlpha = 1;
          dst.drawImage(lc, 0, 0);
          dst.restore();
        };

        // ===== back canvas: shadow, the far and middle branches, the wire =====
        const [bc, bg] = canvas();
        bg.save(); bg.filter = `blur(${(5 * GS).toFixed(1)}px)`; bg.translate(0, 8); path(bg); bg.strokeStyle = 'rgba(0,8,4,.55)'; bg.lineWidth = 42; bg.stroke(); bg.restore();
        bg.save(); bg.filter = `blur(${(2.5 * GS).toFixed(1)}px)`; path(bg); bg.strokeStyle = F.core; bg.lineWidth = 30; bg.stroke(); bg.restore();
        put(bg, branches(spr.back, 170, 15, [26, 36], 7)[0], 2.4, 0.5, 2);
        if (p.kind === 'fairy') {
          bg.strokeStyle = '#1b1a12'; bg.lineWidth = 0.6; bg.beginPath();
          pts.forEach((q, i) => { const w = Math.sin(i * 0.11) * 6 + Math.sin(i * 0.037) * 3; bg[i ? 'lineTo' : 'moveTo'](q.x + q.nx * w, q.y + q.ny * w); });
          bg.stroke();
        }
        put(bg, branches(spr.mid, 180, 13, [20, 30], 8)[0], 1.8, 0.55, 1.6);
        // tinsel: a spiral round the garland, the far half behind the front sprigs
        const tinsel = (gg, front) => {
          if (!p.tinsel) return;
          seed = front ? 31 : 17;
          const TB = batch(p.tinsel.map((cc) => `${cc}|0.42`));
          pts.forEach((q, i) => {
            const ph = i * 0.075;
            if ((Math.cos(ph) > 0) !== front) return;
            const r = Math.sin(ph) * 9;
            const cx = q.x + q.nx * r; const cy = q.y + q.ny * r;
            for (let k = 0; k < 6; k++) {
              const a = RS(0, TAU); const l = RS(1.6, 4.4);
              TB.line(`${p.tinsel[Math.floor(rnd() * p.tinsel.length)]}|0.42`, cx, cy, cx + Math.cos(a) * l, cy + Math.sin(a) * l);
            }
            if (front && rnd() < 0.08) glints.push({ x: cx, y: cy, ph: RS(0, TAU), sp: RS(1.5, 3.5) });
          });
          TB.flush(gg);
        };
        tinsel(bg, false);

        // ===== front canvas: icicles, the front sprigs, snow, decorations =====
        const [fc, fg] = canvas();
        const [frontL, tips] = branches(spr.front, 120, 10, [14, 23], 11);
        put(fg, frontL, 1.3, 0.5, 1.2);
        seed = 12;
        if (p.frost > 0.5) tips.forEach((tp, i) => { if (i % 3 === 0) glints.push({ x: tp.x, y: tp.y, ph: RS(0, TAU), sp: RS(1, 2.4) }); });
        // snow lies in clumps along the top, with gaps of green between them
        // icicles hang from the front branches: clear ice, bright down one edge
        if (p.icicles) {
          seed = 53;
          for (let i = 0; i < pts.length; i += 5) {
            const q = pts[i];
            if ((q.seg !== 1 && q.seg !== 2) || rnd() < 0.35) continue;
            const bx = q.x + q.nx * RS(9, 13); const by = q.y + q.ny * RS(9, 13);
            const L = RS(3, 11) * (rnd() < 0.2 ? 1.5 : 1); const w = RS(0.7, 1.3); const bend = RS(-0.6, 0.6);
            const ice = () => {
              fg.beginPath(); fg.moveTo(bx - w, by - 0.6);
              fg.quadraticCurveTo(bx - w * 0.75, by + L * 0.45, bx + bend, by + L);
              fg.quadraticCurveTo(bx + w * 0.8, by + L * 0.4, bx + w, by - 0.6); fg.closePath();
            };
            const ig = fg.createLinearGradient(bx - w, 0, bx + w, 0);
            ig.addColorStop(0, 'rgba(160,205,240,.55)'); ig.addColorStop(0.3, 'rgba(250,253,255,.95)'); ig.addColorStop(0.55, 'rgba(205,232,252,.6)'); ig.addColorStop(1, 'rgba(120,170,215,.5)');
            ice(); fg.fillStyle = ig; fg.fill();
            const vg = fg.createLinearGradient(0, by, 0, by + L);
            vg.addColorStop(0, 'rgba(255,255,255,.5)'); vg.addColorStop(0.35, 'rgba(255,255,255,0)'); vg.addColorStop(1, 'rgba(255,255,255,.35)');
            ice(); fg.fillStyle = vg; fg.fill();
            if (rnd() < 0.45) glints.push({ x: bx + bend * 0.8, y: by + L * 0.85, ph: RS(0, TAU), sp: RS(1.2, 2.6) });
          }
        }
        if (p.snow >= 0.3 && !p.icicles) for (const q of pts) {
          const flat = Math.abs(q.tx);
          if (Math.sin(q.x / 11 + 1.7) + Math.sin(q.x / 4.3) * 0.6 < 0.6 - p.snow * 0.5) continue;
          if (rnd() > Math.min(0.95, 0.3 * p.snow * flat * flat)) continue;
          const cx = q.x - q.nx * RS(4, 8.5); const cy = q.y - q.ny * RS(4, 8.5);
          const rx = RS(2.4, 4.8); const ry = RS(1.2, 2.2); const rot = Math.atan2(q.ty, q.tx);
          fg.save(); fg.translate(cx, cy); fg.rotate(rot);
          fg.fillStyle = 'rgba(40,70,110,.28)'; fg.beginPath(); fg.ellipse(0.3, ry * 0.75, rx * 1.02, ry * 0.7, 0, 0, TAU); fg.fill();
          for (let k = 0; k < 4; k++) {
            const lx = RS(-rx * 0.6, rx * 0.6); const ly = RS(-ry * 0.35, ry * 0.15); const lr = RS(ry * 0.75, ry * 1.1);
            const gr = fg.createRadialGradient(lx - lr * 0.35, ly - lr * 0.5, 0.1, lx, ly, lr);
            gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.55, '#f1f6fc'); gr.addColorStop(1, '#bfd1e6');
            fg.fillStyle = gr; fg.beginPath(); fg.arc(lx, ly, lr, 0, TAU); fg.fill();
          }
          fg.restore();
        }
        tinsel(fg, true);
        if (decor) {
          seed = 77;
          const gg = fg;
          const cone = (cx, cy, rot, s) => {
            gg.save(); gg.translate(cx, cy); gg.rotate(rot); gg.scale(s, s);
            gg.filter = `drop-shadow(0 ${(1.2 * GS).toFixed(1)}px ${(1.2 * GS).toFixed(1)}px rgba(0,0,0,.55))`;
            gg.drawImage(coneOf(p.snow > 0.5), -CNW / 2, -1.2, CNW, CNH);
            gg.filter = 'none';
            gg.restore();
          };
          // two holly leaves and three glossy berries
          const berries = (bx, by, a) => {
            hollyLeaf(gg, bx, by, a - 2.6, 1.25, false, !!p.icicles);
            hollyLeaf(gg, bx, by, a - 0.3, 1.2, true, !!p.icicles);
            for (const [dx, dy, r] of [[-0.6, 1.6, 1.9], [2.4, 2.4, 1.75], [0.7, 4.3, 1.85]]) berry(gg, bx + dx, by + dy, r, p.berries);
          };
          const bow = (bx, by, s) => {
            gg.save(); gg.translate(bx, by); gg.scale(s, s);
            const satin = (y0, y1) => { const sg2 = gg.createLinearGradient(0, y0, 0, y1); sg2.addColorStop(0, p.bow[0]); sg2.addColorStop(0.45, p.bow[1]); sg2.addColorStop(1, p.bow[2]); return sg2; };
            for (const k of [-1, 1]) {
              gg.fillStyle = satin(0, 22);
              gg.beginPath(); gg.moveTo(k * 1.5, 2); gg.quadraticCurveTo(k * 6, 10, k * 5, 22); gg.lineTo(k * 8.5, 19.5); gg.lineTo(k * 11, 23); gg.quadraticCurveTo(k * 11, 10, k * 4, 1); gg.closePath(); gg.fill();
            }
            for (const k of [-1, 1]) {
              gg.fillStyle = satin(-9, 8);
              gg.beginPath(); gg.moveTo(0, 0); gg.bezierCurveTo(k * 6, -12, k * 18, -10, k * 15, -1); gg.bezierCurveTo(k * 14, 5, k * 6, 4, 0, 0); gg.fill();
              gg.fillStyle = 'rgba(0,0,0,.35)'; gg.beginPath(); gg.moveTo(0, 0); gg.bezierCurveTo(k * 5, -5, k * 11, -5, k * 12, -1); gg.bezierCurveTo(k * 9, 1, k * 5, 1.5, 0, 0); gg.fill();
              gg.strokeStyle = p.bow[3]; gg.lineWidth = 0.7; gg.beginPath(); gg.moveTo(k * 3, -4.5); gg.bezierCurveTo(k * 7, -9.5, k * 13, -8.5, k * 14.5, -3.5); gg.stroke();
            }
            gg.fillStyle = satin(-3.5, 4); gg.beginPath(); gg.roundRect(-3.4, -3.6, 6.8, 7.4, 2.4); gg.fill();
            gg.strokeStyle = p.bow[3]; gg.lineWidth = 0.6; gg.beginPath(); gg.moveTo(-1.8, -2.4); gg.lineTo(1.6, -2.4); gg.stroke();
            gg.restore();
          };
          const ball = (cx, cy, r, c3) => {
            gg.strokeStyle = 'rgba(200,170,90,.8)'; gg.lineWidth = 0.4; gg.beginPath(); gg.moveTo(cx, cy - r - 1.2); gg.lineTo(cx + RS(-1, 1), cy - r - 6); gg.stroke();
            const rg = gg.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
            rg.addColorStop(0, c3[0]); rg.addColorStop(0.45, c3[1]); rg.addColorStop(1, c3[2]);
            gg.fillStyle = rg; gg.beginPath(); gg.arc(cx, cy, r, 0, TAU); gg.fill();
            gg.fillStyle = 'rgba(255,255,255,.85)'; gg.beginPath(); gg.ellipse(cx - r * 0.38, cy - r * 0.42, r * 0.24, r * 0.15, -0.6, 0, TAU); gg.fill();
            gg.fillStyle = '#c9a24a'; gg.fillRect(cx - r * 0.32, cy - r - 1.3, r * 0.64, 1.6);
            glints.push({ x: cx - r * 0.38, y: cy - r * 0.42, ph: RS(0, TAU), sp: RS(0.8, 1.6) });
          };
          // a candy cane: a round sugar tube with red stripes spiralling round it
          const cane = (cx, cy, rot, s) => {
            gg.save(); gg.translate(cx, cy); gg.rotate(rot); gg.scale(s, s);
            const RC = 3.1; const STR = 12.5;
            const L = STR + Math.PI * RC + 1.6;
            const at = (d) => {
              if (d <= STR) return [0, STR - d, 0, -1];
              const k = d - STR;
              if (k <= Math.PI * RC) { const a2 = -k / RC; return [-RC + RC * Math.cos(a2), RC * Math.sin(a2), Math.sin(a2), Math.cos(a2)]; }
              return [-2 * RC, k - Math.PI * RC, 0, 1];
            };
            const line = (off, w, col) => {
              gg.strokeStyle = col; gg.lineWidth = w; gg.beginPath();
              for (let d = 0; d <= L; d += 0.25) { const [px, py, tx, ty] = at(d); gg[d ? 'lineTo' : 'moveTo'](px - ty * off, py + tx * off); }
              gg.stroke();
            };
            gg.lineCap = 'round'; gg.lineJoin = 'round';
            gg.save(); gg.translate(0.4, 0.7); line(0, 3.1, 'rgba(0,0,0,.35)'); gg.restore();
            line(0, 2.7, '#f7f1ea');
            gg.lineCap = 'butt';
            for (let d = 0.2; d < L - 0.2; d += 0.1) {
              if (((d / 2.1) % 1) > 0.4) continue;
              const [px, py, tx, ty] = at(d); const nx = -ty; const ny = tx;
              gg.strokeStyle = ((d / 2.1) % 1) < 0.1 ? '#b8101e' : '#de2232'; gg.lineWidth = 0.16;
              gg.beginPath(); gg.moveTo(px - nx * 1.33 - tx * 0.55, py - ny * 1.33 - ty * 0.55); gg.lineTo(px + nx * 1.33 + tx * 0.55, py + ny * 1.33 + ty * 0.55); gg.stroke();
            }
            gg.lineCap = 'round';
            line(0.8, 1.0, 'rgba(70,10,20,.22)');
            line(-0.55, 0.45, 'rgba(255,255,255,.75)');
            gg.restore();
          };
          const mint = (cx, cy, r) => {
            for (const sd of [-1, 1]) {
              gg.fillStyle = 'rgba(255,255,255,.4)'; gg.beginPath(); gg.moveTo(cx + sd * r * 0.8, cy); gg.lineTo(cx + sd * (r + 3.6), cy - 2.4); gg.lineTo(cx + sd * (r + 3.2), cy + 2.4); gg.closePath(); gg.fill();
            }
            for (let k = 0; k < 8; k++) {
              gg.fillStyle = k % 2 ? '#d81e2c' : '#fbf6f0';
              gg.beginPath(); gg.moveTo(cx, cy); gg.arc(cx, cy, r, (k * TAU) / 8 + 0.3, ((k + 1) * TAU) / 8 + 0.3); gg.closePath(); gg.fill();
            }
            const gl = gg.createRadialGradient(cx - r * 0.35, cy - r * 0.4, 0, cx, cy, r);
            gl.addColorStop(0, 'rgba(255,255,255,.8)'); gl.addColorStop(0.4, 'rgba(255,255,255,.1)'); gl.addColorStop(1, 'rgba(0,0,0,.25)');
            gg.fillStyle = gl; gg.beginPath(); gg.arc(cx, cy, r, 0, TAU); gg.fill();
          };
          if (p.cones) {
            const cs = [[1, 0.27, 0.92], [1, 0.7, 0.85], [2, 0.32, 0.88], [2, 0.75, 0.92], [0, 0.6, 0.78], [3, 0.45, 0.78]];
            for (const [si, u, s] of cs) {
              const q = along(si, u); const rot = RS(-0.35, 0.35);
              cone(q.x + q.nx * 8, q.y + q.ny * 7, rot, s);
              // a short sprig over its stem, so it hangs from the garland
              stamp(gg, spr.front[Math.floor(rnd() * spr.front.length)], q.x + q.nx * 6 - 5, q.y + q.ny * 6, rnd() < 0.5 ? 0.3 : Math.PI - 0.3, 0.45);
            }
          }
          if (p.berries) for (const [si, u, a] of [[1, 0.45, 0.4], [1, 0.88, -0.3], [2, 0.12, 0.2], [2, 0.55, -0.2]]) { const q = along(si, u); berries(q.x + q.nx * 3, q.y + q.ny * 3, a); }
          if (p.balls) [[1, 0.3], [1, 0.62], [1, 0.9], [2, 0.12], [2, 0.44], [2, 0.74]].forEach(([si, u], i) => { const q = along(si, u); ball(q.x + q.nx * 10, q.y + q.ny * 13, 5.4, p.balls[i % p.balls.length]); });
          if (p.canes) {
            for (const [si, u, rot, sc] of [[1, 0.2, 0.35, 1.3], [1, 0.52, -0.2, 1.15], [1, 0.82, 0.25, 1.25], [2, 0.18, -0.25, 1.2], [2, 0.5, 0.2, 1.3], [2, 0.8, -0.35, 1.15], [0, 0.5, 0.1, 1], [3, 0.5, -0.1, 1]]) {
              const q = along(si, u);
              cane(q.x + q.nx * 2, q.y + q.ny * 1, rot, sc);
              // its foot tucked into the branches
              stamp(gg, spr.front[Math.floor(rnd() * spr.front.length)], q.x + q.nx * 12 + (rot > 0 ? -6 : 6), q.y + q.ny * 13, rot > 0 ? 0.25 : Math.PI - 0.25, 0.42);
            }
          }
          if (p.mints) for (const [si, u] of [[1, 0.35], [1, 0.66], [2, 0.35], [2, 0.66]]) { const q = along(si, u); mint(q.x + q.nx * 6, q.y + q.ny * 7, 4.4); }
          if (p.bows) { bow(186, 2, 1.05); bow(-10, 5, 0.7); bow(382, 5, 0.7); }
        }
        // out-of-focus lights in front of the garland
        seed = 5;
        bokeh = Array.from({ length: 9 }, () => {
          const q = pts[Math.floor(rnd() * pts.length)];
          const off = RS(-16, 14);
          return { x: q.x + q.nx * off, y: q.y + q.ny * off, r: RS(4, 8), a: RS(0.1, 0.22), ph: RS(0, TAU), sp: RS(0.4, 1.1) };
        });
        return { back: bc, front: fc };
      }

      // ---------- glass bulbs ----------
      // C9 bulbs: ribbed glass on a green socket, clipped to the wire. Each colour has a
      // lit and an unlit sprite; the lit one is faded in by the bulb's brightness.
      const BUW = 11, BUH = 19, BUS = 6;
      function makeBulb(col, lit) {
        const cb = document.createElement('canvas'); cb.width = BUW * BUS; cb.height = BUH * BUS;
        const g = cb.getContext('2d'); g.scale(BUS, BUS);
        const glass = () => {
          g.beginPath(); g.moveTo(3.3, 5);
          g.bezierCurveTo(0.9, 7.8, 0.4, 12.2, 2.3, 15.4); g.bezierCurveTo(3.4, 17.4, 4.6, 18.6, 5.5, 18.6);
          g.bezierCurveTo(6.4, 18.6, 7.6, 17.4, 8.7, 15.4); g.bezierCurveTo(10.6, 12.2, 10.1, 7.8, 7.7, 5); g.closePath();
        };
        glass();
        const gr = g.createRadialGradient(5.5, 11.5, 0.3, 5.5, 12, 7.4);
        if (lit) { gr.addColorStop(0, mixHex(col, '#ffffff', 0.85)); gr.addColorStop(0.32, mixHex(col, '#ffffff', 0.3)); gr.addColorStop(0.72, col); gr.addColorStop(1, mixHex(col, '#000000', 0.3)); }
        else { gr.addColorStop(0, mixHex(col, '#000000', 0.4)); gr.addColorStop(0.6, mixHex(col, '#000000', 0.62)); gr.addColorStop(1, mixHex(col, '#000000', 0.8)); }
        g.fillStyle = gr; g.fill();
        g.save(); glass(); g.clip();
        g.lineWidth = 0.4;
        [-2.6, -0.9, 0.9, 2.6].forEach((k, i) => {
          g.strokeStyle = i % 2 ? `rgba(0,0,0,${lit ? 0.1 : 0.2})` : `rgba(255,255,255,${lit ? 0.22 : 0.08})`;
          g.beginPath(); g.moveTo(5.5 + k * 0.45, 5.2); g.quadraticCurveTo(5.5 + k * 1.25, 12, 5.5 + k * 0.3, 18.4); g.stroke();
        });
        if (lit) { g.globalAlpha = 0.9; g.drawImage(softDot('rgba(255,255,245,1)', 32, 0.3), 3.6, 8.6, 3.8, 3.8); g.globalAlpha = 1; }
        g.strokeStyle = 'rgba(0,0,0,.28)'; g.lineWidth = 0.7;
        g.beginPath(); g.moveTo(8.4, 6.4); g.bezierCurveTo(10.2, 9, 10.1, 13, 8.1, 16.3); g.stroke();
        g.restore();
        g.fillStyle = `rgba(255,255,255,${lit ? 0.75 : 0.55})`;
        g.beginPath(); g.ellipse(3.55, 10.2, 0.7, 2.7, 0.18, 0, TAU); g.fill();
        g.fillStyle = `rgba(255,255,255,${lit ? 0.5 : 0.35})`;
        g.beginPath(); g.arc(3.95, 14.6, 0.45, 0, TAU); g.fill();
        const sk = g.createLinearGradient(3.1, 0, 7.9, 0);
        sk.addColorStop(0, '#081a0c'); sk.addColorStop(0.32, '#2f6e3b'); sk.addColorStop(0.6, '#164a22'); sk.addColorStop(1, '#051209');
        g.fillStyle = sk; g.beginPath(); g.roundRect(3.1, 0, 4.8, 5.6, [1.2, 1.2, 0.5, 0.5]); g.fill();
        for (const y of [1.5, 2.7, 3.9]) {
          g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(3.1, y, 4.8, 0.42);
          g.fillStyle = 'rgba(160,230,170,.14)'; g.fillRect(3.1, y + 0.42, 4.8, 0.3);
        }
        g.fillStyle = lit ? mixHex(col, '#ffffff', 0.4) : 'rgba(0,0,0,.35)'; g.globalAlpha = lit ? 0.55 : 1;
        g.fillRect(3.3, 5.1, 4.4, 0.5); g.globalAlpha = 1;
        return cb;
      }
      // ---------- lights ----------
      let lights = [];
      function buildLights(kind) {
        lights.forEach((b) => b.cast?.remove());
        lights = [];
        seed = 99;
        if (kind === 'bulbs') {
          const wire = [];
          for (const p of pts) if (p.seg === 1 || p.seg === 2) { const w = Math.sin(p.x / 9) * 4.5 + Math.sin(p.x / 23) * 2; wire.push([p.x + p.nx * w, p.y + p.ny * w]); }
          for (let i = 10; i < wire.length - 6; i += 27) {
            const [lx, ly] = wire[i];
            const [ax, ay] = wire[Math.max(0, i - 3)]; const [bx2, by2] = wire[Math.min(wire.length - 1, i + 3)];
            const slope = Math.atan2(by2 - ay, bx2 - ax);
            const rot = (lights.length % 2 ? 0.42 : -0.42) + RS(-0.14, 0.14) + slope * 0.35;
            lights.push({ x: lx, y: ly, gx: lx - Math.sin(rot) * 12, gy: ly + Math.cos(rot) * 12, rot, s: 1 });
          }
        } else {
          for (let i = 4; i < pts.length - 2; i += 10) {
            const q = pts[i]; const w = Math.sin(i * 0.11) * 6 + Math.sin(i * 0.037) * 3;
            const lx = q.x + q.nx * w; const ly = q.y + q.ny * w;
            lights.push({ x: lx, y: ly, gx: lx, gy: ly, inside: rnd() < 0.45, s: RS(0.8, 1.15) });
          }
        }
        lights.forEach((b, i) => {
          Object.assign(b, { i, ph: R(0, TAU), sp: R(0.6, 1.6), b: 1, dead: 0, deadT: 0, cast: null, tint: '#fff' });
          if (kind === 'bulbs' || i % 3 === 0) {
            const cast = document.createElement('i');
            cast.style.left = `${b.gx / DESIGN_PX}em`; cast.style.top = `${b.gy / DESIGN_PX}em`;
            castHost.appendChild(cast);
            b.cast = cast;
          }
        });
      }
      const bulbs = new Map();
      const bulbOf = (col) => { if (!bulbs.has(col)) bulbs.set(col, [makeBulb(col, false), makeBulb(col, true)]); return bulbs.get(col); };
      const bokehOf = (col) => {
        const key = `bk${col}`;
        if (!bulbs.has(key)) {
          const cb = document.createElement('canvas'); cb.width = cb.height = 64;
          const g = cb.getContext('2d');
          const gr = g.createRadialGradient(32, 32, 0, 32, 32, 31);
          gr.addColorStop(0, rgba(col, 0.45)); gr.addColorStop(0.78, rgba(col, 0.6)); gr.addColorStop(0.9, rgba(col, 0.75)); gr.addColorStop(1, rgba(col, 0));
          g.fillStyle = gr; g.beginPath(); g.arc(32, 32, 31, 0, TAU); g.fill();
          bulbs.set(key, cb);
        }
        return bulbs.get(key);
      };
      let pal = null; let bauble = null; let builtFor = ''; let palKey = ''; let layers = null;
      // Rebuilt only when the colours really change (settings pushes come often).
      function applyTheme() {
        const p = nyPalette(c.theme, c.theme === 'skin' ? skinColors() : null);
        const key = JSON.stringify(p);
        if (key === palKey) return;
        const kindChanged = !pal || pal.kind !== p.kind;
        palKey = key; pal = p;
        if (kindChanged) buildLights(p.kind);
        lights.forEach((b, i) => { b.tint = pal.lights[(i * 7) % pal.lights.length]; });
        bulbs.clear();
        bauble = makeBauble(pal);
        builtFor = '';
      }
      applyTheme();

      // ---------- snow ----------
      const crystal = (() => {
        const cc = document.createElement('canvas'); cc.width = cc.height = 96;
        const g = cc.getContext('2d'); g.translate(48, 48); g.lineCap = 'round';
        const arm = () => {
          g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -40);
          for (const [y, l] of [[-14, 10], [-24, 9], [-32, 6]]) { g.moveTo(0, y); g.lineTo(-l * 0.8, y - l * 0.75); g.moveTo(0, y); g.lineTo(l * 0.8, y - l * 0.75); }
          g.stroke();
        };
        for (const [w, col, blur] of [[7, 'rgba(200,225,255,.35)', 3], [3.2, 'rgba(255,255,255,.95)', 0]]) {
          g.save(); g.filter = blur ? `blur(${blur}px)` : 'none'; g.strokeStyle = col; g.lineWidth = w;
          for (let k = 0; k < 6; k++) { arm(); g.rotate(Math.PI / 3); }
          g.restore();
        }
        g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, 4, 0, TAU); g.fill();
        return cc;
      })();
      const KINDS = {
        far: { n: 60, r: [0.5, 1], vy: [8, 15], a: [0.28, 0.5], wk: 0.45, core: 0.5, front: 0 },
        mid: { n: 38, r: [1.1, 1.9], vy: [19, 30], a: [0.7, 0.95], wk: 0.8, core: 0.6, front: 0.25 },
        cry: { n: 9, r: [2.6, 4], vy: [16, 24], a: [0.75, 0.9], wk: 0.9, front: 0 },
        bok: { n: 4, r: [6, 9], vy: [38, 52], a: [0.14, 0.22], wk: 1.2, core: 0, front: 1 },
      };
      const flakes = [];
      const newFlake = (kind, any) => {
        const K = KINDS[kind];
        return { kind, x: R(-20, 484), y: any ? R(-20, 210) : R(-30, -8), r: R(K.r[0], K.r[1]), vy: R(K.vy[0], K.vy[1]), a: R(K.a[0], K.a[1]), wk: K.wk, sw: R(4, 14), sp: R(0.5, 1.4), ph: R(0, TAU), rot: R(0, TAU), vr: R(-1.2, 1.2), front: Math.random() < K.front };
      };
      for (const k in KINDS) for (let i = 0; i < KINDS[k].n; i++) flakes.push(newFlake(k, true));

      // ---------- sparklers ----------
      const SX = 70, SY = 50;
      const sparklers = [];
      const sparks = [];
      const dust = [];
      let mode = 'idle'; let modeT = 0;
      function emit(s, n) {
        for (let i = 0; i < n; i++) {
          const a = R(0, TAU); const v = R(90, 300);
          sparks.push({ x: s.tx, y: s.ty, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 25, life: 0, max: R(0.16, 0.42), gen: 0, split: Math.random() < 0.38 });
        }
      }

      x.tick((dt, t) => {
        modeT += dt;
        const chase = mode === 'win' && modeT < 2.6;
        const showLights = x.has('ny-lights');
        // ----- lights -----
        const fairy = pal.kind === 'fairy';
        let avg = 0;
        for (const b of lights) {
          let v = fairy ? 0.8 + 0.2 * Math.sin(t * b.sp + b.ph) : 0.86 + 0.14 * Math.sin(t * b.sp + b.ph) * Math.sin(t * b.sp * 0.37 + b.ph * 2);
          if (chase) v = fairy ? 0.3 + 1.05 * Math.max(0, Math.sin(t * 9 - b.i * 0.5)) ** 2 : (Math.sin(t * 11 - b.i * 1.1) > -0.1 ? 1.25 : 0.25);
          if (b.dead) {
            const k = t - b.deadT;
            if (b.dead === 1) v = k < 0.18 ? (Math.random() < 0.5 ? 1 : 0.1) : 0;
            else { v *= k < 0.25 ? (Math.random() < 0.55 ? 1 : 0.15) : 1; if (k > 0.25) b.dead = 0; }
          }
          if (!showLights) v = 0;
          b.b += (v - b.b) * Math.min(1, dt * 18);
          avg += Math.max(0, b.b);
          if (b.cast) {
            b.cast.style.opacity = (Math.max(0, Math.min(1, b.b)) * (fairy ? 0.4 : 0.5)).toFixed(2);
            b.cast.style.setProperty('--c', rgba(b.tint, 0.5));
          }
          if (chase && showLights && Math.random() < dt * (fairy ? 0.5 : 1.5)) dust.push({ x: b.gx + 46 + R(-3, 3), y: b.gy + 38 + R(0, 6), vx: R(-30, 30), vy: R(-40, 10), life: 0, max: R(0.4, 0.8), s: R(9, 15) });
        }
        avg = lights.length ? avg / lights.length : 0;
        // ----- garland, lights, bauble -----
        const g = gar.g;
        const GS = Math.min(4, Math.max(2, Math.ceil(gar.c.width / Math.max(1, gar.w))));
        const want = `${palKey}|${x.has('ny-decor')}|${GS}`;
        if (builtFor !== want) { layers = buildGarland(pal, x.has('ny-decor'), GS); builtFor = want; }
        g.clearRect(0, 0, gar.w, gar.h);
        // a fairy light: a wide warm halo, a coloured bloom and a small hot core
        const fairyLight = (b) => {
          const k = Math.max(0, b.b);
          if (k < 0.03) return;
          const s = b.s;
          g.globalAlpha = Math.min(1, 0.26 * k); g.drawImage(softDot(rgba(b.tint, 1), 64, 0), b.x - 14 * s, b.y - 14 * s, 28 * s, 28 * s);
          g.globalAlpha = Math.min(1, 0.5 * k); g.drawImage(softDot(rgba(b.tint, 1), 32, 0.15), b.x - 4.2 * s, b.y - 4.2 * s, 8.4 * s, 8.4 * s);
          g.globalAlpha = Math.min(1, k); g.drawImage(softDot(rgba(pal.core, 1), 32, 0.4), b.x - 1.4 * s, b.y - 1.4 * s, 2.8 * s, 2.8 * s);
        };
        g.drawImage(layers.back, 0, 0, GW, GH);
        g.save(); g.translate(GX, GY);
        if (showLights && fairy) {
          g.globalCompositeOperation = 'lighter';
          for (const b of lights) if (b.inside) fairyLight(b);
          g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
        }
        g.restore();
        g.drawImage(layers.front, 0, 0, GW, GH);
        g.save(); g.translate(GX, GY);
        if (showLights) {
          if (fairy) {
            g.globalCompositeOperation = 'lighter';
            for (const b of lights) {
              if (!b.inside) { fairyLight(b); continue; }
              // the glow of a light deep in the needles still spills over them
              const k = Math.max(0, b.b);
              if (k > 0.03) { g.globalAlpha = Math.min(1, 0.22 * k); g.drawImage(softDot(rgba(b.tint, 1), 64, 0), b.x - 12 * b.s, b.y - 12 * b.s, 24 * b.s, 24 * b.s); }
            }
          } else {
            g.globalCompositeOperation = 'lighter';
            for (const b of lights) {
              const k = Math.max(0, b.b);
              if (k < 0.03) continue;
              g.globalAlpha = Math.min(0.6, 0.24 * k); g.drawImage(softDot(rgba(b.tint, 1), 64, 0), b.gx - 15, b.gy - 15, 30, 30);
            }
            g.globalCompositeOperation = 'source-over';
            for (const b of lights) {
              const [off, on] = bulbOf(b.tint);
              g.save(); g.translate(b.x, b.y); g.rotate(b.rot);
              g.globalAlpha = 1; g.drawImage(off, -BUW / 2, -1, BUW, BUH);
              const k = Math.max(0, Math.min(1, b.b));
              if (k > 0.02) { g.globalAlpha = k; g.drawImage(on, -BUW / 2, -1, BUW, BUH); }
              g.restore();
            }
            g.globalCompositeOperation = 'lighter';
            for (const b of lights) {
              const k = Math.max(0, b.b - 0.9);
              if (k < 0.02) continue;
              g.globalAlpha = Math.min(1, k * 1.6); g.drawImage(softDot(rgba(mixHex(b.tint, '#ffffff', 0.5), 1), 32, 0.3), b.gx - 6, b.gy - 6, 12, 12);
            }
          }
          // out-of-focus lights drifting in front
          for (const o of bokeh) {
            g.globalAlpha = Math.min(1, o.a * (0.6 + 0.4 * Math.sin(t * o.sp + o.ph)) * avg);
            g.drawImage(bokehOf(pal.lights[0]), o.x - o.r + Math.sin(t * 0.3 + o.ph) * 2, o.y - o.r + Math.cos(t * 0.23 + o.ph) * 1.5, o.r * 2, o.r * 2);
          }
          g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
        }
        // glints on frost, ice, tinsel and baubles
        g.globalCompositeOperation = 'lighter';
        for (const q of glints) {
          const a = Math.max(0, Math.sin(t * q.sp + q.ph)) ** 16;
          if (a < 0.05) continue;
          g.globalAlpha = a; g.drawImage(starSprite('rgba(255,255,255,1)', 32), q.x - 3.5, q.y - 3.5, 7, 7);
        }
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
        if (x.has('ny-bauble')) {
          const big = mode === 'win' && modeT < 1.8;
          const sw = Math.sin(t * (big ? 9 : 1.85)) * (big ? 12 : 6) * Math.PI / 180;
          g.save(); g.translate(393, 40); g.rotate(sw);
          g.drawImage(bauble, -BAW / 2, 0, BAW, BAH);
          g.restore();
        }
        g.restore();

        // ----- snow -----
        const bg = back.g; const fg = front.g;
        bg.clearRect(0, 0, back.w, back.h); fg.clearRect(0, 0, front.w, front.h);
        if (x.has('ny-snow')) {
          const wind = 7 + 9 * Math.sin(t * 0.19) + 5 * Math.sin(t * 0.47 + 1.3);
          for (let i = 0; i < flakes.length; i++) {
            const f = flakes[i];
            f.y += f.vy * dt; f.ph += f.sp * dt; f.x += wind * f.wk * dt; f.rot += f.vr * dt;
            if (f.x > back.w + 24) f.x -= back.w + 48;
            if (f.y > back.h + 12) { flakes[i] = newFlake(f.kind, false); continue; }
            const fxp = f.x + Math.sin(f.ph) * f.sw;
            const C = f.front ? fg : bg;
            const edge = Math.max(0, Math.min(1, Math.min(fxp + 10, back.w + 10 - fxp, f.y + 20, back.h - f.y) / 36));
            if (edge <= 0) continue;
            C.globalAlpha = f.a * edge;
            if (f.kind === 'cry') {
              const s = f.r * 2.2;
              C.save(); C.translate(fxp, f.y); C.rotate(f.rot); C.drawImage(crystal, -s, -s, s * 2, s * 2); C.restore();
            } else {
              const s = f.kind === 'bok' ? f.r : f.r * 2;
              C.drawImage(softDot('rgba(255,255,255,1)', 64, KINDS[f.kind].core), fxp - s, f.y - s, s * 2, s * 2);
            }
          }
          bg.globalAlpha = 1; fg.globalAlpha = 1;
        }

        // ----- sparklers and gold dust -----
        const s2 = fx.g;
        s2.clearRect(0, 0, fx.w, fx.h);
        s2.save(); s2.translate(SX, SY);
        for (let i = sparklers.length - 1; i >= 0; i--) {
          const s = sparklers[i]; s.t += dt;
          const D = 3.4;
          if (s.t > D + 0.6) { sparklers.splice(i, 1); spkCast[s.side].style.opacity = 0; continue; }
          const I = s.t < 0.15 ? s.t / 0.15 : s.t > D ? Math.max(0, 1 - (s.t - D) / 0.35) : 1;
          const ease = 1 - (1 - Math.min(1, s.t / 0.35)) ** 3;
          const bx = s.bx; const by = s.by + (1 - ease) * 60; const tx0 = s.topx; const ty0 = s.topy + (1 - ease) * 60;
          const burn = 0.05 + 0.4 * Math.min(1, s.t / D);
          s.tx = tx0 + (bx - tx0) * burn; s.ty = ty0 + (by - ty0) * burn;
          const cx = tx0 + (bx - tx0) * 0.7; const cy = ty0 + (by - ty0) * 0.7;
          s2.lineCap = 'round';
          s2.strokeStyle = '#2b211c'; s2.lineWidth = 1; s2.beginPath(); s2.moveTo(tx0, ty0); s2.lineTo(s.tx, s.ty); s2.stroke();
          const gl = s2.createLinearGradient(s.tx + (tx0 - s.tx) * 0.25, s.ty + (ty0 - s.ty) * 0.25, s.tx, s.ty);
          gl.addColorStop(0, 'rgba(255,80,20,0)'); gl.addColorStop(1, `rgba(255,140,60,${I})`);
          s2.strokeStyle = gl; s2.lineWidth = 1.4; s2.beginPath(); s2.moveTo(s.tx + (tx0 - s.tx) * 0.25, s.ty + (ty0 - s.ty) * 0.25); s2.lineTo(s.tx, s.ty); s2.stroke();
          s2.strokeStyle = '#5f5b55'; s2.lineWidth = 3.6; s2.beginPath(); s2.moveTo(s.tx, s.ty); s2.lineTo(cx, cy); s2.stroke();
          s2.setLineDash([1, 1.8]); s2.strokeStyle = '#8c877e'; s2.lineWidth = 2.2; s2.beginPath(); s2.moveTo(s.tx, s.ty); s2.lineTo(cx, cy); s2.stroke(); s2.setLineDash([]);
          const hg = s2.createLinearGradient(cx, cy, bx, by);
          hg.addColorStop(0, '#b9b9b9'); hg.addColorStop(1, 'rgba(185,185,185,0)');
          s2.strokeStyle = hg; s2.lineWidth = 1.3; s2.beginPath(); s2.moveTo(cx, cy); s2.lineTo(bx, by); s2.stroke();
          if (s.t < D) emit(s, Math.round(330 * dt * I + Math.random()));
          const fl = 0.8 + Math.random() * 0.2;
          s2.globalCompositeOperation = 'lighter';
          s2.globalAlpha = 0.5 * I * fl; s2.drawImage(softDot('rgba(255,170,80,1)', 64, 0), s.tx - 40, s.ty - 40, 80, 80);
          s2.globalAlpha = 0.95 * I; s2.drawImage(softDot('rgba(255,250,230,1)', 32, 0.4), s.tx - 6, s.ty - 6, 12, 12);
          s2.globalCompositeOperation = 'source-over'; s2.globalAlpha = 1;
          spkCast[s.side].style.opacity = (I * fl * 0.9).toFixed(2);
        }
        s2.globalCompositeOperation = 'lighter';
        for (let i = sparks.length - 1; i >= 0; i--) {
          const p = sparks[i]; p.life += dt;
          if (p.life > p.max) { sparks.splice(i, 1); continue; }
          const drag = 1 - 3 * dt;
          p.vx *= drag; p.vy = p.vy * drag + 160 * dt;
          p.x += p.vx * dt; p.y += p.vy * dt;
          const k = p.life / p.max;
          if (p.split && k > 0.5) {
            p.split = false;
            const a0 = Math.atan2(p.vy, p.vx); const v = Math.hypot(p.vx, p.vy) * 0.55;
            for (let j = 0; j < 3; j++) { const a = a0 + R(-1.1, 1.1); sparks.push({ x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: R(0.07, 0.16), gen: 1 }); }
          }
          const col = k < 0.3 ? '255,250,225' : k < 0.65 ? '255,214,120' : '255,150,60';
          s2.strokeStyle = `rgba(${col},${(1 - k * k).toFixed(2)})`;
          s2.lineWidth = p.gen ? 0.8 : 1.2;
          const L2 = p.gen ? 0.025 : 0.035;
          s2.beginPath(); s2.moveTo(p.x - p.vx * L2, p.y - p.vy * L2); s2.lineTo(p.x, p.y); s2.stroke();
        }
        s2.restore();
        fg.globalCompositeOperation = 'lighter';
        for (let i = dust.length - 1; i >= 0; i--) {
          const q = dust[i]; q.life += dt; if (q.life > q.max) { dust.splice(i, 1); continue; }
          q.vy += 90 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
          fg.globalAlpha = 1 - q.life / q.max;
          fg.drawImage(starSprite(q.c || 'rgba(255,220,120,1)', 48), q.x - q.s / 2, q.y - q.s / 2, q.s, q.s);
        }
        fg.globalCompositeOperation = 'source-over'; fg.globalAlpha = 1;
        s2.globalCompositeOperation = 'source-over';
      });

      function clump() {
        const p = pick(pts.filter((q) => (q.seg === 1 || q.seg === 2) && q.x > 20 && q.x < 352));
        const cx = p.x + 46; const cy = p.y + 38 + 6;
        const el = document.createElement('div');
        el.className = 'ny-clump';
        el.innerHTML = '<svg viewBox="0 0 26 16"><defs><radialGradient id="scNyCl" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fff"/><stop offset=".7" stop-color="#eaf2fb"/><stop offset="1" stop-color="#b9cde0"/></radialGradient></defs><path d="M2 8 C2 2 9 0 13 2 C17 0 25 2 24 8 C25 13 18 16 13 14 C8 16 1 14 2 8Z" fill="url(#scNyCl)"/></svg>';
        el.style.left = `${(cx - 13) / DESIGN_PX}em`; el.style.top = `${(cy - 8) / DESIGN_PX}em`;
        c.front.appendChild(el);
        const k = x.u();
        el.animate([
          { transform: 'translate(0,0) rotate(0)' },
          { transform: `translate(${R(-4, 4) * k}px,${4 * k}px) rotate(${R(-10, 10)}deg)`, offset: 0.25 },
          { transform: `translate(${R(-14, 14) * k}px,${(196 - cy) * k}px) rotate(${R(-120, 120)}deg)`, opacity: 0.9 },
        ], { duration: 1000, easing: 'cubic-bezier(.5,0,.9,.6)' }).onfinish = () => {
          el.remove();
          for (let i = 0; i < 22; i++) dust.push({ x: cx + R(-10, 10), y: 194, vx: R(-60, 60), vy: R(-90, -20), life: 0, max: R(0.5, 1), s: R(6, 12), c: 'rgba(235,245,255,1)' });
        };
      }

      return {
        win(o) {
          if (!x.has('ny-win')) return;
          x.later(() => {
            mode = 'win'; modeT = 0;
            sparklers.length = 0; sparks.length = 0;
            sparklers.push({ side: 0, bx: 40, by: 232, topx: 4, topy: 62, t: 0 });
            x.later(() => sparklers.push({ side: 1, bx: 424, by: 232, topx: 460, topy: 62, t: 0 }), 160);
          }, o.delay || 0);
        },
        loss(o) {
          if (!x.has('ny-loss')) return;
          x.later(() => {
            mode = 'idle';
            const now = () => performance.now() / 1000;
            const order = [...lights].sort(() => Math.random() - 0.5);
            order.forEach((b, i) => x.later(() => { b.dead = 1; b.deadT = now(); }, i * (1800 / order.length)));
            x.later(clump, 250);
            x.later(() => order.forEach((b, i) => x.later(() => { b.dead = 2; b.deadT = now(); }, i * (900 / order.length))), 2600);
          }, o.delay || 0);
        },
        theme() { applyTheme(); },
      };
    },
  };

  // ===================== Snow globe =====================
  // A water-filled sphere on a turned, lacquered wooden base; the score is on an enamel
  // plaque, the rank stands on a snowdrift inside. The picture inside is refracted like
  // thick glass: firs, a cottage with warm windows and chimney smoke, flat flakes that
  // tumble in the water. Win: the globe is shaken, snow and gold glitter swirl up. Loss: a
  // light shake, frost creeps over the rim, the snow turns heavy and the windows dim.
  const WOOD = {
    walnut: ['#170b04', '#4a2814', '#7d4824', '#9c5f31', '#6d3d1d', '#4a2812', '#2c160a', '#170b04'],
    cherry: ['#1a0605', '#5a1a12', '#94402a', '#b85a3a', '#7e2e1e', '#541a10', '#30100a', '#1a0605'],
    ebony: ['#030304', '#15151a', '#2e2e36', '#4c4c57', '#25252b', '#15151a', '#0a0a0c', '#030304'],
    birch: ['#4a3826', '#a88a66', '#dcc39e', '#f2e2c6', '#d2b48c', '#a88a66', '#7a6248', '#4a3826'],
  };
  const GLOBE_THEMES = {
    night: { sky: ['#0b1a36', '#1d3d6a', '#4a6f98'], glow: '235,240,255', moon: ['#ffffff', '#eef2ff', '#c7d2ee'], hills: ['#7d97b7', '#a9bdd4'], haze: '58,86,122', snow: ['#f4f8fd', '#dde8f4', '#8ea7c4'], wood: 'walnut', win: 1, scarf: ['#c62230', '#f3ede2'] , num: ['255,212,120', '255,246,214', 0.3] },
    dusk: { sky: ['#1f1838', '#7a4672', '#e8996e'], glow: '255,200,150', moon: ['#fff6e0', '#ffd9a0', '#ff9a60'], hills: ['#8a6a8a', '#c49aa6'], haze: '120,80,110', snow: ['#fff4f0', '#f0dce0', '#a890a8'], wood: 'cherry', win: 1, scarf: ['#e2a93e', '#7c2232'] , num: ['255,196,150', '255,240,226', 0.3] },
    ebony: { sky: ['#03050c', '#0b1630', '#1e3356'], glow: '210,220,255', moon: ['#ffffff', '#e6ecff', '#b8c4e6'], hills: ['#3c4c68', '#5a6e90'], haze: '30,44,70', snow: ['#eef3fa', '#cfdbea', '#6f87a8'], wood: 'ebony', win: 1, scarf: ['#1d5a3a', '#e6c264'] , num: ['240,204,118', '255,244,210', 0.32] },
    day: { sky: ['#4f8fd0', '#93c1ea', '#d8e9f7'], glow: '255,255,240', moon: ['#ffffff', '#fffbe8', '#fff0c0'], hills: ['#a9c0da', '#d0deec'], haze: '150,185,220', snow: ['#ffffff', '#eaf2fa', '#a8bed6'], wood: 'birch', win: 0.4, scarf: ['#2b6cd0', '#ffffff'] , num: ['214,150,40', '255,236,180', 0.55] },
  };
  GLOBE_THEMES.skin = GLOBE_THEMES.night;

  DEFS.globe = {
    back: `<div class="gl-shadow"></div><canvas class="gl-bb"></canvas><canvas class="gl-dome"></canvas>`,
    body: `<div class="gl-plate" data-slot></div>`,
    init(x, c) {
      const D = 180, C = 90, RAD = 89;
      c.front.innerHTML = '<canvas class="gl-frost"></canvas><canvas class="gl-bf"></canvas>';
      const dome = c.root.querySelector('.gl-dome');
      const bbC = c.root.querySelector('.gl-bb');
      const bfC = c.front.querySelector('.gl-bf');
      const frC = c.front.querySelector('.gl-frost');
      let T = GLOBE_THEMES.night;
      // device pixels per design pixel of an element
      const density = (el, designW) => {
        const r = el.getBoundingClientRect().width;
        return r ? (r * (window.devicePixelRatio || 1)) / designW : 2;
      };

      // ================= base =================
      const BW = 214, BH = 120, BX = 107;
      const PROF = [[16, 70], [20, 73], [25, 72.5], [29, 73], [36, 76], [46, 82], [58, 89], [68, 95], [72, 99], [76, 101], [80, 100.5], [83, 98], [85, 97.5], [92, 98], [98, 97], [101, 95]];
      const ER = 0.16;
      const radAt = (y) => { for (let i = 1; i < PROF.length; i++) if (PROF[i][0] >= y) { const [y0, r0] = PROF[i - 1]; const [y1, r1] = PROF[i]; return r0 + (r1 - r0) * (y - y0) / (y1 - y0); } return PROF[PROF.length - 1][1]; };
      let baseKey = '';
      function drawBase() {
        const Q = Math.min(4, Math.max(1, density(bfC, BW)));
        const key = `${T.wood}|${Q.toFixed(2)}`;
        if (key === baseKey) return;
        baseKey = key;
        const prep = (cv) => { cv.width = Math.round(BW * Q); cv.height = Math.round(BH * Q); const g = cv.getContext('2d'); g.setTransform(Q, 0, 0, Q, 0, 0); return g; };
        const bb = prep(bbC); const g = prep(bfC);
        const wood = WOOD[T.wood];
        const [y0, r0] = PROF[0];
        const gi = bb.createRadialGradient(BX, y0, 4, BX, y0, r0);
        gi.addColorStop(0, '#0c0603'); gi.addColorStop(0.8, wood[1]); gi.addColorStop(1, wood[3]);
        bb.fillStyle = gi; bb.beginPath(); bb.ellipse(BX, y0, r0, r0 * ER, 0, 0, TAU); bb.fill();
        g.beginPath();
        g.moveTo(BX - PROF[0][1], PROF[0][0]);
        for (const [y, r] of PROF) g.lineTo(BX - r, y);
        const [yl, rl] = PROF[PROF.length - 1];
        g.ellipse(BX, yl, rl, rl * ER, 0, Math.PI, 0, true);
        for (let i = PROF.length - 1; i >= 0; i--) g.lineTo(BX + PROF[i][1], PROF[i][0]);
        g.ellipse(BX, PROF[0][0], PROF[0][1], PROF[0][1] * ER, 0, 0, Math.PI, false);
        g.closePath();
        g.save(); g.clip();
        const wd = g.createLinearGradient(BX - 101, 0, BX + 101, 0);
        [0, 0.14, 0.3, 0.38, 0.5, 0.72, 0.9, 1].forEach((o, i) => wd.addColorStop(o, wood[i]));
        g.fillStyle = wd; g.fillRect(0, 0, BW, BH);
        let sd = 3;
        const rn = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
        for (let y = 18; y < 104; y += 1.2 + rn() * 2) {
          const r = radAt(y);
          g.globalAlpha = 0.08 + rn() * 0.12;
          g.strokeStyle = rn() < 0.5 ? 'rgba(0,0,0,1)' : wood[3]; g.lineWidth = 0.2 + rn() * 0.4;
          g.beginPath(); g.ellipse(BX, y, r, r * ER, 0, 0.05, Math.PI - 0.05); g.stroke();
        }
        g.globalAlpha = 1;
        for (const [y, lit] of [[20, 1], [25, 0], [29, 1], [72, 0], [76, 1], [83, 0], [85, 1], [98, 1]]) {
          const r = radAt(y);
          g.strokeStyle = lit ? 'rgba(255,228,190,.3)' : 'rgba(0,0,0,.6)'; g.lineWidth = lit ? 0.8 : 1.1;
          g.beginPath(); g.ellipse(BX, y, r, r * ER, 0, 0.02, Math.PI - 0.02); g.stroke();
        }
        const sh = g.createLinearGradient(0, 14, 0, 104);
        sh.addColorStop(0, 'rgba(0,0,0,.55)'); sh.addColorStop(0.16, 'rgba(0,0,0,.05)'); sh.addColorStop(0.7, 'rgba(0,0,0,0)'); sh.addColorStop(1, 'rgba(0,0,0,.45)');
        g.fillStyle = sh; g.fillRect(0, 0, BW, BH);
        g.filter = 'blur(1.2px)';
        const lq = g.createLinearGradient(0, 18, 0, 100); lq.addColorStop(0, 'rgba(255,240,220,0)'); lq.addColorStop(0.2, 'rgba(255,240,220,.5)'); lq.addColorStop(1, 'rgba(255,240,220,.1)');
        g.fillStyle = lq;
        g.beginPath(); g.moveTo(BX - 50, 22); g.bezierCurveTo(BX - 56, 44, BX - 66, 64, BX - 72, 98); g.lineTo(BX - 64, 99); g.bezierCurveTo(BX - 58, 66, BX - 48, 44, BX - 44, 23); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,240,220,.15)';
        g.beginPath(); g.moveTo(BX + 46, 24); g.bezierCurveTo(BX + 54, 46, BX + 62, 66, BX + 70, 98); g.lineTo(BX + 78, 98); g.bezierCurveTo(BX + 68, 64, BX + 58, 44, BX + 52, 23); g.closePath(); g.fill();
        g.filter = 'blur(4px)';
        const ca = g.createRadialGradient(BX - 4, 36, 1, BX - 4, 36, 34); ca.addColorStop(0, 'rgba(255,236,190,.45)'); ca.addColorStop(1, 'rgba(255,236,190,0)');
        g.fillStyle = ca; g.beginPath(); g.ellipse(BX - 4, 38, 40, 9, 0, 0, TAU); g.fill();
        g.filter = 'none';
        g.restore();
        g.strokeStyle = 'rgba(255,226,190,.5)'; g.lineWidth = 0.9;
        g.beginPath(); g.ellipse(BX, PROF[0][0], PROF[0][1], PROF[0][1] * ER, 0, 0.08, Math.PI - 0.08); g.stroke();
      }

      // ================= frost (drawn once) =================
      frC.width = frC.height = 360;
      {
        const fgc = frC.getContext('2d');
        fgc.strokeStyle = 'rgba(235,248,255,.85)'; fgc.lineCap = 'round';
        const branch = (bx, by, a, len, w, depth) => {
          if (depth > 4 || len < 3) return;
          const x2 = bx + Math.cos(a) * len; const y2 = by + Math.sin(a) * len;
          fgc.lineWidth = w; fgc.beginPath(); fgc.moveTo(bx, by); fgc.lineTo(x2, y2); fgc.stroke();
          for (const s of [-1, 1]) branch(bx + (x2 - bx) * R(0.3, 0.7), by + (y2 - by) * R(0.3, 0.7), a + s * R(0.6, 1.1), len * R(0.35, 0.55), w * 0.7, depth + 1);
          branch(x2, y2, a + R(-0.3, 0.3), len * 0.6, w * 0.8, depth + 1);
        };
        for (let i = 0; i < 70; i++) { const a = R(0, TAU); branch(180 + Math.cos(a) * 178, 180 + Math.sin(a) * 178, a + Math.PI + R(-0.5, 0.5), R(24, 60), 1.6, 0); }
        const fgr = fgc.createRadialGradient(180, 180, 90, 180, 180, 180);
        fgr.addColorStop(0, 'rgba(220,240,255,0)'); fgr.addColorStop(1, 'rgba(220,240,255,.5)');
        fgc.fillStyle = fgr; fgc.fillRect(0, 0, 360, 360);
      }

      // ================= the scene: sprites =================
      const SQ = 3;
      function fir(h, haze) {
        const w = h * 0.66; const pad = 2;
        const cv = document.createElement('canvas'); cv.width = Math.ceil((w + pad * 2) * SQ); cv.height = Math.ceil((h + pad) * SQ);
        const t = cv.getContext('2d'); t.scale(SQ, SQ); t.translate(pad, pad / 2);
        const cx = w / 2;
        t.fillStyle = '#2a170b'; t.fillRect(cx - h * 0.03, h * 0.84, h * 0.06, h * 0.16);
        for (let i = 0; i < 6; i++) {
          const y0 = h * (i * 0.125); const y1 = Math.min(h * 0.9, h * (0.2 + i * 0.138));
          const half = w * 0.5 * (0.24 + 0.76 * (i + 1) / 6);
          const tips = 3 + i;
          const sil = () => {
            t.beginPath(); t.moveTo(cx, y0);
            t.quadraticCurveTo(cx - half * 0.45, y0 + (y1 - y0) * 0.55, cx - half, y1);
            for (let k = 1; k <= tips; k++) {
              const xa = cx - half + (2 * half) * (k - 0.5) / tips; const xb = cx - half + (2 * half) * k / tips;
              t.quadraticCurveTo(xa, y1 - (y1 - y0) * 0.16, xb, y1);
            }
            t.quadraticCurveTo(cx + half * 0.45, y0 + (y1 - y0) * 0.55, cx, y0);
          };
          sil();
          const lg = t.createLinearGradient(cx - half, 0, cx + half, 0);
          lg.addColorStop(0, '#0a2417'); lg.addColorStop(0.55, '#174a30'); lg.addColorStop(1, '#2a6a45');
          t.fillStyle = lg; t.fill();
          t.save(); sil(); t.clip();
          const vs = t.createLinearGradient(0, y0, 0, y1); vs.addColorStop(0, 'rgba(0,10,5,.55)'); vs.addColorStop(0.5, 'rgba(0,10,5,0)');
          t.fillStyle = vs; t.fillRect(cx - half, y0, half * 2, y1 - y0);
          t.lineCap = 'round';
          for (let k = 0; k < 120 + i * 40; k++) {
            const s = Math.random(); const side = Math.random() < 0.5 ? -1 : 1;
            const nx = cx + side * half * s * R(0.3, 1); const ny = y0 + (y1 - y0) * (0.35 + 0.65 * s) + R(-2, 2);
            const lit = side > 0 ? 0.45 + 0.55 * s : 0.15 * s;
            t.strokeStyle = `rgba(${Math.round(30 + 60 * lit)},${Math.round(80 + 70 * lit)},${Math.round(50 + 40 * lit)},.8)`;
            t.lineWidth = 0.35;
            t.beginPath(); t.moveTo(nx, ny); t.lineTo(nx + side * R(1, 2.6), ny + R(0.6, 1.6)); t.stroke();
          }
          t.restore();
          t.beginPath(); t.moveTo(cx, y0 + 0.4);
          t.quadraticCurveTo(cx - half * 0.42, y0 + (y1 - y0) * 0.5, cx - half * 0.92, y1 - (y1 - y0) * 0.1);
          const lumps = 2 + i;
          for (let k = 1; k <= lumps; k++) {
            const xa = cx - half * 0.92 + 1.84 * half * (k - 0.5) / lumps; const xb = cx - half * 0.92 + 1.84 * half * k / lumps;
            t.quadraticCurveTo(xa, y1 - (y1 - y0) * R(0.32, 0.46), xb, y1 - (y1 - y0) * R(0.12, 0.2));
          }
          t.quadraticCurveTo(cx + half * 0.42, y0 + (y1 - y0) * 0.5, cx, y0 + 0.4);
          const sn = t.createLinearGradient(cx - half, y0, cx + half, y1);
          sn.addColorStop(0, '#9fb7d2'); sn.addColorStop(0.5, '#e7f0fa'); sn.addColorStop(1, '#ffffff');
          t.fillStyle = sn; t.fill();
          t.strokeStyle = 'rgba(255,255,255,.9)'; t.lineWidth = 0.5;
          t.beginPath(); t.moveTo(cx, y0 + 0.6); t.quadraticCurveTo(cx + half * 0.42, y0 + (y1 - y0) * 0.5, cx + half * 0.9, y1 - (y1 - y0) * 0.14); t.stroke();
        }
        if (haze) { t.globalCompositeOperation = 'source-atop'; t.fillStyle = `rgba(${haze},0.55)`; t.fillRect(-pad, -pad, w + pad * 2, h + pad * 2); }
        return { c: cv, w: w + pad * 2, h: h + pad };
      }
      const COT = (() => {
        const W = 60; const H = 52;
        const cv = document.createElement('canvas'); cv.width = W * SQ; cv.height = H * SQ;
        const t = cv.getContext('2d'); t.scale(SQ, SQ);
        const poly = (pp, fill) => { t.beginPath(); pp.forEach(([px, py], i) => (i ? t.lineTo(px, py) : t.moveTo(px, py))); t.closePath(); t.fillStyle = fill; t.fill(); };
        const logs = (a, b, c2, d, n, col) => {
          t.strokeStyle = col; t.lineWidth = 0.45;
          for (let i = 1; i < n; i++) { const k = i / n; t.beginPath(); t.moveTo(a[0] + (d[0] - a[0]) * k, a[1] + (d[1] - a[1]) * k); t.lineTo(b[0] + (c2[0] - b[0]) * k, b[1] + (c2[1] - b[1]) * k); t.stroke(); }
        };
        const sw = [[30, 27], [52, 23], [52, 43], [30, 48]];
        const sg2 = t.createLinearGradient(30, 0, 52, 0); sg2.addColorStop(0, '#6a4127'); sg2.addColorStop(1, '#8a5a38');
        poly(sw, sg2); logs(sw[0], sw[1], sw[2], sw[3], 7, 'rgba(30,14,6,.55)');
        const fw = [[6, 27], [30, 27], [30, 48], [6, 48]];
        const fg = t.createLinearGradient(0, 27, 0, 48); fg.addColorStop(0, '#3e2414'); fg.addColorStop(1, '#4f2f1a');
        poly(fw, fg); logs(fw[0], fw[1], fw[2], fw[3], 7, 'rgba(20,8,3,.6)');
        poly([[6, 27], [18, 14], [30, 27]], '#362012');
        t.strokeStyle = 'rgba(20,8,3,.55)'; t.lineWidth = 0.4; for (let px = 9; px < 29; px += 3) { t.beginPath(); t.moveTo(px, 27); t.lineTo(px, 27 - (12 - Math.abs(px - 18)) * 1.08); t.stroke(); }
        const win = (pp, cross) => {
          const [a, b, c2, d] = pp;
          const wg = t.createLinearGradient(a[0], a[1], c2[0], c2[1]); wg.addColorStop(0, '#fff2c2'); wg.addColorStop(0.5, '#ffc867'); wg.addColorStop(1, '#e08a2a');
          poly(pp, wg);
          t.strokeStyle = '#2a160a'; t.lineWidth = 0.8; t.beginPath(); t.moveTo(...a); t.lineTo(...b); t.lineTo(...c2); t.lineTo(...d); t.closePath(); t.stroke();
          if (cross) { t.lineWidth = 0.55; t.beginPath(); t.moveTo((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); t.lineTo((d[0] + c2[0]) / 2, (d[1] + c2[1]) / 2); t.moveTo((a[0] + d[0]) / 2, (a[1] + d[1]) / 2); t.lineTo((b[0] + c2[0]) / 2, (b[1] + c2[1]) / 2); t.stroke(); }
          t.fillStyle = '#f2f7fd'; t.beginPath(); t.moveTo(d[0] - 0.8, d[1] + 0.2); t.lineTo(c2[0] + 0.8, c2[1] + 0.2); t.lineTo(c2[0] + 0.5, c2[1] + 1.4); t.lineTo(d[0] - 0.5, d[1] + 1.4); t.fill();
        };
        win([[10, 32], [17, 32], [17, 39], [10, 39]], true);
        poly([[21, 35], [27, 35], [27, 48], [21, 48]], '#24130a');
        t.fillStyle = 'rgba(255,190,100,.5)'; t.fillRect(21.6, 35.6, 4.8, 3);
        win([[15.5, 20], [20.5, 20], [20.5, 24.5], [15.5, 24.5]], false);
        win([[34, 31.5], [39, 30.6], [39, 37.6], [34, 38.5]], true);
        win([[44, 29.6], [49, 28.7], [49, 35.7], [44, 36.6]], true);
        poly([[18, 12], [40, 7], [56, 22.5], [32, 28]], '#2a1a12');
        t.beginPath(); t.moveTo(16.5, 11.5); t.lineTo(40, 5.2); t.quadraticCurveTo(50, 13, 58, 22.6); t.quadraticCurveTo(45, 27.5, 31.5, 30.2); t.quadraticCurveTo(24, 20, 16.5, 11.5); t.closePath();
        const rs = t.createLinearGradient(20, 6, 52, 28); rs.addColorStop(0, '#ffffff'); rs.addColorStop(0.6, '#eef4fb'); rs.addColorStop(1, '#bccde0');
        t.fillStyle = rs; t.fill();
        t.strokeStyle = 'rgba(140,165,195,.7)'; t.lineWidth = 0.6; t.beginPath(); t.moveTo(31.5, 30.2); t.quadraticCurveTo(45, 27.5, 58, 22.6); t.stroke();
        t.lineCap = 'round'; t.strokeStyle = '#f4f8fd'; t.lineWidth = 2.6; t.beginPath(); t.moveTo(4.5, 28.2); t.lineTo(18, 12.4); t.lineTo(31, 29.2); t.stroke();
        t.strokeStyle = 'rgba(150,175,205,.8)'; t.lineWidth = 0.6; t.beginPath(); t.moveTo(5, 29.5); t.lineTo(18, 14.2); t.lineTo(30.4, 30.4); t.stroke();
        t.fillStyle = 'rgba(225,242,255,.9)';
        for (let k = 0; k < 9; k++) { const px = 33 + k * 2.8; const py = 30 - k * 0.62; const l = R(1.5, 4); t.beginPath(); t.moveTo(px - 0.6, py); t.lineTo(px, py + l); t.lineTo(px + 0.6, py); t.fill(); }
        poly([[42, 7.5], [46, 6.6], [46, 15], [42, 15.6]], '#5a3424');
        poly([[46, 6.6], [48, 7.2], [48, 15.4], [46, 15]], '#3c2015');
        t.fillStyle = '#f6faff'; t.beginPath(); t.ellipse(45, 6.6, 3.4, 1.3, -0.2, 0, TAU); t.fill();
        return { c: cv, W, H, chim: [45, 5.5] };
      })();
      const ground = (gx) => 132 - 12 * Math.sin((gx / D) * Math.PI) + 2.4 * Math.sin(gx / 17);
      const FARP = [[14, 118, 22], [28, 114, 26], [124, 112, 24], [140, 115, 20], [158, 116, 24], [104, 117, 18]];
      let FAR = [];
      let farHaze = '';
      const NEAR = [[10, 142, 40], [146, 134, 52], [128, 144, 28], [168, 142, 36]].map(([fx, fy, h]) => ({ x: fx, y: fy, s: fir(h, '') }));
      const COTX = 12, COTY = 96, CS = 0.8;
      const sparkle = Array.from({ length: 50 }, () => { const sx = R(8, 172); return { x: sx, y: ground(sx) + R(2, 36), ph: R(0, TAU), sp: R(0.8, 2) }; });

      // ================= refraction buffers =================
      let N = 0; let Q = 1; let M = 0; let QS = 1; let out = null; let scn = null; let sg = null; let outImg = null; let LUT = null; let SHADE = null; let sizeT = 0;
      function setup() {
        const n = Math.max(180, Math.min(420, Math.round(D * density(dome, D))));
        if (n === N) return;
        N = n; Q = N / D;
        // the scene is drawn finer than the glass shows it, so the lens never enlarges pixels
        M = Math.round(N * 1.45); QS = M / D;
        dome.width = dome.height = N;
        out = dome.getContext('2d');
        scn = document.createElement('canvas'); scn.width = scn.height = M;
        sg = scn.getContext('2d', { willReadFrequently: true });
        outImg = out.createImageData(N, N);
        LUT = new Int32Array(N * N).fill(-1);
        SHADE = new Float32Array(N * N);
        for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
          const nx = (px + 0.5) / N * 2 - 1; const ny = (py + 0.5) / N * 2 - 1;
          const r = Math.hypot(nx, ny);
          if (r >= 0.995) continue;
          const k = r > 0 ? (0.8 * r + 0.2 * r ** 4) / r : 0;
          const sx = Math.round(((nx * k) * 0.5 + 0.5) * (M - 1));
          const sy = Math.round(((ny * k + 0.02 * (1 - r)) * 0.5 + 0.5) * (M - 1));
          LUT[py * N + px] = (Math.max(0, Math.min(M - 1, sy)) * M + Math.max(0, Math.min(M - 1, sx))) * 4;
          SHADE[py * N + px] = 1 - 0.5 * Math.max(0, (r - 0.74) / 0.26) ** 1.6;
        }
      }

      // ================= flakes =================
      const flakes = [];
      const mkFlake = (top) => {
        let fx; let fy;
        do { fx = R(6, 174); fy = top ? R(6, 40) : R(6, 128); } while (Math.hypot(fx - C, fy - C) > RAD - 5 || fy > ground(fx) - 2);
        const z = Math.random();
        const big = Math.random() < 0.08;
        return { x: fx, y: fy, vx: 0, vy: R(1, 3), z, r: (0.45 + z * 0.75) * (big ? 1.7 : 1) * R(0.85, 1.15), gold: false, fade: 1, rot: R(0, TAU), spin: R(0, TAU), vs: R(0.6, 1.6) * (Math.random() < 0.5 ? -1 : 1) };
      };
      for (let i = 0; i < 130; i++) flakes.push(mkFlake(false));
      const smoke = [];
      let energy = 0; let heavy = 0; let cold = 0; let smokeT = 0;
      function drawFlake(f, t, i) {
        if (f.gold) {
          const s = 2.2 * f.r; const tw = 0.5 + 0.5 * Math.sin(t * 9 + i);
          sg.globalCompositeOperation = 'lighter'; sg.globalAlpha = tw * f.fade;
          sg.drawImage(starSprite('rgba(255,214,110,1)', 48), f.x - s * 2.2, f.y - s * 2.2, s * 4.4, s * 4.4);
          sg.globalCompositeOperation = 'source-over';
          return;
        }
        if (!x.has('gl-snow') && energy < 0.02) return;
        // a soft, matte round flake
        const turn = 0.82 + 0.18 * Math.cos(f.spin);
        const r = f.r;
        sg.globalAlpha = (0.32 + 0.38 * f.z) * turn * f.fade;
        sg.drawImage(softDot('rgba(236,241,248,1)', 32, 0.7), f.x - r, f.y - r, r * 2, r * 2);
        sg.globalAlpha = 1;
      }

      // ================= the rank number, in gold glitter in the water =================
      // Big enough to read at a glance: a soft gilded digit with hundreds of glitter specks
      // on it that twinkle. A shake throws the specks about and the digit fades until they
      // settle back into it.
      // "Platinum 4" -> Platinum + 4; a leaderboard place ("#123") -> Top 500 / Predator + #123
      const rankParts = (text) => {
        const t = (text || '').trim();
        const top = t.match(/^#(\d+)$/);
        if (top) { const img = x.$('#rankImage'); return { name: img && /predator/i.test(img.src) ? 'Predator' : 'Top 500', num: t }; }
        const m = t.match(/^(.*\S)\s+(\d+|I{1,3}|IV|V)$/);
        return m ? { name: m[1], num: m[2] } : { name: t, num: '' };
      };
      const NB = { x: C - 60, y: 19, w: 120, h: 56 }; const NRS = 5;
      let numKey = ''; let numBase = null; let numGlow = null; let specks = []; let numT = 0;
      function buildNum() {
        const el = x.$('#rankValue');
        const num = el ? rankParts(el.textContent).num : '';
        const font = el ? getComputedStyle(el).fontFamily : 'sans-serif';
        const key = `${num}|${font}|${T.num.join()}`;
        if (key === numKey) return;
        numKey = key; specks = []; numBase = null; numGlow = null;
        if (!num) return;
        const mk = () => { const cv = document.createElement('canvas'); cv.width = NB.w * NRS; cv.height = NB.h * NRS; const g = cv.getContext('2d'); g.scale(NRS, NRS); return [cv, g]; };
        const [mc, mg] = mk();
        // a leaderboard place keeps its "#" small, so the digits carry the size
        const hash = num[0] === '#' ? '#' : ''; const digits = hash ? num.slice(1) : num;
        let fs = 64; const MAXW = 92;
        const widths = () => { mg.font = `800 ${fs * 0.55}px ${font}`; const hw = hash ? mg.measureText(hash).width + fs * 0.04 : 0; mg.font = `800 ${fs}px ${font}`; return [hw, mg.measureText(digits).width]; };
        let [hw, dw] = widths();
        if (hw + dw > MAXW) { fs *= MAXW / (hw + dw); [hw, dw] = widths(); }
        const left = NB.w / 2 - (hw + dw) / 2; const mid = NB.h / 2 + fs * 0.04;
        mg.textBaseline = 'middle'; mg.fillStyle = '#000'; mg.textAlign = 'left';
        if (hash) { mg.font = `800 ${fs * 0.55}px ${font}`; mg.fillText(hash, left, mid - fs * 0.12); }
        mg.font = `800 ${fs}px ${font}`; mg.fillText(digits, left + hw, mid);
        const data = mg.getImageData(0, 0, mc.width, mc.height).data;
        for (let gy = 0.6; gy < NB.h; gy += 1.05) for (let gx = 0.6; gx < NB.w; gx += 1.05) {
          const jx = gx + R(-0.35, 0.35); const jy = gy + R(-0.35, 0.35);
          const ix = Math.round(jx * NRS); const iy = Math.round(jy * NRS);
          if (ix < 0 || iy < 0 || ix >= mc.width || iy >= mc.height || data[(iy * mc.width + ix) * 4 + 3] < 140) continue;
          specks.push({ hx: NB.x + jx, hy: NB.y + jy, ox: 0, oy: 0, vx: 0, vy: 0, ph: R(0, TAU), sp: R(1.2, 3.5), r: R(0.4, 0.75), hot: Math.random() < 0.12 });
        }
        const [col, hi, glowA] = T.num;
        // the gilded digit: shadow in the water, a gold body lit from above, a fine bright rim
        const [bc, bg] = mk();
        bg.save(); bg.filter = `blur(${(1.4 * NRS).toFixed(1)}px)`; bg.globalAlpha = 0.45 + glowA * 0.4; bg.drawImage(mc, 0.8, 1.6, NB.w, NB.h); bg.restore();
        bg.globalCompositeOperation = 'source-over';
        const [gc, gg] = mk();
        const lg = gg.createLinearGradient(0, NB.h * 0.15, 0, NB.h * 0.85);
        lg.addColorStop(0, `rgba(${hi},1)`); lg.addColorStop(0.45, `rgba(${col},1)`); lg.addColorStop(1, `rgba(${col.split(',').map((v) => Math.round(v * 0.55)).join(',')},1)`);
        gg.fillStyle = lg; gg.fillRect(0, 0, NB.w, NB.h);
        gg.globalCompositeOperation = 'destination-in'; gg.drawImage(mc, 0, 0, NB.w, NB.h);
        bg.drawImage(gc, 0, 0, NB.w, NB.h);
        numBase = bc;
        const [wc, wg] = mk();
        wg.filter = `blur(${(3 * NRS).toFixed(1)}px)`; wg.drawImage(mc, 0, 0, NB.w, NB.h);
        wg.filter = 'none'; wg.globalCompositeOperation = 'source-in'; wg.fillStyle = `rgba(${col},1)`; wg.fillRect(0, 0, NB.w, NB.h);
        numGlow = wc;
      }
      function drawNum(dt, t) {
        if (!numBase) return;
        let spread = 0;
        for (const p of specks) {
          const ax = -14 * p.ox - 3.2 * p.vx; const ay = -14 * p.oy - 3.2 * p.vy;
          p.vx += ax * dt; p.vy += ay * dt; p.ox += p.vx * dt; p.oy += p.vy * dt;
          spread += Math.abs(p.ox) + Math.abs(p.oy);
        }
        const show = Math.max(0, 1 - (specks.length ? spread / specks.length : 0) / 5);
        const [col, hi, glowA] = T.num;
        sg.globalAlpha = show; sg.drawImage(numBase, NB.x, NB.y, NB.w, NB.h);
        sg.globalCompositeOperation = 'lighter';
        sg.globalAlpha = glowA * show * (0.85 + 0.15 * Math.sin(t * 1.3)); sg.drawImage(numGlow, NB.x, NB.y, NB.w, NB.h);
        sg.globalCompositeOperation = 'source-over';
        const dot = softDot(`rgba(${hi},1)`, 32, 0.5); const star = starSprite(`rgba(${hi},1)`, 32);
        for (const p of specks) {
          const tw = Math.max(0, Math.sin(t * p.sp + p.ph));
          const px = p.hx + p.ox; const py = p.hy + p.oy;
          sg.globalAlpha = 0.35 + 0.6 * tw * tw; sg.drawImage(dot, px - p.r, py - p.r, p.r * 2, p.r * 2);
          if (p.hot && tw > 0.92) { sg.globalCompositeOperation = 'lighter'; sg.globalAlpha = (tw - 0.92) * 12; sg.drawImage(star, px - 3, py - 3, 6, 6); sg.globalCompositeOperation = 'source-over'; }
        }
        sg.globalAlpha = 1;
      }

      function applyTheme() {
        T = GLOBE_THEMES[c.theme] || GLOBE_THEMES.night;
        if (farHaze !== T.haze) { farHaze = T.haze; FAR = FARP.map(([fx, fy, h]) => ({ x: fx, y: fy, s: fir(h, T.haze) })); }
        baseKey = ''; scarfKey = ''; numKey = ''; sizeT = 0;
      }
      // ================= the knitted scarf round the neck of the stand =================
      // A knitted band wound round the top of the wooden base, just under the glass, tied in
      // a knot at the front left with two fringed tails hanging down. Every strip of it is
      // V stitches laid out on its own surface (the band follows the curve of the neck, so
      // its stitches narrow towards the sides). The rank's name is knitted into the front of
      // the band: the same stitches in the contrast yarn, cut to the letters' shapes.
      const scarf = x.canvas(c.front, 'gl-scarf');
      let scarfKey = ''; let scarfT = 0;
      { const fit = scarf.fit; scarf.fit = () => { fit(); scarfKey = ''; }; } // a refit clears it
      const NX = 125; const NY = 164.5; const NR = 73.5; const NH = 26; const NE = 0.16;
      const KNOT = -1.18; // where the knot sits on the band (angle from the front)
      // band space: s along the band from its front middle, v across it from its top
      const bandP = (s, v) => {
        const th = s / NR;
        // a soft knitted band, not a cut one: it rounds off where it turns away at the sides
        const r = Math.max(0, (Math.abs(th) - 1.25) / (Math.PI / 2 - 1.25));
        const vv = NH / 2 + (v - NH / 2) * (1 - 0.16 * r * r);
        return [NX + NR * Math.sin(th) * (1 - 0.01 * r), NY + vv + NR * NE * Math.cos(th)];
      };
      function drawScarf() {
        const el = x.$('#rankValue');
        if (!el || !scarf.w) return;
        const text = (el.textContent || '').trim();
        const font = getComputedStyle(el).fontFamily;
        const cols = c.theme === 'skin' ? [hexOf(skinColors().w), '#ffffff'] : T.scarf;
        const key = [text, font, scarf.c.width, scarf.c.height, cols.join()].join('|');
        if (key === scarfKey) return;
        scarfKey = key;
        const g = scarf.g;
        const base = g.getTransform();
        g.clearRect(0, 0, scarf.w, scarf.h);
        let sd = 9;
        const rn = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
        const shadeCache = new Map();
        const shade = (col, kk) => {
          const q = Math.round(kk * 40) / 40;
          const kq = `${col}${q}`;
          if (!shadeCache.has(kq)) shadeCache.set(kq, q > 0 ? mixHex(col, '#fff8ee', Math.min(1, q)) : mixHex(col, '#0a0404', Math.min(1, -q)));
          return shadeCache.get(kq);
        };
        const layer = () => {
          const cv = document.createElement('canvas'); cv.width = scarf.c.width; cv.height = scarf.c.height;
          const lg = cv.getContext('2d'); lg.setTransform(base); return [cv, lg];
        };
        const blit = (src, alpha = 1, filter = 'none', dx = 0, dy = 0) => {
          g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = alpha; g.filter = filter;
          g.drawImage(src, dx * base.a, dy * base.d); g.restore();
        };
        const outline = (gg, P, len, wid) => {
          gg.beginPath();
          for (let a = 0; a <= len + 0.01; a += 1) { const [px, py] = P(Math.min(a, len), 0); if (a) gg.lineTo(px, py); else gg.moveTo(px, py); }
          for (let a = len; a >= -0.01; a -= 1) { const [px, py] = P(Math.max(a, 0), wid); gg.lineTo(px, py); }
          gg.closePath();
        };
        // One knitted strip. P(a, b): a along it, b across it. The Vs point down a when
        // vAlong, else down b. colAt(a, b) gives the yarn, light(a, b) its shading.
        const CW = 1.9; const RH = 1.7;
        const knit = (gg, P, len, wid, colAt, light, vAlong) => {
          outline(gg, P, len, wid); gg.fillStyle = shade(colAt(len / 2, wid / 2), -0.62); gg.fill();
          gg.save(); outline(gg, P, len, wid); gg.clip();
          const [ua, ub] = vAlong ? [wid, len] : [len, wid];
          for (let u = -CW / 2; u < ua + CW; u += CW) {
            for (let w = -RH / 2; w < ub + RH; w += RH) {
              const a = vAlong ? w : u; const b = vAlong ? u : w;
              const col = colAt(a, b);
              if (!col) continue;
              const [px, py] = P(a, b);
              const [qa, qb] = P(a + 0.5, b); const [ra, rb] = P(a, b + 0.5);
              const A = [(qa - px) * 2, (qb - py) * 2]; const B = [(ra - px) * 2, (rb - py) * 2];
              const [U, W] = vAlong ? [B, A] : [A, B];
              const k = light(a, b) + (rn() - 0.5) * 0.1;
              gg.save(); gg.transform(U[0], U[1], W[0], W[1], px, py);
              for (const sg of [-1, 1]) {
                gg.save(); gg.translate(sg * 0.47, 0); gg.rotate(sg * 0.42);
                gg.fillStyle = shade(col, k - 0.08); gg.beginPath(); gg.ellipse(0, 0, 0.56, 1.02, 0, 0, TAU); gg.fill();
                gg.fillStyle = shade(col, k + 0.2); gg.beginPath(); gg.ellipse(-0.08 * sg, -0.3, 0.28, 0.5, 0, 0, TAU); gg.fill();
                gg.restore();
              }
              gg.restore();
            }
          }
          gg.restore();
        };
        // a strip's soft shadow on what is under it
        const shadow = (P, len, wid, blur, alpha, dx, dy) => {
          const [cv, lg] = layer(); outline(lg, P, len, wid); lg.fillStyle = '#000'; lg.fill();
          blit(cv, alpha, `blur(${(blur * base.a).toFixed(1)}px)`, dx, dy);
        };
        const edge = (b, wid) => (2 * b) / wid - 1;

        // ---- the band ----
        const sMin = -NR * Math.PI / 2; const sLen = NR * Math.PI;
        const PB = (a, b) => bandP(a + sMin, b);
        shadow(PB, sLen, NH, 2.2, 0.55, 0, 2);
        const rows = Math.round(NH / RH);
        // Fair Isle borders: a stripe and a row of dots at each edge; snowflakes are set in
        // stitch by stitch beside the name (flakes: columns where each one starts)
        const FLAKE = ['...X...', 'X..X..X', '.X.X.X.', '..XXX..', '.X.X.X.', 'X..X..X', '...X...'];
        let flakes = [];
        const colOf = (a) => Math.round((a + CW / 2) / CW); const rowOf = (b) => Math.round((b + RH / 2) / RH);
        const bandCol = (a, b) => {
          const i = colOf(a); const j = rowOf(b);
          if (j === 1 || j === rows - 1) return cols[1];
          if ((j === 2 || j === rows - 2) && i % 3 === 1) return cols[1];
          const fr = j - Math.floor(rows / 2) + 3;
          if (fr >= 0 && fr < 7) for (const f of flakes) if (i >= f && i < f + 7 && FLAKE[fr][i - f] === 'X') return cols[1];
          return cols[0];
        };
        const bandLight = (a, b) => { const th = (a + sMin) / NR; return 0.16 * Math.cos(th + 0.5) - 0.05 - 0.42 * (1 - Math.cos(th)) ** 1.3 - 0.2 * edge(b, NH) ** 4 + (b < 3 ? -0.15 : 0); };
        // ---- the name, knitted in: the rank's number sits on a little knitted badge ----
        const RES = 8;
        const rp = rankParts(text);
        const name = rp.num ? rp.name : text; const num = '';
        const fnt = (px) => `800 ${px}px ${font}`;
        const mc = document.createElement('canvas').getContext('2d');
        let fs = 19;
        const measure = () => {
          mc.font = fnt(fs); const nw = name ? mc.measureText(name).width + name.length * fs * 0.04 + 1 : 0;
          mc.font = fnt(fs * 1.05); const dw = num ? Math.max(fs * 1.12, mc.measureText(num).width + fs * 0.5) : 0;
          return { nw, dw, gap: name && num ? fs * 0.5 : 0 };
        };
        let M = measure(); let tw = M.nw + M.gap + M.dw;
        // room on the front, clear of the knot; with snowflakes when they fit
        const SL = -70; const SR = 76; const FW = 7 * CW;
        const withFlakes = tw + 2 * (FW + 7) <= SR - SL;
        const room = withFlakes ? SR - SL - 2 * (FW + 7) : SR - SL;
        if (tw > room) { fs *= room / tw; M = measure(); tw = M.nw + M.gap + M.dw; }
        const s0 = (SL + SR) / 2 - tw / 2; const a0 = s0 - sMin;
        flakes = withFlakes ? [colOf(a0 - 6 - FW), colOf(a0 + tw + 6)] : [];
        knit(g, PB, sLen, NH, bandCol, bandLight, false);
        if (text) {
          const tcv = document.createElement('canvas'); tcv.width = Math.ceil((tw + 4) * RES); tcv.height = Math.ceil(NH * RES);
          const tg = tcv.getContext('2d'); tg.scale(RES, RES);
          tg.textBaseline = 'middle'; tg.fillStyle = '#000';
          const cy = (rows / 2) * RH - RH / 2 + 0.5;
          if ('letterSpacing' in tg) tg.letterSpacing = `${(fs * 0.04).toFixed(2)}px`;
          if (name) { tg.font = fnt(fs); tg.textAlign = 'left'; tg.fillText(name, 2, cy + 0.3); }
          if (num) {
            const bx = 2 + M.nw + M.gap + M.dw / 2; const br = Math.min(NH * 0.36, M.dw / 2 + 0.6);
            tg.beginPath(); tg.roundRect(bx - M.dw / 2, cy - br, M.dw, br * 2, br); tg.fill();
            tg.globalCompositeOperation = 'destination-out';
            tg.font = fnt(fs * 1.05); tg.textAlign = 'center'; tg.fillText(num, bx, cy + 0.5);
            tg.globalCompositeOperation = 'source-over';
          }
          const [mcv, mg] = layer();
          for (let i = 0; i < tw + 4; i += 0.5) {
            const [x0, y0] = bandP(s0 - 2 + i, 0); const [x1] = bandP(s0 - 2 + i + 0.5, 0);
            mg.drawImage(tcv, i * RES, 0, 0.5 * RES, NH * RES, x0, y0, Math.max(0.05, x1 - x0) + 0.04, NH);
          }
          const [lcv, lg] = layer();
          knit(lg, PB, sLen, NH, (a, b) => (a > a0 - 5 && a < a0 + tw + 5 ? cols[1] : null), (a, b) => bandLight(a, b) + 0.06, false);
          lg.setTransform(1, 0, 0, 1, 0, 0); lg.globalCompositeOperation = 'destination-in'; lg.drawImage(mcv, 0, 0);
          // the letters sink a little into the knit
          blit(mcv, 0.5, `blur(${(0.55 * base.a).toFixed(1)}px)`, 0.15, 0.4);
          blit(lcv);
        }

        // ---- the knot and its tails ----
        const [kx, ky] = bandP(KNOT * NR, NH * 0.5);
        const tail = (x0, y0, x1, y1, cx, cy, w0, w1) => {
          let len = 0;
          const C = (t) => [(1 - t) ** 2 * x0 + 2 * (1 - t) * t * cx + t * t * x1, (1 - t) ** 2 * y0 + 2 * (1 - t) * t * cy + t * t * y1];
          len = (() => { let l = 0; let p0 = C(0); for (let i = 1; i <= 40; i++) { const p1 = C(i / 40); l += Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); p0 = p1; } return l; })();
          const W = Math.max(w0, w1);
          const P = (a, b) => {
            const t = Math.max(0, Math.min(1, a / len)); const [px, py] = C(t); const [qx, qy] = C(Math.min(1, t + 0.01)); const [ox, oy] = C(Math.max(0, t - 0.01));
            let tx = qx - ox; let ty = qy - oy; const l = Math.hypot(tx, ty) || 1; tx /= l; ty /= l;
            const wd = w0 + (w1 - w0) * Math.min(1, t * 2.2);
            const off = (b / W - 0.5) * wd;
            const extra = a > len ? a - len : a < 0 ? a : 0;
            return [px - ty * off + tx * extra, py + tx * off + ty * extra];
          };
          return { P, len, W, C };
        };
        const stripesAt = (a, len) => { const d = len - a; return (d > 4 && d < 7.4) || (d > 10.8 && d < 14.2) ? cols[1] : cols[0]; };
        const tailLight = (len, W) => (a, b) => 0.02 - 0.3 * edge(b, W) ** 2 - (a < 6 ? 0.25 * (1 - a / 6) : 0) + 0.06 * Math.sin(a * 0.35);
        const fringe = (T, col) => {
          g.lineCap = 'round';
          const n = Math.round(T.W / 1.15);
          for (let i = 0; i < n; i++) {
            const b = (i + 0.5) * (T.W / n);
            const [px, py] = T.P(T.len - 0.3, b); const [ux, uy] = T.P(T.len + 1, b);
            const dx = ux - px; const dy = uy - py; const l = Math.hypot(dx, dy) || 1;
            const L = 6.5 + rn() * 2.6; const sw = (rn() - 0.5) * 1.6 + (b / T.W - 0.5) * 1.2;
            const ex = px + (dx / l) * L + sw; const ey = py + (dy / l) * L;
            const mx = px + (dx / l) * L * 0.5 + sw * 0.2 + 0.4; const my = py + (dy / l) * L * 0.5;
            g.strokeStyle = 'rgba(20,8,4,.45)'; g.lineWidth = 1.25;
            g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(mx, my, ex, ey); g.stroke();
            g.strokeStyle = shade(col, -0.05 - rn() * 0.15); g.lineWidth = 0.85;
            g.beginPath(); g.moveTo(px, py); g.quadraticCurveTo(mx, my, ex, ey); g.stroke();
            // the twist of the yarn
            g.strokeStyle = shade(col, 0.3); g.lineWidth = 0.22;
            for (let k2 = 1; k2 < 5; k2++) {
              const t = k2 / 5; const tx = (1 - t) ** 2 * px + 2 * (1 - t) * t * mx + t * t * ex; const ty = (1 - t) ** 2 * py + 2 * (1 - t) * t * my + t * t * ey;
              g.beginPath(); g.moveTo(tx - 0.3, ty - 0.25); g.lineTo(tx + 0.3, ty + 0.25); g.stroke();
            }
          }
        };
        const T1 = tail(kx - 1, ky + 3, kx - 22, ky + 55, kx - 7, ky + 26, 8.5, 12);
        const T2 = tail(kx + 3, ky + 3, kx - 8, ky + 46, kx + 4, ky + 22, 8, 11);
        for (const T of [T2, T1]) {
          shadow(T.P, T.len, T.W, 1.8, 0.5, 1.4, 1.6);
          knit(g, T.P, T.len, T.W, (a) => stripesAt(a, T.len), tailLight(T.len, T.W), true);
          fringe(T, cols[0]);
        }
        // the knot: a short wrapped bulge, deeper in its folds
        const KL = 16; const KW = 15;
        const PK = (a, b) => { const bul = 0.78 + 0.32 * Math.sin(Math.PI * Math.max(0, Math.min(1, a / KL))); return [kx + (b - KW / 2) * bul, ky - KL / 2 + a]; };
        shadow(PK, KL, KW, 1.5, 0.6, 0.8, 1.2);
        knit(g, PK, KL, KW, () => cols[0], (a, b) => 0.08 - 0.45 * edge(b, KW) ** 2 - 0.18 * edge(a, KL) ** 2 + (b < KW / 2 ? 0.05 : -0.05), true);
        g.strokeStyle = 'rgba(25,8,6,.45)'; g.lineWidth = 0.7; g.lineCap = 'round';
        for (const [a, b0, b1] of [[1.3, 2.2, KW - 2.2], [KL - 1.2, 1.8, KW - 1.8]]) { const [p0x, p0y] = PK(a, b0); const [p1x, p1y] = PK(a, b1); g.beginPath(); g.moveTo(p0x, p0y); g.quadraticCurveTo((p0x + p1x) / 2, p0y + 1.2, p1x, p1y); g.stroke(); }
      }

      applyTheme();

      x.tick((dt, t) => {
        sizeT -= dt;
        scarfT -= dt;
        if (scarfT <= 0) { scarfT = 0.25; drawScarf(); }
        numT -= dt;
        if (numT <= 0) { numT = 0.25; buildNum(); }
        if (sizeT <= 0 || !N) { sizeT = 1; setup(); drawBase(); }
        energy = Math.max(0, energy - dt * 0.5);
        heavy = Math.max(0, heavy - dt * 0.33);
        cold += ((c.front.classList.contains('gl-cold') ? 1 : 0) - cold) * Math.min(1, dt * 1.5);
        for (let i = flakes.length - 1; i >= 0; i--) {
          const f = flakes[i];
          // after a shake the water stays turbulent for a while, with no swirl round the glass
          if (energy > 0) { f.vx += R(-70, 70) * energy * dt * 4; f.vy += R(-70, 70) * energy * dt * 4 - 12 * energy * dt; }
          // slow fall through water that still turns gently
          const term = 2.5 + f.z * 3 + heavy * 20;
          f.vy += (term - f.vy) * dt * 1.1;
          const cur = 1.1 * Math.sin(t * 0.5 + f.rot * 3);
          f.vx += (cur - f.vx) * dt * 0.8;
          f.x += f.vx * dt; f.y += f.vy * dt;
          f.spin += f.vs * dt * (1 + energy * 3); f.rot += f.vs * 0.2 * dt;
          const d = Math.hypot(f.x - C, f.y - C);
          if (d > RAD - 3) { const k = (RAD - 3) / d; f.x = C + (f.x - C) * k; f.y = C + (f.y - C) * k; f.vx *= 0.1; f.vy = Math.abs(f.vy) * 0.1; }
          if (f.y > ground(f.x) - 1) {
            f.fade -= dt * 0.6; f.y = ground(f.x) - 1; f.vx = 0; f.vy = 0; f.vs *= 0.9;
            if (f.fade <= 0) { if (f.gold) { flakes.splice(i, 1); continue; } flakes[i] = mkFlake(true); }
          }
        }
        const house = x.has('gl-house');
        smokeT += dt;
        if (house && x.has('gl-smoke') && smokeT > 0.22) { smokeT = 0; smoke.push({ x: COTX + COT.chim[0] * CS + R(-0.5, 0.5), y: COTY + COT.chim[1] * CS, vx: R(1.5, 3), vy: R(-7, -5), r: 1.6, life: 0, max: R(3.5, 4.5) }); }
        for (let i = smoke.length - 1; i >= 0; i--) { const p = smoke[i]; p.life += dt; if (p.life > p.max) { smoke.splice(i, 1); continue; } p.x += (p.vx + Math.sin(t + i) * 1.2) * dt; p.y += p.vy * dt; p.r += dt * 2.2; }
        const glow = (1 - cold * 0.55) * T.win;

        // ---- scene ----
        sg.setTransform(QS, 0, 0, QS, 0, 0);
        sg.globalAlpha = 1; sg.globalCompositeOperation = 'source-over';
        const bg = sg.createLinearGradient(0, 0, 0, 130);
        bg.addColorStop(0, T.sky[0]); bg.addColorStop(0.55, T.sky[1]); bg.addColorStop(1, T.sky[2]);
        sg.fillStyle = bg; sg.fillRect(0, 0, D, D);
        const mg = sg.createRadialGradient(134, 36, 2, 134, 36, 52);
        mg.addColorStop(0, `rgba(${T.glow},.55)`); mg.addColorStop(0.25, `rgba(${T.glow},.18)`); mg.addColorStop(1, `rgba(${T.glow},0)`);
        sg.fillStyle = mg; sg.fillRect(70, 0, 110, 100);
        const moon = sg.createRadialGradient(132, 34, 0.5, 134, 36, 7);
        moon.addColorStop(0, T.moon[0]); moon.addColorStop(0.8, T.moon[1]); moon.addColorStop(1, T.moon[2]);
        sg.fillStyle = moon; sg.beginPath(); sg.arc(134, 36, 6.5, 0, TAU); sg.fill();
        const hg = sg.createLinearGradient(0, 100, 0, 130); hg.addColorStop(0, T.hills[0]); hg.addColorStop(1, T.hills[1]);
        sg.fillStyle = hg; sg.beginPath(); sg.moveTo(0, 116); sg.bezierCurveTo(34, 100, 66, 104, 96, 112); sg.bezierCurveTo(124, 102, 154, 100, 180, 112); sg.lineTo(180, 140); sg.lineTo(0, 140); sg.fill();
        for (const f of FAR) sg.drawImage(f.s.c, f.x - f.s.w / 2, f.y - f.s.h, f.s.w, f.s.h);
        const sn = sg.createLinearGradient(0, 112, 0, D);
        sn.addColorStop(0, T.snow[0]); sn.addColorStop(0.3, T.snow[1]); sn.addColorStop(1, T.snow[2]);
        sg.fillStyle = sn; sg.beginPath(); sg.moveTo(0, ground(0)); for (let gx = 0; gx <= D; gx += 3) sg.lineTo(gx, ground(gx)); sg.lineTo(D, D); sg.lineTo(0, D); sg.fill();
        sg.strokeStyle = 'rgba(255,255,255,.95)'; sg.lineWidth = 0.7; sg.beginPath(); for (let gx = 0; gx <= D; gx += 3) sg[gx ? 'lineTo' : 'moveTo'](gx, ground(gx) + 0.5); sg.stroke();
        sg.fillStyle = 'rgba(70,100,140,.18)'; sg.beginPath(); sg.ellipse(70, 150, 40, 6, 0, 0, TAU); sg.fill();
        if (house) {
          sg.fillStyle = 'rgba(30,50,80,.35)'; sg.beginPath(); sg.ellipse(COTX + 26, COTY + 38.5, 24, 3, 0, 0, TAU); sg.fill();
          sg.drawImage(COT.c, COTX, COTY, COT.W * CS, COT.H * CS);
          sg.globalCompositeOperation = 'lighter';
          const flick = (0.9 + 0.06 * Math.sin(t * 3.1) + 0.04 * Math.sin(t * 7.7)) * glow;
          sg.globalAlpha = 0.5 * flick; sg.drawImage(softDot('rgba(255,170,70,1)', 64, 0), COTX + 2, COTY + 34, 22, 11);
          sg.globalAlpha = 0.45 * flick; sg.drawImage(softDot('rgba(255,170,70,1)', 64, 0), COTX + 24, COTY + 32, 21, 10);
          sg.globalAlpha = 0.3 * flick; sg.drawImage(softDot('rgba(255,200,120,1)', 64, 0), COTX + 3, COTY + 19, 40, 21);
          sg.globalCompositeOperation = 'source-over';
          for (const p of smoke) { const k = p.life / p.max; sg.globalAlpha = 0.3 * Math.sin(Math.PI * Math.min(1, k * 1.3)) * (1 - k); sg.drawImage(softDot('rgba(200,212,230,1)', 64, 0.1), p.x - p.r, p.y - p.r, p.r * 2, p.r * 2); }
          sg.globalAlpha = 1;
        }
        for (let i = 0; i < flakes.length; i++) if (flakes[i].z < 0.45) drawFlake(flakes[i], t, i);
        sg.globalAlpha = 1;
        // the rank (the widget's own) stands here; this is its shadow on the drift
        sg.fillStyle = 'rgba(60,90,130,.32)'; sg.beginPath(); sg.ellipse(C, 125, 30, 4.6, 0, 0, TAU); sg.fill();
        for (const f of NEAR) { sg.fillStyle = 'rgba(40,70,110,.3)'; sg.beginPath(); sg.ellipse(f.x + 3, f.y - 1, f.s.w * 0.45, 2.6, 0, 0, TAU); sg.fill(); sg.drawImage(f.s.c, f.x - f.s.w / 2, f.y - f.s.h, f.s.w, f.s.h); }
        for (const p of sparkle) { const a = Math.max(0, Math.sin(t * p.sp + p.ph)) ** 10; if (a > 0.05) { sg.globalAlpha = a; sg.drawImage(starSprite('rgba(255,255,255,1)', 32), p.x - 2.5, p.y - 2.5, 5, 5); } }
        sg.globalAlpha = 1;
        drawNum(dt, t);
        for (let i = 0; i < flakes.length; i++) if (flakes[i].z >= 0.45) drawFlake(flakes[i], t, i);
        sg.globalAlpha = 1;
        if (cold > 0.01) { sg.fillStyle = `rgba(150,190,230,${0.22 * cold})`; sg.fillRect(0, 0, D, D); }

        // ---- refraction ----
        const src = sg.getImageData(0, 0, M, M).data;
        const dst = outImg.data;
        for (let i = 0, p = 0; i < LUT.length; i++, p += 4) {
          const s = LUT[i];
          if (s < 0) { dst[p + 3] = 0; continue; }
          const k = SHADE[i];
          dst[p] = src[s] * k; dst[p + 1] = src[s + 1] * k; dst[p + 2] = src[s + 2] * k + (1 - k) * 34; dst[p + 3] = 255;
        }
        out.putImageData(outImg, 0, 0);

        // ---- glass ----
        out.save(); out.setTransform(Q, 0, 0, Q, 0, 0);
        out.save(); out.beginPath(); out.arc(C, C, RAD, 0, TAU); out.clip();
        const fz = out.createRadialGradient(C, C, RAD * 0.72, C, C, RAD);
        fz.addColorStop(0, 'rgba(200,225,255,0)'); fz.addColorStop(1, 'rgba(200,225,255,.2)');
        out.fillStyle = fz; out.fillRect(0, 0, D, D);
        const bub = out.createLinearGradient(0, 2, 0, 12);
        bub.addColorStop(0, 'rgba(210,232,255,.3)'); bub.addColorStop(1, 'rgba(210,232,255,.04)');
        out.fillStyle = bub; out.beginPath(); out.ellipse(C, 2, 42, 9, 0, 0, TAU); out.fill();
        out.strokeStyle = 'rgba(255,255,255,.5)'; out.lineWidth = 0.6; out.beginPath(); out.ellipse(C, 2, 42, 9, 0, 0.15, Math.PI - 0.15); out.stroke();
        out.filter = 'blur(1.6px)';
        out.fillStyle = 'rgba(255,255,255,.22)';
        out.beginPath(); out.moveTo(26, 58); out.bezierCurveTo(32, 34, 50, 19, 74, 13); out.lineTo(80, 30); out.bezierCurveTo(60, 34, 46, 46, 42, 64); out.closePath(); out.fill();
        out.filter = 'none';
        out.strokeStyle = 'rgba(30,50,80,.25)'; out.lineWidth = 1.3; out.beginPath(); out.moveTo(33, 60); out.bezierCurveTo(38, 42, 52, 28, 76, 22); out.stroke();
        out.strokeStyle = 'rgba(255,255,255,.55)'; out.lineWidth = 1.1; out.lineCap = 'round';
        out.beginPath(); out.moveTo(27, 56); out.bezierCurveTo(33, 33, 51, 19, 73, 14); out.stroke();
        out.fillStyle = 'rgba(255,255,255,.95)'; out.beginPath(); out.ellipse(52, 24, 3, 1.5, -0.6, 0, TAU); out.fill();
        out.fillStyle = 'rgba(255,255,255,.6)'; out.beginPath(); out.ellipse(148, 120, 1.6, 4.5, 0.5, 0, TAU); out.fill();
        const wb = out.createLinearGradient(0, 150, 0, D); wb.addColorStop(0, 'rgba(255,170,90,0)'); wb.addColorStop(1, 'rgba(255,170,90,.18)');
        out.fillStyle = wb; out.fillRect(0, 140, D, 40);
        out.restore();
        out.lineWidth = 1.3;
        out.strokeStyle = 'rgba(230,245,255,.55)'; out.beginPath(); out.arc(C, C, RAD - 0.8, Math.PI * 0.95, Math.PI * 1.6); out.stroke();
        out.strokeStyle = 'rgba(170,220,255,.45)'; out.lineWidth = 2; out.beginPath(); out.arc(C, C, RAD - 2.4, Math.PI * 0.05, Math.PI * 0.42); out.stroke();
        out.strokeStyle = 'rgba(10,25,45,.55)'; out.lineWidth = 0.9; out.beginPath(); out.arc(C, C, RAD - 0.3, 0, TAU); out.stroke();
        out.restore();
      });

      function kick(power) {
        energy = power;
        for (const p of specks) { p.vx += R(-1, 1) * 60 * power; p.vy += R(-1.2, 0.4) * 60 * power; }
        for (const f of flakes) { if (f.y > ground(f.x) - 3) { f.y -= 4; f.fade = 1; } f.vx += R(-70, 70) * power; f.vy -= R(30, 120) * power; }
      }
      return {
        win(o) {
          if (!x.has('gl-win')) return;
          x.later(() => {
            x.flag(x.w, 'gl-shake', 1000);
            for (let i = 0; i < 46; i++) { const f = mkFlake(false); f.gold = true; f.z = R(0.2, 1); f.r = R(0.9, 1.6); f.y = ground(f.x) - 3; flakes.push(f); }
            x.later(() => kick(1), 130);
          }, o.delay || 0);
        },
        loss(o) {
          if (!x.has('gl-loss')) return;
          x.later(() => {
            x.flag(x.w, 'gl-shakeS', 700);
            x.later(() => kick(0.35), 100);
            heavy = 1;
            x.flag(c.front, 'gl-cold', 3200);
          }, o.delay || 0);
        },
        theme() { applyTheme(); },
      };
    },
  };

  // ===================== Northern lights =====================
  // A night sky over mountains, a fir forest and a lake. The aurora is curtains of
  // vertical rays that fold and ripple; the lake reflects the sky. Win: the aurora flares
  // and speeds up, a bright fringe runs along its lower edge, a shooting star crosses the
  // sky. Loss: it dims and turns blood red, then slowly comes back.
  const AU_THEMES = {
    green: { main: [[220, 255, 235], [70, 255, 150], [30, 220, 140], [40, 170, 200], [120, 80, 255]], win: [[255, 150, 220], [255, 60, 160], [120, 255, 170], [30, 220, 140], [160, 90, 255]], sky: ['#020615', '#061433', '#0c2a45'], hz: '40,255,160', mote: '170,255,215', rim: '90,255,180' },
    violet: { main: [[245, 225, 255], [200, 110, 255], [140, 70, 255], [255, 90, 190], [90, 60, 220]], win: [[255, 255, 255], [255, 150, 230], [210, 130, 255], [140, 70, 255], [80, 60, 230]], sky: ['#04020e', '#110a2c', '#231445'], hz: '180,90,255', mote: '225,190,255', rim: '200,140,255' },
    ice: { main: [[240, 252, 255], [130, 232, 255], [60, 160, 255], [90, 110, 255], [140, 90, 255]], win: [[255, 255, 255], [170, 255, 240], [110, 220, 255], [60, 150, 255], [120, 100, 255]], sky: ['#01050e', '#031229', '#0a2845'], hz: '90,200,255', mote: '190,235,255', rim: '140,220,255' },
    rose: { main: [[255, 225, 236], [255, 100, 160], [210, 80, 255], [130, 80, 255], [80, 60, 200]], win: [[255, 250, 220], [255, 200, 110], [255, 110, 170], [200, 80, 255], [110, 70, 230]], sky: ['#07030c', '#1c0a24', '#36143a'], hz: '255,100,170', mote: '255,200,225', rim: '255,150,200' },
  };
  const AU_LOSS = [[255, 50, 70], [200, 10, 45], [130, 10, 70], [80, 10, 110]];
  function auPalette(theme, s) {
    if (theme !== 'skin' || !s) return AU_THEMES[theme] || AU_THEMES.green;
    const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    return {
      main: [mix(s.w, [255, 255, 255], 0.75), s.w, mix(s.w, s.r, 0.4), mix(s.w, s.r, 0.7), s.r],
      win: [[255, 255, 255], mix(s.r, [255, 255, 255], 0.3), s.w, mix(s.w, s.r, 0.5), s.r],
      sky: ['#020615', '#061433', '#0c2a45'], hz: s.w.join(','), mote: mix(s.w, [255, 255, 255], 0.5).join(','), rim: s.w.join(','),
    };
  }

  DEFS.aurora = {
    back: '',
    body: `<div class="au-card"><div class="au-sheen"></div><div class="au-row" data-slot></div></div>`,
    init(x, c) {
      const card = c.body;
      const cv = x.canvas(card, 'au-sky');
      card.insertBefore(cv.c, card.firstChild);
      const g = cv.g;
      const W = 368; const H = 132;
      const strip = (stops) => {
        const sc = document.createElement('canvas'); sc.width = 2; sc.height = 96;
        const t = sc.getContext('2d'); const gr = t.createLinearGradient(0, 96, 0, 0);
        for (const [o, col] of stops) gr.addColorStop(o, col);
        t.fillStyle = gr; t.fillRect(0, 0, 2, 96);
        return sc;
      };
      const rgbA = (v, a) => `rgba(${v.join(',')},${a})`;
      const curtain = (cl) => strip([[0, rgbA(cl[0], 0)], [0.03, rgbA(cl[0], 1)], [0.12, rgbA(cl[1], 1)], [0.4, rgbA(cl[2], 0.75)], [0.7, rgbA(cl[3], 0.35)], [0.88, rgbA(cl[4], 0.18)], [1, rgbA(cl[4], 0)]]);
      const fringe = (cl) => strip([[0, rgbA(cl[0], 0)], [0.02, rgbA(cl[0], 1)], [0.08, rgbA(cl[1], 0.9)], [0.16, rgbA(cl[2], 1)], [0.45, rgbA(cl[3], 0.75)], [0.75, rgbA(cl[3], 0.35)], [1, rgbA(cl[4], 0)]]);
      const RED = strip([[0, rgbA(AU_LOSS[0], 0)], [0.04, rgbA(AU_LOSS[0], 0.9)], [0.2, rgbA(AU_LOSS[1], 0.8)], [0.55, rgbA(AU_LOSS[2], 0.45)], [1, rgbA(AU_LOSS[3], 0)]]);
      let P = AU_THEMES.green; let MAIN = null; let WIN = null; let palKey = '';
      function applyTheme() {
        const p = auPalette(c.theme, c.theme === 'skin' ? skinColors() : null);
        const key = JSON.stringify(p);
        if (key === palKey) return;
        palKey = key; P = p; MAIN = curtain(p.main); WIN = fringe(p.win); landKey = '';
      }

      const CUR = [
        { y: 52, tilt: 0.07, a1: 15, f1: 0.019, s1: 0.22, a2: 5, f2: 0.061, s2: 0.37, h: 58, k: 1, ph: 0, tt: 0 },
        { y: 36, tilt: -0.05, a1: 11, f1: 0.015, s1: -0.18, a2: 6, f2: 0.047, s2: 0.29, h: 40, k: 0.75, ph: 2.1, tt: 0 },
        { y: 72, tilt: 0.03, a1: 8, f1: 0.024, s1: 0.15, a2: 4, f2: 0.077, s2: -0.33, h: 36, k: 0.55, ph: 4.2, tt: 0 },
      ];
      const OW = 184; const OH = 66; const OS = OW / W;
      const off = document.createElement('canvas'); off.width = OW; off.height = OH;
      const og = off.getContext('2d');
      const stars = Array.from({ length: 70 }, () => ({ x: R(0, W), y: R(0, 94), s: Math.random() ** 3 * 1.6 + 0.4, ph: R(0, TAU), sp: R(0.6, 2.4), big: Math.random() < 0.08 }));

      // land: mountains and forest, rebuilt when the lake or land switch or the theme changes
      let land = null; let landKey = ''; let HOR = 100;
      function buildLand() {
        const lake = x.has('au-lake'); const hills = x.has('au-land');
        const key = `${lake}|${hills}|${palKey}`;
        if (key === landKey) return;
        landKey = key;
        HOR = lake ? 100 : 126;
        const LQ = 3;
        land = document.createElement('canvas'); land.width = W * LQ; land.height = H * LQ;
        const t = land.getContext('2d'); t.scale(LQ, LQ);
        let sd = 11;
        const rn = () => { sd = (sd * 16807) % 2147483647; return (sd - 1) / 2147483646; };
        if (hills) {
          t.fillStyle = '#0e1d33';
          t.beginPath(); t.moveTo(0, HOR);
          for (let lx = 0; lx <= W; lx += 4) t.lineTo(lx, HOR - 20 - 10 * Math.sin(lx / 47 + 1) - 7 * Math.sin(lx / 19) - 4 * Math.abs(Math.sin(lx / 9)));
          t.lineTo(W, HOR); t.fill();
          const ridge = (lx) => HOR - 12 - 12 * Math.max(0, Math.sin(lx / 38 + 2.2)) ** 1.4 - 3 * Math.sin(lx / 15 + 0.5);
          t.fillStyle = '#060d1c';
          t.beginPath(); t.moveTo(0, HOR); for (let lx = 0; lx <= W; lx += 3) t.lineTo(lx, ridge(lx)); t.lineTo(W, HOR); t.fill();
          t.strokeStyle = `rgba(${P.rim},.22)`; t.lineWidth = 0.6; t.beginPath(); for (let lx = 0; lx <= W; lx += 3) t[lx ? 'lineTo' : 'moveTo'](lx, ridge(lx)); t.stroke();
          t.fillStyle = '#02060f';
          t.beginPath(); t.moveTo(0, HOR + 0.5);
          let lx = 0;
          while (lx < W) {
            const h = (5 + rn() * 8) * (0.6 + 0.4 * Math.abs(Math.sin(lx / 40))); const w = h * (0.36 + rn() * 0.12);
            t.lineTo(lx, HOR - 1); t.lineTo(lx + w * 0.5, HOR - 1 - h); t.lineTo(lx + w, HOR - 1);
            lx += w * (0.55 + rn() * 0.35);
          }
          t.lineTo(W, HOR + 0.5); t.closePath(); t.fill();
        }
        t.fillStyle = '#02060f';
        t.fillRect(0, HOR - 1.2, W, lake ? 2 : H - HOR + 2);
      }

      const motes = Array.from({ length: 10 }, () => ({ x: R(0, W), y: R(6, 80), vx: R(4, 9), ph: R(0, TAU) }));
      const shooters = [];
      let boost = 0; let pink = 0; let lossT = 99;
      applyTheme();

      x.tick((dt, t) => {
        buildLand();
        boost = Math.max(0, boost - dt * 0.45);
        pink = Math.max(0, pink - dt * 0.4);
        lossT += dt;
        const red = lossT < 1.2 ? lossT / 1.2 : lossT < 2.6 ? 1 : Math.max(0, 1 - (lossT - 2.6) / 1.8);
        const speed = 1 + boost * 2.2;
        const bright = (1 + boost * 0.9) * (1 - red * 0.45);
        const starsOn = x.has('au-stars');

        og.clearRect(0, 0, OW, OH);
        og.globalCompositeOperation = 'lighter';
        for (const cu of CUR) {
          cu.tt += dt * speed;
          const tt = cu.tt;
          for (let ox = 0; ox < OW; ox++) {
            const X = ox / OS;
            const fold = Math.sin(X * cu.f1 + tt * cu.s1 + cu.ph) * cu.a1 + Math.sin(X * cu.f2 + tt * cu.s2) * cu.a2;
            const slope = Math.abs(Math.cos(X * cu.f1 + tt * cu.s1 + cu.ph) * cu.a1 * cu.f1 + Math.cos(X * cu.f2 + tt * cu.s2) * cu.a2 * cu.f2);
            const rays = 0.5 + 0.28 * Math.sin(X * 0.31 + tt * 1.9 + cu.ph) + 0.16 * Math.sin(X * 0.83 - tt * 2.7) + 0.1 * Math.sin(X * 1.9 + tt * 0.9);
            const env = Math.max(0, Math.sin(X * 0.013 + tt * 0.06 + cu.ph * 1.7) * 0.7 + Math.sin(X * 0.031 - tt * 0.04 + cu.ph) * 0.45 + 0.15) ** 1.3;
            const I = Math.max(0, Math.min(1, rays)) ** 2.2 * env * (0.7 + slope * 4) * cu.k * bright * 1.25;
            if (I < 0.02) continue;
            const yb = (cu.y + fold + (X - W / 2) * cu.tilt) * OS; const hh = cu.h * OS * (0.55 + 0.35 * rays + 0.4 * env);
            og.globalAlpha = Math.min(1, I * (1 - red));
            og.drawImage(MAIN, 0, 0, 2, 96, ox, yb - hh, 1, hh);
            if (pink > 0.02 && cu.k === 1) { og.globalAlpha = Math.min(1, I * pink * (1 - red)); og.drawImage(WIN, 0, 0, 2, 96, ox, yb - hh, 1, hh); }
            if (red > 0.02) { og.globalAlpha = Math.min(1, I * red * 0.6); og.drawImage(RED, 0, 0, 2, 96, ox, yb - hh * 1.2, 1, hh * 1.2); }
          }
        }
        og.globalAlpha = 1; og.globalCompositeOperation = 'source-over';

        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
        g.clearRect(0, 0, cv.w, cv.h);
        const sky = g.createLinearGradient(0, 0, 0, HOR);
        sky.addColorStop(0, P.sky[0]); sky.addColorStop(0.6, P.sky[1]); sky.addColorStop(1, P.sky[2]);
        g.fillStyle = sky; g.fillRect(0, 0, W, HOR);
        if (starsOn) {
          for (const s of stars) {
            if (s.y > HOR - 4) continue;
            g.globalAlpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph)) * (1 - boost * 0.3);
            if (s.big) g.drawImage(starSprite('rgba(225,240,255,1)', 48), s.x - 5, s.y - 5, 10, 10);
            else g.drawImage(softDot('rgba(235,244,255,1)', 16, 0.45), s.x - s.s, s.y - s.s, s.s * 2, s.s * 2);
          }
        }
        g.globalCompositeOperation = 'lighter';
        // canvas filters work in device pixels: keep the look at any size
        const dpd = cv.c.width / Math.max(1, cv.w); const blurPx = (v) => `blur(${(v * dpd * 0.5).toFixed(1)}px)`;
        g.filter = blurPx(9); g.globalAlpha = 0.75; g.drawImage(off, 0, 0, W, OH / OS);
        g.filter = blurPx(1.2); g.globalAlpha = 1; g.drawImage(off, 0, 0, W, OH / OS);
        g.filter = 'none';
        const hz = g.createLinearGradient(0, HOR - 38, 0, HOR);
        hz.addColorStop(0, `rgba(${P.hz},0)`); hz.addColorStop(1, red > 0.3 ? `rgba(255,60,90,${0.18 * bright})` : `rgba(${P.hz},${0.12 * bright})`);
        g.globalAlpha = 1; g.fillStyle = hz; g.fillRect(0, HOR - 38, W, 38);
        if (starsOn) {
          for (const m of motes) {
            m.x += m.vx * dt * speed; if (m.x > W + 6) { m.x = -6; m.y = R(6, 80); }
            g.globalAlpha = (0.3 + 0.3 * Math.sin(t * 1.7 + m.ph)) * (1 + boost);
            g.drawImage(softDot(`rgba(${P.mote},1)`, 32, 0.25), m.x - 3, m.y - 3 + Math.sin(t + m.ph) * 2, 6, 6);
          }
        }
        for (let i = shooters.length - 1; i >= 0; i--) {
          const s = shooters[i]; s.t += dt / 0.9; if (s.t > 1) { shooters.splice(i, 1); continue; }
          const e = s.t ** 1.3; const sx = s.x0 + (s.x1 - s.x0) * e; const sy = s.y0 + (s.y1 - s.y0) * e;
          const tx = sx - (s.x1 - s.x0) * 0.22; const ty = sy - (s.y1 - s.y0) * 0.22;
          const a = Math.sin(s.t * Math.PI);
          const gr = g.createLinearGradient(tx, ty, sx, sy);
          gr.addColorStop(0, `rgba(${P.mote},0)`); gr.addColorStop(1, `rgba(255,255,255,${a})`);
          g.globalAlpha = 1; g.strokeStyle = gr; g.lineWidth = 1.8; g.lineCap = 'round';
          g.beginPath(); g.moveTo(tx, ty); g.lineTo(sx, sy); g.stroke();
          g.globalAlpha = a; g.drawImage(starSprite('rgba(255,255,255,1)', 48), sx - 8, sy - 8, 16, 16);
        }
        g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;

        if (x.has('au-lake')) {
          g.save();
          g.beginPath(); g.rect(0, HOR, W, H - HOR); g.clip();
          g.fillStyle = '#04102a'; g.fillRect(0, HOR, W, H - HOR);
          const sc = cv.c.height / cv.h;
          for (let ly = HOR; ly < H; ly += 2) {
            const kk = (ly - HOR) / (H - HOR);
            const srcY = HOR - (ly - HOR) * 2.4;
            const dx = Math.sin(ly * 0.9 + t * 2.2) * (0.6 + kk * 2.4);
            g.globalAlpha = 0.75 * (1 - kk * 0.55);
            g.drawImage(cv.c, 0, srcY * sc, cv.c.width, 2 * sc, dx, ly, W, 2);
          }
          g.globalAlpha = 1;
          const ls = g.createLinearGradient(0, HOR, 0, H);
          ls.addColorStop(0, 'rgba(3,8,23,.15)'); ls.addColorStop(1, 'rgba(3,8,23,.6)');
          g.fillStyle = ls; g.fillRect(0, HOR, W, H - HOR);
          g.restore();
        }
        g.drawImage(land, 0, 0, W, H);
      });

      return {
        win(o) {
          if (!x.has('au-win')) return;
          x.later(() => {
            x.flag(card, 'au-win', 2200);
            boost = 1; pink = 1; lossT = 99;
            if (x.has('au-stars')) shooters.push({ x0: R(-20, 60), y0: R(4, 14), x1: R(300, 380), y1: R(44, 66), t: 0 });
          }, o.delay || 0);
        },
        loss(o) {
          if (!x.has('au-loss')) return;
          x.later(() => { lossT = 0; boost = 0; pink = 0; }, o.delay || 0);
        },
        theme() { applyTheme(); },
      };
    },
  };

  window.WidgetScenes = { LAYOUTS, THEMES, FX, set, react, state };
})();
