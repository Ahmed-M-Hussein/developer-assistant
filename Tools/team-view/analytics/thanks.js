// Thank-you pages: one A4 portrait page per developer, drawn from a calendar year of their git history.
// Used for both the in-app preview and the PDF. Only positive facts are suggested, and the lead can edit all of them.
const TEMPLATES = [
  ['laurel', 'Ivory', 'Official'], ['column', 'Ledger', 'Official'], ['arch', 'Pine', 'Official'], ['ribbon', 'Vellum', 'Official'], ['charter', 'Charter', 'Official'], ['monogram', 'Monogram', 'Official'],
  ['medal', 'Medal', 'Awards'], ['trophy', 'Trophy', 'Awards'], ['rosette', 'Rosette', 'Awards'], ['plaque', 'Plaque', 'Awards'], ['crest', 'Crest', 'Awards'], ['wax', 'Wax Seal', 'Awards'],
  ['pop', 'Cobalt', 'Casual'], ['loop', 'Blush', 'Casual'], ['check', 'Lilac', 'Casual'], ['post', 'Honey', 'Casual'], ['bubble', 'Shoutout', 'Casual'], ['sticky', 'Sticky Note', 'Casual'],
  ['party', 'Confetti', 'Celebration'], ['balloons', 'Balloons', 'Celebration'], ['bunting', 'Bunting', 'Celebration'], ['spotlight', 'Spotlight', 'Celebration'], ['cake', 'Cake', 'Celebration'], ['gift', 'Gift', 'Celebration'],
  ['layers', 'Layers', 'Application'], ['window', 'Canvas', 'Application'], ['syntax', 'Syntax', 'Application'], ['blueprint', 'Grid', 'Application'],
  ['commit-map', 'Commit Map', 'Application'], ['branches', 'Branches', 'Application'],
  ['fern', 'Fern', 'Nature'], ['summit', 'Summit', 'Nature'], ['tide', 'Tide', 'Nature'], ['blossom', 'Blossom', 'Nature'], ['forest', 'Forest', 'Nature'], ['dunes', 'Dunes', 'Nature'],
  ['quiet', 'Quiet', 'Minimal'], ['type', 'Type', 'Minimal'], ['dot', 'Dot', 'Minimal'], ['margin', 'Margin', 'Minimal'], ['corners', 'Corners', 'Minimal'], ['stripes', 'Stripes', 'Minimal'],
  ['midnight', 'Midnight', 'End of Year'], ['calendar', 'Calendar', 'End of Year'], ['split', 'Duotone', 'End of Year'], ['confetti', 'Solstice', 'End of Year'], ['finale', 'Finale', 'End of Year'], ['motion', 'Motion', 'End of Year'],
];
const MESSAGE = 'Thank you for the care you put into your work this year. You make the hard parts easier for everyone around you, and we are lucky to build with you.';
const LIMITS = { facts: 3, fact: 70, name: 60, opening: 40 };

// The app redraws every uploaded logo as a PNG, so nothing else is accepted into the page.
const LOGO = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const { recognition } = require('./recognition');
const { TONES, CATEGORY_TONE, OPENINGS, TITLES, readyMade } = require('./wording');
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
  return { dev, year, months, calendar: p.calendar, commits: p.totals.commits, facts, messages, variant, stats, matched: readyMade(year).find(([key]) => key === stats.match)[2] };
}

const clean = (s, max = Infinity) => String(s == null ? '' : s).trim().slice(0, max);
const within = (x, min, max) => (Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : 1);
// The largest size, up to the design's own, at which a title of any length fits its space. Letters are about half as wide as they are tall.
function fitTitle(text, size, [, , width, height]) {
  const wide = (s) => [...s].reduce((sum, c) => sum + (c >= '\u1100' && !/[\u2000-\u206f]/.test(c) ? 1.1 : /[A-Z]/.test(c) ? .7 : .54), 0);
  const words = text.split(/\s+/).map(wide);
  const fits = () => {
    let lines = 1, used = 0;
    for (const word of words) {
      if (word * size > width) return false;
      if (used && (used + .3 + word) * size > width) { lines++; used = word; } else used += (used ? .3 : 0) + word;
    }
    return lines * size * 1.08 <= height;
  };
  while (size > 1.5 && !fits()) size *= .96;
  return +size.toFixed(2);
}
// data: collect(); given: the lead's own text and choices. Without a choice, the page shows the developer's top statistics and no extra lines.
// matched: use the ready-made message that suits the developer's statistics instead of one about their work.
// textSize: the lead's message size. fit: how far the app had to reduce a long message, measured before printing.
function page(template, data, given = {}, { demo = false } = {}) {
  if (!Object.hasOwn(DRAW, template)) throw new Error('Unknown thank-you template.');
  const category = TEMPLATES.find(([id]) => id === template)[2];
  const message = given.personal?.[category] ?? given.message ?? (given.matched ? data.matched : undefined) ?? data.messages[category][0].tones[given.tone]?.[data.variant] ?? data.messages[category][0].text;
  const lines = Array.isArray(given.facts) ? given.facts : [];
  const chosen = Array.isArray(given.stats) ? given.stats : data.stats.top;
  const stats = STATS.filter(([key]) => chosen.includes(key) && data.stats.values[key] > 0);
  const d = { ...data, message: clean(message), from: clean(given.from, LIMITS.name), role: clean(given.role, LIMITS.name),
    facts: lines.map((x) => clean(x, LIMITS.fact)).filter(Boolean).slice(0, LIMITS.facts), date: clean(given.date, LIMITS.name) };
  const [drawn, ownHeading, ownTitle, titleSize, space] = DRAW[template](d);
  const colors = Object.fromEntries(Object.entries(given.colors?.[template] || {}).filter(([key, hex]) => Object.hasOwn(PALETTES[template], key) && COLOR.test(hex)));
  const art = colors.art ? recolor(drawn, PALETTES[template].art, colors.art) : drawn;
  const title = clean(given.title) || String(ownTitle);
  const heading = clean(given.opening, LIMITS.opening) ? esc(clean(given.opening, LIMITS.opening)) : ownHeading;
  const map = given.map === true && template !== 'commit-map'; // that design already draws it
  const chart = given.chart === true;
  const logo = typeof given.logo === 'string' && LOGO.test(given.logo) ? given.logo : '';
  const crowded = d.facts.join('').length > 120 || d.from.length + d.role.length > 50 || d.dev.length > 26 || stats.length > 4 || (stats.length && d.facts.length);
  const full = d.message.length > 190 || crowded;
  const compact = full || map || chart;
  const textSize = +(within(given.textSize, .5, 2) * within(given.fit, .02, 1)).toFixed(4);
  const size = Math.min(17, Math.max(6, 222 / Math.max(1, d.dev.length)));
  return `<section class="ty ${template}${compact ? ' compact' : ''}${full && map && chart ? ' dense' : ''}${full && !crowded && !map && !chart ? ' letter' : ''}${given.art === false ? ' plain' : ''}" style="${['paper', 'title', 'ink', 'accent'].filter((key) => colors[key]).map((key) => `--${key}:${colors[key]}`).join(';')}">
    <svg class="art" viewBox="0 0 210 297" aria-hidden="true">${art}</svg>
    <div class="title" dir="auto" style="${['left', 'top', 'width', 'height'].map((side, i) => `${side}:${space[i]}mm`).join(';')};font-size:${fitTitle(title, titleSize, space)}mm"><span>${esc(title)}</span></div>
    <div class="copy">
      <div class="kicker" dir="auto">${heading}</div>
      <h1 dir="auto" style="font-size:${size}mm">${esc(d.dev)}</h1>
      <p dir="auto" style="font-size:${textSize}em">${esc(d.message)}</p>
      ${stats.length ? `<dl style="--cols:${stats.length > 4 ? Math.ceil(stats.length / 2) : stats.length}">${stats.map(([key, many, one]) => `<div><dt>${data.stats.values[key] === 1 ? one : many}</dt><dd>${num(data.stats.values[key])}</dd></div>`).join('')}</dl>` : ''}
      ${map ? dailyMap(d) : ''}${chart ? monthlyChart(d) : ''}
      ${d.facts.length ? `<ul>${d.facts.map((f) => `<li dir="auto">${esc(f)}</li>`).join('')}</ul>` : ''}
      ${d.from || d.role ? `<div class="sign" dir="auto"><b>${esc(d.from)}</b>${esc(d.role)}</div>` : ''}
    </div>
    ${logo ? `<img class="logo" src="${logo}" alt="">` : ''}
    <footer>${demo ? 'Sample data · ' : ''}${esc(template === 'laurel' && d.date ? d.date : d.year)}</footer>
  </section>`;
}

