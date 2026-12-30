// Team analytics UI. All numbers come from the main process (analytics/engine.js) through window.api.

const $ = (id) => document.getElementById(id);
const call = (name, arg) => window.api.call(name, arg);

// ---------- helpers
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'checked' || k === 'selected' || k === 'disabled') e[k] = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]); if (parent) parent.append(e); return e; };
const title = (node, text) => { node.append(Object.assign(document.createElementNS(NS, 'title'), { textContent: text })); return node; };
const NF = new Intl.NumberFormat('en-US');
const n = (x) => (x == null || Number.isNaN(x) ? '—' : NF.format(Math.round(x)));
const n1 = (x) => (x == null ? '—' : (Math.round(x * 10) / 10).toLocaleString('en-US'));
const pct = (x) => (x == null ? '—' : `${(x * 100).toFixed(x < 0.1 && x > 0 ? 1 : 0)}%`);
const short = (x) => (x == null ? '—' : Math.abs(x) >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : Math.abs(x) >= 1e4 ? Math.round(x / 1e3) + 'K' : NF.format(Math.round(x)));
const fdate = (d) => (d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '—');
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s, k) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + k); return iso(d); };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
const PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];
const colorOf = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
const initials = (s) => String(s).split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
const avatar = (name) => el('span', { class: 'avatar', style: `background:${colorOf(name)}`, 'aria-hidden': 'true' }, initials(name));
const who = (name, onClick) => el(onClick ? 'button' : 'span', { class: onClick ? 'who link' : 'who', type: onClick ? 'button' : null, onclick: onClick }, avatar(name), name);
const pill = (text, cls = '') => el('span', { class: `pill ${cls}` }, text);
const toast = (msg) => { const t = el('div', { class: 'toast-ok', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); };
const errToast = (msg) => { const t = el('div', { class: 'toast', role: 'alert' }, el('span', {}, msg), el('button', { type: 'button', onclick: () => t.remove() }, 'Dismiss')); document.body.append(t); setTimeout(() => t.remove(), 12000); };
const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };

// Change against the previous value. good: 1 = up is better, -1 = down is better, 0 = neither.
function delta(now, prev, good = 0, { rate = false } = {}) {
  if (now == null || prev == null) return el('span', { class: 'delta flat' }, 'no previous data');
  if (now === prev) return el('span', { class: 'delta flat' }, 'no change');
  if (rate) {
    const d = now - prev;
    const cls = Math.abs(d) < 0.005 || !good ? 'flat' : (d > 0) === (good > 0) ? 'good' : 'bad';
    return el('span', { class: `delta ${cls}` }, `${d >= 0 ? '▲' : '▼'} ${Math.abs(d * 100).toFixed(1)} pts`);
  }
  if (!prev) return el('span', { class: 'delta flat' }, 'new');
  const d = (now - prev) / Math.abs(prev);
  const cls = Math.abs(d) < 0.02 || !good ? 'flat' : (d > 0) === (good > 0) ? 'good' : 'bad';
  return el('span', { class: `delta ${cls}` }, `${d >= 0 ? '▲' : '▼'} ${Math.abs(d * 100).toFixed(0)}%`);
}

// ---------- charts (plain SVG)
function spark(values, color = 'var(--accent)') {
  const w = 88, h = 24, max = Math.max(...values, 1e-9), min = Math.min(...values, 0);
  const s = sv('svg', { viewBox: `0 0 ${w} ${h}`, class: 'spark', 'aria-hidden': 'true' });
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * w},${h - 2 - ((v - min) / (max - min || 1)) * (h - 4)}`);
  sv('polyline', { points: pts.join(' '), fill: 'none', stroke: color, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }, s);
  return s;
}
// series: [{ name, color, values, dash }], labels: [string]
function lineChart(labels, series, { height = 220, onClick, fmt = n, yLabel } = {}) {
  const W = 900, H = height, m = { l: 44, r: 10, t: 10, b: 26 };
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  const max = Math.max(...all, 1), min = Math.min(0, ...all);
  const x = (i) => m.l + (labels.length > 1 ? (i / (labels.length - 1)) * (W - m.l - m.r) : (W - m.l - m.r) / 2);
  const y = (v) => H - m.b - ((v - min) / (max - min || 1)) * (H - m.t - m.b);
  const s = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': yLabel || series.map((x) => x.name).join(', ') });
  for (const v of [min, (min + max) / 2, max]) { sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gl' }, s); sv('text', { x: m.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, s).textContent = short(v); }
  const step = Math.ceil(labels.length / 12);
  labels.forEach((l, i) => { if (i % step === 0) sv('text', { x: x(i), y: H - 8, 'text-anchor': 'middle' }, s).textContent = l; });
  for (const se of series) {
    const points = se.values.flatMap((value, index) => value == null ? [] : [[x(index), y(value)]]);
    if (points.length === 1) {
      sv('circle', { cx: points[0][0], cy: points[0][1], r: 4, fill: se.color }, s);
    } else if (points.length > 1) {
      sv('polyline', { points: points.map((point) => point.join(',')).join(' '), fill: 'none', stroke: se.color, 'stroke-width': 2, 'stroke-dasharray': se.dash ? '4 4' : null }, s);
    }
  }
  labels.forEach((l, i) => {
    const r = sv('rect', { x: x(i) - (W - m.l - m.r) / labels.length / 2, y: m.t, width: Math.max(2, (W - m.l - m.r) / labels.length), height: H - m.t - m.b, fill: 'transparent', class: onClick ? 'hit' : null }, s);
    title(r, `${l}\n${series.map((se) => `${se.name}: ${se.values[i] == null ? '—' : fmt(se.values[i])}`).join('\n')}`);
    if (onClick) r.addEventListener('click', () => onClick(i));
  });
  return s;
}
// stacks: [{ name, color, values }]
function columns(labels, stacks, { height = 220, onClick, fmt = n } = {}) {
  const W = 900, H = height, m = { l: 44, r: 10, t: 10, b: 26 };
  const totals = labels.map((_, i) => stacks.reduce((t, s) => t + Math.max(0, s.values[i] || 0), 0));
  const max = Math.max(...totals, 1);
  const cw = (W - m.l - m.r) / Math.max(1, labels.length), bw = Math.max(2, Math.min(28, cw * 0.72));
  const y = (v) => H - m.b - (v / max) * (H - m.t - m.b);
  const s = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': stacks.map((x) => x.name).join(', ') });
  for (const v of [0, max / 2, max]) { sv('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), class: 'gl' }, s); sv('text', { x: m.l - 6, y: y(v) + 3, 'text-anchor': 'end' }, s).textContent = short(v); }
  const step = Math.ceil(labels.length / 14);
  labels.forEach((l, i) => {
    const cx = m.l + i * cw + cw / 2;
    let base = 0;
    for (const st of stacks) {
      const v = Math.max(0, st.values[i] || 0);
      if (!v) continue;
      const r = sv('rect', { x: cx - bw / 2, y: y(base + v), width: bw, height: y(base) - y(base + v), fill: st.color, rx: 1.5, class: onClick ? 'hit' : null }, s);
      title(r, `${l} · ${st.name}: ${fmt(v)}`);
      if (onClick) r.addEventListener('click', () => onClick(i, st.name));
      base += v;
    }
    if (i % step === 0) sv('text', { x: cx, y: H - 8, 'text-anchor': 'middle' }, s).textContent = l;
  });
  return s;
}
// items: [{ label, value, note, onClick }]
function hbars(items, fmt = n, max) {
  const m = max || Math.max(...items.map((x) => x.value), 1e-9);
  return el('div', { class: 'hbar' }, items.map((x) => el('button', { type: 'button', onclick: x.onClick, title: `${x.label}: ${fmt(x.value)}${x.note ? ' · ' + x.note : ''}`, disabled: x.onClick ? null : true, style: x.onClick ? '' : 'opacity:1;cursor:default' },
    el('span', { class: 'bl' }, x.label), el('span', { class: 'bt' }, el('i', { style: `width:${Math.max(0, (x.value / m) * 100)}%;background:${x.color || 'var(--accent)'}` })), el('span', { class: 'bv' }, fmt(x.value)))));
}
function calendar(days, from, to, onClick) {
  const start = Date.parse(from + 'T00:00:00Z'), end = Date.parse(to + 'T00:00:00Z');
  const first = start - new Date(start).getUTCDay() * 864e5;
  const cols = Math.ceil((end - first) / 864e5 / 7) + 1, C = 11, G = 2;
  const max = Math.max(1, ...Object.values(days));
  const vw = Math.max(cols, 10) * (C + G) + 30;
  const s = sv('svg', { viewBox: `0 0 ${vw} ${7 * (C + G) + 16}`, class: 'heat', role: 'img', 'aria-label': 'Commits per day', style: `width:${vw * 1.6}px` });
  ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach((d, i) => { if (i % 2) sv('text', { x: 0, y: 16 + i * (C + G) + 8 }, s).textContent = d; });
  let lastMonth = '';
  for (let t = start; t <= end; t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10), c = days[d] || 0, i = Math.floor((t - first) / 864e5);
    const col = Math.floor(i / 7);
    if (d.slice(0, 7) !== lastMonth && i % 7 < 7) { lastMonth = d.slice(0, 7); sv('text', { x: 14 + col * (C + G), y: 9 }, s).textContent = new Date(t).toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }); }
    const lv = !c ? 0 : Math.min(4, Math.ceil((c / max) * 4));
    const fill = ['var(--raised)', 'color-mix(in srgb, var(--accent), transparent 75%)', 'color-mix(in srgb, var(--accent), transparent 55%)', 'color-mix(in srgb, var(--accent), transparent 30%)', 'var(--accent)'][lv];
    const r = sv('rect', { x: 14 + col * (C + G), y: 14 + (i % 7) * (C + G), width: C, height: C, rx: 2, fill, class: onClick && c ? 'hit' : null }, s);
    title(r, `${fdate(d)}: ${c} commit${c === 1 ? '' : 's'}`);
    if (onClick && c) r.addEventListener('click', () => onClick(d));
  }
  return s;
}
// Heat-coloured table. values[r][c] in [0, max].
function matrix(rowLabels, colLabels, values, { fmt = pct, max, onCell, rowHead = '', rowClick } = {}) {
  const mx = max || Math.max(1e-9, ...values.flat());
  return el('div', { class: 'tw' }, el('table', { class: 't matrix' },
    el('thead', {}, el('tr', {}, el('th', { class: 'l' }, rowHead), colLabels.map((c) => el('th', { class: 'rot', title: c }, c)))),
    el('tbody', {}, rowLabels.map((r, i) => el('tr', {}, el('td', { class: 'l' }, rowClick ? el('button', { type: 'button', class: 'link', onclick: () => rowClick(i) }, r) : r),
      colLabels.map((_, j) => { const v = values[i][j] || 0; return el('td', { class: 'cell', title: `${r} · ${colLabels[j]}: ${fmt(v)}`, onclick: onCell ? () => onCell(i, j) : null, style: v ? `background:color-mix(in srgb, var(--accent) ${Math.round(12 + (v / mx) * 70)}%, transparent)` : '' }, v ? fmt(v) : ''); }))))));
}
function network(nodes, edges, { onNode } = {}) {
  const W = 560, H = 420, cx = W / 2, cy = H / 2, R = 160;
  const s = sv('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Collaboration network (inferred from shared files)' });
  const pos = nodes.map((nd, i) => ({ ...nd, x: cx + R * Math.cos((2 * Math.PI * i) / nodes.length - Math.PI / 2), y: cy + R * Math.sin((2 * Math.PI * i) / nodes.length - Math.PI / 2) }));
  const maxW = Math.max(1, ...edges.map((e) => e[2]));
  for (const [a, b, w] of edges) title(sv('line', { x1: pos[a].x, y1: pos[a].y, x2: pos[b].x, y2: pos[b].y, stroke: 'var(--accent)', 'stroke-opacity': 0.15 + (w / maxW) * 0.6, 'stroke-width': 0.5 + (w / maxW) * 5 }, s), `${pos[a].id} · ${pos[b].id}: ${w} shared files`);
  const maxS = Math.max(1, ...nodes.map((x) => x.size));
  for (const p of pos) {
    const g = sv('g', { class: onNode ? 'hit' : null }, s);
    title(sv('circle', { cx: p.x, cy: p.y, r: 6 + (p.size / maxS) * 14, fill: colorOf(p.id) }, g), `${p.id}: ${p.size} commits`);
    sv('text', { x: p.x, y: p.y + (p.y > cy ? 30 : -22), 'text-anchor': 'middle' }, g).textContent = p.id.length > 18 ? p.id.slice(0, 17) + '…' : p.id;
    if (onNode) g.addEventListener('click', () => onNode(p.id));
  }
  return s;
}
// Sortable table. cols: { k, h, v(row) display, s(row) sort value, l: left, wrap }
function table(cols, rows, { key, asc = false, onRow, search, limit = 500, empty = 'Nothing to show for these filters.' } = {}) {
  let k = key === null ? null : key || (cols.find((c) => c.s !== false) || {}).k, up = asc, q = '';
  const tbody = el('tbody'), more = el('p', { class: 'note' });
  const thead = el('thead', {}, el('tr', {}, cols.map((c) => el('th', { scope: 'col', class: c.l ? 'l' : '', 'data-k': c.s === false ? null : c.k, title: c.title || null },
    c.s === false ? c.h : el('button', { type: 'button', onclick: () => { up = k === c.k ? !up : !!c.l; k = c.k; draw(); } }, c.h)))));
  function draw() {
    const c = cols.find((x) => x.k === k) || {};
    const get = typeof c.s === 'function' ? c.s : (r) => r[k];
    let list = rows;
    if (q) list = list.filter((r) => cols.some((cc) => String(typeof cc.s === 'function' ? cc.s(r) : r[cc.k] ?? '').toLowerCase().includes(q)));
    if (k) list = [...list].sort((a, b) => { const x = get(a), y = get(b); const r = typeof x === 'string' || typeof y === 'string' ? String(x ?? '').localeCompare(String(y ?? '')) : (x ?? -Infinity) - (y ?? -Infinity); return up ? r : -r; });
    thead.querySelectorAll('th[data-k]').forEach((th) => {
      if (th.dataset.k === k) th.setAttribute('aria-sort', up ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    tbody.replaceChildren(...(list.length ? list.slice(0, limit).map((r) => el('tr', { class: onRow ? 'click' : '', onclick: onRow ? (e) => { if (!e.target.closest('button,select,input,a')) onRow(r); } : null },
      cols.map((cc) => el('td', { class: `${cc.l ? 'l' : ''} ${cc.wrap ? 'wrap' : ''}` }, cc.v ? cc.v(r) : r[cc.k] == null ? '—' : typeof r[cc.k] === 'number' ? n(r[cc.k]) : String(r[cc.k]))))) : [el('tr', {}, el('td', { class: 'l', colspan: cols.length }, el('span', { class: 'note' }, empty)))]));
    more.textContent = list.length > limit ? `Showing ${limit} of ${n(list.length)}.` : '';
  }
  draw();
  const wrap = el('div', { class: 'sec' });
  if (search) wrap.append(el('div', { class: 't-tools' }, el('input', { type: 'search', placeholder: search, 'aria-label': search, oninput: (e) => { q = e.target.value.toLowerCase(); draw(); } })));
  wrap.append(el('div', { class: 'tw' }, el('table', { class: 't' }, thead, tbody)), more);
  return wrap;
}
const sec = (h, q, ...kids) => el('section', { class: 'sec' }, h ? el('h3', {}, h) : null, q ? el('p', { class: 'q' }, q) : null, ...kids);
const card = (h, q, ...kids) => el('div', { class: 'card' }, h ? el('h4', {}, h) : null, q ? el('p', { class: 'q' }, q) : null, ...kids);
const legend = (items) => el('div', { class: 'legend' }, items.map(([l, c]) => el('span', {}, el('i', { style: `background:${c}` }), l)));
const head = (h, p, ...right) => el('div', { class: 'page-head' }, el('div', {}, el('h2', {}, h), p ? el('p', {}, p) : null), right.length ? el('div', { class: 'btns' }, right) : null);
const stat = (label, value, d, note, onClick) => el(onClick ? 'button' : 'div', { class: 'card kpi', type: onClick ? 'button' : null, onclick: onClick }, el('span', { class: 'label' }, label), el('span', { class: 'value' }, value), d || note ? el('span', { class: 'row' }, d || el('span'), note ? el('span', {}, note) : null) : null);
const caveat = (text) => el('p', { class: 'note' }, '⚠︎ ', text);

// ---------- state
const NAV = [
  { items: [['overview', 'Overview'], ['actions', 'Action Center'], ['members', 'Team Members'], ['reviews', 'Performance Reviews'], ['reports', 'Reports'], ['thanks', 'Thank-You Pages']] },
  { group: 'Team Activity', items: [['branches', 'Open Branches'], ['profile', 'Member Profiles'], ['compare', 'Compare Contributions'], ['trends', 'Activity Trends'], ['types', 'Contribution Types'], ['commits', 'Commits'], ['changes', 'Code Changes'], ['collaboration', 'Collaboration']] },
  { group: 'Code Health', items: [['ownership', 'Code Ownership'], ['knowledge', 'Knowledge Distribution'], ['bus', 'Bus Factor'], ['repositories', 'Repositories'], ['modules', 'Modules'], ['hotspots', 'File Hotspots'], ['risks', 'Technical Risks'], ['churn', 'Code Churn'], ['bugfix', 'Bug-Fix Indicators'], ['reverts', 'Reverts'], ['testing', 'Testing'], ['docs', 'Documentation']] },
  { group: 'Settings', items: [['s-repos', 'Git Repositories'], ['s-team', 'Roles and Teams'], ['s-identity', 'Identity Mapping'], ['s-exclude', 'Exclusion Rules'], ['s-metrics', 'Metric Configuration'], ['s-alerts', 'Alert Thresholds'], ['s-sync', 'Data Synchronization'], ['s-security', 'Security and Audit'], ['dictionary', 'Metric Dictionary']] },
];
const PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['thisWeek', 'This week'], ['lastWeek', 'Last week'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['last7', 'Last 7 days'], ['last30', 'Last 30 days'],
  ['last90', 'Last 90 days'], ['last180', 'Last 180 days'], ['last365', 'Last 365 days'], ['thisQuarter', 'Current quarter'], ['prevQuarter', 'Previous quarter'], ['thisYear', 'Current year'], ['lastYear', 'Previous year'], ['custom', 'Custom range']];
function presetRange(p, today = iso(new Date())) {
  const t = new Date(today + 'T12:00:00');
  const mon = addDays(today, -((t.getDay() + 6) % 7));
  const q0 = new Date(t.getFullYear(), Math.floor(t.getMonth() / 3) * 3, 1);
  switch (p) {
    case 'today': return [today, today];
    case 'yesterday': return [addDays(today, -1), addDays(today, -1)];
    case 'thisWeek': return [mon, today];
    case 'lastWeek': return [addDays(mon, -7), addDays(mon, -1)];
    case 'thisMonth': return [today.slice(0, 8) + '01', today];
    case 'lastMonth': { const f = new Date(t.getFullYear(), t.getMonth() - 1, 1); return [iso(f), iso(new Date(t.getFullYear(), t.getMonth(), 0))]; }
    case 'last7': return [addDays(today, -6), today];
    case 'last30': return [addDays(today, -29), today];
    case 'last90': return [addDays(today, -89), today];
    case 'last180': return [addDays(today, -179), today];
    case 'last365': return [addDays(today, -364), today];
    case 'thisQuarter': return [iso(q0), today];
    case 'prevQuarter': return [iso(new Date(q0.getFullYear(), q0.getMonth() - 3, 1)), iso(new Date(q0.getFullYear(), q0.getMonth(), 0))];
    case 'thisYear': return [`${t.getFullYear()}-01-01`, today];
    case 'lastYear': return [`${t.getFullYear() - 1}-01-01`, `${t.getFullYear() - 1}-12-31`];
    default: return null;
  }
}
const FILTERS = [['repos', 'Repository'], ['branch', 'Branch'], ['devs', 'Developer'], ['team', 'Team'], ['module', 'Module'], ['dir', 'Directory'], ['lang', 'Language'], ['ext', 'Extension'], ['type', 'Commit type']];
let S = { preset: 'last90', from: '', to: '', f: {} };
try { S = { ...S, ...JSON.parse(localStorage.getItem('ta-scope') || '{}') }; } catch { /* default */ }
let status = null, dict = {}, route = { page: 'overview', arg: {} }, renderSeq = 0;
let reviewTab = 'evidence';
let reviewDraft = null;

function scope() {
  const r = S.preset === 'custom' ? [S.from, S.to] : presetRange(S.preset);
  const f = S.f || {};
  return { from: r[0], to: r[1], repos: f.repos ? [f.repos] : [], branch: f.branch || '', devs: f.devs ? [f.devs] : [], team: f.team || '', module: f.module || '', dir: f.dir || '', lang: f.lang || '', ext: f.ext || '', type: f.type || '' };
}
const saveScope = () => localStorage.setItem('ta-scope', JSON.stringify(S));
const filterText = () => FILTERS.filter(([k]) => S.f && S.f[k]).map(([k, l]) => `${l}: ${S.f[k]}`).join(', ');

// ---------- shell
function buildNav() {
  $('nav').replaceChildren(...NAV.map(({ group, items }) => {
    const links = items.map(([id, label]) => el('a', { href: `#${id}`, 'data-page': id },
      label, id === 'actions' ? el('span', { class: 'badge', id: 'actionsBadge', hidden: true }) : null));
    if (!group) return el('div', { class: 'nav-links' }, links);
    return el('details', { class: 'nav-group', name: 'team-nav' }, el('summary', {}, group), el('div', { class: 'nav-links' }, links));
  }));
}
function markNav() {
  for (const a of $('nav').querySelectorAll('[data-page]')) {
    const active = a.dataset.page === route.page;
    if (active) {
      a.setAttribute('aria-current', 'page');
      const group = a.closest('details');
      if (group) group.open = true;
    } else {
      a.removeAttribute('aria-current');
    }
  }
}
function setSidebar(collapsed) {
  document.querySelector('.ta').classList.toggle('collapsed', collapsed);
  const button = $('navToggle');
  button.setAttribute('aria-expanded', String(!collapsed));
  button.setAttribute('aria-label', collapsed ? 'Show sidebar' : 'Hide sidebar');
  button.title = button.getAttribute('aria-label');
}
function buildTopbar() {
  $('preset').replaceChildren(...PRESETS.map(([v, l]) => el('option', { value: v, selected: v === S.preset }, l)));
  $('preset').onchange = (e) => { S.preset = e.target.value; if (S.preset === 'custom' && !S.from) { const r = presetRange('last90'); S.from = r[0]; S.to = r[1]; } saveScope(); syncDateUi(); render(); };
  $('from').onchange = (e) => { S.from = e.target.value; saveScope(); render(); };
  $('to').onchange = (e) => { S.to = e.target.value; saveScope(); render(); };
  syncDateUi();
  $('navToggle').onclick = () => {
    const collapsed = $('navToggle').getAttribute('aria-expanded') === 'true';
    setSidebar(collapsed);
    localStorage.setItem('ta-nav', collapsed ? '1' : '');
  };
  setSidebar(localStorage.getItem('ta-nav') === '1');
  $('filtersToggle').onclick = () => { const fb = $('filterbar'); fb.hidden = !fb.hidden; $('filtersToggle').setAttribute('aria-expanded', String(!fb.hidden)); };
  const theme = localStorage.getItem('ta-theme');
  if (theme) document.documentElement.dataset.theme = theme;
  $('themeBtn').onclick = () => {
    const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next; localStorage.setItem('ta-theme', next);
  };
  $('lockBtn').onclick = async () => { await call('ta.lock'); status.locked = true; toast('Private notes locked.'); render(); };
  $('syncBtn').onclick = () => runSync(false);
  $('panelClose').onclick = () => { $('panel').hidden = true; };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('panel').hidden = true; $('searchResults').hidden = true; } if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); $('search').focus(); } });
  setupSearch();
}
function syncDateUi() {
  $('custom').hidden = S.preset !== 'custom';
  $('from').value = S.from || ''; $('to').value = S.to || '';
  const sc = scope();
  const len = daysBetween(sc.from, sc.to) + 1;
  $('periodNote').textContent = `${fdate(sc.from)} – ${fdate(sc.to)} · vs previous ${len} day${len === 1 ? '' : 's'}`;
}
function buildFilters() {
  const o = status.options;
  const lists = { repos: o.repos, branch: o.branches, devs: o.devs, team: o.teams, module: o.modules, lang: o.langs, ext: o.exts, type: status.types.map(([k]) => k) };
  const label = (k, v) => (k === 'type' ? (status.types.find((t) => t[0] === v) || [v, v])[1] : v);
  const fb = $('filterbar');
  const count = FILTERS.filter(([key]) => S.f[key]).length;
  $('filterLabel').textContent = count ? `Filters (${count})` : 'Filters';
  fb.replaceChildren(...FILTERS.map(([k, l]) => {
    if (k === 'dir') return el('label', {}, l, el('input', { type: 'search', placeholder: 'e.g. src/payments/', value: S.f.dir || '', class: S.f.dir ? 'active' : '', onchange: (e) => { S.f.dir = e.target.value.trim(); saveScope(); buildFilters(); render(); } }));
    if (!lists[k] || (!lists[k].length && k !== 'team')) return null;
    return el('label', {}, l, el('select', { class: S.f[k] ? 'active' : '', onchange: (e) => { S.f[k] = e.target.value; saveScope(); buildFilters(); render(); } },
      el('option', { value: '' }, 'All'), lists[k].map((v) => el('option', { value: v, selected: S.f[k] === v }, label(k, v)))));
  }).filter(Boolean), Object.values(S.f).some(Boolean) ? el('button', { type: 'button', class: 'text-button', onclick: () => { S.f = {}; saveScope(); buildFilters(); render(); } }, 'Clear filters') : '');
}
function setStatus() {
  const s = status;
  const label = s.demo ? 'Demo data' : s.syncing ? 'Syncing…' : s.commits ? `${n(s.commits)} commits · ${s.range ? fdate(s.range.first) + ' – ' + fdate(s.range.last) : ''}` : 'No data yet';
  $('syncLabel').textContent = label;
  $('syncStatus').className = 'status' + (s.demo ? ' warn' : '');
  $('demoBanner').hidden = !s.demo;
  $('lockBtn').hidden = !s.hasPasscode || s.locked;
}
async function refreshStatus() {
  status = await call('ta.status');
  setStatus();
  buildFilters();
}
function showSyncProgress(p) {
  const pr = $('progress');
  pr.hidden = false;
  pr.querySelector('span').textContent = p.text;
  pr.querySelector('i').style.width = `${Math.round((p.frac || 0) * 100)}%`;
}
window.api.onProgress(showSyncProgress);
async function runSync(full, branchScope) {
  if ($('syncBtn').disabled) return;
  $('syncBtn').disabled = true;
  localStorage.removeItem('dismissed-warnings');
  showSyncProgress({ text: 'Starting…' });
  try {
    const res = await call('sync', { full, branchScope });
    if (res.warnings.length) errToast(res.warnings.join('\n'));
    else toast('Release Stats and Team Analytics updated.');
    await refreshStatus();
    await render();
  } catch (e) { errToast(e.message); } finally { $('progress').hidden = true; $('syncBtn').disabled = false; }
}

