// Thank-you pages: one A4 portrait page per developer, drawn from a calendar year of their git history.
// Used for both the in-app preview and the PDF. Only positive facts are suggested, and the lead can edit all of them.
const TEMPLATES = [
  ['laurel', 'Ivory', 'Official'], ['column', 'Ledger', 'Official'], ['arch', 'Pine', 'Official'], ['ribbon', 'Vellum', 'Official'],
  ['pop', 'Cobalt', 'Casual'], ['loop', 'Blush', 'Casual'], ['check', 'Lilac', 'Casual'], ['post', 'Honey', 'Casual'],
  ['layers', 'Layers', 'Application'], ['window', 'Canvas', 'Application'], ['syntax', 'Syntax', 'Application'], ['blueprint', 'Grid', 'Application'],
  ['commit-map', 'Commit Map', 'Application'],
  ['midnight', 'Midnight', 'End of Year'], ['calendar', 'Calendar', 'End of Year'], ['split', 'Duotone', 'End of Year'], ['confetti', 'Solstice', 'End of Year'],
];
const MESSAGE = 'Thank you for the care you put into your work this year. You make the hard parts easier for everyone around you, and we are lucky to build with you.';
const LIMITS = { message: 320, facts: 3, fact: 70, name: 60, opening: 40 };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const { recognition } = require('./recognition');
const { TONES, CATEGORY_TONE, OPENINGS } = require('./wording');
const { STATS, statistics } = require('./statistics');
const yearScope = (year) => ({ from: `${year}-01-01`, to: `${year}-12-31` });
const num = (x) => x.toLocaleString('en-US');

// Only the live, annual git evaluation is used. Never load private review text or ratings.
function collect(engine, year, dev) {
  const scope = yearScope(year);
  const { profile: p, dims } = engine.review(scope, dev);
  const positives = new Set(dims.filter((dim) => dim.positives.length).map((dim) => dim.key));
  const months = Array(12).fill(0);
  for (const [day, k] of Object.entries(p.calendar)) months[+day.slice(5, 7) - 1] += k;
  const commits = engine.ctxFor(scope).cur;
  const stats = statistics(commits, dev);
  const { facts, messages, variant } = recognition(commits, p, positives, year, dev, stats.values);
  return { dev, year, months, calendar: p.calendar, commits: p.totals.commits, facts, messages, variant, stats };
}