// Use the page coordinates in millimetres. The accents stay clear of the variable text area.
const rule = (path, width = .35) => `<path d="${path}" fill="none" stroke="currentColor" stroke-width="${width}"/>`;
const circle = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join('');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (x, y, text) => `<text x="${x.toFixed(2)}" y="${y}" font-size="2.9">${text}</text>`;
const cell = (x, y, paint) => `<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="2.4" height="2.4" rx=".5" ${paint}/>`;
// One square per day. Monday first. UTC keeps the printed day aligned with the ISO keys in the profile.
function dayGrid({ year, calendar }, left, top, width, paints) {
  const start = Date.UTC(year, 0, 1);
  const days = (Date.UTC(year + 1, 0, 1) - start) / 86400000;
  const offset = (new Date(start).getUTCDay() + 6) % 7;
  const step = width / Math.ceil((days + offset) / 7);
  return repeat(days, (i) => {
    const date = new Date(start + i * 86400000);
    const count = calendar[date.toISOString().slice(0, 10)] || 0;
    const x = left + Math.floor((i + offset) / 7) * step;
    const y = top + ((i + offset) % 7) * 3;
    const month = date.getUTCDate() === 1 ? label(x, top - 3, MONTHS[date.getUTCMonth()]) : '';
    return month + cell(x, y, paints[count >= 8 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : count]);
  });
}
const legend = (x, y, paints) => ['0', '1', '2–3', '4–7', '8+'].map((range, i) => cell(x + i * 12, y, paints[i]) + label(x + 4 + i * 12, y + 2.3, range)).join('');
function commitMap(d) {
  const paints = ['#e1e9e6', '#9ddcc2', '#53b691', '#197e66', '#074b42'].map((color) => `fill="${color}"`);
  return label(23, 38.3, 'Mon') + label(23, 47.3, 'Thu') + label(23, 56.3, 'Sun')
    + dayGrid(d, 33, 36, 154, paints) + label(23, 64.3, 'Daily commits') + legend(128, 62, paints);
}
// The same map and a monthly chart for any design, in its own accent color.
const PAINTS = [.12, .35, .55, .78, 1].map((opacity) => `opacity="${opacity}"`);
const dailyMap = (d) => `<svg class="plot" viewBox="0 0 164 33" aria-hidden="true">${label(0, 3, 'Daily commits')}${legend(105, .7, PAINTS)}${dayGrid(d, 0, 11.4, 164, PAINTS)}</svg>`;
function monthlyChart({ months }) {
  const max = Math.max(1, ...months), slot = 164 / 12;
  const bars = months.map((count, i) => {
    const height = 15 * count / max, x = i * slot;
    return `<rect class="bar" x="${(x + 1.5).toFixed(2)}" y="${(25 - height).toFixed(2)}" width="${(slot - 3).toFixed(2)}" height="${height.toFixed(2)}" rx=".5"/>`
      + `<g text-anchor="middle">${count ? label(x + slot / 2, (23.8 - height).toFixed(2), num(count)) : ''}${label(x + slot / 2, 29, MONTHS[i])}</g>`;
  }).join('');
  return `<svg class="plot" viewBox="0 0 164 30" aria-hidden="true">${label(0, 3, 'Monthly commits')}${rule('M0 25H164', .2)}${bars}</svg>`;
}