function setupSearch() {
  const box = $('search'), res = $('searchResults');
  let items = [], sel = -1;
  const show = () => {
    res.hidden = !items.length;
    res.replaceChildren(...items.map((it, i) => el('button', { type: 'button', role: 'option', 'aria-selected': String(i === sel), onclick: () => pick(it) }, el('span', { class: 'kind' }, it.kind), el('span', {}, it.label))));
  };
  const pick = (it) => {
    res.hidden = true; box.value = '';
    if (it.kind === 'developer') go('profile', { dev: it.label });
    else if (it.kind === 'module') openDrill(`Module ${it.label}`, { module: it.label }, { module: it.label });
    else if (it.kind === 'file') openDrill(it.label.split('/').pop(), { file: it.label });
    else if (it.kind === 'commit') openDrill('Commit', { ids: [it.id] });
  };
  box.addEventListener('input', debounce(async () => { items = box.value.trim().length < 2 ? [] : await call('ta.search', { q: box.value }).catch(() => []); sel = -1; show(); }, 180));
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); show(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); show(); e.preventDefault(); }
    if (e.key === 'Enter' && items[Math.max(0, sel)]) pick(items[Math.max(0, sel)]);
  });
  box.addEventListener('blur', () => setTimeout(() => { res.hidden = true; }, 200));
}

// ---------- drill-down panel
async function openDrill(heading, drill, extra = {}) {
  const panel = $('panel'), body = $('panelBody');
  panel.hidden = false;
  $('panelTitle').textContent = heading;
  body.replaceChildren(el('div', { class: 'skel' }, el('i'), el('i'), el('i')));
  try {
    const intro = [];
    if (extra.metric && dict[extra.metric]) intro.push(defCard(dict[extra.metric]));
    if (extra.module && !status.demo) intro.push(el('div', { class: 'btns' }, criticalitySelect(extra.module)));
    if (drill === null) { body.replaceChildren(...intro); return; }
    const r = await call('ta.commits', { scope: scope(), drill });
    body.replaceChildren(...intro, el('p', { class: 'note' }, `${n(r.total)} commit${r.total === 1 ? '' : 's'}${r.total > 500 ? ', newest 500 shown' : ''}. ${filterText() ? 'Filters: ' + filterText() + '.' : ''}`), ...r.commits.map(commitCard));
  } catch (e) { body.replaceChildren(errorState(e)); }
}
function defCard(m) {
  return el('div', { class: 'card' }, el('h4', {}, m.name, ' ', pill(m.category, 'accent')), el('p', {}, m.description),
    el('dl', { class: 'note', style: 'display:grid;grid-template-columns:auto 1fr;gap:.125rem .5rem;margin-top:.375rem' },
      [['Formula', m.formula], ['Source', m.source], ['Unit', m.unit], ['Confidence', m.confidence], ['Interpretation', m.interpretation], ['Limitations', m.limitations], ['Can mislead when', m.misleading], ['Use', m.use]].flatMap(([k, v]) => [el('dt', { style: 'font-weight:650' }, k), el('dd', { style: 'margin:0' }, v)])));
}
function commitCard(c) {
  const typeSel = status.demo ? pill(typeLabel(c.type)) : el('select', { 'aria-label': 'Commit type', style: 'min-height:1.5rem;font-size:.72rem;padding:0 .25rem', onchange: async (e) => {
    await call('ta.override', { repoId: c.repoId, hash: c.hash, type: e.target.value }); toast('Classification saved. Pages update on the next view.'); await refreshStatus(); } },
  el('option', { value: '' }, `Automatic (${typeLabel(c.type)})`), status.types.map(([k, l]) => el('option', { value: k, selected: c.confidence === 'manual' && c.type === k }, l)));
  return el('div', { class: 'commit' }, el('div', { class: 's' }, c.subject || '(no message)'),
    el('div', { class: 'm' }, who(c.dev, () => go('profile', { dev: c.dev })), el('span', { class: 'mono' }, c.short), el('span', {}, fdate(c.date)), el('span', {}, c.repo), el('span', {}, `${n(c.size)} lines`), pill(`${c.confidence} confidence`, c.confidence === 'high' || c.confidence === 'manual' ? 'ok' : c.confidence === 'medium' ? 'medium' : '')),
    el('div', { class: 'm' }, typeSel, el('span', { class: 'note' }, c.reason), c.coauthors && c.coauthors.length ? el('span', { class: 'note' }, `Co-authors: ${c.coauthors.join(', ')}`) : null),
    el('details', {}, el('summary', {}, `${c.files.length + c.moreFiles} files`), c.body ? el('pre', {}, c.body) : null,
      el('div', { class: 'files' }, c.files.map((f) => el('span', {}, `${f.status} ${f.old ? f.old + ' → ' : ''}${f.path}  +${f.add} −${f.del}`)), c.moreFiles ? el('span', {}, `…and ${c.moreFiles} more`) : null)));
}
const typeLabel = (k) => (status.types.find((t) => t[0] === k) || [k, k])[1];
function criticalitySelect(module) {
  const cur = (status.criticality || {})[module] || 'normal';
  return el('label', { class: 'note' }, 'Criticality ', el('select', { onchange: async (e) => { await call('ta.criticality', { module, level: e.target.value }); toast(`${module}: ${e.target.value}`); } },
    ['normal', 'high', 'critical'].map((l) => el('option', { value: l, selected: l === cur }, l))));
}

function scaleCharts() {
  for (const s of document.querySelectorAll('svg.chart, svg.heat')) { const w = s.viewBox.baseVal.width; if (w && s.clientWidth) s.style.setProperty('--k', s.clientWidth / w); }
}
window.addEventListener('resize', debounce(scaleCharts, 150));

// ---------- page plumbing
const skeleton = () => el('div', { class: 'skel' }, el('div', { class: 'grid' }, el('i'), el('i'), el('i'), el('i')), el('i', { class: 'tall' }), el('i', { class: 'tall' }));
const errorState = (e) => el('div', { class: 'state error' }, el('h3', {}, 'Something went wrong'), el('p', {}, e.message), el('button', { type: 'button', onclick: () => render() }, 'Try again'));
const emptyState = (h, p, ...actions) => el('div', { class: 'state' }, el('h3', {}, h), el('p', {}, p), el('div', { class: 'btns' }, actions));
const view = (page, arg) => call('ta.view', { page, scope: scope(), arg });
function go(page, arg = {}) {
  const q = new URLSearchParams(arg).toString();
  location.hash = page + (q ? '?' + q : '');
}
function parseHash() {
  const [p, q] = location.hash.slice(1).split('?');
  return { page: p || 'overview', arg: Object.fromEntries(new URLSearchParams(q || '')) };
}
async function render() {
  route = parseHash();
  markNav();
  const showScope = !route.page.startsWith('s-') && !['dictionary', 'thanks', 'branches'].includes(route.page);
  $('scopebar').hidden = !showScope;
  $('filterbar').hidden = !showScope || $('filtersToggle').getAttribute('aria-expanded') === 'false';
  syncDateUi();
  const seq = ++renderSeq;
  const page = $('page');
  page.replaceChildren(skeleton());
  try {
    const fn = PAGES[route.page] || PAGES.overview;
    const nodes = await fn(route.arg);
    if (seq !== renderSeq) return;
    page.replaceChildren(...[nodes].flat(Infinity).filter(Boolean));
    page.scrollTop = 0;
    scaleCharts();
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e.message === 'LOCKED') page.replaceChildren(unlockForm());
    else page.replaceChildren(errorState(e));
  }
}
const noData = () => {
  if (status.commits || status.demo) return null;
  const ready = status.configured.length > 0;
  return emptyState(ready ? 'Sync your repositories' : 'Start with a Git repository',
    ready ? 'Read commit history from your configured branches to see team activity and prepare reviews.' : 'Add a local clone to see team activity, code ownership, and review evidence.',
    el('button', { type: 'button', class: 'primary', onclick: () => ready ? runSync(false) : go('s-repos') }, ready ? 'Sync all' : 'Add Repository'),
    el('button', { type: 'button', onclick: () => setDemo(true) }, 'Try Sample Data'));
};
function branchSyncCard() {
  const s = status.settings;
  const current = s.allBranches ? 'all' : s.includeOpen ? 'open' : 'configured';
  const mode = el('select', { 'aria-label': 'Branch scope' },
    [['configured', 'Configured branches only'], ['all', 'Sync all branches'], ['open', 'Include open branches']].map(([value, label]) =>
      el('option', { value, selected: value === current }, label)));
  const days = el('input', { type: 'number', min: '0', max: '365000', step: '1', required: true, style: 'width:7rem', 'aria-label': 'Branch activity limit in days' });
  const limit = el('label', { class: 'check-field' }, 'Active within', days, 'days');
  const description = el('p', { class: 'note' });
  const update = () => {
    limit.hidden = mode.value === 'configured';
    days.value = mode.value === current ? s.branchDays ?? (current === 'open' ? 90 : 0) : 0;
    description.textContent = mode.value === 'configured' ? 'Reads the branches listed for each repository.' :
      (mode.value === 'all' ? 'Includes every local and remote branch.' : 'Adds unmerged feature branches to your configured branches.') +
      ' Enter 0 for no limit. A positive number limits extra branches by their latest commit. Configured branches always sync.';
  };
  mode.onchange = update;
  update();
  const save = el('button', { type: 'button', class: 'primary', onclick: async () => {
    if (!days.reportValidity()) return;
    save.disabled = true;
    try { await runSync(false, { mode: mode.value, days: days.valueAsNumber }); }
    finally { save.disabled = false; }
  } }, 'Save and sync');
  return el('div', { class: 'card form' }, el('h4', {}, 'Branch sync'),
    el('div', { class: 'btns' }, mode, limit, save), description,
    el('p', { class: 'note' }, 'Applies to Team Analytics across all repositories. Release Stats keeps its selected branches.'));
}
async function setDemo(on) { await call('ta.settings', { demo: on }); await refreshStatus(); render(); }