const clean = (s, max) => String(s == null ? '' : s).trim().slice(0, max);
// Keeps the first line breaks and joins the rest, so the message always fits its space.
const paragraphs = (s) => { const l = s.split(/\s*\n\s*/); return [...l.slice(0, 2), l.slice(2).join(' ')].filter(Boolean).join('\n'); };
// data: collect(); given: the lead's own text and choices. Without a choice, the page shows the developer's top statistics and no extra lines.
function page(template, data, given = {}, { demo = false } = {}) {
  if (!Object.hasOwn(DRAW, template)) throw new Error('Unknown thank-you template.');
  const category = TEMPLATES.find(([id]) => id === template)[2];
  const message = given.personal?.[category] ?? given.message ?? data.messages[category][0].tones[given.tone]?.[data.variant] ?? data.messages[category][0].text;
  const lines = Array.isArray(given.facts) ? given.facts : [];
  const chosen = Array.isArray(given.stats) ? given.stats : data.stats.top;
  const stats = STATS.filter(([key]) => chosen.includes(key) && data.stats.values[key] > 0);
  const d = { ...data, message: paragraphs(clean(message, LIMITS.message)), from: clean(given.from, LIMITS.name), role: clean(given.role, LIMITS.name),
    facts: lines.map((x) => clean(x, LIMITS.fact)).filter(Boolean).slice(0, LIMITS.facts), date: clean(given.date, LIMITS.name) };
  const [art, ownHeading] = DRAW[template](d);
  const heading = clean(given.opening, LIMITS.opening) ? esc(clean(given.opening, LIMITS.opening)) : ownHeading;
  const compact = d.message.length > 190 || d.facts.join('').length > 120 || d.from.length + d.role.length > 50 || d.dev.length > 26 || stats.length > 4 || (stats.length && d.facts.length);
  const size = Math.min(17, Math.max(6, 222 / Math.max(1, d.dev.length)));
  return `<section class="ty ${template}${compact ? ' compact' : ''}">
    <svg class="art" viewBox="0 0 210 297" aria-hidden="true">${art}</svg>
    <div class="copy">
      <div class="kicker" dir="auto">${heading}</div>
      <h1 dir="auto" style="font-size:${size}mm">${esc(d.dev)}</h1>
      <p dir="auto">${esc(d.message)}</p>
      ${stats.length ? `<dl style="--cols:${stats.length > 4 ? Math.ceil(stats.length / 2) : stats.length}">${stats.map(([key, many, one]) => `<div><dt>${data.stats.values[key] === 1 ? one : many}</dt><dd>${num(data.stats.values[key])}</dd></div>`).join('')}</dl>` : ''}
      ${d.facts.length ? `<ul>${d.facts.map((f) => `<li dir="auto">${esc(f)}</li>`).join('')}</ul>` : ''}
      ${d.from || d.role ? `<div class="sign" dir="auto"><b>${esc(d.from)}</b>${esc(d.role)}</div>` : ''}
    </div>
    <footer>${demo ? 'Sample data · ' : ''}${esc(template === 'laurel' && d.date ? d.date : d.year)}</footer>
  </section>`;
}

