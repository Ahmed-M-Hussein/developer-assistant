// Reports: a list of sections (text and tables) rendered to HTML (for PDF), CSV or Excel (SpreadsheetML 2003, no dependency).
const { insights, summary } = require('./insights');
const { METRICS, UNAVAILABLE } = require('./dictionary');
const { LABELS } = require('./classify');

const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const n = (x) => (x == null ? '—' : typeof x === 'number' ? (Number.isInteger(x) ? x.toLocaleString('en-US') : x.toFixed(2)) : String(x));
const T = (title, cols, rows) => ({ title, table: { cols, rows } });
const P = (title, text) => ({ title, text: Array.isArray(text) ? text : [text] });

const KINDS = {
  executive: 'Executive dashboard', weekly: 'Weekly team report', monthly: 'Monthly team report', quarterly: 'Quarterly engineering report', daily: 'Daily activity',
  individual: 'Individual contribution report', review: 'Performance review preparation', ownership: 'Code ownership report', risk: 'Technical risk report',
  health: 'Repository health report', knowledge: 'Knowledge distribution report',
};

const FILTER_LABELS = { repos: 'Repository', branch: 'Branch', devs: 'Developer', team: 'Team', module: 'Module', dir: 'Directory', lang: 'Language', ext: 'Extension', type: 'Commit type' };
const filterText = (scope) => Object.entries(FILTER_LABELS)
  .filter(([key]) => Array.isArray(scope[key]) ? scope[key].length : scope[key])
  .map(([key, label]) => `${label}: ${scope[key]}`).join(', ');