// ---------- pages
const KPI_FMT = { revertRate: pct, churnRate: pct, concentration: pct, perActive: n1, avgSize: n, medianSize: n, added: short, deleted: short, net: short };
const KPI_DRILL = { commits: {}, fixes: { type: 'bugfix' }, features: { type: 'feature' }, refactors: { type: 'refactor' }, revertRate: { type: 'revert' }, testChanges: { kind: 'tests' }, docChanges: { kind: 'docs' }, avgSize: { kind: 'large' }, medianSize: { kind: 'large' } };
const KPI_PAGE = { contributors: 'members', active: 'members', repositories: 'repositories', concentration: 'knowledge', highRisk: 'hotspots', busFactor: 'bus', churnRate: 'churn', files: 'changes', added: 'changes', deleted: 'changes', net: 'changes', activeDays: 'trends', perActive: 'members' };
const KPI_CAT = { fixes: 'Estimated', features: 'Estimated', refactors: 'Estimated', busFactor: 'Estimated', highRisk: 'Estimated', concentration: 'Calculated' };
const PAGES = {
  async overview() {
    const empty = noData(); if (empty) return empty;
    const v = await view('overview');
    const headline = new Set(['commits', 'active', 'repositories', 'highRisk']);
    const kpi = (k) => {
      const f = KPI_FMT[k.key] || n;
      const rate = ['revertRate', 'churnRate', 'concentration'].includes(k.key);
      return el('button', { type: 'button', class: 'card kpi', onclick: () => (KPI_PAGE[k.key] && !KPI_DRILL[k.key] ? (openDrill(k.label, null, { metric: k.key }), go(KPI_PAGE[k.key])) : openDrill(k.label, KPI_DRILL[k.key] || {}, { metric: k.key })), title: (dict[k.key] || {}).description || k.label },
        el('span', { class: 'label' }, k.label, KPI_CAT[k.key] ? el('span', { class: 'cat' }, KPI_CAT[k.key]) : null),
        el('span', { class: 'value' }, f(k.value)),
        el('span', { class: 'row' }, el('span', {}, delta(k.value, k.prev, k.good, { rate }), ' ', el('span', { class: 'note' }, `prev ${f(k.prev)}`)), k.spark ? spark(k.spark) : null),
        k.small ? el('span', { class: 'note' }, 'Small sample') : null);
    };
    const labels = v.weekly.map((w) => w.key.slice(5));
    const acts = v.actions;
    return [
      head('Team Overview'),
      el('div', { class: 'task-links' },
        [['actions', 'Review Signals', 'Open Action Center items'], ['members', 'Explore the Team', 'Find contributors and their work'], ['reviews', 'Prepare a Review', 'See Git evidence and saved assessments']].map(([id, label, detail]) =>
          el('a', { href: `#${id}` }, el('strong', {}, label), el('span', {}, detail)))),
      sec('Activity at a glance', null, el('div', { class: 'grid headline-grid' }, v.kpis.filter((k) => headline.has(k.key)).map(kpi))),
      el('div', { class: 'cols' },
        card('Commits and contributors per week', 'Is activity steady, rising or falling?', legend([['Commits', 'var(--accent)'], ['Contributors', 'var(--c2)']]),
          lineChart(labels, [{ name: 'Commits', color: 'var(--accent)', values: v.weekly.map((w) => w.commits) }, { name: 'Contributors', color: 'var(--c2)', values: v.weekly.map((w) => w.contributors) }], { onClick: (i) => openDrill(`Week of ${fdate(v.weekly[i].key)}`, { week: v.weekly[i].key }) })),
        card('What kind of work?', 'Commit types, estimated from messages and files.', hbars(v.typeMix.map(([l, c, k]) => ({ label: l, value: c, onClick: () => openDrill(l, { type: k }) }))))),
      el('div', { class: 'cols' },
        card('Needs your attention', 'Open items from the Action Center.', acts.length ? el('div', { class: 'commits' }, acts.map((a) => el('button', { type: 'button', onclick: () => go('actions') }, pill(a.priority, a.priority), el('span', {}, a.title)))) : el('p', { class: 'note' }, 'Nothing open.'), el('button', { type: 'button', class: 'text-button', onclick: () => go('actions') }, 'Open the Action Center →')),
        card('Where did the changes go?', 'Commits by repository.', hbars(v.repoBars.map(([r, c]) => ({ label: r, value: c, onClick: () => openDrill(r, { repo: r }) }))))),
      el('details', { class: 'more-metrics' }, el('summary', {}, 'More Metrics'), el('div', { class: 'grid' }, v.kpis.filter((k) => !headline.has(k.key)).map(kpi))),
      sec('What changed', null, summaryCards(v.summary.lines.slice(0, 6))),
      v.changes.length ? sec('Significant activity changes', 'Developers, repositories and modules whose commits changed by 50% or more (and at least 10 commits). Ask for context before drawing conclusions.',
        table([{ k: 'kind', h: 'Kind', l: true }, { k: 'name', h: 'Name', l: true }, { k: 'prev', h: 'Previous' }, { k: 'now', h: 'Current' }, { k: 'change', h: 'Change', v: (r) => (r.change == null ? 'new' : `${r.change > 0 ? '+' : ''}${Math.round(r.change * 100)}%`) }], v.changes, { key: 'now' })) : null,
    ];
  },

  async actions() {
    const empty = noData(); if (empty) return empty;
    const v = await view('actions');
    let filter = sessionStorage.getItem('ta-act') || 'open', cat = '';
    const list = el('div', { class: 'sec' });
    const counts = () => ({ open: v.list.filter((i) => ['new', 'acknowledged', 'follow-up'].includes(i.status)).length, all: v.list.length, dismissed: v.list.filter((i) => i.status === 'dismissed').length, resolved: v.list.filter((i) => i.status === 'resolved').length });
    const tabs = el('div', { class: 'tabs small', role: 'group', 'aria-label': 'Status' });
    const cats = [...new Set(v.list.map((i) => i.category))];
    const catSel = el('select', { 'aria-label': 'Category', onchange: (e) => { cat = e.target.value; draw(); } }, el('option', { value: '' }, 'All categories'), cats.map((c) => el('option', { value: c }, c)));
    function draw() {
      const c = counts();
      tabs.replaceChildren(...[['open', 'Open'], ['all', 'All'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed']].map(([k, l]) => el('button', { type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; sessionStorage.setItem('ta-act', k); draw(); } }, `${l} (${c[k]})`)));
      const shown = v.list.filter((i) => (filter === 'all' || (filter === 'open' ? ['new', 'acknowledged', 'follow-up'].includes(i.status) : i.status === filter)) && (!cat || i.category === cat));
      list.replaceChildren(...(shown.length ? shown.map(insightCard) : [emptyState('Nothing here', filter === 'open' ? 'No open observations for this period and these filters.' : 'No observations with this status.')]));
      const b = $('actionsBadge'); if (b) { b.hidden = !c.open; b.textContent = c.open; }
    }
    function insightCard(i) {
      const note = el('textarea', { rows: 2, placeholder: 'Private manager notes', 'aria-label': 'Manager notes', style: 'width:100%' }); note.value = i.note || '';
      const follow = el('input', { type: 'text', placeholder: 'Follow-up action', 'aria-label': 'Follow-up action', value: i.followUp || '', style: 'flex:1 1 14rem' });
      const date = el('input', { type: 'date', 'aria-label': 'Review date', value: i.reviewDate || '' });
      const set = async (patch) => { const r = await call('ta.insight', { id: i.id, patch }); Object.assign(i, { status: r.status, note: r.note || '', reviewDate: r.review_date || '', followUp: r.follow_up || '' }); draw(); toast('Saved.'); };
      return el('article', { class: `card insight ${i.priority} ${['dismissed', 'resolved'].includes(i.status) ? 'dim' : ''}` },
        el('div', { class: 'ih' }, el('h4', {}, i.title), pill(i.priority, i.priority), pill(i.category, 'accent'), pill(`confidence: ${i.confidence}`), pill(i.status)),
        el('p', {}, i.description),
        i.evidence && i.evidence.length ? el('ul', {}, i.evidence.map((x) => el('li', {}, x))) : null,
        el('div', { class: 'note' }, [i.repo && `Repository: ${i.repo}`, i.module && `Module: ${i.module}`, `Detected ${fdate(i.detected)}`, i.firstSeen && `first seen ${fdate(String(i.firstSeen).slice(0, 10))}`].filter(Boolean).join(' · ')),
        i.people.length ? el('div', { class: 'btns' }, i.people.map((p) => who(p, () => go('profile', { dev: p })))) : null,
        i.commits.length ? el('div', { class: 'commits' }, i.commits.map((c) => el('button', { type: 'button', onclick: () => openDrill('Commit', { ids: [c.id] }) }, el('span', { class: 'mono' }, c.short), el('span', {}, fdate(c.date)), el('span', {}, c.dev), el('span', {}, (c.subject || '').slice(0, 90))))) : null,
        el('p', {}, el('strong', {}, 'Suggested action: '), i.action),
        el('div', { class: 'act' }, el('button', { type: 'button', onclick: () => set({ status: 'acknowledged' }) }, 'Acknowledge'), el('button', { type: 'button', onclick: () => set({ status: 'resolved' }) }, 'Resolve'),
          el('button', { type: 'button', onclick: () => set({ status: 'dismissed' }) }, 'Dismiss'), i.status !== 'new' ? el('button', { type: 'button', class: 'quiet', onclick: () => set({ status: 'new' }) }, 'Reopen') : null),
        el('div', { class: 'act' }, follow, el('label', { class: 'note' }, 'Review on ', date)), note,
        el('div', { class: 'act' }, el('button', { type: 'button', class: 'primary', onclick: () => set({ note: note.value, followUp: follow.value, reviewDate: date.value, ...(follow.value && i.status === 'new' ? { status: 'follow-up' } : {}) }) }, 'Save notes')));
    }
    draw();
    return [head("Manager's Action Center", 'Observations from git history: risks to look into, work to recognize and changes that need context. Each shows its evidence and how confident the app is. Nothing here is a judgement of a person; Git cannot show motivation or circumstances.', tabs, catSel), list];
  },

  async members() {
    const empty = noData(); if (empty) return empty;
    const v = await view('members');
    return [head('Team Members', 'Everyone with commits in the period. Select a person for their profile. Columns are activity indicators, not performance; there is no ranking.'),
      table([{ k: 'dev', h: 'Member', l: true, v: (r) => who(r.dev) }, { k: 'team', h: 'Team', l: true }, { k: 'commits', h: 'Commits' }, { k: 'prevCommits', h: 'vs previous', v: (r) => delta(r.commits, r.prevCommits, 0) },
        { k: 'activeDays', h: 'Active days' }, { k: 'weeksActive', h: 'Weeks active', v: (r) => pct(r.weeksActive) }, { k: 'medianSize', h: 'Median size' }, { k: 'add', h: 'Added', v: (r) => short(r.add) }, { k: 'del', h: 'Deleted', v: (r) => short(r.del) },
        { k: 'modules', h: 'Modules' }, { k: 'repos', h: 'Repos' }, { k: 'fixes', h: 'Fixes' }, { k: 'tests', h: 'Test commits' }, { k: 'last', h: 'Last commit', v: (r) => fdate(r.last) }, { k: 'weekly', h: 'Weekly', s: false, v: (r) => spark(r.weekly) }],
      v.list, { key: 'dev', asc: true, onRow: (r) => go('profile', { dev: r.dev }), search: 'Find a member' })];
  },

  async profile(arg) {
    const empty = noData(); if (empty) return empty;
    const devs = status.options.devs;
    const dev = arg.dev || devs[0];
    const picker = el('select', { 'aria-label': 'Member', onchange: (e) => go('profile', { dev: e.target.value }) }, devs.map((d) => el('option', { value: d, selected: d === dev }, d)));
    if (!dev) return emptyState('No members', 'No contributors in the data.');
    const p = await view('profile', { dev });
    const t = p.totals, tp = p.prevTotals;
    const sc = scope();
    const bySection = {};
    for (const x of p.summary) (bySection[x.section] = bySection[x.section] || []).push(x);
    return [
      head(p.dev, `Profile from git history, ${fdate(sc.from)} – ${fdate(sc.to)}. Compare with this person's own earlier periods first.`, picker, el('button', { type: 'button', onclick: () => go('compare', { kind: 'developer', names: dev }) }, 'Compare'), el('button', { type: 'button', onclick: () => go('reviews', { dev }) }, 'Prepare review'), el('button', { type: 'button', onclick: () => go('thanks', { dev }) }, 'Thank-you page')),
      sec('A. General', null, el('div', { class: 'cols' },
        card('Identity', null, el('p', {}, el('strong', {}, 'First seen '), fdate(p.first), ' · ', el('strong', {}, 'last seen '), fdate(p.last)),
          el('p', { class: 'note' }, 'Emails: ', p.emails.map((e) => `${e.email} (${e.commits})`).join(', ')), el('p', { class: 'note' }, 'Names in git: ', p.names.map((e) => `${e.name} (${e.commits})`).join(', ')),
          el('p', { class: 'note' }, 'Repositories: ', p.repos.map((r) => `${r.repo} (${r.commits} commits, ${pct(r.share)} of its commits)`).join(', ') || '—')),
        card('Main languages', 'By lines changed in the period.', hbars(p.langs.map(([l, v]) => ({ label: l, value: v })), short)),
        card('Main modules', 'Lines changed, and share of each module\'s change volume.', hbars(p.modules.slice(0, 10).map((m) => ({ label: m.module, value: m.lines, note: `${pct(m.share)} of module`, onClick: () => openDrill(m.module, { module: m.module, dev }) })), short))),
        card('Contribution timeline', 'Commits per month, all observed history (up to 24 months).', lineChart(p.timeline.map((m) => m.key), [{ name: 'Commits', color: 'var(--accent)', values: p.timeline.map((m) => m.commits) }], { height: 160, onClick: (i) => openDrill(p.timeline[i].key, { month: p.timeline[i].key, dev }) }))),
      sec('B. Activity', 'Current period with the previous one underneath.', el('div', { class: 'grid' },
        stat('Commits', n(t.commits), delta(t.commits, tp.commits), `prev ${n(tp.commits)}`, () => openDrill(`${dev}: commits`, { dev })), stat('Per week', n1(p.perWeek), null, `per month ${n1(p.perMonth)}`), stat('Active days', n(t.activeDays), delta(t.activeDays, tp.activeDays), `prev ${n(tp.activeDays)}`),
        stat('Weeks with commits', pct(p.weeksActive), null, 'consistency'), stat('Average size', n(t.avgSize), null, `median ${n(t.medianSize)}`), stat('Files changed', n(t.files), delta(t.files, tp.files)),
        stat('Lines added', short(t.added), delta(t.added, tp.added)), stat('Lines deleted', short(t.deleted), delta(t.deleted, tp.deleted)), stat('Net change', short(t.net)), stat('Churn', pct(t.churnRate), delta(t.churnRate, tp.churnRate, 0, { rate: true }))),
        el('div', { class: 'cols' }, card('Commits per week', null, lineChart(p.weekly.map((w) => w.key.slice(5)), [{ name: 'Commits', color: 'var(--accent)', values: p.weekly.map((w) => w.commits) }], { height: 150, onClick: (i) => openDrill(`Week of ${p.weekly[i].key}`, { week: p.weekly[i].key, dev }) })),
          card('Commit days', 'Darker = more commits that day.', calendar(p.calendar, sc.from, sc.to, (d) => openDrill(fdate(d), { day: d, dev }))))),
      sec('C. Contribution types', 'Estimated from Conventional Commit prefixes, message keywords and file paths. Open a type to see each commit\'s confidence and correct it.',
        table([{ k: 'label', h: 'Type', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(`${dev}: ${r.label}`, { dev, type: r.type }) }, r.label) }, { k: 'now', h: 'Current' }, { k: 'prev', h: 'Previous' }, { k: 'd', h: 'Change', s: (r) => r.now - r.prev, v: (r) => delta(r.now, r.prev) },
          { k: 'conf', h: 'Confidence (high / medium / low)', s: false, v: (r) => `${r.conf.high || 0} / ${r.conf.medium || 0} / ${(r.conf.low || 0) + (r.conf.manual ? ` (+${r.conf.manual} manual)` : '')}` }], p.types, { key: 'now' })),
      sec('D. Technical contribution', null, el('div', { class: 'grid' }, stat('Modules', n(p.crossModule)), stat('Repositories', n(p.crossRepo)), stat('Diversity', `${Math.round(p.diversity * 100)} / 100`, null, '0 = one module'),
        stat('Test commits', n(p.contributions.tests), null, null, () => openDrill(`${dev}: tests`, { dev, kind: 'tests' })), stat('Documentation commits', n(p.contributions.docs), null, null, () => openDrill(`${dev}: docs`, { dev, kind: 'docs' })),
        stat('Refactoring', n(p.contributions.refactors), null, 'estimated', () => openDrill(`${dev}: refactoring`, { dev, type: 'refactor' })), stat('Maintenance', n(p.contributions.maintenance), null, 'incl. config and dependencies')),
        el('div', { class: 'cols' },
          card('Most modified files', '★ = changed 10+ times by the team in this period.', table([{ k: 'path', h: 'File', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill(r.path.split('/').pop(), { file: r.path, dev }) }, (r.hot ? '★ ' : '') + r.path) }, { k: 'changes', h: 'Changes' }], p.topFiles, { key: 'changes' })),
          card('Historical ownership', 'Modules where this person made the largest share of changes (period).', p.owned.length ? hbars(p.owned.map((o) => ({ label: o.module, value: o.share, note: `${o.changes} changes`, onClick: () => openDrill(o.module, { module: o.module }) })), pct, 1) : el('p', { class: 'note' }, 'Not the main contributor to any module with enough changes.')),
          card('Changes to hotspot files', 'Files flagged medium or high risk in Repository Health that this person changed.', p.hotTouched.length ? hbars(p.hotTouched.map((h) => ({ label: h.path.split('/').pop(), value: h.score, note: h.why.join(', '), onClick: () => openDrill(h.path, { file: h.path }) })), (x) => x.toFixed(2), 1) : el('p', { class: 'note' }, 'None.')))),
      sec('E. Historical trends', 'Rolling windows ending on the last day of the period, each against the window before it.',
        table([{ k: 'days', h: 'Window', l: true, v: (r) => `Last ${r.days} days` }, { k: 'commits', h: 'Commits' }, { k: 'prevCommits', h: 'Window before' }, { k: 'x', h: 'Change', s: false, v: (r) => delta(r.commits, r.prevCommits) }, { k: 'lines', h: 'Lines' }, { k: 'activeDays', h: 'Active days' }, { k: 'modules', h: 'Modules' }], p.windows, { key: 'days', asc: true }),
        el('div', { class: 'cols' }, card('New areas this period', null, el('p', {}, p.newMods.join(', ') || 'None')), card('Areas not touched this period', 'Worked on in the previous period only.', el('p', {}, p.droppedMods.join(', ') || 'None')))),
      sec('F. Management summary', 'Each statement shows its evidence and commits. Statements are observations to discuss, not conclusions.',
        el('div', { class: 'cols' }, Object.entries(bySection).map(([s, items]) => card(s, null, items.map((x) => el('div', { style: 'margin-bottom:.5rem' }, el('p', {}, x.text), el('p', { class: 'note' }, 'Evidence: ', x.evidence),
          x.commits.length ? el('div', { class: 'commits' }, x.commits.map((c) => el('button', { type: 'button', onclick: () => openDrill('Commit', { ids: [c.id] }) }, el('span', { class: 'mono' }, c.short), el('span', {}, (c.subject || '').slice(0, 70))))) : null)))))),
    ];
  },

  async compare(arg) {
    const empty = noData(); if (empty) return empty;
    const kind = arg.kind || 'developer';
    const limit = 6;
    const names = [...new Set((arg.names || '').split('|').filter(Boolean))].slice(0, limit);
    const v = await view('compare', { kind, names });
    const kinds = [['developer', 'Contributors'], ['repository', 'Repositories'], ['module', 'Modules']];
    const options = [...new Set([...names, ...v.options])];
    const chooser = el('div', { class: 'card compare-picker' },
      el('div', { class: 'compare-heading' }, el('h3', {}, 'Choose what to compare'), el('span', { class: 'note' }, `${names.length} of ${limit} selected`)),
      el('input', { type: 'search', placeholder: 'Find in list', 'aria-label': 'Filter comparison choices', oninput: (e) => {
        for (const label of chooser.querySelectorAll('label')) label.hidden = !label.textContent.toLowerCase().includes(e.target.value.toLowerCase());
      } }),
      el('div', { class: 'compare-choices' }, options.map((name) => el('label', {},
        el('input', { type: 'checkbox', checked: names.includes(name), disabled: names.length >= limit && !names.includes(name), onchange: (e) => {
          const next = e.target.checked ? [...names, name] : names.filter((selected) => selected !== name);
          go('compare', { kind, names: next.join('|') });
        } }), name))));
    const rows = [['commits', 'Commits', n], ['lines', 'Lines changed', short], ['medianSize', 'Median commit size', n], ['consistency', 'Weeks with commits', pct], ['churn', 'Churn (deleted ÷ added)', pct], ['shortTerm', 'Short-term churn', pct],
      ['features', 'Feature commits (est.)', n], ['fixes', 'Bug-fix commits (est.)', n], ['refactors', 'Refactoring (est.)', n], ['tests', 'Test commits', n], ['docs', 'Documentation commits', n], ['modules', 'Modules touched', n], ['diversity', 'Diversity (0–1)', (x) => (x == null ? '—' : x.toFixed(2))], ['shared', 'Files shared with others', n]];
    const cols = [{ k: 'm', h: 'Metric', l: true }, ...v.list.flatMap((x, i) => [{ k: 'a' + i, h: x.name }, { k: 'p' + i, h: 'own previous', title: 'Same metric in the previous period (own baseline)' }]), v.teamMedian ? { k: 'med', h: 'Team median' } : null].filter(Boolean);
    const data = rows.map(([k, l, f]) => { const r = { m: l }; v.list.forEach((x, i) => { r['a' + i] = el('span', {}, f(x.now[k]), ' ', delta(x.now[k], x.prev[k], 0, { rate: ['consistency', 'churn', 'shortTerm', 'diversity'].includes(k) })); r['p' + i] = f(x.prev[k]); }); if (v.teamMedian) r.med = f(v.teamMedian[k]); return r; });
    const cl = cols.map((c) => ({ ...c, s: false, v: (r) => r[c.k] ?? '—' }));
    const selected = v.list.map((item, index) => ({ ...item, color: `var(--compare-${index + 1})` }));
    const plot = el('div');
    function drawComparison(showPrevious) {
      const current = selected.map(({ name, color, now }) => ({ name, color, values: now.weekly }));
      const previous = showPrevious ? selected.map(({ name, color, prev }) => ({ name: `${name} (previous)`, color, values: prev.weekly, dash: true })) : [];
      const series = [...previous, ...current];
      const weeks = Array.from({ length: Math.max(0, ...series.map((s) => s.values.length)) }, (_, i) => `W${i + 1}`);
      const chart = lineChart(weeks, series, { height: 230, yLabel: `Weekly commits for ${selected.map((item) => item.name).join(', ')}` });
      chart.classList.add('compare-chart');
      plot.replaceChildren(chart);
    }
    if (selected.length) drawComparison(false);
    return [
      head('Contribution Comparison', 'Compare weekly activity and the kinds of work behind it.', el('div', { class: 'tabs small', role: 'group', 'aria-label': 'Compare by' }, kinds.map(([k, l]) => el('button', { type: 'button', 'aria-pressed': String(k === kind), onclick: () => go('compare', { kind: k }) }, l)))),
      chooser,
      selected.length ? [
        el('section', { class: 'card compare-trends' },
          el('div', { class: 'compare-heading' }, el('h3', {}, 'Weekly Commits'),
            el('label', { class: 'compare-period' },
              el('input', { type: 'checkbox', onchange: (e) => drawComparison(e.target.checked) }),
              el('span', { class: 'compare-dash', 'aria-hidden': 'true' }), 'Show previous period')),
          legend(selected.map(({ name, color }) => [name, color])), plot),
        sec('Comparison Metrics', null, table(cl, data, { key: null })),
        card('Kinds of work', 'Commit counts by estimated type.', columns(v.list.map((x) => x.name.slice(0, 18)), [['features', 'Features', 'var(--c1)'], ['fixes', 'Bug fixes', 'var(--c4)'], ['refactors', 'Refactoring', 'var(--c2)'], ['tests', 'Test commits', 'var(--c5)'], ['docs', 'Docs', 'var(--c3)']].map(([k, l, c]) => ({ name: l, color: c, values: v.list.map((x) => x.now[k]) })), { height: 200 }))]
        : emptyState('No selections yet', 'Select contributors, repositories, or modules above to see their trends.'),
    ];
  },

  async trends(arg) {
    const empty = noData(); if (empty) return empty;
    const v = await view('trends');
    const unit = arg.unit || 'week';
    const ser = { day: v.daily, week: v.weekly, month: v.monthly, quarter: v.quarterly }[unit];
    const lab = (k) => (unit === 'week' || unit === 'day' ? k.slice(5) : k);
    const drillOf = (k) => (unit === 'day' ? { day: k } : unit === 'week' ? { week: k } : unit === 'month' ? { month: k } : {});
    const sc = scope();
    const repos = Object.keys(v.repoMonthly);
    const months = v.monthly.map((m) => m.key);
    return [
      head('Activity Trends', 'How engineering activity changes over time. Activity is not productivity or value.', el('div', { class: 'tabs small' }, [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['quarter', 'Quarterly']].map(([k, l]) => el('button', { type: 'button', 'aria-pressed': String(k === unit), onclick: () => go('trends', { unit: k }) }, l)))),
      card('Commits and active contributors', 'Is activity steady? Select a point for its commits.', legend([['Commits', 'var(--accent)'], ['Active contributors', 'var(--c2)'], ...(unit === 'week' ? [['Commits, previous period', 'var(--c7)']] : [])]),
        lineChart(ser.map((x) => lab(x.key)), [{ name: 'Commits', color: 'var(--accent)', values: ser.map((x) => x.commits) }, { name: 'Active contributors', color: 'var(--c2)', values: ser.map((x) => x.contributors) }, ...(unit === 'week' ? [{ name: 'Previous period', color: 'var(--c7)', values: v.prevWeekly.map((x) => x.commits), dash: true }] : [])], { onClick: (i) => openDrill(lab(ser[i].key), drillOf(ser[i].key)) })),
      el('div', { class: 'cols' },
        card('Additions vs deletions', 'Lines per ' + unit + '.', legend([['Added', 'var(--c2)'], ['Deleted', 'var(--c4)']]), columns(ser.map((x) => lab(x.key)), [{ name: 'Added', color: 'var(--c2)', values: ser.map((x) => x.add) }, { name: 'Deleted', color: 'var(--c4)', values: ser.map((x) => x.del) }], { height: 200, fmt: short })),
        card('Net code growth', 'Cumulative lines added minus deleted.', lineChart(v.growth.map((g) => g.key), [{ name: 'Net lines', color: 'var(--accent)', values: v.growth.map((g) => g.net) }], { height: 200, fmt: short }))),
      el('div', { class: 'cols' },
        card('Files changed', 'Distinct files changed per ' + unit + '.', lineChart(ser.map((x) => lab(x.key)), [{ name: 'Files', color: 'var(--c5)', values: ser.map((x) => x.files) }], { height: 170 })),
        card('Repository activity', 'Commits per month by repository.', legend(repos.map((r) => [r, colorOf(r)])), lineChart(months, repos.map((r) => ({ name: r, color: colorOf(r), values: months.map((m) => v.repoMonthly[r][m] || 0) })), { height: 170 }))),
      card('Calendar', 'Commits per day. Select a day for its commits.', calendar(v.calendar, sc.from, sc.to, (d) => openDrill(fdate(d), { day: d }))),
      el('div', { class: 'cols' },
        card('Contribution distribution: people', 'Commits per person. Concentration is about risk, not merit.', hbars(v.devCommits.slice(0, 20).map(([d, c]) => ({ label: d, value: c, color: colorOf(d), onClick: () => go('profile', { dev: d }) })))),
        card('Contribution distribution: modules', 'Commits touching each module.', hbars(v.moduleCommits.slice(0, 20).map(([m, c]) => ({ label: m, value: c, onClick: () => openDrill(m, { module: m }, { module: m }) }))))),
      el('div', { class: 'grid' },
        stat('Top 20% share', pct(v.concentration.top20Share), null, `${v.concentration.topN} of ${v.concentration.contributors} people`), stat('Concentration index (HHI)', (v.concentration.hhi || 0).toFixed(2), null, '1 = one person'),
        stat('Repositories', n(v.repoCommits.length)), stat('Empty-size commits', n(v.zeroSize), null, 'only excluded or binary files')),
      el('div', { class: 'cols' },
        card('Commit frequency distribution', 'People by average commits per week.', hbars(v.freqDist.map((x) => ({ label: x.label, value: x.count })))),
        card('Commit size distribution', 'Commits by lines changed.', hbars(v.sizeDist.map((x) => ({ label: x.label + ' lines', value: x.count }))))),
      sec('Contribution consistency', 'Share of weeks in the period with at least one commit. Leave, onboarding and non-coding work lower it; it is not attendance.',
        table([{ k: 'dev', h: 'Member', l: true, v: (r) => who(r.dev) }, { k: 'weeks', h: 'Weeks with commits' }, { k: 'share', h: 'Consistency', v: (r) => pct(r.share) }, { k: 'commits', h: 'Commits' }], v.consistency, { key: 'share', onRow: (r) => go('profile', { dev: r.dev }) })),
    ];
  },

  async types() {
    const empty = noData(); if (empty) return empty;
    const v = await view('types');
    const months = Object.keys(v.monthly).sort();
    const topTypes = v.all.slice(0, 8).map((x) => x.type);
    const devs = Object.keys(v.byDev).sort((a, b) => Object.values(v.byDev[b]).reduce((s, x) => s + x, 0) - Object.values(v.byDev[a]).reduce((s, x) => s + x, 0)).slice(0, 20);
    return [
      head('Contribution Types', 'What kind of work the commits are, estimated from Conventional Commit prefixes, message keywords and file paths. Correct any commit from its details.'),
      el('div', { class: 'cols' },
        table([{ k: 'label', h: 'Type', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.label, { type: r.type }) }, r.label) }, { k: 'now', h: 'Current' }, { k: 'share', h: 'Share', v: (r) => pct(r.share) }, { k: 'prev', h: 'Previous' }, { k: 'd', h: 'Change', s: (r) => r.now - r.prev, v: (r) => delta(r.now, r.prev) }], v.all, { key: 'now' }),
        card('Classification confidence', 'High: merge, revert or Conventional prefix. Medium: clear keyword or every file of one kind. Low: weak keyword or guess. Manual: set by you.',
          hbars(['high', 'medium', 'low', 'manual'].map((k) => ({ label: k, value: v.confidence[k] || 0, color: k === 'low' ? 'var(--c3)' : k === 'high' ? 'var(--c2)' : 'var(--accent)' }))))),
      card('Types per month', null, legend(topTypes.map((t, i) => [typeLabel(t), PALETTE[i]])), columns(months, topTypes.map((t, i) => ({ name: typeLabel(t), color: PALETTE[i], values: months.map((m) => v.monthly[m][t] || 0) })), { onClick: (i, s) => openDrill(`${months[i]} · ${s}`, { month: months[i], type: topTypes.find((t) => typeLabel(t) === s) }) })),
      sec('Types by person', 'Share of each person\'s commits.', matrix(devs, topTypes.map(typeLabel), devs.map((d) => { const tot = Object.values(v.byDev[d]).reduce((s, x) => s + x, 0); return topTypes.map((t) => (v.byDev[d][t] || 0) / tot); }), { max: 1, onCell: (i, j) => openDrill(`${devs[i]} · ${typeLabel(topTypes[j])}`, { dev: devs[i], type: topTypes[j] }), rowClick: (i) => go('profile', { dev: devs[i] }) })),
      sec('Low-confidence commits', 'The newest 200 commits the app could not classify confidently. Open one to set its type.',
        table([{ k: 'short', h: 'Commit', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill('Commit', { ids: [r.id] }) }, r.short) }, { k: 'date', h: 'Date', v: (r) => fdate(r.date) }, { k: 'dev', h: 'Author', l: true }, { k: 'subject', h: 'Message', l: true, wrap: true }, { k: 'type', h: 'Guess', l: true, v: (r) => typeLabel(r.type) }, { k: 'reason', h: 'Why', l: true, wrap: true }], v.review, { key: 'date', search: 'Find' })),
    ];
  },

  async commits() {
    const empty = noData(); if (empty) return empty;
    const v = await view('commits');
    return [
      head('Commit Analytics', 'Commit size, consistency and message habits. Smaller commits are not always better; use this to agree conventions, not to score people.'),
      el('div', { class: 'grid' }, stat('Commits', n(v.total), null, `${n(v.merges)} merges excluded`), stat('Message quality', `${n1(v.quality)} / 4`, null, 'see definition', () => openDrill('Commit message quality', null, { metric: 'quality' })),
        stat('Conventional Commits', pct(v.conventional), null, null, () => openDrill('Conventional Commit compliance', null, { metric: 'conventional' })), stat(`Large (≥ ${v.largeLines} lines)`, n(v.largeCount), null, null, () => openDrill('Large commits', { kind: 'large' })),
        stat(`Very large (≥ ${v.hugeLines})`, n(v.hugeCount), null, null, () => openDrill('Very large commits', { kind: 'huge' })), stat('Size consistency', v.sizeCv == null ? '—' : v.sizeCv.toFixed(1), null, 'coefficient of variation; lower = more even')),
      el('div', { class: 'cols' },
        card('Message checks', 'Share of commits passing each check.', hbars([['length', 'Subject 10–72 characters'], ['specific', 'Specific (not "fix", "wip")'], ['reference', 'Ticket or Conventional prefix'], ['detail', 'Body or 6+ words']].map(([k, l]) => ({ label: l, value: v.checks[k] || 0 })), pct, 1)),
        card('Size and large commits per month', null, legend([['Median size', 'var(--accent)'], ['Large commits', 'var(--c4)']]), lineChart(v.monthly.map((m) => m.key), [{ name: 'Median size', color: 'var(--accent)', values: v.monthly.map((m) => m.medianSize) }, { name: 'Large commits', color: 'var(--c4)', values: v.monthly.map((m) => m.large) }], { height: 180, onClick: (i) => openDrill(v.monthly[i].key, { month: v.monthly[i].key, kind: 'large' }) }))),
      sec('Largest commits', 'Often generated code, merges of long branches, or moves. Worth a look, not a judgement.', table([{ k: 'short', h: 'Commit', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill('Commit', { ids: [r.id] }) }, r.short) }, { k: 'date', h: 'Date', v: (r) => fdate(r.date) }, { k: 'dev', h: 'Author', l: true }, { k: 'repo', h: 'Repo', l: true }, { k: 'size', h: 'Lines' }, { k: 'subject', h: 'Message', l: true, wrap: true }], v.large, { key: 'size' })),
      sec('By person', 'Habits differ by role and task; compare each person with their own history.', table([{ k: 'dev', h: 'Member', l: true, v: (r) => who(r.dev) }, { k: 'commits', h: 'Commits' }, { k: 'medianSize', h: 'Median size' }, { k: 'large', h: 'Large' }, { k: 'quality', h: 'Message quality', v: (r) => n1(r.quality) }, { k: 'conventional', h: 'Conventional', v: (r) => pct(r.conventional) }], v.devQuality, { key: 'commits', onRow: (r) => go('profile', { dev: r.dev }) })),
    ];
  },

  async changes() {
    const empty = noData(); if (empty) return empty;
    const v = await view('changes');
    return [
      head('Code Changes', 'Lines and files by month, language and file type. Excluded files (lock files, generated, vendor, binaries) are left out; see Settings › Exclusion Rules.'),
      card('Lines per month', null, legend([['Added', 'var(--c2)'], ['Deleted', 'var(--c4)']]), columns(v.monthly.map((m) => m.key), [{ name: 'Added', color: 'var(--c2)', values: v.monthly.map((m) => m.add) }, { name: 'Deleted', color: 'var(--c4)', values: v.monthly.map((m) => m.del) }], { fmt: short, onClick: (i) => openDrill(v.monthly[i].key, { month: v.monthly[i].key }) })),
      el('div', { class: 'grid' }, ['created', 'modified', 'renamed', 'deleted'].map((k) => stat(`Files ${k}`, n(v.status[k] || 0))), stat('Excluded file changes', n(v.excluded), null, 'not counted')),
      el('div', { class: 'cols' }, card('By language', 'Lines changed.', hbars(v.byLang.map(([l, c]) => ({ label: l, value: c })), short)), card('By file extension', 'Lines changed.', hbars(v.byExt.map(([l, c]) => ({ label: '.' + l, value: c })), short)),
        card('By file kind', 'Code, tests, docs, configuration, dependencies, infrastructure.', hbars(v.byKind.map(([l, c]) => ({ label: l, value: c })), short))),
      v.renames.length ? sec('Recent renames', 'Renamed files keep their history under the new path.', table([{ k: 'day', h: 'Date', v: (r) => fdate(r.day) }, { k: 'from', h: 'From', l: true, v: (r) => el('span', { class: 'mono' }, r.from) }, { k: 'to', h: 'To', l: true, v: (r) => el('span', { class: 'mono' }, r.to) }], v.renames, { key: 'day' })) : null,
    ];
  },

  async churn() {
    const empty = noData(); if (empty) return empty;
    const v = await view('churn');
    const c = v.churn;
    return [
      head('Code Churn', 'How much code is rewritten. Churn is often healthy (refactoring, iterating on a new feature); read it with context.'),
      el('div', { class: 'grid' }, stat('Churn rate', pct(c.rate), delta(c.rate, c.prevRate, 0, { rate: true }), 'deleted ÷ added', () => openDrill('Code churn rate', null, { metric: 'churnRate' })),
        stat(`Short-term churn (${c.days} days)`, pct(c.shortTermRate), delta(c.shortTermRate, c.prevShortTermRate, 0, { rate: true }), 'estimated', () => openDrill('Short-term churn', null, { metric: 'shortTerm' })),
        stat('Changes revisited soon', pct(c.revisitShare), null, `file changed again within ${c.days} days`), stat('…by the same person', pct(c.ownRevisitShare), null, 'iterating on own work'),
        stat('Refactoring commits', n(v.refactor.commits), delta(v.refactor.commits, v.refactor.prevCommits), 'estimated', () => openDrill('Refactoring', { type: 'refactor' }))),
      card('Added and deleted per month', null, legend([['Added', 'var(--c2)'], ['Deleted', 'var(--c4)']]), columns(v.monthly.map((m) => m.key), [{ name: 'Added', color: 'var(--c2)', values: v.monthly.map((m) => m.add) }, { name: 'Deleted', color: 'var(--c4)', values: v.monthly.map((m) => m.del) }], { fmt: short, height: 180 })),
      el('div', { class: 'cols' },
        sec('Short-term churn by module', 'Lines added and changed again soon, and as a share of the module\'s added lines.', table([{ k: 'module', h: 'Module', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.module, { module: r.module }, { module: r.module }) }, r.module) }, { k: 'lines', h: 'Lines' }, { k: 'share', h: 'Share', v: (r) => pct(r.share) }], c.moduleChurn, { key: 'lines' })),
        sec('Recently written code changed again', 'By the person who wrote it first; the later change can be by anyone. Iteration and review feedback look the same as rework.', hbars(c.devChurn.map(([d, l]) => ({ label: d, value: l, onClick: () => go('profile', { dev: d }) })), short)),
        sec('Refactoring by person', 'Estimated from messages.', hbars(v.refactor.devs.map(([d, c2]) => ({ label: d, value: c2, onClick: () => openDrill(`${d}: refactoring`, { dev: d, type: 'refactor' }) }))))),
      caveat('High churn does not mean poor engineering, and more deleted code does not mean lower productivity.'),
    ];
  },

  async bugfix() {
    const empty = noData(); if (empty) return empty;
    const v = await view('bugfix');
    const t = v.totals, tp = v.prevTotals;
    return [
      head('Bug-Fix Indicators', 'Commits that look like fixes, and the files they keep returning to. Estimated from messages; a fix commit does not mean its author introduced the bug.'),
      el('div', { class: 'grid' }, stat('Bug-fix commits', n(t.fixes), delta(t.fixes, tp.fixes), 'estimated', () => openDrill('Bug-fix commits', { type: 'bugfix' }, { metric: 'fixes' })), stat('Bug-fix ratio', pct(t.fixRatio), delta(t.fixRatio, tp.fixRatio, -1, { rate: true }), 'of commits'),
        stat('Files with 2+ fixes', n(v.corrective.length))),
      card('Fixes per month', null, lineChart(v.monthly.map((m) => m.key), [{ name: 'Bug-fix commits', color: 'var(--c4)', values: v.monthly.map((m) => m.fixes) }, { name: 'All commits', color: 'var(--c7)', values: v.monthly.map((m) => m.commits), dash: true }], { height: 180, onClick: (i) => openDrill(v.monthly[i].key, { month: v.monthly[i].key, type: 'bugfix' }) })),
      el('div', { class: 'cols' },
        sec('Files with frequent corrective changes', 'Candidates for tests or a refactor.', table([{ k: 'path', h: 'File', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill(r.path.split('/').pop(), { file: r.path, type: 'bugfix' }) }, r.path) }, { k: 'fixes', h: 'Fixes' }, { k: 'changes', h: 'Changes' }, { k: 'owner', h: 'Main contributor', l: true }], v.corrective, { key: 'fixes' })),
        sec('Repeatedly modified files', 'Changed most often in the period.', table([{ k: 'path', h: 'File', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill(r.path.split('/').pop(), { file: r.path }) }, r.path) }, { k: 'changes', h: 'Changes' }, { k: 'contributors', h: 'People' }, { k: 'lines', h: 'Lines' }], v.repeated, { key: 'changes' }))),
      caveat('Git cannot show actual defect rates or production reliability; the number depends on how people word commit messages.'),
    ];
  },

  async reverts() {
    const empty = noData(); if (empty) return empty;
    const v = await view('reverts');
    const t = v.totals, tp = v.prevTotals;
    return [
      head('Reverts', 'Commits that undo earlier commits. A revert does not mean the original developer performed poorly: reverts are often a safe, quick way to unblock a release.'),
      el('div', { class: 'grid' }, stat('Reverts', n(t.reverts), delta(t.reverts, tp.reverts, -1), null, () => openDrill('Reverts', { type: 'revert' })), stat('Revert rate', pct(t.revertRate), delta(t.revertRate, tp.revertRate, -1, { rate: true }), 'of commits', () => openDrill('Revert rate', null, { metric: 'revertRate' })),
        stat('Files reverted twice or more', n(v.revertFiles.length))),
      card('Reverts per month', null, lineChart(v.monthly.map((m) => m.key), [{ name: 'Reverts', color: 'var(--c4)', values: v.monthly.map((m) => m.reverts) }], { height: 160, onClick: (i) => openDrill(v.monthly[i].key, { month: v.monthly[i].key, type: 'revert' }) })),
      sec('Revert commits', 'With the commit each one reverts, when the message says so.', table([{ k: 'short', h: 'Revert', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill('Commit', { ids: [r.id] }) }, r.short) }, { k: 'date', h: 'Date', v: (r) => fdate(r.date) }, { k: 'dev', h: 'By', l: true }, { k: 'subject', h: 'Message', l: true, wrap: true },
        { k: 't', h: 'Reverted commit', l: true, s: false, v: (r) => (r.target ? el('button', { type: 'button', class: 'link mono', onclick: () => openDrill('Commit', { ids: [r.target.id] }) }, `${r.target.short} · ${r.target.dev}`) : '—') }], v.reverts, { key: 'date' })),
      v.revertFiles.length ? sec('Files with repeated reverts', null, table([{ k: 'path', h: 'File', l: true, v: (r) => el('span', { class: 'mono' }, r.path) }, { k: 'reverts', h: 'Reverts' }, { k: 'changes', h: 'Changes' }], v.revertFiles, { key: 'reverts' })) : null,
    ];
  },

  async testing() {
    const empty = noData(); if (empty) return empty;
    const v = await view('testing');
    const ts = v.testing;
    return [
      head('Testing', 'How often test files change alongside code. More test files do not mean better coverage; Git cannot measure coverage or test quality.'),
      el('div', { class: 'grid' }, stat('Commits touching tests', n(ts.commits), delta(ts.commits, ts.prevCommits), null, () => openDrill('Test commits', { kind: 'tests' }, { metric: 'testChanges' })), stat('Share of commits', pct(ts.share), delta(ts.share, ts.prevShare, 0, { rate: true })),
        stat('Test-to-production ratio', ts.ratio == null ? '—' : ts.ratio.toFixed(2), null, `previous ${ts.prevRatio == null ? '—' : ts.prevRatio.toFixed(2)}`, () => openDrill('Test-to-production ratio', null, { metric: 'testRatio' })), stat('Actual coverage', 'Not available', null, 'needs CI coverage or SonarQube')),
      card('Test commits and ratio per month', null, legend([['Commits touching tests', 'var(--c5)']]), lineChart(v.monthly.map((m) => m.key), [{ name: 'Test commits', color: 'var(--c5)', values: v.monthly.map((m) => m.tests) }], { height: 170, onClick: (i) => openDrill(v.monthly[i].key, { month: v.monthly[i].key, kind: 'tests' }) })),
      sec('Test contributions by person', null, hbars(ts.devTests.map(([d, c]) => ({ label: d, value: c, onClick: () => openDrill(`${d}: tests`, { dev: d, kind: 'tests' }) })))),
    ];
  },

  async docs() {
    const empty = noData(); if (empty) return empty;
    const v = await view('docs');
    const d = v.docs;
    return [
      head('Documentation', 'Documentation kept in the repositories (Markdown, docs folders, README, CHANGELOG). Wikis and Confluence are not visible.'),
      el('div', { class: 'grid' }, stat('Commits touching docs', n(d.commits), delta(d.commits, d.prevCommits), null, () => openDrill('Documentation commits', { kind: 'docs' }, { metric: 'docChanges' })), stat('Share of commits', pct(d.share)),
        stat('Months with features but no docs', n(d.featureNoDocs.length), null, d.featureNoDocs.join(', ') || 'none')),
      card('Documentation vs feature commits per month', null, legend([['Feature commits', 'var(--c1)'], ['Documentation commits', 'var(--c3)']]), columns(v.monthly.map((m) => m.key), [{ name: 'Feature commits', color: 'var(--c1)', values: v.monthly.map((m) => m.features) }, { name: 'Documentation commits', color: 'var(--c3)', values: v.monthly.map((m) => m.docs) }], { height: 180 })),
      sec('Documentation contributions by person', null, d.devDocs.length ? hbars(d.devDocs.map(([dv, c]) => ({ label: dv, value: c, onClick: () => openDrill(`${dv}: docs`, { dev: dv, kind: 'docs' }) }))) : el('p', { class: 'note' }, 'No documentation commits in this period.')),
    ];
  },

  async ownership(arg) {
    const empty = noData(); if (empty) return empty;
    const method = arg.method || 'volume';
    const methods = [['commits', 'Commits', 'Share of commits touching the module.'], ['volume', 'Change volume', 'Share of lines added + deleted.'], ['recency', 'Recency-weighted', 'Change volume halved every 180 days of age, so recent work counts more.'], ['files', 'Unique files', 'Share of distinct files each person changed.'], ['blame', 'Git blame (current lines)', 'Who last changed each current line; run per module. Formatting and moves shift it.']];
    const v = method === 'blame' ? await view('ownership', { method: 'volume' }) : await view('ownership', { method });
    const blameBox = el('div', { class: 'card' });
    if (method === 'blame') {
      const mods = v.matrix.map((m) => m.module);
      const sel = el('select', { 'aria-label': 'Module' }, mods.map((m) => el('option', { value: m }, m)));
      const out = el('div');
      blameBox.append(el('h4', {}, 'Current line ownership by git blame'), el('p', { class: 'q' }, 'Reads up to 300 files of the module at the tip of the repository\'s main branch. Nothing is stored. Can take a minute on large modules.'),
        el('div', { class: 'btns' }, sel, el('button', { type: 'button', class: 'primary', onclick: async (e) => { e.target.disabled = true; out.replaceChildren(el('p', { class: 'note' }, 'Running git blame…')); try { const r = await call('ta.blame', { module: sel.value, scope: scope() }); out.replaceChildren(el('p', { class: 'note' }, `${n(r.total)} lines in ${r.files} files at ${r.branch}.`), hbars(r.shares.slice(0, 15).map(([d, s, l]) => ({ label: d, value: s, note: `${n(l)} lines` })), pct, 1)); } catch (err) { out.replaceChildren(errorState(err)); } e.target.disabled = false; } }, 'Run git blame')), out);
    }
    return [
      head('Ownership Matrix', 'Who has contributed to each module, by the method you choose. Ownership is historical contribution evidence, not proof of exclusive knowledge or responsibility.', el('div', { class: 'tabs small' }, methods.map(([k, l]) => el('button', { type: 'button', 'aria-pressed': String(k === method), onclick: () => go('ownership', { method: k }) }, l)))),
      el('p', { class: 'note' }, methods.find((m) => m[0] === method)[2], ' Modules are the first ', String(status.settings.moduleDepth), ' folders of a path (Settings › Metric Configuration).'),
      method === 'blame' ? blameBox : matrix(v.matrix.map((m) => m.module), [...v.devs, 'Others'], v.matrix.map((m) => [...m.cells, m.others]), { max: 1, rowHead: 'Module', onCell: (i, j) => j < v.devs.length ? openDrill(`${v.matrix[i].module} · ${v.devs[j]}`, { module: v.matrix[i].module, dev: v.devs[j] }) : openDrill(v.matrix[i].module, { module: v.matrix[i].module }, { module: v.matrix[i].module }), rowClick: (i) => openDrill(v.matrix[i].module, { module: v.matrix[i].module }, { module: v.matrix[i].module }) }),
      el('div', { class: 'cols' },
        card('Repository ownership', null, v.repoGroups.map((g) => el('div', { style: 'margin-bottom:.5rem' }, el('strong', {}, g.repo), hbars(g.shares.map(([d, s]) => ({ label: d, value: s, color: colorOf(d) })), pct, 1)))),
        card('Ownership changes', 'Modules whose main contributor changed against the previous period.', v.changes.length ? table([{ k: 'module', h: 'Module', l: true }, { k: 'from', h: 'From', l: true, v: (r) => `${r.from} (${pct(r.fromShare)})` }, { k: 'to', h: 'To', l: true, v: (r) => `${r.to} (${pct(r.toShare)})` }], v.changes, { key: 'module', asc: true }) : el('p', { class: 'note' }, 'No changes of main contributor.'))),
    ];
  },

  async knowledge() {
    const empty = noData(); if (empty) return empty;
    const v = await view('knowledge');
    return [
      head('Knowledge Distribution', 'Where knowledge sits with one person, and where a second maintainer would help. Set module criticality here; it raises priority in risk and the Action Center.'),
      el('div', { class: 'grid' }, stat('Knowledge concentration', pct(v.concentration.share), null, `${v.concentration.concentrated} of ${v.concentration.modules} modules ≥ 75% one person`, () => openDrill('Knowledge concentration', null, { metric: 'concentration' })),
        stat('Team bus factor', n(v.team.factor), null, v.team.removed.join(', '), () => go('bus')), stat('Potential silos', n(v.rows.filter((r) => r.silo).length)), stat('No active second contributor', n(v.rows.filter((r) => r.noActiveSecondary).length), null, 'last 90 days')),
      table([{ k: 'module', h: 'Module', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.module, { module: r.module }, { module: r.module }) }, r.module) }, { k: 'criticality', h: 'Criticality', l: true, v: (r) => status.demo ? r.criticality : criticalitySelect(r.module) },
        { k: 'changes', h: 'Changes' }, { k: 'contributors', h: 'People' }, { k: 'active', h: 'Active (90d)' }, { k: 'p', h: 'Primary', l: true, s: (r) => r.primary && r.primary[1], v: (r) => (r.primary ? `${r.primary[0]} ${pct(r.primary[1])}` : '—') },
        { k: 's', h: 'Secondary', l: true, s: (r) => r.secondary && r.secondary[1], v: (r) => (r.secondary ? `${r.secondary[0]} ${pct(r.secondary[1])}` : '—') }, { k: 'bus', h: 'Bus factor' },
        { k: 'flags', h: 'Flags', l: true, s: false, v: (r) => [r.silo && pill('silo', 'high'), r.single && pill('single contributor', 'medium'), r.noActiveSecondary && pill('no active backup', 'medium')].filter(Boolean) }], v.rows, { key: 'changes', search: 'Find a module' }),
      sec('Recommendations', 'Knowledge transfer, backup maintainers, cross-training and documentation priorities.', el('div', { class: 'cols' }, v.recs.map((r) => card(r.module, `${r.owner} holds ${pct(r.share)}${r.criticality !== 'normal' ? ` · ${r.criticality}` : ''}`, el('p', {}, r.text), el('p', { class: 'note' }, r.docs))))),
      v.stale.length ? sec('Modules without recent maintenance', 'No changes for 180+ days (all observed history). Unchanged code is not technical debt by itself; check whether it is still used and who would maintain it.',
        table([{ k: 'module', h: 'Module', l: true }, { k: 'last', h: 'Last change', v: (r) => fdate(r.last) }, { k: 'criticality', h: 'Criticality', l: true }], v.stale, { key: 'last', asc: true })) : null,
    ];
  },

  async bus() {
    const empty = noData(); if (empty) return empty;
    const v = await view('bus');
    return [
      head('Bus Factor', `How many people would have to leave before more than half the changed files have nobody left who made at least ${pct(v.cover)} of their changes. An estimate from git history only; reviewers and readers are invisible.`),
      el('div', { class: 'grid' }, stat('Team bus factor', n(v.team.factor), delta(v.team.factor, v.prevTeam.factor, 1), `${n(v.team.files)} files`, () => openDrill('Estimated bus factor', null, { metric: 'busFactor' })), stat('People in the estimate', v.team.removed.join(', ') || '—')),
      sec('By repository', null, table([{ k: 'repo', h: 'Repository', l: true }, { k: 'factor', h: 'Bus factor' }, { k: 'files', h: 'Files' }, { k: 'removed', h: 'Key people', l: true, v: (r) => r.removed.join(', ') }], v.repos, { key: 'factor', asc: true })),
      sec('By module', 'Lowest first. A bus factor of 1 means one person covers most of the module.', table([{ k: 'module', h: 'Module', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.module, { module: r.module }, { module: r.module }) }, r.module) }, { k: 'criticality', h: 'Criticality', l: true }, { k: 'factor', h: 'Bus factor' }, { k: 'changes', h: 'Changes' }, { k: 'files', h: 'Files' }, { k: 'removed', h: 'Key people', l: true, v: (r) => r.removed.join(', ') }], v.modules, { key: 'factor', asc: true, search: 'Find a module' })),
    ];
  },

  // Unmerged branches from git. Needs no server account, so it cannot tell which branches have a pull request.
  async branches(arg) {
    const days = +(arg.days ?? 30), update = arg.update === '1';
    if (update) history.replaceState(null, '', `#branches?days=${days}`); // a later refresh should not contact the server again
    const v = await call('ta.branches', { days, update });
    const period = el('select', { 'aria-label': 'Active within', style: 'font:inherit', onchange: (e) => go('branches', { days: e.target.value }) }, [[0, 'All time'], [14, 'Last 14 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [180, 'Last 180 days'], [365, 'Last 365 days']].map(([d, l]) => el('option', { value: d, selected: d === days }, l)));
    const top = head('Open Branches', 'Work not merged into the main branch yet, read from git. A branch may or may not have a pull request; git does not record that.', period,
      v.demo ? null : el('button', { type: 'button', onclick: () => go('branches', { days, update: 1 }) }, 'Update from server'));
    if (v.demo) return [top, emptyState('Not available with sample data', 'Open branches come from your own repositories.', el('button', { type: 'button', class: 'primary', onclick: () => setDemo(false) }, 'Use my repositories'))];
    if (!v.repos.length) return [top, emptyState('Start with a Git repository', 'Add a local clone to see its open branches.', el('button', { type: 'button', class: 'primary', onclick: () => go('s-repos') }, 'Add Repository'))];
    const today = iso(new Date()), idle = (r) => Math.max(0, daysBetween(r.last, today));
    const ago = (k) => (k === 0 ? 'Today' : k === 1 ? 'Yesterday' : `${k} days ago`);
    const STATES = { clean: ['Merges cleanly', 'ok'], conflict: ['Conflicts with main', 'high'], unknown: ['Not checked', ''] };
    const count = (f) => v.list.filter(f).length;
    return [
      top,
      ...v.errors.map((e) => el('p', { class: 'note', role: 'alert' }, e)),
      el('div', { class: 'grid' }, stat('Open branches', n(v.list.length)), stat('People with open work', n(new Set(v.list.flatMap((b) => [b.dev, ...b.others])).size)), stat('Conflict with main', n(count((b) => b.state === 'conflict'))), stat('Quiet for a week or more', n(count((b) => idle(b) >= 7)))),
      table([
        { k: 'branch', h: 'Branch', l: true, wrap: true, s: (r) => `${r.branch} ${r.subject}`, v: (r) => el('span', {}, el('b', {}, r.branch), el('br'), el('span', { class: 'note' }, r.subject)) },
        { k: 'dev', h: 'Developer', l: true, s: (r) => [r.dev, ...r.others].join(' '), v: (r) => el('span', {}, who(r.dev), r.others.length ? el('span', { class: 'note', title: r.others.join(', ') }, ` +${r.others.length}`) : null) },
        { k: 'repo', h: 'Repository', l: true },
        { k: 'commits', h: 'Commits', title: 'Commits not on the main branch, without merges' },
        { k: 'first', h: 'First commit', v: (r) => fdate(r.first) },
        { k: 'last', h: 'Last commit', v: (r) => el('span', { title: fdate(r.last) }, ago(idle(r))) },
        { k: 'state', h: 'Merge check', l: true, s: (r) => STATES[r.state][0], v: (r) => pill(...STATES[r.state]) },
      ], v.list, { key: 'last', search: 'Find a branch, person or repository', empty: 'No open branches in this period.' }),
      v.landed ? el('p', { class: 'note' }, `${v.landed} ${v.landed === 1 ? 'branch is' : 'branches are'} hidden because their changes are already in the main branch.`) : null,
      caveat(`${v.checked ? 'Branches deleted on the server are left out.' : 'Based on your last fetch, so new branches may be missing and deleted ones may still show. Select Update from server to refresh.'} Compared with ${v.repos.map((r) => `${r.main} (${r.name})`).join(', ')}. Release branches are left out.`),
    ];
  },

  async collaboration() {
    const empty = noData(); if (empty) return empty;
    const v = await view('collaboration');
    const edges = [];
    v.shared.forEach((row, i) => row.forEach((w, j) => { if (j > i && w >= 3) edges.push([i, j, w]); }));
    const commitsOf = new Map();
    return [
      head('Collaboration', 'Patterns inferred from files people changed. Changing the same files does not prove direct collaboration, and git shows nothing about code reviews, communication or mentoring.'),
      el('div', { class: 'cols' },
        card('Collaboration network (inferred)', 'Line thickness = files both people changed in the period (3+).', network(v.devs.map((d) => ({ id: d, size: v.shared[v.devs.indexOf(d)].reduce((a, b) => a + b, 0) || 1 })), edges, { onNode: (d) => go('profile', { dev: d }) })),
        card('Collaboration over time', 'Files changed by more than one person, per month.', lineChart(v.monthly.map((m) => m.key), [{ name: 'Shared files', color: 'var(--accent)', values: v.monthly.map((m) => m.sharedFiles) }, { name: 'All files', color: 'var(--c7)', values: v.monthly.map((m) => m.files), dash: true }], { height: 200 }))),
      sec('Shared files between developers', 'Files both people changed in the period (inferred).', matrix(v.devs, v.devs, v.shared, { fmt: n, onCell: (i, j) => go('compare', { kind: 'developer', names: [v.devs[i], v.devs[j]].join('|') }) })),
      sec('Sequential modifications', 'Row person changed a file, then column person changed it within 14 days (inferred hand-offs).', matrix(v.devs, v.devs, v.seq, { fmt: n })),
      sec('Developer-to-module matrix', 'Share of each module\'s change volume.', matrix(v.devs, v.modules, v.devModule, { max: 1, onCell: (i, j) => openDrill(`${v.devs[i]} · ${v.modules[j]}`, { dev: v.devs[i], module: v.modules[j] }) })),
      el('div', { class: 'cols' },
        card('Contributions to modules mostly maintained by others', 'Modules where someone else held 50%+ before this period.', v.others.length ? table([{ k: 'dev', h: 'Member', l: true }, { k: 'count', h: 'Modules' }, { k: 'modules', h: 'Which', l: true, wrap: true, v: (r) => r.modules.slice(0, 6).join(', ') }], v.others, { key: 'count' }) : el('p', { class: 'note' }, 'None.')),
        card('Cross-repository contributors', null, v.cross.length ? hbars(v.cross.map(([d, c]) => ({ label: d, value: c, onClick: () => go('profile', { dev: d }) }))) : el('p', { class: 'note' }, 'Nobody committed to more than one repository.')),
        card('Potentially isolated areas', 'Modules with 10+ changes by a single person.', v.isolated.length ? table([{ k: 'module', h: 'Module', l: true }, { k: 'dev', h: 'Person', l: true }, { k: 'changes', h: 'Changes' }], v.isolated, { key: 'changes' }) : el('p', { class: 'note' }, 'None.'))),
      sec('Co-authored commits', 'From Co-authored-by trailers.', v.coauthored.length ? table([{ k: 'short', h: 'Commit', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill('Commit', { ids: [r.id] }) }, r.short) }, { k: 'date', h: 'Date', v: (r) => fdate(r.date) }, { k: 'dev', h: 'Author', l: true }, { k: 'coauthors', h: 'Co-authors', l: true, v: (r) => r.coauthors.join(', ') }, { k: 'subject', h: 'Message', l: true, wrap: true }], v.coauthored, { key: 'date' }) : el('p', { class: 'note' }, 'No co-authored commits in this period.')),
    ];
  },

  async repositories() {
    const empty = noData(); if (empty) return empty;
    const v = await view('repositories');
    const months = v.list[0] ? v.list[0].growth.map((g) => g.key) : [];
    return [
      head('Repositories', 'Health indicators per repository, against the previous period. Every value is a git signal to ask about.'),
      table([{ k: 'repo', h: 'Repository', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.repo, { repo: r.repo }) }, r.repo) }, { k: 'commits', h: 'Commits' }, { k: 'pc', h: 'vs previous', s: (r) => r.commits - r.prev.commits, v: (r) => delta(r.commits, r.prev.commits) },
        { k: 'contributors', h: 'Contributors' }, { k: 'maintainers', h: 'Maintainers (90d)', v: (r) => el('span', { title: r.maintainerNames.join(', ') }, n(r.maintainers)) }, { k: 'net', h: 'Net lines', v: (r) => short(r.net) },
        { k: 'churnRate', h: 'Churn', v: (r) => pct(r.churnRate) }, { k: 'shortTermRate', h: 'Short-term churn', v: (r) => pct(r.shortTermRate) }, { k: 'fixRatio', h: 'Fix ratio', v: (r) => pct(r.fixRatio) }, { k: 'revertRate', h: 'Revert rate', v: (r) => pct(r.revertRate) },
        { k: 'largeShare', h: 'Large commits', v: (r) => pct(r.largeShare) }, { k: 'testChanges', h: 'Test commits' }, { k: 'docChanges', h: 'Doc commits' }, { k: 'deps', h: 'Dependency updates' }, { k: 'bus', h: 'Bus factor', s: (r) => r.bus.factor, v: (r) => n(r.bus.factor) }], v.list, { key: 'commits' }),
      card('Repository growth', 'Net lines per month.', legend(v.list.map((r) => [r.repo, colorOf(r.repo)])), lineChart(months, v.list.map((r) => ({ name: r.repo, color: colorOf(r.repo), values: r.growth.map((g) => g.net) })), { fmt: short })),
      card('Commits per month', null, columns(months, v.list.map((r) => ({ name: r.repo, color: colorOf(r.repo), values: r.growth.map((g) => g.commits) })))),
    ];
  },

  async modules() {
    const empty = noData(); if (empty) return empty;
    const v = await view('modules');
    return [
      head('Modules', 'Every module with changes, ordered by its riskiest file. Set criticality to raise priority. Old or unchanged code is not technical debt by itself.'),
      table([{ k: 'module', h: 'Module', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.module, { module: r.module }, { module: r.module }) }, r.module) }, { k: 'repo', h: 'Repo', l: true },
        { k: 'criticality', h: 'Criticality', l: true, v: (r) => status.demo ? r.criticality : criticalitySelect(r.module) }, { k: 'riskScore', h: 'Top file risk', v: (r) => r.riskScore.toFixed(2) }, { k: 'highRisk', h: 'High-risk files' },
        { k: 'changes', h: 'Changes' }, { k: 'pc', h: 'vs previous', s: (r) => r.changes - r.prevChanges, v: (r) => delta(r.changes, r.prevChanges) }, { k: 'churn', h: 'Churn', v: (r) => pct(r.churn) }, { k: 'shortTerm', h: 'Short-term', v: (r) => pct(r.shortTerm) },
        { k: 'fixes', h: 'Fix changes' }, { k: 'reverts', h: 'Reverts' }, { k: 'contributors', h: 'People' }, { k: 'active', h: 'Active (90d)' }, { k: 'bus', h: 'Bus factor' }, { k: 'p', h: 'Primary', l: true, s: (r) => r.primary && r.primary[0], v: (r) => (r.primary ? `${r.primary[0]} ${pct(r.primary[1])}` : '—') }, { k: 'last', h: 'Last change', v: (r) => fdate(r.last) }],
      v.list, { key: 'riskScore', search: 'Find a module' }),
    ];
  },

  async hotspots() {
    const empty = noData(); if (empty) return empty;
    const v = await view('hotspots');
    const F = [['frequency', 'Changes'], ['churn', 'Churn'], ['corrective', 'Fixes'], ['reverts', 'Reverts'], ['concentration', 'One owner'], ['maintainers', 'Few maintainers'], ['recent', 'Recent volume']];
    return [
      head('File Hotspots', `Code files changed at least ${status.settings.minFileChanges} times, scored on transparent factors. Each factor is a percentile among these files (1 = highest); the score is their mean, raised for high (×1.25) and critical (×1.5) modules.`),
      table([{ k: 'path', h: 'File', l: true, v: (r) => el('button', { type: 'button', class: 'link mono', onclick: () => openDrill(r.path.split('/').pop(), { file: r.path }) }, r.path) }, { k: 'score', h: 'Risk', v: (r) => el('span', {}, r.score.toFixed(2), ' ', pill(r.level, r.level)) },
        ...F.map(([k, l]) => ({ k, h: l, s: (r) => r.factors[k], v: (r) => el('span', { title: `${l} percentile ${r.factors[k].toFixed(2)}`, style: `display:inline-block;width:2.25rem;height:.5rem;border-radius:.25rem;background:linear-gradient(90deg,var(--accent) ${r.factors[k] * 100}%,var(--raised) 0)` }) })),
        { k: 'changes', h: 'Changes' }, { k: 'fixes', h: 'Fixes' }, { k: 'owner', h: 'Main contributor', l: true, v: (r) => `${r.owner} ${pct(r.ownerShare)}` }, { k: 'maintainers', h: 'Maintainers' }, { k: 'criticality', h: 'Module', l: true, v: (r) => `${r.module}${r.criticality !== 'normal' ? ' · ' + r.criticality : ''}` }],
      v.list, { key: 'score', search: 'Find a file' }),
    ];
  },

  async risks() {
    const empty = noData(); if (empty) return empty;
    const v = await view('risks');
    const advice = { 'changes often': ['Why does it change so often? Look for mixed responsibilities.', 'Consider splitting it and adding tests.'], 'many lines changed': ['Is it still being designed?', 'Agree the design before more changes.'],
      'frequent bug-fix commits': ['Do the fixes share a root cause?', 'Add tests around the fixed behaviour.'], 'reverted changes': ['Why were changes reverted?', 'Add checks before merge.'],
      'one main contributor': ['Who else understands it?', 'Name a backup maintainer.'], 'few recent maintainers': ['Who would pick it up if needed?', 'Plan a walkthrough.'], 'much recent change': ['Is the change planned?', 'Keep an eye on it in reviews.'] };
    return [
      head('Technical Risks', 'Files and modules where maintenance attention may pay off, with the factors, evidence and a suggested next step. Risk is relative to the rest of the code in this scan.'),
      sec('Riskiest files', null, el('div', { class: 'cols' }, v.files.filter((f) => f.level !== 'low').slice(0, 12).map((f) => el('article', { class: `card insight ${f.level}` },
        el('div', { class: 'ih' }, el('h4', { class: 'mono' }, f.path), pill(f.level, f.level), f.criticality !== 'normal' ? pill(f.criticality, 'accent') : null),
        el('p', { class: 'note' }, `Risk ${f.score.toFixed(2)} · ${f.changes} changes · ${f.fixes} fixes · ${f.reverts} reverts · ${f.owner} ${pct(f.ownerShare)} · ${f.maintainers} recent maintainers · last ${fdate(f.last)}`),
        el('ul', {}, f.why.map((w) => el('li', {}, w, advice[w] ? ` — Investigate: ${advice[w][0]} Action: ${advice[w][1]}` : ''))),
        el('button', { type: 'button', class: 'text-button', onclick: () => openDrill(f.path.split('/').pop(), { file: f.path }) }, 'See its commits →'))))),
      sec('Modules', 'Highest file risk per module, with ownership and churn.', table([{ k: 'module', h: 'Module', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openDrill(r.module, { module: r.module }, { module: r.module }) }, r.module) }, { k: 'riskScore', h: 'Risk', v: (r) => r.riskScore.toFixed(2) }, { k: 'highRisk', h: 'High-risk files' }, { k: 'changes', h: 'Changes' }, { k: 'pc', h: 'Trend', s: (r) => r.changes - r.prevChanges, v: (r) => delta(r.changes, r.prevChanges) }, { k: 'churn', h: 'Churn', v: (r) => pct(r.churn) }, { k: 'fixes', h: 'Fixes' }, { k: 'bus', h: 'Bus factor' }, { k: 'criticality', h: 'Criticality', l: true }], v.modules, { key: 'riskScore' })),
      sec('Related observations', 'From the Action Center.', v.insights.length ? el('div', { class: 'commits' }, v.insights.map((i) => el('button', { type: 'button', onclick: () => go('actions') }, pill(i.priority, i.priority), el('span', {}, i.title)))) : el('p', { class: 'note' }, 'None.')),
    ];
  },

  async reviews(arg) {
    const dev = arg.dev || '';
    const sc = scope();
    const list = await view('reviews');
    const devs = [...new Set([...status.options.devs, ...list.reviews.map((r) => r.developer)])].sort((a, b) => a.localeCompare(b));
    const period = arg.period || `${new Date().getFullYear()}`;
    const openReview = (member, label) => {
      reviewTab = 'evidence';
      go('reviews', { dev: member, period: label });
    };
    const picker = el('select', { 'aria-label': 'Member', onchange: (e) => openReview(e.target.value, period) }, el('option', { value: '' }, 'Choose a member'), devs.map((d) => el('option', { value: d, selected: d === dev }, d)));
    const periodIn = el('input', { type: 'text', value: period, 'aria-label': 'Review period label', onchange: (e) => openReview(dev, e.target.value.trim()) });
    const intro = head('Performance Reviews', 'Review Git evidence and record your own notes and ratings.',
      dev ? el('a', { class: 'link', href: '#reviews' }, 'All Reviews') : el('a', { class: 'link', href: '#s-team' }, 'Roles and Teams'));
    const fields = el('div', { class: 'card review-fields' }, el('label', {}, 'Member', picker),
      el('label', {}, 'Review label', periodIn, el('span', { class: 'note' }, 'Use a different label to start another review.')));
    if (!dev) {
      const saved = list.reviews.length ? sec('Saved Reviews', null, table([
        { k: 'developer', h: 'Member', l: true }, { k: 'period', h: 'Review', l: true, v: (r) => el('button', { type: 'button', class: 'link', onclick: () => openReview(r.developer, r.period) }, r.period) },
        { k: 'updated', h: 'Updated', v: (r) => String(r.updated).slice(0, 16).replace('T', ' ') },
      ], list.reviews, { key: 'updated', search: 'Find a saved review' })) : null;
      return [intro, devs.length ? fields : null, saved || noData()];
    }
    const v = await call('ta.view', { page: 'reviews', scope: sc, arg: { dev, period, live: !!arg.live } });
    const man = reviewDraft?.dev === dev && reviewDraft.period === period ? reviewDraft.data : v.manual || {};
    reviewDraft = null;
    man.dims = man.dims || {}; man.manual = man.manual || {};
    const comparison = el('div');
    const updateComparison = () => comparison.replaceChildren(previousReview(v, man));
    const ratingButtons = (obj, key) => { const box = el('div', { class: 'rating', role: 'group', 'aria-label': 'Rating' }); const draw = () => box.replaceChildren(...[1, 2, 3, 4, 5].map((r) => el('button', { type: 'button', 'aria-pressed': String(+obj[key] === r), onclick: () => { obj[key] = +obj[key] === r ? '' : r; draw(); calc(); updateComparison(); } }, String(r))), el('span', { class: 'note', style: 'align-self:center' }, obj[key] ? '' : 'not assessed')); draw(); return box; };
    const dims = v.dims.map((d) => {
      const m = man.dims[d.key] = man.dims[d.key] || {};
      const notes = el('textarea', { rows: 2, placeholder: 'Manager notes', 'aria-label': `${d.label} notes`, style: 'width:100%', oninput: (e) => { m.notes = e.target.value; }, onchange: updateComparison }); notes.value = m.notes || '';
      return el('article', { class: 'card dim-card' }, el('div', { class: 'ih' }, el('h4', {}, d.label), pill(`data confidence: ${d.confidence}`)),
        el('p', {}, d.evidence),
        d.positives.length ? el('p', { class: 'note' }, el('strong', {}, 'Positive: '), d.positives.join('; ')) : null,
        d.discuss.length ? el('p', { class: 'note' }, el('strong', {}, 'Discuss: '), d.discuss.join('; ')) : null,
        el('p', { class: 'note' }, el('strong', {}, 'Missing from git: '), d.missing),
        d.commits.length ? el('div', { class: 'commits' }, d.commits.map((c) => el('button', { type: 'button', onclick: () => openDrill('Commit', { ids: [c.id] }) }, el('span', { class: 'mono' }, c.short), el('span', {}, (c.subject || '').slice(0, 80))))) : null,
        el('div', { class: 'two' }, notes, el('div', {}, el('span', { class: 'note' }, 'Optional manual assessment'), ratingButtons(m, 'rating'))));
    });
    const rub = v.rubric.map((r) => {
      const m = man.manual[r.key] = man.manual[r.key] || {};
      const notes = el('textarea', { rows: 2, placeholder: 'Evidence and notes', 'aria-label': `${r.label} notes`, style: 'width:100%', oninput: (e) => { m.notes = e.target.value; }, onchange: updateComparison }); notes.value = m.notes || '';
      return el('div', { class: 'card dim-card' }, el('h4', {}, r.label, ' ', el('span', { class: 'note' }, `weight ${r.weight}`)), notes, ratingButtons(m, 'rating'));
    });
    const scoreBox = el('p', { class: 'note' });
    const calc = () => { const rated = v.rubric.filter((r) => +((man.manual[r.key] || {}).rating)); scoreBox.textContent = rated.length ? `Weighted manager rating: ${(rated.reduce((t, r) => t + r.weight * +man.manual[r.key].rating, 0) / rated.reduce((t, r) => t + r.weight, 0)).toFixed(2)} / 5 from ${rated.length} of ${v.rubric.length} rated categories (your ratings only).` : 'No manual ratings yet. Unrated categories stay unassessed.'; };
    calc();
    updateComparison();
    const ev = v.evidence;
    const showEvidence = (live) => {
      reviewDraft = { dev, period, data: man };
      go('reviews', live ? { dev, period, live: 1 } : { dev, period });
    };
    // Saved evidence stays as it was; showing current evidence (new review or refresh) means saving stores it.
    const save = async () => {
      const seq = renderSeq;
      try {
        const r = await call('ta.review', { dev, period, data: man, scope: sc, refresh: !!arg.live });
        toast(`Review saved with evidence for ${fdate(r.from)} – ${fdate(r.to)}.`);
        if (seq === renderSeq) {
          if (arg.live) go('reviews', { dev, period }); else render();
        }
      } catch (e) { errToast(e.message); }
    };
    const evidenceNote = ev.savedAt
      ? el('div', { class: 'card' }, el('p', {}, el('strong', {}, 'Saved evidence: '), `${fdate(ev.from)} – ${fdate(ev.to)}`),
        el('div', { class: 'btns' }, el('button', { type: 'button', onclick: () => showEvidence(true) }, 'Use Current Period Instead')))
      : el('div', { class: 'card' }, el('p', {}, el('strong', {}, 'Current evidence: '), `${fdate(ev.from)} – ${fdate(ev.to)} (the period selected above). Saving stores it with the review${ev.hasSaved ? ', replacing the evidence saved before' : ''}.`),
        ev.hasSaved ? el('div', { class: 'btns' }, el('button', { type: 'button', onclick: () => showEvidence(false) }, 'Back to Saved Evidence')) : null);
    const roleCard = v.role
      ? card(v.role, ev.savedAt ? 'Role saved with this review' : 'Current role', el('p', { style: 'white-space:pre-wrap' }, v.expectations || 'Add expectations in Roles and Teams.'))
      : card('Role Expectations', null, el('p', { class: 'note' }, 'No role assigned.'), el('a', { class: 'link', href: '#s-team' }, 'Assign a Role'));
    const sections = [
      ['evidence', 'Git Evidence', sec(null, 'Confidence reflects how much Git evidence is available. Ratings are optional.', el('div', { class: 'cols' }, dims))],
      ['assessment', 'Manager Assessment', sec(null, 'Record observations from outside Git. Leave an area unrated if you have no evidence.', el('div', { class: 'cols' }, rub), scoreBox)],
      ['previous', 'Previous Review', comparison],
    ];
    const tabs = el('div', { class: 'tabs', role: 'group', 'aria-label': 'Review sections' });
    function selectSection(key) {
      reviewTab = key;
      for (const [id, , panel] of sections) panel.hidden = id !== key;
      for (const button of tabs.children) button.setAttribute('aria-pressed', String(button.dataset.section === key));
    }
    tabs.append(...sections.map(([key, label]) => el('button', { type: 'button', 'data-section': key, onclick: () => selectSection(key) }, label)));
    selectSection(reviewTab);
    return [intro,
      el('div', { class: 'review-toolbar' }, tabs, el('div', { class: 'btns' },
        el('button', { type: 'button', onclick: () => exportReport('review', 'pdf', dev, period) }, 'Export PDF'),
        el('button', { type: 'button', class: 'primary', onclick: save }, 'Save Review'))),
      fields, el('div', { class: 'cols review-context' }, evidenceNote, roleCard),
      sections.map(([, , panel]) => panel)];
  },

  async reports(arg) {
    const empty = noData(); if (empty) return empty;
    const v = await view('reports');
    const kind = arg.kind || 'weekly';
    const presetFor = { daily: 'yesterday', weekly: 'lastWeek', monthly: 'lastMonth', quarterly: 'prevQuarter' };
    const kindSel = el('select', { 'aria-label': 'Report', onchange: (e) => go('reports', { kind: e.target.value }) }, Object.entries(v.kinds).map(([k, l]) => el('option', { value: k, selected: k === kind }, l)));
    const devSel = el('select', { 'aria-label': 'Member' }, v.devs.map((d) => el('option', { value: d }, d)));
    const needsDev = kind === 'individual' || kind === 'review';
    const summaryBox = el('div', { class: 'sec' }, skeleton());
    const sumScope = presetFor[kind] ? (() => { const r = presetRange(presetFor[kind]); return { ...scope(), from: r[0], to: r[1] }; })() : scope();
    const preview = async () => {
      const dev = devSel.value;
      summaryBox.replaceChildren(skeleton());
      try {
        const r = await call('ta.view', { page: needsDev ? 'profile' : 'overview', scope: sumScope, arg: { dev } });
        if (dev !== devSel.value) return;
        const lines = needsDev ? r.summary.map((x) => ({ question: x.section, answers: [x.text] })) : r.summary.lines;
        summaryBox.replaceChildren(el('p', { class: 'note' }, `Preview for ${fdate(sumScope.from)} – ${fdate(sumScope.to)}.`), summaryCards(lines));
      } catch (e) {
        if (dev === devSel.value) summaryBox.replaceChildren(errorState(e));
      }
    };
    devSel.addEventListener('change', preview);
    preview();
    return [
      head('Reports', 'Evidence-based summaries and exports. Every report states its period, filters, metric definitions and the limits of git data.'),
      el('div', { class: 'card form' }, el('div', { class: 'row2' }, el('label', {}, 'Report', kindSel), needsDev ? el('label', {}, 'Member', devSel) : null,
        el('label', {}, 'Period', el('span', { class: 'note' }, presetFor[kind] ? `${PRESETS.find((p) => p[0] === presetFor[kind])[1]} (${fdate(sumScope.from)} – ${fdate(sumScope.to)})` : `Current selection: ${fdate(sumScope.from)} – ${fdate(sumScope.to)}`))),
        el('p', { class: 'note' }, `Filters: ${filterText() || 'none'}.`),
        el('div', { class: 'btns' }, ['pdf', 'excel', 'csv'].map((f) => el('button', { type: 'button', class: f === 'pdf' ? 'primary' : '', onclick: () => exportReport(kind, f, needsDev ? devSel.value : null, null, sumScope) }, f === 'excel' ? 'Excel' : f.toUpperCase())))),
      sec('Management summary', 'What changed, contributions, risks, recognition, what to investigate and discuss, and actions. Each line comes from measured data.', summaryBox),
    ];
  },

  // Thank-you pages. Without a developer: everyone's page with the shared settings. With one: that person's words.
  async thanks(arg) {
    const empty = noData(); if (empty) return empty;
    const v = await call('ta.view', { page: 'thanks', arg });
    if (!v.dev) return [head('Thank-You Pages', 'One A4 page for each developer, drawn from their own year of commits.'), emptyState('No commits yet', 'Sync your repositories to create thank-you pages.')];
    if (arg.dev && arg.dev !== v.dev) { errToast(`${arg.dev} has no commits in ${v.year}.`); arg = { year: v.year }; }
    return arg.dev ? thanksEditor(v) : thanksAll(v);
  },

  async dictionary() {
    const v = await view('dictionary');
    let cat = '';
    const box = el('div');
    const cats = [...new Set(v.metrics.map((m) => m.category))];
    const draw = () => box.replaceChildren(el('div', { class: 'cols' }, v.metrics.filter((m) => !cat || m.category === cat).map((m) => el('div', {}, defCard(m)))));
    draw();
    return [head('Metric Dictionary', 'How every number is calculated, where it comes from, how confident it is and how it can mislead. No industry benchmarks are used.', el('select', { 'aria-label': 'Category', onchange: (e) => { cat = e.target.value; draw(); } }, el('option', { value: '' }, 'All categories'), cats.map((c) => el('option', { value: c }, c)))),
      box, sec('Not available from git', 'These are never calculated from git activity. They need another data source.', table([{ k: 0, h: 'Metric', l: true, v: (r) => r[0] }, { k: 1, h: 'Additional data source required', l: true, v: (r) => r[1] }], v.unavailable, { key: 0, asc: true }))];
  },

  // ---------- settings
  async 's-repos'() {
    const st = status;
    const repos = st.configured;
    const box = el('div', { class: 'sec' });
    const draw = () => box.replaceChildren(...(repos.length ? repos.map((r) => {
      const synced = st.repos.find((x) => x.path === r.path);
      const br = el('input', { type: 'text', value: r.branches.join(', '), 'aria-label': `Branches for ${r.name}`, style: 'flex:1' });
      return el('div', { class: 'card' }, el('div', { class: 'ih', style: 'display:flex;gap:.5rem;align-items:center' }, el('h4', { style: 'flex:1' }, r.name), el('span', { class: 'note' }, synced ? `${n(synced.commits)} commits · synced ${synced.lastSync ? synced.lastSync.slice(0, 16).replace('T', ' ') : 'never'}` : 'not synced')),
        el('p', { class: 'note mono' }, r.path), el('div', { class: 'btns', style: 'margin-top:.375rem' }, el('span', { class: 'note' }, 'Branches'), br,
          el('button', { type: 'button', onclick: async () => { const b = br.value.split(',').map((x) => x.trim()).filter(Boolean); await call('ta.settings', { branches: { ...(st.settings.branches || {}), [r.path]: b } }); toast('Branches saved. Sync to read them.'); await refreshStatus(); } }, 'Save'),
          el('button', { type: 'button', class: 'danger', onclick: async () => { const cfg = await call('config'); await call('saveRepos', cfg.repos.filter((x) => x.path !== r.path)); await refreshStatus(); toast('Removed. Its data is deleted on the next sync.'); render(); } }, 'Remove')));
    }) : [emptyState('No repositories', 'Add a local clone. Only read-only git commands are used.')]));
    draw();
    return [head('Git Repositories', 'Repositories are shared with Release Stats. Branches: which branches to read (comma separated); a commit on several branches is counted once.'),
      el('p', { class: 'note' }, 'To read all or open branches, use ', el('a', { class: 'link', href: '#s-sync' }, 'Data Synchronization'), '.'),
      el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => { try { const r = await call('addRepo'); if (!r) return; const cfg = await call('config'); if (cfg.repos.some((x) => x.path === r.path)) return toast('Already added.'); await call('saveRepos', [...cfg.repos, r]); await refreshStatus(); render(); } catch (e) { errToast(e.message); } } }, 'Add repository'), el('button', { type: 'button', onclick: () => runSync(false) }, 'Sync all')), box];
  },

  async 's-team'() {
    const st = status.settings;
    const ta = el('textarea', { rows: 8, 'aria-label': 'Teams' }); ta.value = (st.teams || []).map((t) => `${t.name}: ${t.members.join(', ')}`).join('\n');
    const roles = (st.roles || []).map((r) => ({ ...r }));
    const memberRoles = { ...(st.memberRoles || {}) };
    const roleBox = el('div', { class: 'cols' }), memberBox = el('div');
    const drawRoles = () => {
      roleBox.replaceChildren(...roles.map((r, i) => {
        const name = el('input', { type: 'text', value: r.name, 'aria-label': 'Role name', placeholder: 'Senior engineer', oninput: (e) => { const old = r.name; r.name = e.target.value; for (const d in memberRoles) if (memberRoles[d] === old) memberRoles[d] = r.name; } });
        name.addEventListener('change', drawMembers);
        const exp = el('textarea', { rows: 5, 'aria-label': `Expectations for ${r.name || 'role'}`, placeholder: 'What this role is expected to show: scope of ownership, mentoring, quality, delivery…', oninput: (e) => { r.expectations = e.target.value; } }); exp.value = r.expectations || '';
        return el('div', { class: 'card form role-editor' }, el('label', {}, 'Role', name), el('label', {}, 'Expectations', exp),
          el('div', { class: 'btns' }, el('button', { type: 'button', class: 'danger', onclick: () => { for (const d in memberRoles) if (memberRoles[d] === r.name) delete memberRoles[d]; roles.splice(i, 1); drawRoles(); drawMembers(); } }, 'Remove role')));
      }));
    };
    const drawMembers = () => memberBox.replaceChildren(table([{ k: 'dev', h: 'Member', l: true, v: (r) => who(r.dev) }, { k: 'role', h: 'Role', l: true, v: (r) => el('select', { 'aria-label': `Role of ${r.dev}`, onchange: (e) => { if (e.target.value) memberRoles[r.dev] = e.target.value; else delete memberRoles[r.dev]; } },
      el('option', { value: '' }, 'No role'), roles.filter((x) => x.name.trim()).map((x) => el('option', { value: x.name, selected: memberRoles[r.dev] === x.name }, x.name))) }],
    status.options.devs.map((d) => ({ dev: d, role: memberRoles[d] || '' })), { key: 'dev', asc: true, search: 'Find a member', limit: 1000, empty: 'Sync a repository to see members you can assign.' }));
    drawRoles(); drawMembers();
    const saveRoles = async () => {
      const clean = roles.map((r) => ({ name: r.name.trim(), expectations: r.expectations || '' })).filter((r) => r.name);
      if (new Set(clean.map((r) => r.name)).size !== clean.length) return errToast('Two roles have the same name.');
      const names = new Set(clean.map((r) => r.name));
      const assigned = Object.fromEntries(Object.entries(memberRoles).map(([d, r]) => [d, r.trim()]).filter(([, r]) => names.has(r)));
      await call('ta.settings', { roles: clean, memberRoles: assigned }); await refreshStatus(); toast('Roles saved.');
    };
    const addRole = () => {
      roles.push({ name: '', expectations: '' });
      drawRoles();
      roleBox.lastElementChild.querySelector('input').focus();
    };
    return [head('Roles and Teams', 'Define expectations for reviews and group people for the Team filter.', el('a', { class: 'link', href: '#reviews' }, 'Performance Reviews')),
      sec('Role Expectations', 'Add a role and describe what you expect from someone in it.',
        roleBox, el('div', { class: 'btns' }, el('button', { type: 'button', onclick: addRole }, 'Add Role'))),
      sec('Member Assignments', 'Select a role for each member, then save your roles and assignments.', memberBox,
        el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: saveRoles }, 'Save Roles and Assignments'))),
      sec('Teams', 'One team per line: Team name: Person, Person. Names must match the developer names after identity mapping.',
        el('div', { class: 'card form' }, el('label', {}, 'Teams', ta),
          el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => { const teams = ta.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(':'); return { name: l.slice(0, i).trim(), members: l.slice(i + 1).split(',').map((x) => x.trim()).filter(Boolean) }; }).filter((t) => t.name); await call('ta.settings', { teams }); await refreshStatus(); toast('Teams saved.'); } }, 'Save teams'))))];
  },

  async 's-identity'() {
    const v = await view('identities');
    const ids = { ...(status.settings.identities || {}) };
    const bots = [...(status.settings.bots || [])];
    const datalist = el('datalist', { id: 'devlist' }, status.options.devs.map((d) => el('option', { value: d })));
    return [head('Identity Mapping', 'Each git name and email, and the developer it counts as. Map several emails to one person; mark build accounts as bots. Release Stats\'s name aliases apply too, and a repository\'s .mailmap is applied by git first.'),
      datalist,
      el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => { await call('ta.settings', { identities: ids, bots }); await refreshStatus(); toast('Identity mapping saved.'); render(); } }, 'Save mapping')),
      table([{ k: 'name', h: 'Name in git', l: true }, { k: 'email', h: 'Email', l: true, v: (r) => el('span', { class: 'mono' }, r.email) }, { k: 'commits', h: 'Commits' }, { k: 'last', h: 'Last', v: (r) => fdate(r.last) },
        { k: 'dev', h: 'Counts as', l: true, v: (r) => el('input', { type: 'text', list: 'devlist', value: ids[r.email] || r.dev, 'aria-label': `Developer for ${r.email}`, onchange: (e) => { const x = e.target.value.trim(); if (x && x !== r.dev) ids[r.email] = x; else delete ids[r.email]; } }) },
        { k: 'bot', h: 'Bot', v: (r) => el('input', { type: 'checkbox', checked: r.bot, 'aria-label': `${r.email} is a bot`, onchange: (e) => { const p = `^${r.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`; if (e.target.checked) bots.push(p); else { const i = bots.indexOf(p); if (i >= 0) bots.splice(i, 1); } } }) }],
      v.list, { key: 'dev', asc: true, search: 'Find a name or email', limit: 1000 })];
  },

  async 's-exclude'() {
    const st = status.settings;
    const ex = el('textarea', { rows: 10, 'aria-label': 'Excluded paths' }); ex.value = (st.exclude || []).join('\n');
    const bots = el('textarea', { rows: 6, 'aria-label': 'Bot patterns' }); bots.value = (st.bots || []).join('\n');
    const mods = el('textarea', { rows: 6, 'aria-label': 'Module rules' }); mods.value = (st.moduleRules || []).map((r) => `${r.pattern} => ${r.name}`).join('\n');
    const lines = (t) => t.value.split('\n').map((x) => x.trim()).filter(Boolean);
    return [head('Exclusion Rules', 'Files matching these patterns (regular expressions on the path) are left out of all line and file metrics: dependencies, vendor folders, build output, generated files, lock files and binaries.'),
      el('div', { class: 'card form' }, el('label', {}, 'Excluded paths', ex, el('span', { class: 'note' }, 'One regular expression per line.')),
        el('label', {}, 'Bots and automated accounts', bots, el('span', { class: 'note' }, 'Regular expressions on the author name or email. Bot commits are left out everywhere.')),
        el('label', {}, 'Module rules', mods, el('span', { class: 'note' }, 'Optional: pattern => Module name, checked before the folder-depth rule. Example: ^src/(payments|checkout)/ => Payments')),
        el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => { try { await call('ta.settings', { exclude: lines(ex), bots: lines(bots), moduleRules: lines(mods).map((l) => { const [p, ...nm] = l.split('=>'); return { pattern: p.trim(), name: nm.join('=>').trim() }; }).filter((r) => r.pattern && r.name) }); await refreshStatus(); toast('Saved.'); } catch (e) { errToast(e.message); } } }, 'Save'),
          el('button', { type: 'button', onclick: () => { ex.value = status.defaults.exclude.join('\n'); bots.value = status.defaults.bots.join('\n'); } }, 'Restore defaults')))];
  },

  async 's-metrics'() {
    const st = status.settings;
    const f = {};
    const num = (k, l, note) => el('label', {}, l, f[k] = el('input', { type: 'number', min: 0, value: st[k] }), note ? el('span', { class: 'note' }, note) : null);
    f.timezone = el('input', { type: 'text', value: st.timezone || '', placeholder: 'Author\'s own time zone' });
    f.since = el('input', { type: 'date', value: st.since || '' });
    f.includeMerges = el('input', { type: 'checkbox', checked: st.includeMerges });
    const rub = el('textarea', { rows: 8, 'aria-label': 'Rubric' }); rub.value = (st.rubric || []).map((r) => `${r.key} | ${r.label} | ${r.weight}`).join('\n');
    const group = (label, ...controls) => el('fieldset', { class: 'settings-section' }, el('legend', {}, label), el('div', { class: 'row2' }, controls));
    return [head('Metric Configuration', 'Set how Team Analytics counts commits, measures code health, and displays review ratings.'),
      el('div', { class: 'card form' },
        group('Git History', el('label', {}, 'Time Zone', f.timezone, el('span', { class: 'note' }, 'Use an IANA name such as Asia/Riyadh. Leave blank for each author’s time zone.')),
          el('label', {}, 'Read History From', f.since, el('span', { class: 'note' }, 'Applies on the first sync or a full resync. Leave blank for all history.')),
          el('label', { class: 'check-field' }, f.includeMerges, 'Include merge commits in totals')),
        group('Commit Size', num('largeLines', 'Large Commit (lines)'), num('hugeLines', 'Very Large Commit (lines)')),
        group('Ownership and Churn', num('moduleDepth', 'Module Depth', 'A depth of 2 groups src/payments/file.js under src/payments.'),
          num('churnDays', 'Short-Term Churn Window (days)'), num('halfLifeDays', 'Ownership Recency Half-Life (days)'), num('activeWindowDays', 'Active Maintainer Window (days)'),
          num('minModuleChanges', 'Minimum Changes for a Module'), num('minFileChanges', 'Minimum Changes for a Hotspot File')),
        el('fieldset', { class: 'settings-section' }, el('legend', {}, 'Review Rubric'), rub, el('p', { class: 'note' }, 'Enter one category per line using key | label | weight.')),
        el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => {
          const patch = Object.fromEntries(['moduleDepth', 'largeLines', 'hugeLines', 'churnDays', 'halfLifeDays', 'activeWindowDays', 'minModuleChanges', 'minFileChanges'].map((k) => [k, Math.max(k === 'moduleDepth' ? 1 : 0, +f[k].value || 0)]));
          patch.timezone = f.timezone.value.trim(); patch.since = f.since.value; patch.includeMerges = f.includeMerges.checked;
          patch.rubric = rub.value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[0] && p[1]).map(([key, label, w]) => ({ key, label, weight: +w || 1 }));
          try { await call('ta.settings', patch); await refreshStatus(); toast('Metric settings saved.'); } catch (e) { errToast(e.message); } } }, 'Save Metric Settings')))];
  },

  async 's-alerts'() {
    const th = status.settings.thresholds;
    const d = status.defaults.thresholds;
    const labels = { singleOwnerShare: 'Single-owner share (0–1)', concentrationShare: 'Concentration share (0–1)', coverShare: 'Bus factor coverage share (0–1)', churnRatio: 'High churn: × module median', correctiveFiles: 'Repeated fixes: fix commits per file', revertIncrease: 'Revert increase: × previous rate',
      testDrop: 'Test drop: below × previous share', featureNoDocs: 'Features without docs: feature commits', newModules: 'Expanded areas: new modules', refactorShare: 'Refactoring: share of commits (0–1)', refactorMin: 'Refactoring: minimum commits', patternChange: 'Pattern change: relative change (0–1)', patternMin: 'Pattern change: minimum previous commits', largeIncrease: 'Large commits: × previous share', minMaintainers: 'Few maintainers: at most' };
    const f = {};
    return [head('Alert Thresholds', 'When the Action Center raises an observation.'),
      el('div', { class: 'card form' }, el('div', { class: 'row2' }, Object.keys(d).map((k) => el('label', {}, labels[k] || k, f[k] = el('input', { type: 'number', step: 'any', min: 0, value: th[k] }), el('span', { class: 'note' }, `default ${d[k]}`)))),
        el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => { await call('ta.settings', { thresholds: Object.fromEntries(Object.keys(f).map((k) => [k, +f[k].value])) }); await refreshStatus(); toast('Saved.'); } }, 'Save'),
          el('button', { type: 'button', onclick: () => { for (const [key, field] of Object.entries(f)) field.value = d[key]; } }, 'Fill with Defaults')))];
  },

  async 's-sync'() {
    const st = status;
    const ret = el('input', { type: 'number', min: 0, value: st.settings.retentionYears || 0, style: 'width:6rem' });
    return [head('Data Synchronization', 'Sync updates both Release Stats and Team Analytics.', el('a', { class: 'link', href: '#s-repos' }, 'Git Repositories')),
      el('div', { class: 'grid' }, stat('Commits stored', n(st.commits)), stat('First commit', fdate(st.range && st.range.first)), stat('Last commit', fdate(st.range && st.range.last)), stat('Repositories', n(st.repos.length))),
      branchSyncCard(),
      el('div', { class: 'card form' }, el('h4', {}, 'Update Git History'), el('p', { class: 'note' }, 'Sync reads new commits. Use a full resync after changing the history start date or to rebuild the stored history.'),
        el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: () => runSync(false) }, 'Sync all'), el('button', { type: 'button', onclick: () => runSync(true) }, 'Full Resync'))),
      el('div', { class: 'card form' }, el('h4', {}, 'Local Storage'),
        el('label', {}, 'Data Retention (years)', ret, el('span', { class: 'note' }, 'Commits older than this are deleted after each sync. Enter 0 to keep everything.')),
        el('div', { class: 'btns' }, el('button', { type: 'button', onclick: async () => { await call('ta.settings', { retentionYears: +ret.value || 0 }); await refreshStatus(); toast('Retention settings saved.'); } }, 'Save Retention'),
          el('button', { type: 'button', class: 'danger', onclick: async () => { if (!confirm('Delete all stored commits? Manager notes, reviews and settings are kept. You can sync again afterwards.')) return; await call('ta.resetData'); await refreshStatus(); render(); } }, 'Delete Stored Commits'))),
      el('div', { class: 'card form' }, el('h4', {}, 'Demo mode'), el('p', { class: 'note' }, 'Shows generated sample data, clearly labelled, instead of your repositories. Your data is untouched.'),
        el('div', { class: 'btns' }, el('button', { type: 'button', onclick: () => setDemo(!st.demo) }, st.demo ? 'Turn demo mode off' : 'Turn demo mode on'))),
      el('div', { class: 'card' }, el('h4', {}, 'Repositories'), table([{ k: 'name', h: 'Repository', l: true }, { k: 'branches', h: 'Branches', l: true, v: (r) => r.branches.join(', ') }, { k: 'commits', h: 'Commits' }, { k: 'lastSync', h: 'Last sync', v: (r) => (r.lastSync ? r.lastSync.slice(0, 16).replace('T', ' ') : 'never') }], st.repos, { key: 'name', asc: true }))];
  },

  async 's-security'() {
    const st = status;
    const cur = el('input', { type: 'password', 'aria-label': 'Current passcode', autocomplete: 'current-password' });
    const next = el('input', { type: 'password', 'aria-label': 'New passcode', autocomplete: 'new-password' });
    let audit = null;
    try { audit = (await view('audit')).list; } catch (e) { if (e.message !== 'LOCKED') throw e; }
    return [head('Security and Audit', 'Everything stays on this computer: git is read with read-only commands, file contents are never stored, and secret-looking values in commit messages are redacted before storage. Nothing is sent to any external or AI service.'),
      el('div', { class: 'card form' }, el('h4', {}, 'Passcode for private notes and reviews'), el('p', { class: 'note' }, st.hasPasscode ? 'Set. Performance Reviews and the audit log need it once per app session.' : 'Not set. Anyone using this computer account can open reviews and notes.'),
        el('div', { class: 'row2' }, st.hasPasscode ? el('label', {}, 'Current passcode', cur) : null, el('label', {}, st.hasPasscode ? 'New passcode (empty = remove)' : 'New passcode', next)),
        el('div', { class: 'btns' }, el('button', { type: 'button', class: 'primary', onclick: async () => { try { await call('ta.passcode', { current: cur.value, next: next.value }); await refreshStatus(); toast(next.value ? 'Passcode set.' : 'Passcode removed.'); render(); } catch (e) { errToast(e.message); } } }, 'Save passcode'))),
      audit ? sec('Audit log', 'Sensitive actions: syncs, report exports, review access and changes, settings that affect people.', table([{ k: 'ts', h: 'When', l: true, v: (r) => r.ts.slice(0, 19).replace('T', ' ') }, { k: 'action', h: 'Action', l: true }, { k: 'detail', h: 'Detail', l: true, wrap: true }], audit, { key: 'ts' })) : unlockForm(),
    ];
  },
};