// Use the page coordinates in millimetres. The accents stay clear of the variable text area.
const rule = (path, width = .35) => `<path d="${path}" fill="none" stroke="currentColor" stroke-width="${width}"/>`;
const circle = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const title = (text, size, x = 23, y = 50) => `<text x="${x}" y="${y}" font-size="${size}" letter-spacing="-.055em">${esc(text)}</text>`;
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join('');
// Monday first. UTC keeps the printed day aligned with the ISO keys in the profile.
function commitMap({ year, calendar, commits }) {
  const start = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
  const offset = (new Date(start).getUTCDay() + 6) % 7;
  const step = 154 / Math.ceil((days + offset) / 7);
  const colors = ['#e1e9e6', '#9ddcc2', '#53b691', '#197e66', '#074b42'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const cell = (x, y, level) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="2.4" height="2.4" rx=".5" fill="${colors[level]}"/>`;
  const label = (x, y, text) => `<text x="${x.toFixed(2)}" y="${y}" font-size="2.9">${text}</text>`;
  const map = repeat(days, (i) => {
    const date = new Date(start + i * 86400000);
    const count = calendar[date.toISOString().slice(0, 10)] || 0;
    const x = 33 + Math.floor((i + offset) / 7) * step;
    const y = 36 + ((i + offset) % 7) * 3;
    const month = date.getUTCDate() === 1 ? label(x, 33, months[date.getUTCMonth()]) : '';
    return month + cell(x, y, count >= 8 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : count);
  });
  const legend = ['0', '1', '2–3', '4–7', '8+'].map((range, i) => cell(128 + i * 12, 62, i) + label(132 + i * 12, 64.3, range)).join('');
  return title(`${num(commits)} ${commits === 1 ? 'commit' : 'commits'} in ${year}`, 6, 23, 23)
    + label(23, 38.3, 'Mon') + label(23, 47.3, 'Thu') + label(23, 56.3, 'Sun')
    + map + label(23, 64.3, 'Daily commits') + legend;
}

const DRAW = {
  laurel: () => [rule('M23 23H187M23 264H187') + title('Thank you', 22, 105, 60), 'With our appreciation'],
  column: () => [rule('M24 24V273', .5) + rule('M24 24V52', 2.4), 'In recognition of'],
  arch: () => [rule('M105 19V51M105 246V278') + circle(105, 51, 1.5), 'With gratitude'],
  ribbon: () => [title('With thanks', 21) + rule('M23 63H187'), 'Presented to'],
  pop: () => [title('Bravo.', 34), 'A note for'],
  loop: () => [title('Thank you', 26) + rule('M24 58Q83 53 144 58', .7), 'For our teammate'],
  check: () => [circle(105, 39, 4), 'So glad we work together'],
  post: () => [title('A little note', 20) + circle(181, 42, 6), 'With thanks to'],
  layers: () => [repeat(3, (i) => rule(`M85 ${29 + i * 7}l20 10 20-10`, 1.5)), 'Built together'],
  window: () => [rule('M23 38H187') + repeat(3, (i) => circle(25 + i * 6, 29, 1.3)), 'Engineering  /  Appreciation'],
  syntax: () => [title('</>', 15, 23, 40), 'Thank you'],
  blueprint: () => [repeat(9, (i) => rule(`M${146 + i * 5} 22v40M146 ${22 + i * 5}h40`, .2)) + circle(166, 42, 3), 'For your contribution'],
  'commit-map': (d) => [commitMap(d), 'With thanks to'],
  midnight: (d) => [title(d.year, 27, 105, 49), 'A year to remember'],
  calendar: (d) => [d.months.map((count, i) => `<rect x="${23 + i * 14}" y="28" width="10" height="10" rx="5" opacity="${.12 + .88 * count / Math.max(1, ...d.months)}"/>`).join(''), 'Looking back'],
  split: (d) => [title(d.year, 44, 21, 56) + rule('M23 68H187'), 'A year of contributions'],
  confetti: () => [rule('M23 49H187M82 49a23 23 0 0 1 46 0', .65), 'As the year closes'],
};

const CSS = `
:host .ty{zoom:var(--scale,1)}
.ty,.ty *{box-sizing:border-box;margin:0;padding:0}
.ty{--serif:'Iowan Old Style',Georgia,serif;--sans:'Helvetica Neue',Arial,sans-serif;--mono:Menlo,monospace;
  --display:var(--sans);--ink:#202322;--paper:#fff;--accent:#585d59;
  position:relative;width:210mm;height:297mm;overflow:hidden;background:var(--paper);color:var(--ink);
  font:400 5.6mm/1.5 var(--sans);text-align:left;overflow-wrap:anywhere;-webkit-print-color-adjust:exact}
.ty .art{position:absolute;inset:0;width:100%;height:100%;color:var(--accent);fill:currentColor;font-family:var(--display)}
.ty .copy{position:absolute;inset:var(--top,58mm) 23mm 34mm;display:flex;flex-direction:column;justify-content:center}
.ty .kicker,.ty footer{font:500 3.3mm/1.5 var(--sans);letter-spacing:.16em;text-transform:uppercase;color:var(--accent)}
.ty h1{font:400 17mm/1.1 var(--display);letter-spacing:-.05em;text-wrap:balance;margin:5mm 0 10mm}
.ty p{white-space:pre-line;text-wrap:pretty;max-width:158mm}
.ty ul{list-style:none;margin-top:10mm;font-size:3.8mm;line-height:1.65;color:var(--accent)}
.ty ul:before{content:"";display:block;width:9mm;border-top:.35mm solid;margin-bottom:4mm}
.ty dl{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));gap:5mm 4mm;margin-top:13mm;padding-top:8mm;border-top:.25mm solid var(--accent)}
.ty dl div{display:flex;flex-direction:column-reverse;justify-content:flex-end}
.ty dd{font:400 14mm/1 var(--display);letter-spacing:-.04em;font-variant-numeric:lining-nums}
.ty dt{margin-top:2.5mm;font-size:3.6mm;line-height:1.3;color:var(--accent)}
.ty.compact dl{margin-top:7mm;padding-top:5mm}.ty.compact dd{font-size:9mm}.ty.compact dt{font-size:3.1mm}
.ty dl+ul:before{display:none}
.ty .sign{margin-top:16mm;font-size:3.9mm;line-height:1.5}.ty .sign b{display:block;font:400 6.4mm/1.3 var(--display);letter-spacing:-.02em}
.ty footer{position:absolute;bottom:19mm;left:23mm;right:23mm;font-size:2.8mm}
.ty.compact{font-size:4mm;line-height:1.42}.ty.compact ul{margin-top:6mm;font-size:3.4mm;line-height:1.45}
.ty.compact h1{margin:4mm 0 6mm}.ty.compact .sign{margin-top:8mm;font-size:3.5mm}.ty.compact .sign b{font-size:4.8mm}
.ty:is(.laurel,.arch,.check,.layers,.midnight,.confetti){text-align:center}
.ty:is(.laurel,.arch,.check,.layers,.midnight,.confetti) p{margin-inline:auto}
.ty:is(.laurel,.arch,.check,.layers,.midnight,.confetti) ul:before{margin-inline:auto}
.ty:is(.laurel,.arch,.midnight) text{text-anchor:middle}
.ty:is(.laurel,.arch,.ribbon,.loop,.post,.midnight,.confetti){--display:var(--serif)}
.ty.laurel{--paper:#faf8f2;--accent:#796339;--top:74mm}.laurel .art text,.loop .art text,.midnight .art text{font-style:italic}
.ty.column{--top:29mm;--accent:#465784}.column .copy,.column footer{left:39mm}
.ty.arch{--paper:#12372f;--ink:#fffaf0;--accent:#dccba5}.arch .copy{bottom:56mm}.arch footer{text-align:right}
.ty.ribbon{--ink:#3a2624;--accent:#844537;--top:71mm}.ribbon h1{font-style:italic}
.ty.pop{--paper:#203fa6;--ink:#fff;--accent:#dae6ff}.pop text{font-weight:500}
.ty.loop{--paper:#f9e9e3;--ink:#512c23;--accent:#9a3e25;--top:70mm}
.ty.check{--paper:#eeeaf9;--ink:#342861;--accent:#65518c}.check h1{font-weight:500}
.ty.post{--paper:#fff6df;--ink:#352b1c;--accent:#8b4e16}.post .art circle{fill:#e0a033}
.ty.layers{--paper:#201e35;--ink:#fff;--accent:#c6befd}
.ty.window{--ink:#202439;--accent:#515b7a;--top:47mm}.window .art circle{fill:#687de0}
.ty.syntax{--paper:#16201e;--ink:#f3f7ed;--accent:#bce3ca}.syntax .art,.syntax .kicker,.blueprint .kicker,.window .kicker{font-family:var(--mono)}
.ty.blueprint{--paper:#eef4fc;--ink:#162d54;--accent:#2a569e;--top:70mm}
.ty.commit-map{--paper:#fbfdfc;--ink:#102d28;--accent:#155d51;--top:71mm}
.ty.midnight{--paper:#161e30;--ink:#fcfaf5;--accent:#d8c7a9}
.ty.calendar{--paper:#f1f5ed;--accent:#135345;--ink:#112d26;--top:48mm}
.ty.split{--paper:#f9f2f1;--accent:#83243e;--ink:#371624;--top:76mm}
.ty.confetti{--paper:#fffaf1;--ink:#342854;--accent:#90572b}
`;
const documentHtml = (pages) => `<!doctype html><html><head><meta charset="utf-8"><title>Thank you</title><style>@page{size:A4;margin:0}body{margin:0}.ty{break-after:page}.ty:last-child{break-after:auto}${CSS}</style></head><body>${pages.join('')}</body></html>`;

module.exports = { TEMPLATES, STATS, TONES, CATEGORY_TONE, OPENINGS, MESSAGE, LIMITS, CSS, yearScope, collect, page, documentHtml };