// Art helpers. Shapes use the accent color unless they name their own.
const shape = (path, paint = '') => `<path d="${path}" ${paint}/>`;
const disc = (x, y, r, paint = '') => `<circle cx="${x}" cy="${y}" r="${r}" ${paint}/>`;
const box = (x, y, w, h, paint = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint}/>`;
const line = (path, color, width) => shape(path, `fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"`);
const at = (x, y, angle, art) => `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${angle.toFixed(1)})">${art}</g>`;
const chance = (i) => { const x = Math.sin(i * 12.9898) * 43758.5453; return x - Math.floor(x); }; // the same scatter on every drawing
const pick = (list, i) => list[i % list.length];
const leaf = (length, width, paint = '') => shape(`M0 0Q${length / 2} ${-width} ${length} 0Q${length / 2} ${width} 0 0Z`, paint);
// A stem with leaves on both sides, growing to the right from the origin.
const sprig = (n, length, paint = '') => rule(`M0 0H${length}`, .4) + repeat(n, (i) => {
  const x = length * (i + .6) / n, size = 11 * (1 - .55 * i / n);
  return at(x, 0, -48, leaf(size, size / 3, paint)) + at(x, 0, 48, leaf(size, size / 3, paint));
}) + at(length, 0, 0, leaf(5, 1.8, paint));
const heart = (x, y, s, paint = '') => at(x, y, 0, shape(`M0 ${s * .9}C${-s * 1.7} ${-s * .1} ${-s * .8} ${-s * 1.2} 0 ${-s * .4}C${s * .8} ${-s * 1.2} ${s * 1.7} ${-s * .1} 0 ${s * .9}Z`, paint));
const pine = (x, base, h, color) => [0, 1, 2].map((i) => shape(`M${x} ${(base - h + i * h * .24).toFixed(2)}l${(h * (.17 + i * .06)).toFixed(2)} ${(h * .4).toFixed(2)}h${(-h * (.34 + i * .12)).toFixed(2)}z`, `fill="${color}"`)).join('') + box(x - .6, base - h * .15, 1.2, h * .15, `fill="${color}"`);
const laurels = (x, y, r) => [-1, 1].map((side) => repeat(8, (i) => {
  const angle = 80 - i * 17, a = angle * Math.PI / 180;
  return at(x + side * r * Math.cos(a), y + r * Math.sin(a), side > 0 ? angle - 65 : 245 - angle, leaf(r * .48, r * .15));
})).join('');
const sealPath = (x, y, r, inner = .4, points = 5) => `M${repeat(points * 2, (i) => {
  const a = Math.PI * i / points - Math.PI / 2, k = i % 2 ? r * inner : r;
  return `${i ? 'L' : ''}${(x + k * Math.cos(a)).toFixed(2)} ${(y + k * Math.sin(a)).toFixed(2)}`;
})}Z`;
const flower = (x, y, r, petals, center) => repeat(5, (i) => at(x, y, i * 72 - 90, `<ellipse cx="${r * .58}" cy="0" rx="${r * .48}" ry="${r * .34}" fill="${petals}"/>`)) + disc(x, y, r * .2, `fill="${center}"`);
const burst = (x, y, r, color, n = 16) => repeat(n, (i) => {
  const a = 2 * Math.PI * i / n, reach = i % 2 ? r * .72 : r, p = (k) => `${(x + k * Math.cos(a)).toFixed(2)} ${(y + k * Math.sin(a)).toFixed(2)}`;
  return line(`M${p(r * .28)}L${p(reach)}`, color, .55) + disc(...p(reach + 1.6).split(' '), .6, `fill="${color}"`);
});
const PARTY = ['#ef5b5b', '#f6b532', '#2fa37c', '#3f7de0', '#a463d6'];