// The member's previous saved review beside this one: key git numbers and the manager's ratings and notes.
function previousReview(v, man) {
  const p = v.previous;
  if (!p) return sec('Previous review', null, el('p', { class: 'note' }, 'No earlier review saved for this member. Once one exists, it appears here for comparison.'));
  const pd = (p.data.snapshot && p.data.snapshot.dims) || [];
  const metric = (dims, key, f) => { const d = dims.find((x) => x.key === key); return d && d.metrics ? d.metrics[f] : null; };
  const nums = [['contributions', 'commits', 'Commits'], ['ownership', 'owned', 'Modules as main contributor'], ['maintenance', 'refactors', 'Refactoring commits (est.)'], ['testing', 'tests', 'Commits touching tests'], ['documentation', 'docs', 'Documentation commits'], ['crossModule', 'modules', 'Modules touched']]
    .map(([k, f, l]) => ({ l, prev: metric(pd, k, f), now: metric(v.dims, k, f) }));
  const rate = (o) => (o && +o.rating ? +o.rating : null);
  const areas = [...v.dims.map((d) => ({ l: d.label, prev: (p.data.dims || {})[d.key], now: (man.dims || {})[d.key] })), ...v.rubric.map((r) => ({ l: r.label, prev: (p.data.manual || {})[r.key], now: (man.manual || {})[r.key] }))]
    .filter((a) => rate(a.prev) || rate(a.now) || a.prev?.notes || a.now?.notes);
  const range = p.data.snapshot ? `${fdate(p.data.snapshot.from)} – ${fdate(p.data.snapshot.to)}` : 'no saved evidence';
  return sec(`Previous review: ${p.period}`, `Evidence ${range}${p.data.snapshot && p.data.snapshot.role ? ` · role then: ${p.data.snapshot.role}` : ''}. Compare with the member's own earlier review, not with other people.`,
    el('div', { class: 'cols' },
      card('Git evidence', null, table([{ k: 'l', h: 'Measure', l: true, s: false }, { k: 'prev', h: 'Previous review', s: false }, { k: 'now', h: 'This review', s: false }, { k: 'd', h: 'Change', s: false, v: (r) => delta(r.now, r.prev) }], nums, { key: null })),
      card('Manager ratings and notes', null, areas.length ? table([{ k: 'l', h: 'Area', l: true, s: false }, { k: 'p', h: 'Previous', s: false, v: (r) => (rate(r.prev) ? `${rate(r.prev)} / 5` : '—') }, { k: 'n', h: 'This review', s: false, v: (r) => (rate(r.now) ? `${rate(r.now)} / 5` : '—') },
        { k: 'prevNotes', h: 'Previous notes', l: true, wrap: true, s: false, v: (r) => r.prev?.notes || '' },
        { k: 'nowNotes', h: 'Current notes', l: true, wrap: true, s: false, v: (r) => r.now?.notes || '' }], areas, { key: null }) : el('p', { class: 'note' }, 'No ratings or notes in either review.'))));
}