function build(engine, kind, scope, { dev, manual, role } = {}) {
  const sections = [];
  const snap = kind === 'review' && manual && manual.snapshot;
  const kpiTable = () => T('Key indicators', ['Metric', 'Current', 'Previous', 'Change'], engine.overview(scope).kpis.map((k) => [k.label, fmtVal(k), fmtVal({ ...k, value: k.prev }), k.change == null ? '—' : `${k.change >= 0 ? '+' : '−'}${Math.abs(Math.round(k.change * 100))}%`]));
  const summaryText = (sm) => sm.lines.map((l) => P(l.question, l.answers.length ? l.answers : ['Nothing measured.']));
  const ins = () => insights(engine, scope);
  if (['executive', 'weekly', 'monthly', 'quarterly', 'daily'].includes(kind)) {
    sections.push(kpiTable());
    sections.push(...summaryText(summary(engine, scope)));
    sections.push(T('Action Center', ['Priority', 'Category', 'Observation', 'Suggested action', 'Confidence'], ins().map((i) => [i.priority, i.category, i.title, i.action, i.confidence])));
    sections.push(T('Contributors', ['Developer', 'Commits', 'Previous', 'Active days', 'Lines added', 'Lines deleted', 'Modules'], engine.members(scope).map((m) => [m.dev, m.commits, m.prevCommits, m.activeDays, m.add, m.del, m.modules])));
  }
  if (kind === 'individual' || (kind === 'review' && !snap)) {
    const p = engine.profile(scope, dev);
    sections.push(T(`${dev}: activity`, ['Metric', 'Current', 'Previous'], [['Commits', p.totals.commits, p.prevTotals.commits], ['Active days', p.totals.activeDays, p.prevTotals.activeDays], ['Lines added', p.totals.added, p.prevTotals.added], ['Lines deleted', p.totals.deleted, p.prevTotals.deleted], ['Median commit size', p.totals.medianSize, p.prevTotals.medianSize], ['Modules', p.crossModule, null], ['Repositories', p.crossRepo, null]]));
    sections.push(T('Contribution types (estimated)', ['Type', 'Current', 'Previous'], p.types.map((t) => [t.label, t.now, t.prev])));
    sections.push(T('Main modules', ['Module', 'Lines changed', 'Share of module'], p.modules.map((m) => [m.module, m.lines, pct(m.share)])));
    sections.push(...p.summary.map((x) => P(x.section, [x.text, `Evidence: ${x.evidence}`, ...x.commits.map((c) => `${c.short} ${c.date} ${c.subject}`)])));
  }
  if (kind === 'review') {
    // A saved review keeps the evidence it was written against (manual.snapshot); otherwise use live data.
    const dims = snap ? snap.dims : engine.review(scope, dev).dims;
    if (snap) sections.push(P('Evidence', `Git evidence saved ${snap.savedAt.slice(0, 16).replace('T', ' ')} for ${snap.from} to ${snap.to}.`));
    const assigned = snap || role;
    if (assigned && assigned.role) sections.push(P(`Role: ${assigned.role}`, assigned.expectations || 'No expectations written for this role.'));
    for (const d of dims) {
      const m = (manual && manual.dims && manual.dims[d.key]) || {};
      sections.push(P(d.label, [`Observed: ${d.evidence}`, `Confidence: ${d.confidence}`, ...d.positives.map((x) => `Positive: ${x}`), ...d.discuss.map((x) => `Discuss: ${x}`), `Missing from git: ${d.missing}`,
        ...d.commits.map((c) => `Commit ${c.short} ${c.date} ${c.subject}`), m.rating ? `Manager rating: ${m.rating} / 5` : 'Manager rating: not assessed', m.notes ? `Manager notes: ${m.notes}` : null].filter(Boolean)));
    }
    const rub = engine.settings.rubric || [];
    const man = (manual && manual.manual) || {};
    sections.push(T('Manager assessment (not from git)', ['Category', 'Weight', 'Rating', 'Notes'], rub.map((x) => [x.label, x.weight, man[x.key] && man[x.key].rating ? man[x.key].rating : 'Not assessed', (man[x.key] && man[x.key].notes) || ''])));
    const rated = rub.filter((x) => man[x.key] && +man[x.key].rating);
    if (rated.length) sections.push(P('Weighted manager rating', `${(rated.reduce((t, x) => t + x.weight * +man[x.key].rating, 0) / rated.reduce((t, x) => t + x.weight, 0)).toFixed(2)} / 5 from ${rated.length} rated categories. Computed only from the manager's ratings; git data is not part of it.`));
  }
  if (kind === 'ownership' || kind === 'knowledge') {
    const o = engine.ownershipPage(scope, 'volume');
    sections.push(T('Ownership matrix (share of change volume)', ['Module', ...o.devs, 'Others'], o.matrix.map((m) => [m.module, ...m.cells.map(pct), pct(m.others)])));
    const k = engine.knowledgePage(scope);
    sections.push(T('Knowledge distribution', ['Module', 'Criticality', 'Primary', 'Share', 'Secondary', 'Active', 'Bus factor'], k.rows.map((r) => [r.module, r.criticality, r.primary && r.primary[0], pct(r.primary && r.primary[1]), r.secondary ? `${r.secondary[0]} (${pct(r.secondary[1])})` : '—', r.active, r.bus])));
    sections.push(T('Recommendations', ['Module', 'Recommendation', 'Documentation'], k.recs.map((r) => [r.module, r.text, r.docs])));
    if (o.changes.length) sections.push(T('Ownership changes vs previous period', ['Module', 'From', 'To'], o.changes.map((c) => [c.module, `${c.from} (${pct(c.fromShare)})`, `${c.to} (${pct(c.toShare)})`])));
  }
  if (kind === 'risk' || kind === 'health') {
    sections.push(T('Repositories', ['Repository', 'Commits', 'Contributors', 'Maintainers (90d)', 'Churn', 'Short-term churn', 'Bug-fix ratio', 'Revert rate', 'Large share', 'Bus factor'],
      engine.repositories(scope).map((r) => [r.repo, r.commits, r.contributors, r.maintainers, pct(r.churnRate), pct(r.shortTermRate), pct(r.fixRatio), pct(r.revertRate), pct(r.largeShare), r.bus.factor])));
    sections.push(T('Modules by risk', ['Module', 'Criticality', 'Changes', 'Churn', 'Fixes', 'Reverts', 'Contributors', 'Active', 'Bus factor', 'High-risk files'], engine.modules(scope).slice(0, 60).map((m) => [m.module, m.criticality, m.changes, pct(m.churn), m.fixes, m.reverts, m.contributors, m.active, m.bus, m.highRisk])));
    sections.push(T('File hotspots', ['File', 'Risk', 'Level', 'Factors', 'Changes', 'Fixes', 'Reverts', 'Main contributor', 'Maintainers'], engine.hotspots(scope).slice(0, 60).map((h) => [h.path, h.score.toFixed(2), h.level, h.why.join('; '), h.changes, h.fixes, h.reverts, `${h.owner} (${pct(h.ownerShare)})`, h.maintainers])));
    sections.push(T('Risk observations', ['Priority', 'Observation', 'Suggested action'], ins().filter((i) => !['Recognition', 'Context needed'].includes(i.category)).map((i) => [i.priority, i.title, i.action])));
  }
  sections.push(T('Metric definitions', ['Metric', 'Category', 'Formula', 'Limitations'], METRICS.map((m) => [m.name, m.category, m.formula, m.limitations])));
  sections.push(T('Not available from git', ['Metric', 'Data source needed'], UNAVAILABLE));
  return { title: (KINDS[kind] || 'Report') + (dev ? `: ${dev}` : ''), kind, sections };
}

