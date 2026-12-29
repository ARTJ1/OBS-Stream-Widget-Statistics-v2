// Progress page: graphs over the match history (/api/history) and the results picture.
// Loaded after admin.js; uses its t(), lastSnap and the socket messages it passes on.
(() => {
  const $ = (id) => document.getElementById(id);
  const panel = document.querySelector('.tab-panel[data-panel="progress"]');
  const side = $('pgSide');
  const widgetSide = document.querySelector('.studio-preview:not(#pgSide)');
  const P = (key, vars) => t(`prog.${key}`, vars);
  const en = () => window.AdminI18n.getLang() === 'en';

  const HOUR = 36e5;
  const STREAM_GAP = 4 * HOUR; // a longer break between matches starts a new stream
  const ROLES = ['tank', 'damage', 'support', 'open'];

  // ---------- Ranks ----------
  const tier = (name, color, img) => ({ name, color, img });
  const OW = (n) => `/overlay/assets/uploads/${n}.png`;
  const AP = (n) => `/overlay/assets/apex/${n}.webp`;
  const LADDERS = {
    overwatch: {
      per: 5, places: 500, div: (d) => String(d),
      tiers: [['Bronze', '#b9764a'], ['Silver', '#aab4bf'], ['Gold', '#e2b13c'], ['Platinum', '#8fb6c4'], ['Emerald', '#2fbf86'],
        ['Diamond', '#6aa7ff'], ['Master', '#b7dccb'], ['Grandmaster', '#a58bff'], ['Champion', '#e06bd6'], ['Top_500', '#ffcf5a']]
        .map(([n, c]) => tier(n, c, OW(n))),
    },
    apex: {
      per: 4, places: 750, div: (d) => ({ 4: 'IV', 3: 'III', 2: 'II', 1: 'I' })[d],
      tiers: [['Rookie', '#9aa3ad'], ['Bronze', '#b9764a'], ['Silver', '#aab4bf'], ['Gold', '#e2b13c'], ['Platinum', '#5fc4c9'],
        ['Diamond', '#6aa7ff'], ['Master', '#a58bff'], ['Predator', '#ff5a4d']]
        .map(([n, c]) => tier(n, c, AP(n))),
    },
  };
  let game = 'overwatch';
  const lad = () => LADDERS[game] || LADDERS.overwatch;
  const topAt = () => (lad().tiers.length - 1) * lad().per; // first place of Top 500 / Predator
  const step = (r) => Math.min(r, topAt()); // graph height: all top places are one step
  const tierOf = (r) => Math.floor(step(r) / lad().per);
  const tierStart = (k) => k * lad().per;
  const tierEnd = (k) => Math.min(tierStart(k) + lad().per, topAt() + 1);
  const tierName = (k) => P(`tier.${lad().tiers[k].name}`);
  const divOf = (r) => lad().div(lad().per - (r % lad().per));
  const rankName = (r) => {
    if (r < topAt()) return `${tierName(tierOf(r))} ${divOf(r)}`;
    const name = tierName(tierOf(r));
    return r > topAt() ? `${name} #${lad().places - (r - topAt())}` : name;
  };
  const rankImg = (r) => lad().tiers[tierOf(r)].img;
  const tierColor = (k) => `color-mix(in oklab, ${lad().tiers[k].color} var(--tk), black)`;

  // ---------- History ----------
  let all = []; // matches of the current game, with their stream number
  let streams = 0;
  let loaded = false;
  let stale = true;
  let period = 's';
  let queue = 'comp';
  let role = 'all';
  let only = null; // id of the stream opened from the list
  let listLen = 8;
  const openRows = new Set();

  function takeHistory(data) {
    if (data.game !== game) { only = null; role = 'all'; }
    game = data.game;
    let s = -1;
    let prev = 0;
    let id = 0;
    let count = 0;
    all = data.matches.map((m) => {
      if (s < 0 || m.t - prev > STREAM_GAP) { s += 1; id = m.t; count = 0; }
      prev = m.t;
      const comp = m.q === 'comp';
      if (comp) count += 1;
      return { t: m.t, s, sid: id, n: count, quick: !comp, role: m.r || '', win: m.w, before: m.b, rank: m.a };
    });
    streams = s + 1;
    if (only !== null && !all.some((m) => m.sid === only)) only = null;
  }

  async function load() {
    stale = false;
    const res = await fetch('/api/history');
    if (!res.ok) throw new Error(await res.text());
    takeHistory(await res.json());
    if (!loaded) queue = lastSnap?.state?.queue === 'qp' ? 'qp' : 'comp';
    loaded = true;
  }

  // ---------- Picking matches ----------
  const isOne = () => period === 's' || only !== null;
  const ofQueue = (list) => list.filter((m) => m.quick === (queue === 'qp'));
  function base() {
    const from = period === 'w' ? Date.now() - 7 * 24 * HOUR : period === 'm' ? Date.now() - 30 * 24 * HOUR : 0;
    return ofQueue(all).filter((m) => (only !== null ? m.sid === only : period === 's' ? m.s === streams - 1 : m.t >= from));
  }
  const byRole = (list) => list.filter((m) => role === 'all' || queue === 'qp' || m.role === role);
  const current = () => byRole(base());
  const wl = (a) => { const w = a.filter((m) => m.win).length; return [w, a.length - w]; };
  const pct = (a) => (a.length ? Math.round((wl(a)[0] / a.length) * 100) : 0);
  const ranked = (a, r) => a.filter((m) => m.role === r && m.rank >= 0);
  function span(a, r) {
    const x = ranked(a, r);
    return x.length ? { from: x[0].before, to: x.at(-1).rank, n: x.length } : null;
  }
  // Roles that have a rank. A match whose role is not known ('') counts only when no role is.
  function lanesOf(a) {
    const known = ROLES.filter((r) => ranked(a, r).length);
    return known.length ? known : ranked(a, '').length ? [''] : [];
  }
  const roleName = (r) => (r ? P(`role.${r}`) : P('rank'));
  function lastRank(r) {
    const x = ranked(all, r).filter((m) => only === null || m.sid <= only);
    return x.length ? x.at(-1).rank : -1;
  }
  const walk = (a) => { let v = 0; return [0, ...a.map((m) => (v += m.win ? 1 : -1))]; };
  function bestRun(a) {
    let best = [0, 0];
    let c = 0;
    a.forEach((m, i) => { c = m.win ? c + 1 : 0; if (c > best[1] - best[0]) best = [i + 1 - c, i + 1]; });
    return best;
  }
  const streak = (a) => { const [p, q] = bestRun(a); return q - p; };

  // ---------- Words ----------
  const day = (x, o = { day: 'numeric', month: 'short' }) => new Date(x).toLocaleDateString(en() ? 'en-GB' : 'ru-RU', o);
  // Date format for a range of matches: over many months the year matters more than the day.
  const rangeFormat = (a) => (a.length && a.at(-1).t - a[0].t > 300 * 24 * HOUR ? { month: 'short', year: 'numeric' } : undefined);
  // [one, few, many] in Russian, [one, many] in English
  function plural(n, key) {
    const forms = P(key).split('|');
    n = Math.abs(n);
    if (en()) return forms[n === 1 ? 0 : 1];
    const d = n % 10;
    const h = n % 100;
    return forms[d === 1 && h !== 11 ? 0 : d > 1 && d < 5 && (h < 10 || h > 20) ? 1 : 2];
  }
  const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
  // How far a rank moved: divisions, or places inside Top 500 / Predator.
  function moved(s) {
    const inTop = s.from > topAt() && s.to > topAt();
    const n = inTop ? s.to - s.from : step(s.to) - step(s.from);
    return { n, text: n ? `${signed(n)} ${plural(n, inTop ? 'places' : 'divisions')}` : P('same') };
  }
  const movedClass = (n) => (n > 0 ? 'up' : n < 0 ? 'dn' : '');

  // ---------- Tooltip ----------
  const tip = $('pgTip');
  function showTip(e, text) {
    tip.textContent = text;
    tip.hidden = false;
    tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, e.clientX + 14))}px`;
    tip.style.top = `${Math.max(8, e.clientY - tip.offsetHeight - 12)}px`;
  }
  const hideTip = () => { tip.hidden = true; };

  function who(r, s, rank) {
    const m = s ? moved(s) : null;
    return `<div class="who"><img src="${rankImg(rank)}" alt=""><span>${roleName(r)}</span><strong>${rankName(rank)}</strong>`
      + `<span class="${m ? movedClass(m.n) : ''}">${m ? m.text : P('noPlay')}</span></div>`;
  }

  // ---------- Rank path: one strip per role, in the colour of the tier ----------
  function drawLanes(a) {
    const list = lanesOf(a);
    const on = !isOne() && queue === 'comp' && list.length > 0;
    $('pgLanes').hidden = !on;
    if (!on) return;
    const top = list.map((r) => [r, span(a, r)]).sort((p, q) => Math.abs(moved(q[1]).n) - Math.abs(moved(p[1]).n))[0];
    $('pgLaneSay').textContent = P('laneSay', { role: roleName(top[0]), moved: moved(top[1]).text, rank: rankName(top[1].to) });
    const tall = list.length === 1;
    $('pgLaneList').innerHTML = list.map((r) => {
      const s = span(a, r);
      return `<div class="lane${tall ? ' tall' : ''}">${who(r, s, s.to)}<div class="plot"></div></div>`;
    }).join('');
    const seen = a.filter((m) => list.includes(m.role) && m.rank >= 0);
    $('pgLaneList').querySelectorAll('.plot').forEach((el, i) => drawLane(el, seen, list[i], i, tall, i === list.length - 1));
  }

  function drawLane(el, a, r, index, tall, last) {
    const W = el.clientWidth;
    if (!W) return;
    const mine = a.filter((m) => m.role === r);
    const first = step(mine[0].before);
    const vals = mine.flatMap((m) => [step(m.before), step(m.rank)]);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const peak = hi;
    while (hi - lo < 2) {
      if (lo > 0) lo -= 1;
      if (hi - lo < 2 && hi < topAt()) hi += 1;
    }
    const pl = W < 420 ? 92 : 104;
    const pr = 14;
    const pt = tall ? 54 : 38;
    const pb = last ? 24 : 8;
    const H = (tall ? 310 : 124) + pb;
    const n = a.length;
    const bot = H - pb;
    const x = (i) => pl + ((W - pl - pr) * i) / n;
    const y = (v) => pt + (bot - pt - 6) * (1 - (v - lo) / (hi - lo));
    const unit = y(0) - y(1);
    const id = `pg${index}`;
    const tiers = [];
    for (let k = tierOf(lo); k <= tierOf(hi); k++) {
      tiers.push({ k, top: tierEnd(k) > hi ? pt - 20 : y(tierEnd(k)) + unit / 2, bottom: tierStart(k) <= lo ? bot : y(tierStart(k)) + unit / 2 });
    }
    let g = tiers.map((b) => `<rect x="${pl}" width="${W - pl - pr}" y="${b.top}" height="${b.bottom - b.top}" fill="${lad().tiers[b.k].color}" opacity="${b.k % 2 ? 0.1 : 0.055}"/>`).join('');
    // Tier names on the axis, plain division numbers between them where there is room.
    let namedY = Infinity;
    for (let v = lo; v <= hi; v++) {
      const start = v === tierStart(tierOf(v));
      const next = tierEnd(tierOf(v));
      const named = start || (v === lo && (next > hi || y(v) - y(next) > 13));
      g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)" opacity="${unit < 4 && !start ? 0 : 0.6}"/>`;
      if (named && namedY - y(v) > 12) {
        namedY = y(v);
        g += `<text class="hd" x="${pl - 9}" y="${y(v) + 4}" text-anchor="end" style="fill:${tierColor(tierOf(v))}">${rankName(v)}</text>`;
      } else if (!named && unit >= 11) {
        g += `<text class="tick" x="${pl - 9}" y="${y(v) + 4}" text-anchor="end">${divOf(v)}</text>`;
      }
    }
    // Streams: a dotted line at each start, dates under the last strip.
    let stream = -1;
    let labelX = -99;
    const format = rangeFormat(a);
    const starts = new Set(a.map((m) => m.s)).size;
    a.forEach((m, i) => {
      if (m.s === stream) return;
      stream = m.s;
      if (i && starts < 40) g += `<line x1="${x(i)}" x2="${x(i)}" y1="${pt - 20}" y2="${bot}" stroke="var(--line)" stroke-dasharray="2 4"/>`;
      if (last && x(i) - labelX > (format ? 84 : 58) && x(i) < W - pr - (format ? 60 : 34)) {
        labelX = x(i);
        g += `<text class="tick" x="${x(i)}" y="${H - 5}">${day(m.t, format)}</text>`;
      }
    });
    // A stepped line with round corners. A rank changed between matches moves at the next one.
    const turns = [];
    let cur = first;
    const turn = (X, to) => { if (to !== cur) { turns.push([X, cur, to]); cur = to; } };
    a.forEach((m, i) => { if (m.role === r) { turn(x(i), step(m.before)); turn(x(i + 1), step(m.rank)); } });
    let d = `M${x(0)} ${y(first)}`;
    let px = x(0);
    turns.forEach(([X, from, to], i) => {
      const nx = turns[i + 1]?.[0] ?? x(n);
      const R = Math.max(0, Math.min(7, (X - px) / 2, (nx - X) / 2, unit / 2));
      const s = to > from ? -1 : 1;
      d += `H${X - R}Q${X} ${y(from)} ${X} ${y(from) + s * R}V${y(to) - s * R}Q${X} ${y(to)} ${X + R} ${y(to)}`;
      px = X;
    });
    d += `H${x(n)}`;
    const at = (v) => Math.max(0, Math.min(1, (bot - v) / (bot - pt)));
    const stops = tiers.map((b) => `<stop offset="${at(b.bottom)}" style="stop-color:${tierColor(b.k)}"/><stop offset="${at(b.top)}" style="stop-color:${tierColor(b.k)}"/>`).join('');
    const defs = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${bot}" y2="${pt}">${stops}</linearGradient>`
      + `<linearGradient id="${id}f" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity=".03"/></linearGradient>`
      + `<mask id="${id}m"><rect width="${W}" height="${H}" fill="url(#${id}f)"/></mask></defs>`;
    g += `<path class="fade" d="${d}V${bot}H${x(0)}Z" fill="url(#${id})" mask="url(#${id}m)"/>`
      + `<g class="wipe" fill="none" stroke="url(#${id})" stroke-linejoin="round" stroke-linecap="round"><path d="${d}" stroke-width="10" opacity=".16"/><path d="${d}" stroke-width="3.5"/></g>`;
    // The emblem stands where a new tier was first reached.
    let best = tierOf(first);
    turns.forEach(([X, , to]) => {
      const k = tierOf(to);
      if (k <= best) return;
      best = k;
      const z = tall ? 46 : 32;
      g += `<image class="fade" href="${lad().tiers[k].img}" x="${Math.min(X - z / 2, W - pr - z)}" y="${Math.max(0, y(to) - z - 4)}" width="${z}" height="${z}"/>`;
    });
    g += `<circle cx="${x(n)}" cy="${y(cur)}" r="6" style="fill:${tierColor(tierOf(cur))}" stroke="var(--panel)" stroke-width="2.5"/>`;
    if (tall && peak > cur) {
      const X = turns.find((q) => q[2] === peak)?.[0] ?? x(0);
      const right = X > W * 0.7;
      g += `<text class="hd halo" x="${right ? X - 30 : X + 30}" y="${y(peak) - 10}" text-anchor="${right ? 'end' : 'start'}">${P('peak')}: ${rankName(peak)}</text>`;
    }
    el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${roleName(r)}: ${rankName(mine[0].before)} → ${rankName(mine.at(-1).rank)}">${defs}${g}`
      + `<g class="cur" visibility="hidden"><line y1="${pt - 20}" y2="${bot}" stroke="var(--text)" opacity=".5"/><circle r="5" fill="var(--text)"/></g></svg>`;
    const svg = el.firstChild;
    const mark = svg.querySelector('.cur');
    svg.onpointermove = (e) => {
      const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left - pl) / (W - pl - pr)) * n) - 1));
      let j = i;
      while (j >= 0 && a[j].role !== r) j -= 1;
      const v = j >= 0 ? a[j].rank : mine[0].before;
      mark.setAttribute('visibility', 'visible');
      mark.setAttribute('transform', `translate(${x(i + 1)} 0)`);
      mark.lastChild.setAttribute('cy', y(step(v)));
      showTip(e, `${rankName(v)}\n${day(a[i].t)}`);
    };
    svg.onpointerleave = () => { hideTip(); mark.setAttribute('visibility', 'hidden'); };
  }

  // ---------- Wins minus losses: every win a step up, every loss a step down ----------
  function drawBalance(a) {
    const on = isOne() || queue === 'qp' || !lanesOf(a).length;
    $('pgBal').hidden = !on;
    if (!on) return;
    $('pgBalKick').textContent = P(isOne() ? 'how' : 'balance');
    const el = $('pgBalPlot');
    const now = $('pgNow');
    if (!a.length) {
      $('pgBalSay').textContent = P('noPlay');
      el.innerHTML = '';
      now.hidden = true;
      return;
    }
    const p = walk(a);
    const end = p.at(-1);
    const n = a.length;
    $('pgBalSay').textContent = end ? P(end > 0 ? 'moreWins' : 'moreLosses', { n: Math.abs(end), wins: plural(end, 'winWord'), losses: plural(end, 'lossWord') }) : P('even');
    const W = el.clientWidth;
    if (!W) return;
    const lo = Math.min(...p, -1);
    const hi = Math.max(...p, 1);
    const pl = 34;
    const pr = 52;
    const dense = (W - pl - pr) / n < 17;
    const pt = 58;
    const H = 290;
    const bot = H - 26;
    const x = (i) => pl + ((W - pl - pr) * i) / n;
    const y = (v) => pt + (bot - pt) * (1 - (v - lo) / (hi - lo));
    const zero = y(0);
    const cut = (zero - y(hi)) / (y(lo) - y(hi));
    const stop = (o, c, op) => `<stop offset="${o}" style="stop-color:var(--${c})" stop-opacity="${op}"/>`;
    let g = `<defs><linearGradient id="pgBg" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y(hi)}" y2="${y(lo)}">${stop(0, 'win', 0.45)}${stop(cut, 'win', 0.04)}${stop(cut, 'loss', 0.04)}${stop(1, 'loss', 0.45)}</linearGradient></defs>`;
    const every = Math.max(1, Math.ceil((hi - lo) / 6));
    for (let v = Math.ceil(lo / every) * every; v <= hi; v += every) {
      g += `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? 'var(--line)' : 'var(--muted)'}" opacity="${v ? 0.6 : 0.8}"/><text class="tick" x="${pl - 9}" y="${y(v) + 4}" text-anchor="end">${signed(v)}</text>`;
    }
    const line = (from, to) => p.slice(from, to + 1).map((v, i) => `${i ? 'L' : 'M'}${x(from + i)} ${y(v)}`).join('');
    g += `<path class="fade" d="${line(0, n)}V${zero}H${x(0)}Z" fill="url(#pgBg)"/><g class="wipe" fill="none" stroke-linecap="round" stroke-linejoin="round">`;
    const [s0, s1] = bestRun(a);
    if (s1 - s0 > 2) g += `<path d="${line(s0, s1)}" stroke="var(--win)" stroke-width="${dense ? 9 : 16}" opacity=".25"/>`;
    for (const win of [true, false]) {
      const d = a.map((m, i) => (m.win === win ? line(i, i + 1) : '')).join('');
      g += `<path d="${d}" stroke="var(--${win ? 'win' : 'loss'})" stroke-width="${dense ? 2.5 : 4}"/>`;
    }
    g += `</g><circle cx="${x(0)}" cy="${zero}" r="4" fill="var(--muted)"/>`;
    if (!dense) g += a.map((m, i) => `<circle cx="${x(i + 1)}" cy="${y(p[i + 1])}" r="7" fill="var(--${m.win ? 'win' : 'loss'})" stroke="var(--panel)" stroke-width="2.5"/>`).join('');
    if (s1 - s0 > 2) g += `<text class="hd halo" x="${(x(s0) + x(s1)) / 2 + 16}" y="${(y(p[s0]) + y(p[s1])) / 2 + 20}">${P('inRow', { n: s1 - s0 })}</text>`;
    if (!dense && queue === 'comp') {
      let labelX = -999;
      a.forEach((m, i) => {
        if (m.rank < 0 || step(m.rank) === step(m.before)) return;
        const X = x(i + 1);
        const Y = y(p[i + 1]) - 50;
        g += `<g class="fade"><image href="${rankImg(m.rank)}" x="${X - 17}" y="${Y}" width="34" height="34"/>`;
        if (X - labelX > 96) {
          labelX = X;
          g += `<text class="hd halo" x="${Math.max(44, X)}" y="${Y - 5}" text-anchor="middle">${m.rank > m.before ? '▲' : '▼'} ${rankName(m.rank)}</text>`;
        }
        g += '</g>';
      });
    }
    g += `<text class="big" x="${x(n) + 13}" y="${y(end) + 5}" style="font-size:20px">${signed(end)}</text>`;
    if (isOne() && !dense) {
      const ev = Math.ceil(26 / ((W - pl - pr) / n));
      for (let i = 1; i <= n; i += ev) g += `<text class="tick" x="${x(i)}" y="${H - 5}" text-anchor="middle">${i}</text>`;
    }
    el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${$('pgBalSay').textContent}">${g}</svg>`;
    const svg = el.firstChild;
    svg.onpointermove = (e) => {
      const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - svg.getBoundingClientRect().left - pl) / (W - pl - pr)) * n) - 1));
      const m = a[i];
      const second = [m.role ? roleName(m.role) : '', m.rank >= 0 ? rankName(m.rank) : ''].filter(Boolean).join(' · ');
      showTip(e, `${P('matchN', { n: i + 1 })} · ${P(m.win ? 'win' : 'loss')}\n${second || day(m.t)}`);
    };
    svg.onpointerleave = hideTip;
    const roles = queue === 'qp' ? [] : lanesOf(ofQueue(all)).filter((r) => role === 'all' || r === role).filter((r) => lastRank(r) >= 0);
    now.hidden = !roles.length;
    now.innerHTML = roles.map((r) => { const s = span(a, r); return who(r, s, s ? s.to : lastRank(r)); }).join('');
  }

  // ---------- A dot per match, a column per stream (weeks or months when there are many) ----------
  function columns(a) {
    const group = (key) => {
      const o = new Map();
      a.forEach((m) => { const k = key(m); if (!o.has(k)) o.set(k, []); o.get(k).push(m); });
      return [...o.values()];
    };
    const max = 20;
    const byStream = group((m) => m.s);
    if (byStream.length <= max) return { unit: 'stream', list: byStream };
    const byWeek = group((m) => {
      const d = new Date(m.t);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return +d;
    });
    if (byWeek.length <= max) return { unit: 'week', list: byWeek };
    return { unit: 'month', list: group((m) => { const d = new Date(m.t); return d.getFullYear() * 12 + d.getMonth(); }) };
  }

  function drawPips(a) {
    const on = !isOne() && a.length > 0 && a[0].s !== a.at(-1).s;
    $('pgPips').hidden = !on;
    if (!on) return;
    const { unit, list } = columns(a);
    const ahead = list.filter((g) => wl(g)[0] > wl(g)[1]).length;
    $('pgPipKick').textContent = P(`pips.${unit}`);
    $('pgPipSay').textContent = P(`ahead.${unit}`, { n: ahead, of: list.length });
    const el = $('pgPipPlot');
    const W = el.clientWidth;
    if (!W) return;
    const up = Math.max(...list.map((g) => wl(g)[0]));
    const down = Math.max(...list.map((g) => wl(g)[1]));
    const wide = Math.min(W / list.length, 96);
    const x0 = (W - wide * list.length) / 2;
    const pitch = Math.min(13.5, wide - 3.5, 250 / (up + down));
    const dots = pitch >= 7;
    const mid = 22 + up * pitch + 3;
    const H = mid + down * pitch + 30;
    const every = Math.ceil(50 / wide);
    const label = (t0) => day(t0, unit === 'month' ? { month: 'short', year: '2-digit' } : undefined);
    const stack = (n, c, dir, color) => {
      if (!n) return '';
      if (!dots) {
        const h = Math.max(2, n * pitch);
        const w = Math.min(28, wide - 6);
        return `<rect x="${c - w / 2}" y="${dir < 0 ? mid - 3 - h : mid + 3}" width="${w}" height="${h}" rx="${Math.min(4, h / 2)}" fill="var(--${color})"/>`;
      }
      let q = '';
      for (let k = 0; k < n; k++) q += `<circle cx="${c}" cy="${mid + dir * (3 + pitch * (k + 0.5))}" r="${pitch / 2 - 1.25}" fill="var(--${color})"/>`;
      return q;
    };
    el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}">${list.map((g, i) => {
      const [w, l] = wl(g);
      const c = x0 + wide * (i + 0.5);
      return `<g class="col${unit === 'stream' ? ' open' : ''}"><rect class="hit" x="${x0 + wide * i}" width="${wide}" height="${H}" rx="8"/>${stack(w, c, -1, 'win')}${stack(l, c, 1, 'loss')}`
        + (`${w}–${l}`.length * 7 < wide ? `<text class="hd" x="${c}" y="${mid - w * pitch - 11}" text-anchor="middle"${wide < 44 ? ' style="font-size:11px"' : ''}>${w}–${l}</text>` : '')
        + (i % every === 0 ? `<text class="tick" x="${c}" y="${H - 5}" text-anchor="middle">${label(g[0].t)}</text>` : '') + '</g>';
    }).join('')}<line x1="${x0}" x2="${W - x0}" y1="${mid}" y2="${mid}" stroke="var(--muted)" opacity=".6" pointer-events="none"/></svg>`;
    el.querySelectorAll('.col').forEach((node, i) => {
      node.onpointermove = (e) => showTip(e, `${label(list[i][0].t)}\n${wl(list[i]).join('–')} · ${pct(list[i])}%`);
      node.onpointerleave = hideTip;
      if (unit === 'stream') node.onclick = () => { hideTip(); openStream(list[i][0].sid); };
    });
  }

  // ---------- Win rate by role ----------
  function drawRings(list) {
    const roles = ROLES.filter((r) => all.some((m) => m.role === r && !m.quick));
    const on = queue === 'comp' && roles.length > 0;
    $('pgRoles').hidden = !on;
    if (!on) return on;
    const data = roles.map((r) => [r, list.filter((m) => m.role === r)]);
    const enough = data.filter((q) => q[1].length >= (isOne() ? 2 : 8)).sort((p, q) => pct(q[1]) - pct(p[1]));
    $('pgRoleSay').textContent = enough.length > 1 && pct(enough[0][1]) !== pct(enough[1][1])
      ? P('roleSay', { role: en() ? roleName(enough[0][0]) : roleName(enough[0][0]).toLowerCase() }) : P('roleEven');
    const C = 2 * Math.PI * 42;
    const arc = (color, len, offset) => `<circle cx="50" cy="50" r="42" stroke="var(--${color})" stroke-dasharray="${Math.max(0, len)} ${C}" stroke-dashoffset="${offset}"/>`;
    $('pgRings').innerHTML = data.map(([r, x]) => {
      const p = x.length ? wl(x)[0] / x.length : 0;
      const gap = p > 0 && p < 1 ? 3 : 0;
      return `<div><svg viewBox="0 0 100 100" aria-hidden="true"><g transform="rotate(-90 50 50)" fill="none" stroke-width="11"><circle cx="50" cy="50" r="42" stroke="var(--surface-3)"/>`
        + (x.length ? arc('loss', C * (1 - p) - gap, -(C * p + gap / 2)) + arc('win', C * p - gap, -gap / 2) : '')
        + `</g><text x="50" y="59" text-anchor="middle">${x.length ? `${pct(x)}%` : '—'}</text></svg><strong>${roleName(r)}</strong>${x.length ? wl(x).join('–') : P('noPlay')}</div>`;
    }).join('');
    return on;
  }

  // ---------- Win rate from the first match of a stream to the last ----------
  function drawStamina(a) {
    const parts = [[1, 3], [4, 6], [7, 9], [10, 999]].map(([p, q]) => [p < 10 ? `${p}\u2060–\u2060${q}` : '10+', a.filter((m) => m.n >= p && m.n <= q)]).filter((q) => q[1].length >= 5);
    const on = queue === 'comp' && !isOne() && a.length >= 20 && parts.length > 1;
    $('pgStam').hidden = !on;
    if (!on) return on;
    const sorted = [...parts].sort((p, q) => pct(q[1]) - pct(p[1]));
    const [best, worst] = [sorted[0], sorted.at(-1)];
    $('pgStamSay').textContent = pct(best[1]) - pct(worst[1]) < 8 ? P('steady') : P('stamSay', { best: best[0], worst: worst[0] });
    const el = $('pgStamPlot');
    const W = el.clientWidth;
    if (!W) return on;
    const H = 176;
    const half = (H - 66) / 2;
    const mid = 22 + half;
    const unit = half / Math.max(10, ...parts.map((q) => Math.abs(pct(q[1]) - 50)));
    const pl = 38;
    const wide = (W - pl) / parts.length;
    const bw = Math.min(54, wide - 10);
    el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}"><text class="tick" x="0" y="${mid + 4}">50%</text>${parts.map(([name, x], i) => {
      const v = pct(x) - 50;
      const h = Math.max(2, Math.abs(v) * unit);
      const X = pl + wide * i + (wide - bw) / 2;
      const c = X + bw / 2;
      const R = Math.min(6, h);
      const s = v >= 0 ? -1 : 1;
      return `<path class="fade" d="M${X} ${mid}v${s * (h - R)}q0 ${s * R} ${R} ${s * R}h${bw - 2 * R}q${R} 0 ${R} ${-s * R}v${-s * (h - R)}z" fill="var(--${v >= 0 ? 'win' : 'loss'})"/>`
        + `<text class="big" x="${c}" y="${v >= 0 ? mid - h - 7 : mid + h + 17}" text-anchor="middle">${pct(x)}%</text><text class="tick" x="${c}" y="${H - 4}" text-anchor="middle">${name}</text>`;
    }).join('')}<line x1="${pl}" x2="${W}" y1="${mid}" y2="${mid}" stroke="var(--muted)"/></svg>`;
    return on;
  }

  // ---------- List of streams ----------
  function drawList() {
    const groups = new Map();
    ofQueue(all).forEach((m) => { if (!groups.has(m.sid)) groups.set(m.sid, []); groups.get(m.sid).push(m); });
    const list = [...groups.entries()].reverse();
    const clock = (x) => new Date(x).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    $('pgList').innerHTML = list.slice(0, listLen).map(([sid, x]) => {
      const ranks = lanesOf(x).map((r) => [r, span(x, r)]).filter((q) => step(q[1].from) !== step(q[1].to))
        .map(([r, s]) => `${roleName(r)} ${s.to > s.from ? '▲' : '▼'} ${rankName(s.to)}`).join(' · ');
      const chips = x.map((m) => `<span class="${m.win ? '' : 'l'}">${[clock(m.t), m.role ? roleName(m.role) : '', m.rank >= 0 ? rankName(m.rank) : ''].filter(Boolean).join(' · ')}<button type="button" data-del="${m.t}" title="${P('del')}" aria-label="${P('del')}">×</button></span>`).join('');
      return `<details class="st" data-row="${sid}"${openRows.has(sid) ? ' open' : ''}><summary><span>${day(x[0].t, { weekday: 'short', day: 'numeric', month: 'short' })}</span><b>${wl(x).join('–')}</b>`
        + `<span class="mini" aria-hidden="true">${x.map((m) => `<i class="${m.win ? '' : 'l'}"></i>`).join('')}</span><span class="r">${queue === 'qp' ? '' : ranks || P('same')}</span>`
        + `<button type="button" class="ghost" data-pic="${sid}">${P('open')}</button></summary><div class="mt">${chips}</div></details>`;
    }).join('') || `<p class="setup-note">${P('noPlay')}</p>`;
    $('pgMore').hidden = list.length <= listLen;
  }

  // ---------- Page ----------
  function seg(id, keys, value, label) {
    $(id).innerHTML = keys.map((k) => `<button type="button" class="seg-btn${k === value ? ' active' : ''}" aria-pressed="${k === value}" data-k="${k}">${label(k)}</button>`).join('');
  }

  function render(animate) {
    if (!loaded || !panel.classList.contains('active')) return;
    panel.classList.remove('anim');
    if (animate) { void panel.offsetWidth; panel.classList.add('anim'); }
    const empty = !all.length;
    $('pgEmpty').hidden = !empty;
    $('pgFull').hidden = empty;
    side.hidden = empty;
    if (empty) return;
    const live = Date.now() - all.at(-1).t < STREAM_GAP;
    seg('pgPeriod', ['s', 'w', 'm', 'a'], only === null ? period : '', (k) => P(k === 's' && !live ? 'period.last' : `period.${k}`));
    seg('pgQueue', ['comp', 'qp'], queue, (k) => P(`queue.${k}`));
    const roles = ROLES.filter((r) => all.some((m) => m.role === r));
    if (role !== 'all' && !roles.includes(role)) role = 'all';
    seg('pgRole', ['all', ...roles], role, (k) => (k === 'all' ? P('allRoles') : roleName(k)));
    $('pgRole').hidden = queue === 'qp' || roles.length < 2;
    const b = base();
    const a = byRole(b);
    const usual = pct(byRole(ofQueue(all)));
    $('pgKpis').innerHTML = [
      ['score', wl(a).join('–'), ''],
      ['winRate', a.length ? `${pct(a)}%` : '—', period !== 'a' || only !== null ? P('usually', { n: usual }) : ''],
      ['matches', a.length, ''],
      ['streak', streak(a), ''],
    ].map(([k, v, note]) => `<div><dt>${P(k)}</dt><dd${String(v).length > 7 ? ' class="long"' : ''}>${v}</dd><em>${note}</em></div>`).join('');
    drawGraphs();
    drawList();
    drawPicture();
  }

  function drawGraphs() {
    const b = base();
    const a = byRole(b);
    drawLanes(a);
    drawBalance(a);
    drawPips(a);
    const rings = drawRings(b);
    // Shown before measuring: a hidden graph has no width.
    $('pgTwo').hidden = false;
    $('pgTwo').classList.remove('one');
    const stam = drawStamina(a);
    $('pgTwo').hidden = !rings && !stam;
    if (!(rings && stam)) { $('pgTwo').classList.add('one'); if (stam) drawStamina(a); }
  }

  function openStream(sid) {
    only = sid;
    role = 'all';
    render(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- Results picture ----------
  const OPT_KEY = 'progressPicture';
  const pic = { format: 'wide', style: 'night', name: '', rank: true, curve: true };
  try { Object.assign(pic, JSON.parse(localStorage.getItem(OPT_KEY) || '{}')); } catch { /* private mode */ }
  const SIZES = { wide: [1600, 900], square: [1080, 1080], story: [1080, 1920] };
  const canvas = $('pgCanvas');
  const FONT = '"Exo 2", "Segoe UI", sans-serif';
  const images = new Map();
  let job = 0;

  function loadImage(src) {
    if (!images.has(src)) {
      images.set(src, new Promise((done) => {
        const img = new Image();
        img.onload = () => done(img);
        img.onerror = () => { images.delete(src); done(null); };
        img.src = src;
      }));
    }
    return images.get(src);
  }

  // The font comes from Google like the widget's; offline the picture uses Segoe UI.
  let fontReady = null;
  function loadFont() {
    if (!fontReady) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = 'https://fonts.googleapis.com/css2?family=Exo+2:wght@600;800&display=swap';
      const css = new Promise((done) => { link.onload = done; link.onerror = done; });
      document.head.appendChild(link);
      const faces = css.then(() => Promise.all(['800 40px "Exo 2"', '600 40px "Exo 2"'].map((f) => document.fonts.load(f, 'Итоги Results 0123'))));
      fontReady = Promise.race([faces.catch(() => {}), new Promise((done) => { setTimeout(done, 2500); })]);
      faces.then(() => drawPicture(), () => {}); // came late: draw again
    }
    return fontReady;
  }

  // The role on the picture: the one picked, or the one that climbed the most.
  function mainRole(a) {
    if (queue === 'qp') return null;
    const list = lanesOf(a);
    if (role !== 'all') return list.includes(role) ? role : null;
    const score = (r) => { const s = span(a, r); return (step(s.to) - step(s.from)) * 1e6 + s.n; };
    return list.length ? list.sort((p, q) => score(q) - score(p))[0] : null;
  }

  async function drawPicture() {
    const id = ++job;
    const a = current();
    const main = mainRole(a);
    const s = main === null ? null : span(a, main);
    const showRank = s && pic.rank;
    const [emblem] = await Promise.all([showRank ? loadImage(rankImg(s.to)) : null, loadFont()]);
    if (id !== job) return;
    const [W, H] = SIZES[pic.format] || SIZES.wide;
    const wide = pic.format === 'wide' || !SIZES[pic.format];
    const story = pic.format === 'story';
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d');
    const tc = s ? lad().tiers[tierOf(s.to)].color : '#3d9cf0';
    const S = {
      tier: { bg: tc, ink: '#0b1118', soft: '#0b1118c4', win: '#0b1118', loss: '#ffffff', field: '#ffffff', alpha: 0.26 },
      light: { bg: '#f4f5f7', ink: '#10161d', soft: '#56616e', win: '#1f6fbf', loss: '#c94f1f', field: tc, alpha: 0.24 },
    }[pic.style] || { bg: '#0c1118', ink: '#ffffff', soft: '#a3b0bf', win: '#5aa9ff', loss: '#ef7a4b', field: tc, alpha: 0.3 };
    c.fillStyle = S.bg;
    c.fillRect(0, 0, W, H);
    const pad = wide ? 84 : 72;
    const ex = wide ? 1210 : story ? W / 2 : 790;
    const ey = wide ? 340 : story ? 1060 : 400;
    const es = wide ? 470 : story ? 620 : 340;

    // Slanted field behind the emblem.
    c.save();
    c.globalAlpha = S.alpha;
    c.fillStyle = S.field;
    c.beginPath();
    const q = wide ? 930 : 590;
    (story ? [[0, 800], [W, 660], [W, 1420], [0, 1560]] : [[q + 170, 0], [W, 0], [W, H], [q - (wide ? 90 : 120), H]]).forEach(([x, y]) => c.lineTo(x, y));
    c.fill();
    c.restore();

    const text = (str, x, y, size, o = {}) => {
      const font = (z) => `${o.weight || 800} ${z}px ${FONT}`;
      c.font = font(size);
      while (o.max && size > 16 && c.measureText(str).width > o.max) c.font = font(--size);
      c.fillStyle = o.color || S.ink;
      c.textAlign = o.align || 'left';
      c.fillText(str, x, y);
    };
    const small = (str, x, y, size, o = {}) => text(str, x, y, size, { weight: 600, color: S.soft, ...o });
    const lw = wide ? 800 : story ? W - 2 * pad : 470;

    const title = P(isOne() ? 'picStream' : 'picPeriod');
    const from = a[0]?.t ?? Date.now();
    const to = a.at(-1)?.t ?? Date.now();
    const dates = isOne() || day(from) === day(to) ? day(from, { day: 'numeric', month: 'long', year: 'numeric' }) : `${day(from, rangeFormat(a))} – ${day(to, rangeFormat(a))}`;
    text(pic.name || title, pad, pad + 44, wide ? 54 : 56, { max: lw });
    small(pic.name ? `${title} · ${dates}` : dates, pad, pad + 96, 30, { max: lw });
    const sy = wide ? 470 : story ? 500 : 440;
    text(wl(a).join('–'), pad - 6, sy, wide ? 300 : story ? 340 : 220, { max: lw });
    small(P('score') + (queue === 'qp' ? ` · ${P('queue.qp')}` : ''), pad, sy + (story ? 64 : 56), 36, { max: lw });

    const facts = [[a.length, P('matches')], [streak(a), P('streak')]];
    if (emblem) {
      const k = es / Math.max(emblem.width, emblem.height);
      c.drawImage(emblem, ex - (emblem.width * k) / 2, ey - (emblem.height * k) / 2, emblem.width * k, emblem.height * k);
      const ry = ey + es / 2 + (wide ? 48 : 56);
      const max = wide ? 620 : story ? 900 : 440;
      text(rankName(s.to), ex, ry, wide ? 68 : story ? 88 : 60, { align: 'center', max });
      small(main ? `${roleName(main)} · ${moved(s).text}` : moved(s).text, ex, ry + 48, 34, { align: 'center', max });
      facts.unshift([`${pct(a)}%`, P('winRate')]);
    } else if (a.length) {
      // No rank to show: a win-rate ring takes the emblem's place.
      const r = es * 0.4;
      const cy = ey + (wide ? 30 : 20);
      const p = wl(a)[0] / a.length;
      const gap = p > 0 && p < 1 ? 0.05 : 0;
      c.lineWidth = r * 0.27;
      [[0, p, S.win], [p, 1, S.loss]].forEach(([u, v, color]) => {
        if (v <= u) return;
        c.strokeStyle = color;
        c.beginPath();
        c.arc(ex, cy, r, (u * 2 - 0.5) * Math.PI + gap, (v * 2 - 0.5) * Math.PI - gap);
        c.stroke();
      });
      text(`${pct(a)}%`, ex, cy + r * 0.2, r * 0.58, { align: 'center' });
      small(P('winRate'), ex, cy + r * 0.46, r * 0.17, { align: 'center' });
    }
    const ky = wide ? 655 : story ? 1630 : 800;
    const kw = wide ? 270 : (W - 2 * pad) / 3;
    facts.forEach(([v, name], i) => {
      text(String(v), pad + kw * i, ky, wide ? 64 : 72);
      small(name, pad + kw * i, ky + 42, 30, { max: kw - 18 });
    });

    if (pic.curve && a.length) {
      const p = walk(a);
      const n = a.length;
      const [y0, y1] = wide ? [722, 858] : story ? [1700, 1862] : [876, 1030];
      const lo = Math.min(...p);
      const hi = Math.max(...p);
      const X = (i) => pad + ((W - 2 * pad) * i) / n;
      const Y = (v) => y1 - ((y1 - y0) * (v - lo)) / (hi - lo || 1);
      const fill = c.createLinearGradient(0, y0, 0, y1);
      fill.addColorStop(0, `${S.win}55`);
      fill.addColorStop(1, `${S.win}00`);
      c.beginPath();
      p.forEach((v, i) => c.lineTo(X(i), Y(v)));
      c.lineTo(X(n), H);
      c.lineTo(X(0), H);
      c.fillStyle = fill;
      c.fill();
      const big = n <= 40;
      c.lineCap = 'round';
      c.lineWidth = big ? 9 : 5;
      a.forEach((m, i) => {
        c.strokeStyle = m.win ? S.win : S.loss;
        c.beginPath();
        c.moveTo(X(i), Y(p[i]));
        c.lineTo(X(i + 1), Y(p[i + 1]));
        c.stroke();
      });
      if (big) {
        a.forEach((m, i) => {
          c.fillStyle = m.win ? S.win : S.loss;
          c.beginPath();
          c.arc(X(i + 1), Y(p[i + 1]), 12, 0, 7);
          c.fill();
        });
      }
    }
    canvas.setAttribute('aria-label', `${P('picture')}: ${wl(a).join('–')}, ${pct(a)}%`);
  }

  const say = (key, vars) => { $('pgMsg').textContent = key ? P(key, vars) : ''; };
  const pictureBlob = async () => {
    await drawPicture();
    return new Promise((done) => { canvas.toBlob(done, 'image/png'); });
  };

  function showOptions() {
    for (const [id, key, attr] of [['pgFormat', 'format', 'f'], ['pgStyle', 'style', 'st']]) {
      $(id).querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset[attr] === pic[key]);
        b.setAttribute('aria-pressed', String(b.dataset[attr] === pic[key]));
      });
    }
    $('pgName').value = pic.name;
    $('pgShowRank').checked = pic.rank;
    $('pgShowCurve').checked = pic.curve;
  }
  function setOption(key, value) {
    pic[key] = value;
    try { localStorage.setItem(OPT_KEY, JSON.stringify(pic)); } catch { /* private mode */ }
    say('');
    showOptions();
    drawPicture();
  }

  $('pgFormat').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setOption('format', b.dataset.f); });
  $('pgStyle').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setOption('style', b.dataset.st); });
  $('pgName').addEventListener('input', (e) => setOption('name', e.target.value));
  $('pgShowRank').addEventListener('change', (e) => setOption('rank', e.target.checked));
  $('pgShowCurve').addEventListener('change', (e) => setOption('curve', e.target.checked));

  $('pgSave').addEventListener('click', async () => {
    const blob = await pictureBlob();
    const d = new Date(current().at(-1)?.t ?? Date.now());
    const two = (x) => String(x).padStart(2, '0');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `stream-results-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    say('saved');
  });
  $('pgCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pictureBlob() })]);
      say('copied');
    } catch {
      say('copyFailed');
    }
  });
  $('pgObs').addEventListener('click', async () => {
    const btn = $('pgObs');
    btn.disabled = true;
    say('obsSending');
    try {
      const res = await fetch('/api/results/show', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: await pictureBlob() });
      const data = await res.json();
      if (data.ok) say('obsShown', { n: data.seconds });
      else say('obsFailed');
    } catch {
      say('obsFailed');
    }
    btn.disabled = false;
  });

  // ---------- Events ----------
  const onSeg = (id, fn) => $(id).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { fn(b.dataset.k); say(''); render(true); } });
  onSeg('pgPeriod', (k) => { period = k; only = null; });
  onSeg('pgQueue', (k) => { queue = k; });
  onSeg('pgRole', (k) => { role = k; });
  $('pgMore').addEventListener('click', () => { listLen += 20; drawList(); });
  $('pgList').addEventListener('toggle', (e) => {
    const id = Number(e.target.dataset.row);
    if (e.target.open) openRows.add(id); else openRows.delete(id);
  }, true);
  $('pgList').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    e.preventDefault();
    if (b.dataset.pic) { openStream(Number(b.dataset.pic)); return; }
    if (!b.classList.contains('sure')) { // the second click deletes
      b.classList.add('sure');
      b.textContent = P('delSure');
      setTimeout(() => { b.classList.remove('sure'); b.textContent = '×'; }, 3000);
      return;
    }
    await fetch(`/api/history?id=${b.dataset.del}`, { method: 'DELETE' }).catch(() => {});
    refresh();
  });

  let refreshTimer = 0;
  async function refresh(animate) {
    try {
      await load();
      render(animate);
    } catch (err) {
      stale = true;
      setStatus(String(err.message || err));
    }
  }
  // A match or rank came in: redraw if the page is open, else when it is opened.
  window.addEventListener('admin-live', (e) => {
    if (e.detail.type === 'settings') return;
    stale = true;
    if (!panel.classList.contains('active')) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => refresh(false), 250);
  });
  window.addEventListener('admin-i18n', () => { say(''); render(false); });
  $('tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.tab')?.dataset.tab;
    if (!tab) return;
    const on = tab === 'progress';
    widgetSide.hidden = on;
    side.hidden = !on || !all.length;
    hideTip();
    if (!on) return;
    if (stale) refresh(true);
    else render(true);
  });
  let width = innerWidth;
  window.addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth;
    if (loaded && all.length && panel.classList.contains('active')) { panel.classList.remove('anim'); drawGraphs(); }
  });
  showOptions();
})();