function unlockForm() {
  const code = el('input', { type: 'password', 'aria-label': 'Passcode', autocomplete: 'current-password' });
  const submit = async () => { try { await call('ta.unlock', { passcode: code.value }); await refreshStatus(); render(); } catch (e) { errToast(e.message); } };
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  return el('div', { class: 'state' }, el('h3', {}, 'Locked'), el('p', {}, 'Performance reviews, private notes and the audit log are protected by a passcode.'), el('div', { class: 'btns' }, code, el('button', { type: 'button', class: 'primary', onclick: submit }, 'Unlock')));
}
function summaryCards(lines) {
  return el('div', { class: 'cols' }, lines.map((l) => card(l.question, null, l.answers.length ? el('ul', { style: 'padding-left:1rem;list-style:disc;display:grid;gap:.25rem;font-size:.8125rem' }, l.answers.map((a) => el('li', {}, a))) : el('p', { class: 'note' }, 'Nothing measured.'))));
}
// ---------- thank-you pages
// The lead's text is kept on this computer: one shared message, plus messages and facts edited for one person.
function thanksDraft(v) {
  const D = { template: 'laurel', size: 'medium', from: '', role: '', message: v.message, messages: {}, facts: {}, tone: '', textSize: 1, colors: {}, art: true, title: '', opening: '', map: false, chart: false, logo: '', stats: null, statsBy: {}, skip: [] };
  try { Object.assign(D, JSON.parse(localStorage.getItem('ta-thanks') || '{}')); } catch { /* default */ }
  // auto: the ready-made message that suits each person's statistics. evaluation: a message about their own work. shared: one text for all.
  if (!D.mode) D.mode = D.message === v.message ? 'auto' : 'shared';
  if (!v.templates.some(([id]) => id === D.template)) D.template = 'laurel';
  const category = () => v.templates.find(([id]) => id === D.template)[2];
  const factsKey = (dev) => `${v.year}|${dev}`;
  // Migrate earlier drafts when their developer first appears in a selected year.
  for (const dev of v.devs) {
    if (Object.hasOwn(D.messages, dev)) {
      D.messages[factsKey(dev)] ??= D.messages[dev];
      delete D.messages[dev];
    }
    const key = factsKey(dev);
    if (typeof D.messages[key] === 'string') D.messages[key] = { [category()]: D.messages[key] };
  }
  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return {
    D,
    save: () => { try { localStorage.setItem('ta-thanks', JSON.stringify(D)); } catch { errToast('Your text could not be saved on this computer.'); } },
    factsKey, category,
    pageOf: (dev) => ({ dev, given: { personal: D.messages[factsKey(dev)], message: D.mode === 'shared' ? D.message : undefined, matched: D.mode === 'auto', tone: D.tone, textSize: D.textSize, colors: D.colors, art: D.art, title: D.title, opening: D.opening, facts: D.facts[factsKey(dev)], stats: D.statsBy[factsKey(dev)] ?? D.stats ?? undefined, from: D.from, role: D.role, map: D.map, chart: D.chart, logo: D.logo, date: today } }),
  };
}
// Pages are drawn in shadow roots so their print styles stay out of the app.
function thanksSheet(v, label) {
  const node = el('div', { class: 'sheet', role: 'img', 'aria-label': label });
  const root = node.attachShadow({ mode: 'open' });
  const fit = () => fitMessage(root);
  return { node, fit, draw: (html) => { root.innerHTML = `<style>${v.css}</style>${html}`; return fit(); } };
}
// Reduces the message only when the page would overflow. Returns the reduction, 1 for none. The sheet must be on screen.
function fitMessage(root) {
  const copy = root.querySelector('.copy'), p = copy?.querySelector('p');
  if (!p || !copy.clientHeight) return 1;
  p.dataset.size ??= parseFloat(p.style.fontSize);
  const fits = (k) => {
    p.style.fontSize = `${p.dataset.size * k}em`;
    return copy.lastElementChild.getBoundingClientRect().bottom - copy.firstElementChild.getBoundingClientRect().top <= copy.getBoundingClientRect().height;
  };
  if (fits(1)) return 1;
  let low = .02, high = 1;
  for (let i = 0; i < 9; i++) { const k = (low + high) / 2; if (fits(k)) low = k; else high = k; }
  fits(low);
  return low;
}
// A menu that fills the message box; the text can then be edited.
function thanksReady(v, area, own) {
  const menu = el('select', { onchange: () => { area.value = menu.value; menu.value = ''; area.dispatchEvent(new Event('input')); } },
    el('option', { value: '' }, 'Choose a message…'), v.readyMade.map(([key, label, text]) => el('option', { value: text }, own && key === v.match ? `${label} (best match)` : label)));
  return el('label', {}, 'Ready-made messages', menu);
}
function thanksTextSize({ D }, edited) {
  const percent = () => `${Math.round(D.textSize * 100)}%`;
  const shown = el('output', {}, percent());
  return el('div', {}, el('label', {}, el('span', {}, 'Message text size: ', shown),
    el('input', { type: 'range', min: 50, max: 200, step: 5, value: D.textSize * 100, oninput: (e) => { D.textSize = e.target.value / 100; shown.textContent = percent(); edited(); } })),
  el('p', { class: 'note' }, 'Applies to everyone’s page. A long message is made smaller when needed to fit its page.'));
}
function thanksDesigns(v, { D, save }, onPick) {
  const items = v.templates.map(([id, label, group]) => {
    const sheet = thanksSheet(v, label);
    return { id, group, sheet, button: el('button', { type: 'button', class: 'thumb', 'aria-pressed': String(id === D.template), onclick: () => { D.template = id; save(); mark(); onPick(); } }, sheet.node, el('span', {}, label)) };
  });
  const groups = [...new Set(items.map((t) => t.group))];
  const strip = el('div', { class: 'thumbs' });
  const tabs = el('div', { class: 'tabs small', role: 'group', 'aria-label': 'Design category' });
  const mark = () => {
    const active = items.find((t) => t.id === D.template).group;
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.textContent === active));
    for (const t of items) t.button.setAttribute('aria-pressed', String(t.id === D.template));
    if (!strip.contains(items.find((t) => t.id === D.template).button)) {
      const visible = items.filter((t) => t.group === active);
      strip.replaceChildren(...visible.map((t) => t.button));
      for (const t of visible) t.sheet.fit();
    }
  };
  for (const group of groups) {
    tabs.append(el('button', { type: 'button', onclick: () => {
      const designs = items.filter((t) => t.group === group);
      if (!designs.some((t) => t.id === D.template)) designs[0].button.click();
    } }, group));
  }
  mark();
  return {
    node: el('div', { class: 'thumb-groups' }, tabs, strip),
    draw: (html) => items.forEach((t) => t.sheet.draw(html[t.id])),
  };
}
// Statistics to print. values: one developer's counts; a count of zero is never printed.
function thanksStats(v, chosen, onChange, values) {
  return el('div', { class: 'thanks-stats' }, v.statistics.map(([key, label]) => el('label', {},
    el('input', { type: 'checkbox', checked: chosen.includes(key) && values?.[key] !== 0, disabled: values?.[key] === 0, onchange: (e) => { chosen = e.target.checked ? [...chosen, key] : chosen.filter((k) => k !== key); onChange(chosen); } }),
    values ? el('b', {}, n(values[key])) : null, el('span', {}, label))));
}
const thanksSigner = (v, { D }, edited) => {
  const field = (label, key, placeholder) => el('label', {}, label, el('input', { type: 'text', maxlength: v.limits.name, dir: 'auto', value: D[key], placeholder, oninput: (e) => { D[key] = e.target.value; edited(); } }));
  // Blank keeps each design's own text.
  const worded = (label, key, list, placeholder, maxlength) => [el('label', {}, label, el('input', { type: 'text', maxlength, dir: 'auto', value: D[key], placeholder, list: `${key}-ideas`, oninput: (e) => { D[key] = e.target.value; edited(); } })),
    el('datalist', { id: `${key}-ideas` }, list.map((text) => el('option', { value: text })))];
  return el('div', { class: 'form' }, worded('Title', 'title', v.titles, 'Type any title, or choose one'), worded('Opening line above the name', 'opening', v.openings, 'From the design', v.limits.opening),
    el('div', { class: 'row2' }, field('Signed by', 'from', 'Your name'), field('Your title', 'role', 'Engineering Manager')));
};
// Redraws the picture as a small PNG: any image type works, and it stays light enough to save with the draft.
async function readLogo(file) {
  const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(r.error); r.readAsDataURL(file); });
  const img = new Image();
  img.src = url;
  await img.decode();
  const fit = Math.min(800 / img.naturalWidth, 320 / img.naturalHeight), scale = file.type === 'image/svg+xml' ? fit : Math.min(1, fit);
  const canvas = el('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
// Colors belong to one design, so switching designs never mixes them.
function thanksColors(v, { D }, edited) {
  const pickers = el('div', { class: 'thanks-colors' }), legend = el('legend');
  const reset = el('button', { type: 'button', onclick: () => { delete D.colors[D.template]; draw(); edited(); } }, 'Restore design colors');
  const draw = () => {
    const id = D.template, own = v.palettes[id];
    legend.textContent = `Colors of ${v.templates.find((t) => t[0] === id)[1]}`;
    reset.disabled = !D.colors[id];
    pickers.replaceChildren(...[['paper', 'Page'], ['title', 'Title'], ['ink', 'Name and text'], ['accent', 'Details'], ['art', 'Artwork']].filter(([key]) => own[key]).map(([key, label]) => el('label', {},
      el('input', { type: 'color', value: D.colors[id]?.[key] ?? own[key], oninput: (e) => { (D.colors[id] ??= {})[key] = e.target.value; reset.disabled = false; edited(); } }), el('span', {}, label))));
  };
  draw();
  return { draw, node: el('fieldset', { class: 'settings-section' }, legend, pickers, el('div', { class: 'btns' }, reset),
    el('div', { class: 'thanks-stats thanks-art' }, el('label', {}, el('input', { type: 'checkbox', checked: D.art, onchange: (e) => { D.art = e.target.checked; edited(); } }), el('span', {}, 'Show top artwork'))), el('p', { class: 'note' }, 'Colors apply to everyone’s page in this design. Clear the checkbox to remove drawings and emblems from every design; frames, backgrounds and commit charts stay.')) };
}
// Commit map, commit chart and logo, for everyone's page.
function thanksExtras({ D }, edited) {
  const check = (key, label) => el('label', {}, el('input', { type: 'checkbox', checked: D[key], onchange: (e) => { D[key] = e.target.checked; edited(); } }), el('span', {}, label));
  const logo = el('div', { class: 'thanks-logo' });
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/svg+xml', hidden: true, onchange: async () => {
    const [picked] = file.files;
    file.value = '';
    if (!picked) return;
    try { D.logo = await readLogo(picked); } catch { errToast('This image could not be read. Choose a PNG, JPEG, WebP or SVG file.'); return; }
    drawLogo();
    edited();
  } });
  const drawLogo = () => logo.replaceChildren(
    ...(D.logo ? [el('img', { src: D.logo, alt: 'Your logo' })] : []),
    el('button', { type: 'button', onclick: () => file.click() }, D.logo ? 'Replace logo' : 'Upload logo'),
    ...(D.logo ? [el('button', { type: 'button', onclick: () => { D.logo = ''; drawLogo(); edited(); } }, 'Remove logo')] : []));
  drawLogo();
  return el('fieldset', { class: 'settings-section' }, el('legend', {}, 'Commits and logo'),
    el('div', { class: 'thanks-stats' }, check('map', 'Commit map (daily)'), check('chart', 'Commit chart (monthly)')),
    file, logo, el('p', { class: 'note' }, 'Shown on everyone’s page. The logo is printed at the bottom and stays on this computer.'));
}
async function generateThanks(v, template, pages, button) {
  button.disabled = true;
  try {
    // The print window runs no scripts, so long messages are measured here at full size.
    const drawn = await call('ta.thanksPreview', { year: v.year, pages, template });
    const sheet = thanksSheet(v, 'Measuring');
    sheet.node.classList.add('measure');
    document.body.append(sheet.node);
    const fitted = pages.map((p, i) => ({ ...p, given: { ...p.given, fit: sheet.draw(drawn[i][template]) } }));
    sheet.node.remove();
    const f = await call('ta.thanksExport', { year: v.year, template, pages: fitted });
    if (f) toast(`Saved ${f.split('/').pop()}`);
  } catch (e) { errToast(e.message); } finally { button.disabled = false; }
}
// Runs the newest request only, so quick typing never shows an older result.
function thanksDrawer(draw) {
  let seq = 0;
  return async () => { const mine = ++seq; try { await draw(() => mine === seq); } catch (e) { if (mine === seq) errToast(e.message); } };
}