// Each design: [art, line above the name, title, title size, title space as x, y, width, height]. The title sits at the bottom of its space.
// Drawings a lead can hide. Frames, backgrounds, bands that hold the title and charts of the person's own data stay.
const top = (art) => `<g class="top">${art}</g>`;
const DRAW = {
  laurel: () => [line('M9 9H201V288H9Z', 'currentColor', .7) + line('M12 12H198V285H12Z', 'currentColor', .25) + top(laurels(105, 29, 9) + disc(105, 29, 1.6)),
    'With our appreciation', 'Thank you', 21, [23, 42, 164, 26]],
  column: (d) => [box(0, 0, 26, 297) + at(17.5, 273, -90, `<text font-size="13" letter-spacing=".04em" fill="#fff" opacity=".9">${d.year}</text>`) + top(box(39, 24, 14, 1.6)),
    'Presented to', 'In recognition', 20, [39, 30, 148, 34]],
  arch: () => [line('M14 285V107A91 91 0 0 1 196 107V285Z', 'currentColor', .6) + line('M17 282V107A88 88 0 0 1 193 107V282Z', 'currentColor', .2) + top(at(105, 48, -90, sprig(4, 17))),
    'Presented to', 'With gratitude', 15, [45, 50, 120, 20]],
  ribbon: () => [top(shape('M161 0H181V58L171 49L161 58Z') + shape('M164 0H165V51L164 52ZM177 0H178V52L177 51Z', 'fill="#fff" opacity=".45"') + heart(171, 30, 5, 'fill="#fff"')) + rule('M23 68H187'),
    'Presented to', 'With thanks', 23, [23, 28, 130, 34]],
  charter: () => [box(0, 0, 210, 70) + box(0, 71.5, 210, .8, 'fill="#c39b4b"') + line('M7 7H203V63H7Z', '#c39b4b', .3)
    + top(disc(105, 72, 9.5, 'fill="#c39b4b"') + disc(105, 72, 7.6, 'fill="none" stroke="#fff" stroke-width=".3"') + heart(105, 72, 3.8, 'fill="#fff"')),
    'Presented to', 'Certificate of Appreciation', 19, [30, 14, 150, 42]],

  monogram: (d) => [top(circle(105, 31, 18) + disc(105, 31, 17.3, 'fill="var(--paper)"') + line('M105 15.5A15.5 15.5 0 1 1 104.9 15.5', 'currentColor', .25) + `<text x="105" y="36.5" font-size="15" text-anchor="middle">${esc(d.dev.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join(''))}</text>` + rule('M23 31H80M130 31H187', .25)),
    'Presented to', 'With appreciation', 18, [23, 53, 164, 21]],
  medal: () => [top(shape('M89 0H103L110 24H98Z', 'fill="#35518e"') + shape('M121 0H107L100 24H112Z', 'fill="#c5443f"') + shape(sealPath(105, 34, 14, .86, 18), 'fill="#d9a531"') + disc(105, 34, 10.2, 'fill="#f3cf6b"') + heart(105, 34, 5.4, 'fill="#a87613"')),
    'Awarded to', 'Outstanding work', 17, [23, 50, 164, 22]],
  trophy: () => [top(shape('M91 14H119V25C119 36 113 41 107.5 42V47H114V51H96V47H102.5V42C97 41 91 36 91 25Z') + line('M91 18H84C84 28 87 32 93 33M119 18H126C126 28 123 32 117 33', 'currentColor', 1.6)
    + line('M96 18V25C96 30 98 33 101 35', '#fbe7b4', 1.2) + repeat(9, (i) => { const a = (200 + i * 17.5) * Math.PI / 180, p = (k) => `${(105 + k * Math.cos(a)).toFixed(2)} ${(32 + k * Math.sin(a)).toFixed(2)}`; return line(`M${p(24)}L${p(28)}`, 'currentColor', .5); })),
    'This one goes to', 'Well deserved', 17, [23, 54, 164, 21]],
  rosette: () => [top(shape('M157 44L148 78L159 73L166 82L171 48ZM181 44L190 78L179 73L172 82L167 48Z', 'fill="#a5392f"') + shape(sealPath(169, 36, 23, .88, 20), 'fill="#c94d40"') + disc(169, 36, 16, 'fill="#fff6e6"') + disc(169, 36, 13.8, 'fill="none" stroke="#c94d40" stroke-width=".5"') + heart(169, 36, 7, 'fill="#c94d40"')),
    'With pride, to', 'First class', 25, [23, 24, 116, 44]],

  plaque: () => [top(box(30, 16, 150, 54, 'rx="2" fill="#d8b25c"') + line('M34 20H176V66H34Z', '#8d6a22', .35) + [[37.5, 23.5], [172.5, 23.5], [37.5, 62.5], [172.5, 62.5]].map(([x, y]) => disc(x, y, 1.5, 'fill="#8d6a22"')).join('') + line('M9 9H201V288H9Z', '#7a5236', .5)),
    'Presented to', 'In honor of great work', 17, [46, 22, 118, 42]],
  crest: () => [top(laurels(105, 28, 25) + shape('M90 13Q98 13 105 9Q112 13 120 13V28C120 38 112 44 105 47C98 44 90 38 90 28Z') + line('M94 31L105 23L116 31M94 37L105 29L116 37', 'var(--paper)', 1.8)),
    'Conferred on', 'Mark of excellence', 17, [23, 57, 164, 20]],
  wax: () => [top(shape('M0 0H210L105 52Z', 'fill="#ecdcc2"') + line('M0 0L105 52L210 0', '#cdb48c', .4) + shape(sealPath(105, 46, 14, .93, 13), 'fill="#a8322d"') + disc(105, 46, 9.5, 'fill="#c14a41"') + heart(105, 46, 5, 'fill="#f6d9cf"')),
    'Sealed for', 'With sincere thanks', 17, [23, 62, 164, 20]],

  pop: () => [top(disc(178, 22, 50, 'fill="#3c60d8"') + disc(186, 76, 8, 'fill="#ffcf5c"') + disc(170, 83, 3.5, 'fill="#ff8f7a"')), 'A note for', 'Bravo.', 42, [23, 18, 164, 50]],
  loop: () => [top(line('M23 68C62 60 108 63 140 65S186 48 172 34S146 44 158 56S192 66 216 46', 'currentColor', .9)), 'For our teammate', 'Thank you', 27, [23, 26, 122, 36]],
  check: () => [top(disc(96, 30, 14, 'fill="#8f76c9"') + disc(114, 30, 14, 'fill="#f2a7a0" style="mix-blend-mode:multiply"')), 'So glad we work together', 'Better together', 18, [23, 48, 164, 22]],
  post: () => [top(repeat(16, (i) => shape(`M${i * 14 - 4} 0h7l-4 6h-7z`, `fill="${pick(['#d9862b', '#8b4e16'], i)}"`)) + box(151, 20, 36, 42, 'fill="#fff" stroke="var(--paper)" stroke-width="2.4" stroke-dasharray="0 3.25" stroke-linecap="round"') + box(155, 24, 28, 34, 'fill="#f3b33f"')
    + disc(169, 39, 7, 'fill="#fff6df"') + shape('M155 50Q162 44 169 50T183 50V58H155Z', 'fill="#8b4e16"') + repeat(4, (i) => line(`M126 ${32 + i * 5}q5-3 10 0t10 0t10 0`, '#8b4e16', .4))),
    'With thanks to', 'A little note', 20, [23, 26, 98, 42]],
  bubble: () => [top(shape('M31 16H179a10 10 0 0 1 10 10V56a10 10 0 0 1-10 10H62L44 80L47 66H31a10 10 0 0 1-10-10V26a10 10 0 0 1 10-10Z', 'fill="#ffd84d"')), 'A big shoutout to', 'You rock!', 30, [32, 20, 146, 40]],

  sticky: () => [top(at(107, 44, -2.5, box(-70, -27, 140, 56, 'fill="#d9d0bf"')) + at(105, 42, -2.5, box(-70, -27, 140, 56, 'fill="#ffe27a"') + box(-17, -32, 34, 10, 'fill="#f0a58c" opacity=".85"'))),
    'Note to self: thank', 'Thanks a million', 24, [44, 21, 122, 42]],

  party: () => [top(repeat(90, (i) => { const x = 6 + 198 * chance(i + 1), y = 5 + 38 * chance(i + 101) ** 1.5, color = `fill="${pick(PARTY, i)}"`; return at(x, y, 360 * chance(i + 201), i % 3 ? box(-1.8, -.7, 3.6, 1.4, color) : disc(0, 0, 1.2, color)); })
    + repeat(26, (i) => at(6 + 198 * chance(i + 301), 286 + 8 * chance(i + 401), 360 * chance(i + 501), box(-1.8, -.7, 3.6, 1.4, `fill="${pick(PARTY, i)}"`)))),
    'Let’s hear it for', 'Hooray!', 28, [23, 44, 164, 31]],
  balloons: () => [top([[150, 34, 14, '#ef6f6c'], [177, 25, 16, '#f7b538'], [169, 52, 12, '#3f8fd2']].map(([x, y, r, color]) => line(`M${x} ${y + r * 1.2}Q${x - 5} ${y + r + 14} 166 88`, '#7d93a8', .35)
    + `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 1.2}" fill="${color}"/>` + shape(`M${x - 1.8} ${y + r * 1.2 + 2}L${x} ${y + r * 1.2 - .5}L${x + 1.8} ${y + r * 1.2 + 2}Z`, `fill="${color}"`) + `<ellipse cx="${x - r * .4}" cy="${y - r * .5}" rx="${r * .16}" ry="${r * .3}" fill="#fff" opacity=".55"/>`).join('')),
    'Today is about', 'Time to celebrate', 23, [23, 20, 108, 50]],
  bunting: () => [top(line('M0 8Q52.5 36 105 8Q157.5 36 210 8', 'currentColor', .4) + repeat(13, (i) => { const x = 8 + i * 16.2, t = x % 105 / 105, y = 8 + 56 * t * (1 - t); return shape(`M${x - 6} ${y.toFixed(2)}H${x + 6}L${x} ${(y + 14).toFixed(2)}Z`, `fill="${pick(PARTY, i)}"`); })),
    'Here’s to', 'Cheers to you', 23, [23, 38, 164, 32]],
  spotlight: () => [shape('M40 0H58L176 297H-20Z', 'fill="#fff" opacity=".05"') + shape('M152 0H170L230 297H34Z', 'fill="#fff" opacity=".05"') + shape('M96 0H114L165 297H45Z', 'fill="#ffe9a8" opacity=".08"')
    + top([49, 105, 161].map((x) => box(x - 10, 0, 20, 5, 'rx="1"') + box(x - 7, 5, 14, 6, 'rx="2"')).join('')), 'A round of applause for', 'Take a bow', 27, [23, 30, 164, 38]],

  cake: () => [top([97, 105, 113].map((x, i) => box(x - 1, 14, 2, 9, `fill="${pick(['#3f8fd2', '#2fa37c', '#a463d6'], i)}"`) + `<ellipse cx="${x}" cy="11.5" rx="1.3" ry="2.2" fill="#f6b532"/>`).join('') + box(90, 22, 30, 13, 'rx="2" fill="#f7b9c5"') + box(82, 34, 46, 15, 'rx="2" fill="#ee8fa3"')
    + shape('M90 24a2 2 0 0 1 2-2H118a2 2 0 0 1 2 2v3a2.5 2.5 0 0 1-5 0a2.5 2.5 0 0 1-5 0a2.5 2.5 0 0 1-5 0a2.5 2.5 0 0 1-5 0a2.5 2.5 0 0 1-5 0a2.5 2.5 0 0 1-5 0Z', 'fill="#fff"') + box(76, 49, 58, 1.6, 'rx=".8"')),
    'Save the first piece for', 'A slice of thanks', 20, [23, 54, 164, 23]],
  gift: () => [top(box(0, 0, 210, 72, 'fill="#c8434b"') + repeat(60, (i) => disc((i % 12) * 19 + (Math.floor(i / 12) % 2) * 9.5, 6 + Math.floor(i / 12) * 14, .9, 'fill="#fff" opacity=".28"')) + box(151, 0, 12, 72, 'fill="#ffdf9e"') + box(0, 60, 210, 9, 'fill="#ffdf9e"')
    + [-1, 1].map((s) => at(157, 64, 0, shape(`M0 0C${s * 8} -17 ${s * 30} -17 ${s * 27} -3C${s * 25} 7 ${s * 8} 5 0 0Z`, 'fill="#f6bd5a"') + shape(`M0 0L${s * 16} 20L${s * 9} 19L${s * 6} 24Z`, 'fill="#f6bd5a"'))).join('') + disc(157, 64, 4.4, 'fill="#e09b2d"')),
    'Wrapped up for', 'You are a gift', 24, [23, 10, 104, 44]],

  layers: () => [top([2, 1, 0].map((i) => shape(`M105 ${15 + i * 9}l25 11-25 11-25-11z`, `fill="${['#c6befd', '#8f82e6', '#5a4eb0'][i]}" stroke="var(--paper)" stroke-width=".8"`)).join('')), 'With thanks to', 'Built together', 17, [23, 54, 164, 21]],
  window: () => [box(0, 0, 210, 297, 'fill="#e3e8f8"') + box(10, 10, 190, 277, 'rx="5" fill="var(--paper)"') + shape('M10 26V15a5 5 0 0 1 5-5H195a5 5 0 0 1 5 5V26Z', 'fill="#cbd4f3"') + ['#ee6a5f', '#f5bd4f', '#61c454'].map((color, i) => disc(19 + i * 7, 18, 2, `fill="${color}"`)).join('') + box(48, 14, 114, 8, 'rx="4" fill="#fff"') + label(53, 19.1, 'thank-you'),
    'Engineering  /  Appreciation', 'Great work', 24, [23, 36, 164, 32]],
  syntax: () => [top('<text x="23" y="29" font-size="8" font-family="Menlo,monospace">&lt;/&gt;</text>') + repeat(27, (i) => `<text x="13" y="${20 + i * 10}" font-size="3" text-anchor="end" opacity=".4" font-family="Menlo,monospace">${i + 1}</text>`) + line('M17 0V297', 'currentColor', .12)
    + top([[0, 22, 0], [5, 30, 1], [10, 18, 2], [10, 26, 3], [5, 14, 1], [0, 9, 0]].map(([x, w, c], i) => box(147 + x, 22 + i * 5, w, 2, `rx="1" fill="${['#f0a8c0', '#8fc7f5', '#f3d489', '#bce3ca'][c]}"`)).join('')),
    'Written with care by', 'Thank you', 19, [23, 34, 118, 30]],
  blueprint: () => [repeat(20, (i) => rule(`M${10 + i * 10} 0V297`, .1)) + repeat(29, (i) => rule(`M0 ${8 + i * 10}H210`, .1)) + top(line('M150 28H187V62H150Z M150 28L187 62M187 28L150 62', 'currentColor', .35) + circle(168.5, 45, 1.2) + line('M168.5 45m-13 0a13 13 0 1 0 26 0a13 13 0 1 0-26 0', 'currentColor', .35)
    + rule('M150 22H187M150 20V24M187 20V24M193 28V62M191 28H195M191 62H195', .3)), 'For your contribution', 'Well built', 24, [23, 28, 120, 36]],
  branches: () => [top(line('M126 58H214', 'currentColor', 1.2) + line('M134 58C144 58 144 40 154 40H176C186 40 186 58 196 58', '#ff9d76', 1.2) + line('M156 40C164 40 164 24 172 24H214', '#7ee0b5', 1.2)
    + [[134, 58, 'currentColor'], [165, 58, 'currentColor'], [196, 58, 'currentColor'], [156, 40, '#ff9d76'], [172, 40, '#ff9d76'], [176, 24, '#7ee0b5'], [194, 24, '#7ee0b5']].map(([x, y, color]) => disc(x, y, 2.6, `fill="var(--paper)" stroke="${color}" stroke-width="1.2"`)).join('')),
    'Reviewed and approved:', 'Merged with thanks', 21, [23, 22, 98, 46]],
  'commit-map': (d) => [commitMap(d), 'With thanks to', `${num(d.commits)} ${d.commits === 1 ? 'commit' : 'commits'} in ${d.year}`, 9, [23, 12, 164, 14]],

  fern: () => [top(at(214, -4, 141, sprig(11, 92)) + at(216, 40, 163, sprig(8, 58, 'opacity=".55"')) + at(150, -6, 104, sprig(6, 40, 'opacity=".35"'))), 'For', 'With warm thanks', 22, [23, 24, 100, 46]],
  summit: () => [top(box(0, 0, 210, 76, 'fill="#f6d9c0"') + disc(158, 30, 11, 'fill="#ee8d5b"') + shape('M0 58L34 42L62 56L104 36L146 58L176 44L210 58V76H0Z', 'fill="#b9a7b0"') + shape('M0 68L42 50L80 66L122 44L168 68L210 52V76H0Z', 'fill="#6f7590"') + shape('M0 76L30 64L70 73L110 62L150 74L188 63L210 70V76Z', 'fill="#33415f"')),
    'We got there with', 'What a climb', 18, [23, 7, 120, 22]],
  tide: () => [top(box(0, 0, 210, 56, 'fill="#0f4c63"') + shape('M0 46Q26 36 52 46T105 46T158 46T210 46V62H0Z', 'fill="#1f7187"') + shape('M0 56Q26 46 52 56T105 56T158 56T210 56V76H0Z', 'fill="#58a5b3"') + shape('M0 66Q26 56 52 66T105 66T158 66T210 66V78H0Z', 'fill="var(--paper)"')),
    'Steady through it all', 'Making waves', 23, [23, 8, 164, 32]],
  blossom: () => [top(line('M-4 40C22 34 40 22 58 -4M214 40C188 34 170 22 152 -4', '#8a6a5c', .7) + [[16, 34, 10], [36, 21, 12], [52, 6, 9], [10, 12, 8], [194, 34, 10], [174, 21, 12], [158, 6, 9], [200, 12, 8]].map(([x, y, r], i) => flower(x, y, r, pick(['#ee9db2', '#f7c3cf'], i), '#d3893c')).join('')
    + [[60, 34], [150, 36], [28, 50], [184, 52]].map(([x, y], i) => at(x, y, i * 70, leaf(4, 1.4, 'fill="#ee9db2"'))).join('')), 'With kindness, to', 'Thank you', 22, [40, 36, 130, 32]],

  forest: () => [top(box(0, 0, 210, 76, 'fill="#dcebe0"') + repeat(19, (i) => pine(i * 12 - 2, 76, 24 + 11 * chance(i + 11), '#9dc0a8')) + repeat(15, (i) => pine(i * 15.5 + 2, 77, 15 + 11 * chance(i + 41), '#3f7358')) + box(0, 75, 210, 2.2, 'fill="#3f7358"')),
    'Growing stronger with', 'Rooted in good work', 18, [23, 8, 164, 26]],
  dunes: () => [top(box(0, 0, 210, 76, 'fill="#fbe6c4"') + disc(164, 28, 11, 'fill="#f08a4b"') + shape('M0 52Q50 34 100 50T210 44V76H0Z', 'fill="#ecc083"') + shape('M0 64Q60 44 120 62T210 56V76H0Z', 'fill="#d79a58"') + shape('M0 76Q70 56 140 71Q175 77 210 68V76Z', 'fill="#a9652f"')),
    'Going the distance with', 'Miles ahead', 20, [23, 9, 122, 26]],

  quiet: () => ['', 'For', 'Thank you', 11, [23, 22, 164, 14]],
  type: () => ['', 'To', 'Thanks.', 46, [21, 16, 168, 54]],
  dot: () => [top(disc(160, 40, 27, 'fill="#e2371f"')), 'To', 'Thank you', 20, [23, 40, 100, 27]],
  margin: () => [line('M7 7H203V290H7Z', 'currentColor', 5) + top(box(23, 68, 20, 1.4)), 'For', 'Much appreciated', 20, [23, 28, 164, 34]],

  corners: () => [line('M14 34V14H34M176 14H196V34M196 263V283H176M34 283H14V263', 'currentColor', .6), 'For', 'Thank you', 22, [30, 34, 150, 30]],
  stripes: () => [top(box(0, 0, 210, 14) + box(0, 17, 210, 7) + box(0, 27, 210, 3) + box(0, 33, 210, .8)), 'To', 'Grateful', 28, [23, 38, 164, 32]],

  midnight: (d) => [top(disc(172, 32, 24, 'opacity=".06"') + disc(172, 32, 18, 'opacity=".07"') + shape('M170 19a13 13 0 1 0 12 19a11 11 0 0 1-12-19Z') + line('M20 30H40M26 34H50M30 58H46', 'currentColor', .5))
    + shape('M0 272Q50 258 105 270T210 264V297H0Z', 'fill="#25304d"') + shape('M0 284Q60 270 120 283T210 278V297H0Z', 'fill="#1e2740"'),
    'A year to remember', d.year, 32, [56, 26, 98, 38]],
  calendar: (d) => [d.months.map((count, i) => { const share = count / Math.max(1, ...d.months), x = 29 + i * 13.8; return box(x - 5, 50, 10, 10, 'rx="5" opacity=".12"') + disc(x, 55, (.8 + 4.2 * share).toFixed(2)) + `<text x="${x}" y="66" font-size="2.9" text-anchor="middle">${MONTHS[i]}</text>`; }).join(''),
    'Twelve months with', 'Looking back', 20, [23, 18, 164, 26]],
  split: (d) => [box(0, 0, 210, 72) + top(shape('M164 72A46 46 0 0 1 210 26V72Z', 'fill="#fff" opacity=".12"') + shape('M182 72A28 28 0 0 1 210 44V72Z', 'fill="#fff" opacity=".12"')), 'A year of contributions', d.year, 54, [21, 6, 168, 62]],
  confetti: () => [top(shape('M79 40a26 26 0 0 1 52 0Z', 'fill="#eea04e"') + repeat(5, (i) => box(79 + i * 4.5, 41.5 + i * 2.6, 52 - i * 9, 1.3, 'rx=".6" fill="#eea04e"')) + line('M23 40H75M135 40H187', 'currentColor', .4) + repeat(7, (i) => { const a = (195 + i * 25) * Math.PI / 180; return line(`M${(105 + 29 * Math.cos(a)).toFixed(2)} ${(40 + 29 * Math.sin(a)).toFixed(2)}L${(105 + 33 * Math.cos(a)).toFixed(2)} ${(40 + 33 * Math.sin(a)).toFixed(2)}`, '#eea04e', .7); })),
    'With thanks to', 'As the year closes', 17, [23, 54, 164, 21]],
  finale: (d) => [top(burst(38, 32, 22, '#ffcf6b', 20) + burst(172, 26, 18, '#ff8fa3', 18) + burst(178, 62, 8, '#8fd3ff', 12) + burst(78, 14, 9, '#c7a6ff', 12)), 'What a year,', d.year, 34, [50, 28, 110, 42]],
  motion: (d) => {
    const max = Math.max(1, ...d.months), points = d.months.map((count, i) => `${(23 + i * 164 / 11).toFixed(2)} ${(69 - 30 * count / max).toFixed(2)}`);
    return [shape(`M23 69L${points.join('L')}L187 69Z`, 'opacity=".16"') + line(`M${points.join('L')}`, 'currentColor', .9) + points.map((p) => disc(...p.split(' '), 1.5, 'fill="var(--paper)" stroke="currentColor" stroke-width=".8"')).join('') + rule('M23 69H187', .2)
      + MONTHS.map((month, i) => `<text x="${(23 + i * 164 / 11).toFixed(2)}" y="74" font-size="2.9" text-anchor="middle">${month}</text>`).join(''),
    'Month after month', 'The year in motion', 18, [23, 10, 164, 22]];
  },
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
.ty .title{position:absolute;display:flex;align-items:flex-end;font-family:var(--display);line-height:1.08;letter-spacing:-.045em;color:var(--title,var(--accent))}
.ty .title span{flex:1;min-width:0;text-wrap:balance}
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
.ty .plot{flex:none;display:block;width:100%;margin-top:7mm;color:var(--accent);fill:currentColor;font-family:var(--sans)}
.ty .logo{position:absolute;right:23mm;bottom:19mm;max-width:50mm;max-height:12mm}.ty .logo+footer{text-align:left}
.ty.letter{font-size:4.8mm;line-height:1.48}
.ty.compact h1{margin:4mm 0 6mm}.ty.compact .sign{margin-top:8mm;font-size:3.5mm}.ty.compact .sign b{font-size:4.8mm}
.ty.dense{font-size:3.7mm;line-height:1.38}.ty.dense .plot,.ty.dense dl,.ty.dense ul{margin-top:3.5mm}.ty.dense dl{padding-top:3mm;row-gap:2mm}.ty.dense dd{font-size:7mm}.ty.dense dt{margin-top:1mm}
.ty.dense ul{line-height:1.35}.ty.dense ul:before{display:none}.ty.dense .sign{margin-top:4mm}.ty.dense h1{margin:2mm 0 3mm}
.ty:is(.laurel,.arch,.charter,.monogram,.medal,.trophy,.plaque,.crest,.wax,.sticky,.cake,.corners,.check,.party,.bunting,.spotlight,.layers,.blossom,.midnight,.confetti,.finale){text-align:center}
.ty:is(.laurel,.arch,.charter,.monogram,.medal,.trophy,.plaque,.crest,.wax,.sticky,.cake,.corners,.check,.party,.bunting,.spotlight,.layers,.blossom,.midnight,.confetti,.finale) p{margin-inline:auto}
.ty:is(.laurel,.arch,.charter,.monogram,.medal,.trophy,.plaque,.crest,.wax,.sticky,.cake,.corners,.check,.party,.bunting,.spotlight,.layers,.blossom,.midnight,.confetti,.finale) ul:before{margin-inline:auto}
.ty:is(.laurel,.arch,.ribbon,.charter,.monogram,.medal,.trophy,.plaque,.crest,.wax,.loop,.post,.fern,.summit,.forest,.dunes,.corners,.blossom,.midnight,.confetti){--display:var(--serif)}
.ty:is(.laurel,.loop,.blossom,.midnight) .title{font-style:italic}
.ty:is(.pop,.sticky,.bubble,.party,.balloons,.bunting,.gift,.type) .title{font-weight:700}
.ty.laurel{--paper:#faf8f2;--accent:#796339;--top:74mm}
.ty.column{--top:70mm;--accent:#3d5189;--ink:#1d2438}.column .copy,.column footer{left:39mm}
.ty.arch{--paper:#12372f;--ink:#fffaf0;--accent:#dccba5;--top:76mm}
.ty.ribbon{--paper:#fffdfa;--ink:#3a2624;--accent:#844537;--top:74mm}.ribbon h1{font-style:italic}
.ty.charter{--ink:#1a2440;--accent:#1d2f5c;--title:#fbf3df;--top:86mm}
.ty.medal{--paper:#fbf9f4;--ink:#23294a;--accent:#8a5f0c;--title:#23294a;--top:78mm}
.ty.trophy{--paper:#1d1c1a;--ink:#fbf7ec;--accent:#e2bd6a;--top:80mm}
.ty.rosette{--paper:#fff9ef;--ink:#3b1e1a;--accent:#a5392f;--top:84mm}
.ty.pop{--paper:#203fa6;--ink:#fff;--accent:#dae6ff;--title:#fff;--top:76mm}
.ty.loop{--paper:#f9e9e3;--ink:#512c23;--accent:#9a3e25;--top:74mm}
.ty.check{--paper:#eeeaf9;--ink:#342861;--accent:#65518c;--top:76mm}.check h1{font-weight:500}
.ty.post{--paper:#fff6df;--ink:#352b1c;--accent:#8b4e16;--top:74mm}
.ty.bubble{--paper:#e2f3ec;--ink:#143b30;--accent:#1f6b55;--title:#2b2407;--top:84mm}
.ty.party{--ink:#262338;--accent:#6b3fa0;--title:#262338;--top:80mm}
.ty.balloons{--paper:#eaf5fd;--ink:#17364f;--accent:#2a6796;--title:#17364f;--top:86mm}
.ty.bunting{--paper:#fffaf0;--ink:#33261c;--accent:#9a4a22;--top:76mm}
.ty.spotlight{--paper:#25122f;--ink:#fff8ec;--accent:#f3cd7c;--top:76mm}
.ty.layers{--paper:#201e35;--ink:#fff;--accent:#c6befd;--top:80mm}
.ty.window{--ink:#202439;--accent:#475aa8;--title:#202439;--top:76mm}
.ty.syntax{--paper:#16201e;--ink:#f3f7ed;--accent:#bce3ca;--top:72mm}.syntax :is(.title,.kicker),.blueprint .kicker,.window .kicker{font-family:var(--mono)}
.ty.syntax .title{letter-spacing:-.08em}
.ty.blueprint{--paper:#eef4fc;--ink:#162d54;--accent:#2a569e;--top:72mm}
.ty.commit-map{--paper:#fbfdfc;--ink:#102d28;--accent:#155d51;--top:71mm}
.ty.fern{--paper:#f5f7ee;--ink:#20321f;--accent:#3f6b3c;--top:78mm}
.ty.summit{--paper:#fffaf5;--ink:#29334c;--accent:#4d5878;--title:#33415f;--top:84mm}
.ty.tide{--paper:#eef7f7;--ink:#0e3846;--accent:#17677d;--title:#fff;--top:80mm}
.ty.blossom{--paper:#fff7f6;--ink:#4a2832;--accent:#a34560;--top:76mm}
.ty.quiet{--ink:#1c1c1c;--accent:#6a6a6a;--title:#1c1c1c;--top:60mm}.quiet h1{letter-spacing:-.03em}
.ty.type{--ink:#0d0d0d;--accent:#555;--title:#0d0d0d;--top:78mm}
.ty.dot{--paper:#f6f4ef;--ink:#191817;--accent:#6d655b;--title:#191817;--top:78mm}
.ty.margin{--paper:#efefec;--ink:#1f2120;--accent:#1f2120;--top:76mm}
.ty.midnight{--paper:#161e30;--ink:#fcfaf5;--accent:#d8c7a9;--top:74mm}
.ty.calendar{--paper:#f1f5ed;--accent:#135345;--ink:#112d26;--top:74mm}
.ty.split{--paper:#f9f2f1;--accent:#83243e;--ink:#371624;--title:#f9f2f1;--top:80mm}
.ty.confetti{--paper:#fffaf1;--ink:#342854;--accent:#90572b;--top:80mm}
.ty.finale{--paper:#241637;--ink:#fff8f2;--accent:#ffcf6b;--top:78mm}
.ty.plain .top{display:none}.ty.plain:is(.plaque,.tide,.gift){--title:var(--accent)}
.ty.plain:is(.summit,.tide,.forest,.dunes,.gift) .title{transform:translateY(16mm)}
.ty.monogram{--paper:#fbfaf7;--ink:#26302c;--accent:#4d6a5d;--top:80mm}
.ty.plaque{--paper:#3b2418;--ink:#fff4e0;--accent:#e4c27a;--title:#3b2408;--top:80mm}
.ty.crest{--paper:#f7f5ef;--ink:#1f2b3d;--accent:#2f4a73;--top:82mm}
.ty.wax{--paper:#fbf4e8;--ink:#3f2a22;--accent:#8f2f29;--top:85mm}
.ty.sticky{--paper:#f3eee4;--ink:#33302a;--accent:#8a5a2b;--title:#33302a;--top:82mm}
.ty.cake{--paper:#fff8f4;--ink:#46262e;--accent:#a83f5a;--top:82mm}
.ty.gift{--paper:#fff9f0;--ink:#43201f;--accent:#a8323a;--title:#fff;--top:88mm}
.ty.branches{--paper:#111827;--ink:#f4f7ff;--accent:#9dbcff;--top:76mm}
.ty.forest{--paper:#f8fbf7;--ink:#1f3529;--accent:#35664d;--title:#1f4532;--top:84mm}
.ty.dunes{--paper:#fffaf2;--ink:#46301d;--accent:#95561f;--title:#7a4318;--top:84mm}
.ty.corners{--paper:#fbfaf8;--ink:#25221e;--accent:#7a5c3e;--top:74mm}
.ty.stripes{--ink:#16302a;--accent:#1f5a4d;--top:78mm}
.ty.motion{--paper:#f3f6fd;--ink:#1c2547;--accent:#3b4fa8;--top:82mm}
`;

// Colors a lead can change in each design. art is the strongest color of the drawing, when it has colors of its own.
const HEX = /#[0-9a-f]{6}\b|#fff\b/gi, COLOR = /^#[0-9a-f]{6}$/i;
const long = (hex) => (hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex).toLowerCase();
const SAMPLE = { dev: 'A B', year: 2026, commits: 1, months: Array(12).fill(1), calendar: {} };
const PALETTES = Object.fromEntries(TEMPLATES.map(([id]) => {
  const own = Object.fromEntries([...CSS.match(new RegExp(`\\.ty\\.${id}\\{([^}]*)\\}`))[1].matchAll(/--(\w+):(#[0-9a-f]+)/gi)].map(([, key, hex]) => [key, hex.length === 4 ? long(hex) : hex]));
  const { paper = '#ffffff', ink = '#202322', accent = '#585d59', title = accent } = own;
  const strength = (hex) => { const parts = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return Math.max(...parts) - Math.min(...parts); };
  const [art] = (DRAW[id](SAMPLE)[0].match(HEX) || []).map(long).filter((hex) => hex !== '#ffffff').sort((a, b) => strength(b) - strength(a));
  return [id, { paper, title, ink, accent, ...(art && { art }) }];
}));
function toHsl(hex) {
  const [red, green, blue] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue), range = max - min, l = (max + min) / 2;
  if (!range) return [0, 0, l];
  const h = max === red ? (green - blue) / range + 6 : max === green ? (blue - red) / range + 2 : (red - green) / range + 4;
  return [h * 60 % 360, range / (1 - Math.abs(2 * l - 1)), l];
}
// Redraws the art in shades of one color: the main color becomes the chosen one, lighter and darker parts stay lighter and darker.
function recolor(art, main, chosen) {
  const [, mainS, mainL] = toHsl(main), [h, s, l] = toHsl(chosen);
  return art.replace(HEX, (hex) => {
    if (long(hex) === main) return chosen;
    const [, ownS, ownL] = toHsl(long(hex));
    const shade = ownL <= mainL ? ownL / (mainL || 1) * l : 1 - (1 - ownL) / (1 - mainL || 1) * (1 - l);
    return `hsl(${h.toFixed(0)} ${(100 * s * Math.min(1, ownS / (mainS || 1))).toFixed(0)}% ${(100 * shade).toFixed(0)}%)`;
  });
}
const documentHtml = (pages) => `<!doctype html><html><head><meta charset="utf-8"><title>Thank you</title><style>@page{size:A4;margin:0}body{margin:0}.ty{break-after:page}.ty:last-child{break-after:auto}${CSS}</style></head><body>${pages.join('')}</body></html>`;

module.exports = { TEMPLATES, PALETTES, STATS, TONES, CATEGORY_TONE, OPENINGS, TITLES, readyMade, MESSAGE, LIMITS, CSS, yearScope, collect, page, documentHtml };