function fmtVal(k) {
  const v = k.value;
  if (v == null) return '—';
  if (['revertRate', 'churnRate', 'concentration'].includes(k.key)) return pct(v);
  return n(typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 10) / 10 : v);
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function toHtml(r, meta) {
  const body = r.sections.map((s) => `<section><h2>${esc(s.title)}</h2>${s.text ? s.text.map((t) => `<p>${esc(t)}</p>`).join('') : ''}${s.table ? `<table><thead><tr>${s.table.cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${s.table.rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}</section>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font:11px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#241a34;margin:0;padding:24px}h1{font-size:22px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 6px;color:#5b32a5}
.meta{color:#5d506e;margin-bottom:10px}.note{border:1px solid #ded6e8;background:#f8f6fb;border-radius:8px;padding:8px 10px;color:#5d506e}table{border-collapse:collapse;width:100%;margin-top:4px}
th,td{border-bottom:1px solid #ded6e8;padding:4px 6px;text-align:left;vertical-align:top}th{font-size:9px;text-transform:uppercase;letter-spacing:.04em;color:#5d506e}tr{break-inside:avoid}p{margin:2px 0}section{break-inside:auto}
</style></head><body><h1>${esc(r.title)}</h1><p class="meta">${esc(meta.period)}${meta.prevPeriod ? ` · compared with ${esc(meta.prevPeriod)}` : ''} · filters: ${esc(meta.filters || 'none')} · generated ${esc(meta.generated)}${meta.demo ? ' · DEMO DATA, NOT REAL' : ''}</p>
<p class="note">Counted from git history only. Estimated metrics (commit types, short-term churn, bus factor, risk) are indicators to ask about, not conclusions about people. Git cannot show business impact, delivery, review quality, test coverage or production defects.</p>${body}</body></html>`;
}

const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function toCsv(r, meta) {
  const out = [[r.title], [meta.period], [`Filters: ${meta.filters || 'none'}`], meta.demo ? ['DEMO DATA, NOT REAL'] : null, []].filter(Boolean);
  for (const s of r.sections) {
    out.push([s.title]);
    if (s.text) for (const t of s.text) out.push([t]);
    if (s.table) { out.push(s.table.cols); out.push(...s.table.rows); }
    out.push([]);
  }
  return out.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

const xmlEsc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
function toXls(r, meta) {
  const cell = (v) => (typeof v === 'number' && isFinite(v) ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${xmlEsc(v)}</Data></Cell>`);
  const used = new Set();
  const sheetName = (t) => { let b = t.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || 'Sheet'; let x = b, i = 2; while (used.has(x)) x = `${b.slice(0, 26)} ${i++}`; used.add(x); return x; };
  const info = [[r.title], [meta.period], meta.prevPeriod ? [`Compared with ${meta.prevPeriod}`] : [''], [`Filters: ${meta.filters || 'none'}`], [`Generated ${meta.generated}`], meta.demo ? ['DEMO DATA, NOT REAL'] : [''], [''],
    ...r.sections.filter((s) => s.text).flatMap((s) => [[s.title], ...s.text.map((t) => ['', t]), ['']])];
  const sheets = [{ name: sheetName('Summary'), rows: info }, ...r.sections.filter((s) => s.table).map((s) => ({ name: sheetName(s.title), rows: [s.table.cols, ...s.table.rows] }))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${
    sheets.map((sh) => `<Worksheet ss:Name="${xmlEsc(sh.name)}"><Table>${sh.rows.map((row) => `<Row>${row.map(cell).join('')}</Row>`).join('')}</Table></Worksheet>`).join('')}</Workbook>\n`;
}

module.exports = { KINDS, build, filterText, toHtml, toCsv, toXls, LABELS };