function thanksAll(v) {
  const draft = thanksDraft(v), { D, save, pageOf } = draft;
  const included = () => v.devs.filter((d) => !D.skip.includes(d));
  const cards = v.devs.map((dev) => {
    const sheet = thanksSheet(v, `Thank-you page for ${dev}`);
    const caption = el('span', { class: 'note' });
    const box = el('input', { type: 'checkbox', checked: !D.skip.includes(dev), onchange: (e) => { D.skip = D.skip.filter((d) => d !== dev); if (!e.target.checked) D.skip.push(dev); save(); count(); } });
    const node = el('div', { class: 'thanks-card' },
      el('button', { type: 'button', class: 'open', 'aria-label': `Edit ${dev}'s page`, onclick: () => go('thanks', { dev, year: v.year }) }, sheet.node),
      el('label', {}, box, el('span', {}, dev)), caption);
    return { dev, node, box, sheet, caption };
  });
  const generate = el('button', { type: 'button', class: 'primary', onclick: () => generateThanks(v, D.template, included().map(pageOf), generate).then(count) });
  const all = el('button', { type: 'button', onclick: () => { const on = included().length < v.devs.length; D.skip = on ? D.skip.filter((d) => !v.devs.includes(d)) : [...new Set([...D.skip, ...v.devs])]; save(); count(); } });
  const count = () => {
    const k = included().length;
    generate.textContent = k === 1 ? 'Generate 1 Page' : `Generate ${k} Pages`;
    generate.disabled = !k;
    all.textContent = k < v.devs.length ? 'Select all' : 'Clear selection';
    for (const c of cards) {
      c.caption.textContent = D.messages[draft.factsKey(c.dev)]?.[draft.category()] != null ? 'Personal message' : { auto: 'Matched to statistics', evaluation: 'From evaluation', shared: 'Shared message' }[D.mode];
      c.box.checked = !D.skip.includes(c.dev); c.node.classList.toggle('off', !c.box.checked);
    }
  };
  const designs = thanksDesigns(v, draft, () => { count(); colors.draw(); draw(); });
  const draw = thanksDrawer(async (current) => {
    const [samples, pages] = await Promise.all([
      call('ta.thanksPreview', { year: v.year, pages: [pageOf(v.devs[0])] }),
      call('ta.thanksPreview', { year: v.year, pages: v.devs.map(pageOf), template: D.template }),
    ]);
    if (!current()) return;
    designs.draw(samples[0]);
    cards.forEach((c, i) => c.sheet.draw(pages[i][D.template]));
  });
  const redraw = debounce(draw, 300);
  const edited = () => { save(); redraw(); };
  const colors = thanksColors(v, draft, edited);
  const shared = el('textarea', { rows: 8, dir: 'auto', value: D.message, hidden: D.mode !== 'shared', oninput: (e) => { D.message = e.target.value; edited(); } });
  const ready = thanksReady(v, shared);
  ready.hidden = D.mode !== 'shared';
  const tone = el('label', { hidden: D.mode !== 'evaluation' }, 'Way of saying it', el('select', { onchange: (e) => { D.tone = e.target.value; edited(); } },
    [['', 'Match the design'], ...v.tones].map(([id, label]) => el('option', { value: id, selected: id === D.tone }, label))));
  const mode = el('select', { onchange: (e) => {
    D.mode = e.target.value;
    shared.hidden = ready.hidden = D.mode !== 'shared';
    tone.hidden = D.mode !== 'evaluation';
    count();
    edited();
  } }, el('option', { value: 'auto', selected: D.mode === 'auto' }, 'Match to each person’s statistics'),
  el('option', { value: 'evaluation', selected: D.mode === 'evaluation' }, 'Describe each person’s work'),
  el('option', { value: 'shared', selected: D.mode === 'shared' }, 'Use a shared message'));
  const FIRST = v.statistics.slice(0, 4).map(([key]) => key);
  const picker = el('div', { hidden: !D.stats });
  const drawPicker = () => { picker.hidden = !D.stats; picker.replaceChildren(D.stats ? thanksStats(v, D.stats, (keys) => { D.stats = keys; edited(); }) : ''); };
  drawPicker();
  const statsMode = el('select', { onchange: (e) => { D.stats = e.target.value === 'shared' ? FIRST : null; drawPicker(); edited(); } },
    el('option', { value: 'auto', selected: !D.stats }, 'Each person’s top 4'), el('option', { value: 'shared', selected: !!D.stats }, 'Same statistics for everyone'));
  const grid = el('div', { class: 'thanks-grid', 'data-size': D.size }, cards.map((c) => c.node));
  const size = el('select', { onchange: (e) => { D.size = e.target.value; grid.dataset.size = D.size; save(); } }, [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']].map(([id, label]) => el('option', { value: id, selected: id === D.size }, label)));
  count();
  draw();
  return [
    head('Thank-You Pages', 'One A4 page for each developer, drawn from their own year of commits. Set the design and message, check every page, then generate one PDF.', generate),
    designs.node,
    el('div', { class: 'card form thanks-settings' },
      el('div', { class: 'form' }, el('label', {}, 'Default message', mode), ready, shared, tone, thanksTextSize(draft, edited),
        el('p', { class: 'note' }, 'Matching picks one of 10 ready-made messages from each person’s top statistics, and teammates get different ones where possible. Open a page to choose another or write your own.'),
        el('label', {}, 'Statistics', statsMode), picker,
        el('p', { class: 'note' }, 'The top 4 are the counts where each person stands highest in the team. Counts of zero are left out.')),
      el('div', { class: 'form' }, thanksSigner(v, draft, edited), colors.node, thanksExtras(draft, edited),
        el('div', { class: 'row2' },
          el('label', {}, 'Year', el('select', { onchange: (e) => go('thanks', { year: e.target.value }) }, v.years.map((y) => el('option', { value: y, selected: y === v.year }, y)))),
          el('label', {}, 'Preview size', size)))),
    el('section', { class: 'sec' }, el('div', { class: 'thanks-bar' }, el('h3', {}, v.devs.length === 1 ? '1 developer' : `${v.devs.length} developers`), all),
      el('p', { class: 'note' }, 'Select a page to write a personal message or choose its statistics. Clear a checkbox to leave someone out of the PDF.'), grid),
  ];
}

function thanksEditor(v) {
  const draft = thanksDraft(v), { D, save, pageOf } = draft, key = draft.factsKey(v.dev);
  const big = thanksSheet(v, `Thank-you page for ${v.dev}`);
  let html = {};
  const show = () => big.draw(html[D.template] || '');
  const category = draft.category;
  const automatic = () => pageOf(v.dev).given.message ?? (D.mode === 'auto' ? v.matched : undefined) ?? v.suggestions[category()][0].tones[D.tone]?.[v.variant] ?? v.suggestions[category()][0].text;
  const currentText = () => D.messages[key]?.[category()] ?? automatic();
  const designs = thanksDesigns(v, draft, () => {
    updateMessage();
    colors.draw();
    show();
  });
  const draw = thanksDrawer(async (current) => {
    const [r] = await call('ta.thanksPreview', { year: v.year, pages: [pageOf(v.dev)] });
    if (!current()) return;
    html = r;
    designs.draw(html);
    show();
  });
  const redraw = debounce(draw, 200);
  const edited = () => { save(); redraw(); };
  const colors = thanksColors(v, draft, edited);
  const personalize = (text) => {
    D.messages[key] ??= {};
    D.messages[key][category()] = text;
    edited();
  };
  const message = el('textarea', { rows: 9, dir: 'auto', oninput: (e) => personalize(e.target.value) });
  // Three choices: what to thank for, the tone, and the exact wording.
  let focus = 0, tone = '';
  const options = el('div', { class: 'wordings' });
  const choose = (label, items, current, pick) => el('div', { class: 'choice' }, el('span', { class: 'note' }, label),
    el('div', { class: 'tabs small', role: 'group', 'aria-label': label }, items.map(([id, text]) => el('button', { type: 'button', 'aria-pressed': String(id === current), onclick: () => { pick(id); drawOptions(); } }, text))));
  const mark = () => { for (const b of options.querySelectorAll('.wording')) b.setAttribute('aria-pressed', String(b.textContent === message.value)); };
  const drawOptions = () => {
    const topics = v.suggestions[category()], used = tone || D.tone || v.categoryTone[category()];
    options.replaceChildren(
      topics.length > 1 ? choose('Thank them for', topics.map(({ label }, i) => [i, label]), focus, (i) => { focus = i; }) : '',
      choose('Way of saying it', v.tones, used, (id) => { tone = id; }),
      ...[...new Set(topics[focus].tones[used])].map((text) => el('button', { type: 'button', class: 'wording', dir: 'auto', onclick: () => { message.value = text; personalize(text); mark(); } }, text)),
      el('div', { class: 'btns' }, el('button', { type: 'button', onclick: () => {
        if (D.messages[key]) delete D.messages[key][category()];
        message.value = currentText();
        edited();
        mark();
      } }, D.mode === 'shared' ? 'Use shared message' : 'Restore automatic message')));
    mark();
  };
  message.addEventListener('input', mark);
  const updateMessage = () => { message.value = currentText(); focus = 0; tone = ''; drawOptions(); };
  updateMessage();
  const stats = el('div');
  const drawStats = () => stats.replaceChildren(thanksStats(v, pageOf(v.dev).given.stats ?? v.stats.top, (keys) => { D.statsBy[key] = keys; edited(); }, v.stats.values));
  drawStats();
  const facts = el('textarea', { rows: 3, dir: 'auto', value: (D.facts[key] || []).join('\n'), oninput: (e) => { D.facts[key] = e.target.value.split('\n'); edited(); } });
  const generate = el('button', { type: 'button', class: 'primary', onclick: () => generateThanks(v, D.template, [pageOf(v.dev)], generate) }, 'Generate Page');
  draw();
  return [
    head(v.dev, 'The message, statistics and extra lines are used only on this page. The design, colors, title, text size, opening line, signature, commit map, commit chart and logo apply to everyone.', el('button', { type: 'button', onclick: () => go('thanks', { year: v.year }) }, 'All developers'), generate),
    designs.node,
    el('div', { class: 'thanks' },
      el('div', { class: 'card form' },
        el('div', { class: 'row2' },
          el('label', {}, 'Developer', el('select', { onchange: (e) => go('thanks', { dev: e.target.value, year: v.year }) }, v.devs.map((d) => el('option', { value: d, selected: d === v.dev }, d)))),
          el('label', {}, 'Year', el('select', { onchange: (e) => go('thanks', { dev: v.dev, year: e.target.value }) }, v.years.map((y) => el('option', { value: y, selected: y === v.year }, y))))),
        thanksReady(v, message, true),
        el('label', {}, 'Personal message', message), thanksTextSize(draft, edited),
        el('p', { class: 'note' }, 'Choose a ready-made message, select a wording below, or write your own. The wordings below come from changed files and commit descriptions. Your edits stay separate by category and year.'),
        options,
        el('fieldset', { class: 'settings-section' }, el('legend', {}, `Statistics from ${v.year}`), stats,
          el('p', { class: 'note' }, 'Features, bug fixes and code cleanups are estimated from commit messages and files.'),
          el('div', { class: 'btns' }, el('button', { type: 'button', onclick: () => { D.statsBy[key] = v.stats.top; drawStats(); edited(); } }, 'Use top 4'),
            el('button', { type: 'button', onclick: () => { delete D.statsBy[key]; drawStats(); edited(); } }, 'Restore default'))),
        el('label', {}, 'Extra lines (optional)', facts),
        el('p', { class: 'note' }, `Up to ${v.limits.facts} lines of your own, printed under the statistics.`),
        el('div', { class: 'btns' }, el('button', { type: 'button', onclick: () => { D.facts[key] = v.facts; facts.value = v.facts.join('\n'); edited(); } }, 'Fill from git history')),
        thanksSigner(v, draft, edited), colors.node, thanksExtras(draft, edited)),
      big.node),
  ];
}
async function exportReport(kind, format, dev, period, sc = scope()) {
  try {
    const len = daysBetween(sc.from, sc.to) + 1;
    const meta = { period: `${fdate(sc.from)} – ${fdate(sc.to)}`, prevPeriod: `${fdate(addDays(sc.from, -len))} – ${fdate(addDays(sc.from, -1))}`, filters: filterText() };
    const f = await call('ta.report', { kind, scope: sc, format, dev, period, meta });
    if (f) toast(`Saved ${f.split('/').pop()}`);
  } catch (e) { if (e.message === 'LOCKED') { go('s-security'); errToast('Unlock first.'); } else errToast(e.message); }
}

// ---------- start
(async function init() {
  buildNav();
  buildTopbar();
  try {
    const state = await call('syncState');
    if (state.running) {
      $('syncBtn').disabled = true;
      if (state.progress) showSyncProgress(state.progress);
      try {
        const done = await call('sync', { join: true });
        if (done.warnings.length) errToast(done.warnings.join('\n'));
      } finally {
        $('syncBtn').disabled = false;
        $('progress').hidden = true;
      }
    }
    status = await call('ta.status');
    const d = await call('ta.view', { page: 'dictionary', scope: scope() });
    dict = Object.fromEntries(d.metrics.map((m) => [m.key, m]));
    setStatus();
    buildFilters();
  } catch (e) {
    $('page').replaceChildren(errorState(e));
    return;
  }
  window.addEventListener('hashchange', () => render());
  await render();
  // Badge with open Action Center items.
  call('ta.view', { page: 'actions', scope: scope() }).then((r) => { const k = r.list.filter((i) => ['new', 'acknowledged', 'follow-up'].includes(i.status)).length; const b = $('actionsBadge'); if (b) { b.hidden = !k; b.textContent = k; } }).catch(() => {});
})();
