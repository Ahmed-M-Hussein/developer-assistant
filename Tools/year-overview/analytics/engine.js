// Team analytics engine: pure functions from stored commits to page view models.
// Nothing here runs git or touches the database, so it is tested directly in Node.
const { classify, messageQuality, fileKind, LABELS } = require('./classify');

const DAY = 864e5;
const DEFAULTS = {
  since: '', // first sync reads history from this date (YYYY-MM-DD); empty = all history
  timezone: '', // empty = each author's own local date
  branches: {}, // repo path → branches to read; empty = the main branch
  moduleDepth: 2,
  moduleRules: [], // [{ pattern, name }] regex on the path → module name, checked first
  exclude: ['(^|/)node_modules/', '(^|/)(vendor|Pods|Carthage|third_party)/', '(^|/)(build|dist|out|coverage|\\.next|DerivedData)/', '\\.min\\.(js|css)$', '\\.map$',
    '(^|/)(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml|Podfile\\.lock|Gemfile\\.lock|Cargo\\.lock|composer\\.lock)$', '\\.pbxproj$', '\\.snap$', '\\.(generated|g)\\.[a-z]+$', '(^|/)generated/',
    '\\.(png|jpe?g|gif|webp|ico|pdf|ttf|otf|woff2?|mp4|mov|zip|jar|aar|so|a|xcframework)$', '^patches/'],
  bots: ['\\[bot\\]', '(^|[^a-z])bot([^a-z]|$)', 'dependabot', 'renovate', 'azure-?pipelines', 'jenkins', 'github-actions', 'buildagent', 'project collection build service'],
  identities: {}, // lower-case email → developer name
  aliases: [], // [{ pattern, name }] regex on the author name, shared with Year Overview
  teams: [], // [{ name, members: [developer] }]
  includeMerges: false,
  largeLines: 500,
  hugeLines: 2000,
  churnDays: 21,
  halfLifeDays: 180,
  activeWindowDays: 90,
  minModuleChanges: 10,
  minFileChanges: 3,
  thresholds: { singleOwnerShare: 0.8, concentrationShare: 0.75, coverShare: 0.25, churnRatio: 2, correctiveFiles: 3, revertIncrease: 1.5, testDrop: 0.5, featureNoDocs: 20, newModules: 3, refactorShare: 0.25, refactorMin: 10, patternChange: 0.6, patternMin: 20, largeIncrease: 1.5, minMaintainers: 2 },
  rubric: [
    { key: 'businessImpact', label: 'Business impact', weight: 2 }, { key: 'complexity', label: 'Task complexity', weight: 1 }, { key: 'delivery', label: 'Delivery against commitments', weight: 2 },
    { key: 'communication', label: 'Communication', weight: 1 }, { key: 'problemSolving', label: 'Problem-solving', weight: 1 }, { key: 'leadership', label: 'Leadership', weight: 1 },
    { key: 'mentoring', label: 'Mentoring', weight: 1 }, { key: 'initiative', label: 'Initiative', weight: 1 }, { key: 'accountability', label: 'Accountability', weight: 1 },
    { key: 'teamwork', label: 'Teamwork', weight: 1 }, { key: 'customerImpact', label: 'Customer impact', weight: 1 }, { key: 'learning', label: 'Learning and development', weight: 1 },
    { key: 'outsideGit', label: 'Contributions outside Git', weight: 1 },
  ],
  roles: [], // [{ name, expectations }] shown in each member's review
  memberRoles: {}, // developer name → role name
  retentionYears: 0,
};

const LANGS = { js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', swift: 'Swift', m: 'Objective-C', mm: 'Objective-C', h: 'C/C++ header',
  kt: 'Kotlin', kts: 'Kotlin', java: 'Java', py: 'Python', rb: 'Ruby', go: 'Go', rs: 'Rust', cs: 'C#', c: 'C', cpp: 'C++', cc: 'C++', php: 'PHP', dart: 'Dart', scala: 'Scala',
  css: 'CSS', scss: 'CSS', less: 'CSS', html: 'HTML', vue: 'Vue', svelte: 'Svelte', json: 'JSON', yml: 'YAML', yaml: 'YAML', xml: 'XML', plist: 'XML', md: 'Markdown', sql: 'SQL',
  sh: 'Shell', bash: 'Shell', gradle: 'Gradle', groovy: 'Groovy', graphql: 'GraphQL', proto: 'Protobuf', strings: 'Localization', arb: 'Localization' };

// ---- small helpers
const sum = (a, f = (x) => x) => a.reduce((t, x) => t + (f(x) || 0), 0);
const ratio = (a, b) => (b ? a / b : null);
const median = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const countBy = (a, f) => { const m = new Map(); for (const x of a) { const k = f(x); if (k != null) m.set(k, (m.get(k) || 0) + 1); } return m; };
const sumBy = (a, f, v) => { const m = new Map(); for (const x of a) { const k = f(x); if (k != null) m.set(k, (m.get(k) || 0) + v(x)); } return m; };
const top = (m, n = 10) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (d, n) => isoDay(Date.parse(d + 'T00:00:00Z') + n * DAY);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY);
const weekOf = (d) => { const t = Date.parse(d + 'T00:00:00Z'); return isoDay(t - ((new Date(t).getUTCDay() + 6) % 7) * DAY); }; // Monday
const monthOf = (d) => d.slice(0, 7);
const quarterOf = (d) => `${d.slice(0, 4)}-Q${Math.floor((+d.slice(5, 7) - 1) / 3) + 1}`;
const extOf = (p) => { const b = p.split('/').pop(); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; };
const commitRef = (c) => ({ id: c.id, repoId: c.repoId, repo: c.repo, hash: c.hash, short: c.hash.slice(0, 8), date: c.day, dev: c.dev, subject: c.subject, size: c.size, type: c.type });
// Percentile rank of each value in a list, 0..1 (ties share the lower rank).
function ranks(values) {
  const s = [...values].sort((a, b) => a - b);
  return values.map((v) => (s.length > 1 ? s.findIndex((x) => x >= v) / (s.length - 1) : 0));
}

// ---- normalization: stored rows → commits with developer, day, module, type
function makeRules(settings) {
  const s = { ...DEFAULTS, ...settings, thresholds: { ...DEFAULTS.thresholds, ...(settings && settings.thresholds) } };
  const rx = (list) => list.filter(Boolean).map((p) => { try { return new RegExp(p, 'i'); } catch { return null; } }).filter(Boolean);
  const exclude = rx(s.exclude), bots = rx(s.bots);
  // Same matching as Year Overview (stats.js): anchored at the start, case-insensitive.
  const aliases = (s.aliases || []).filter((a) => a.pattern && a.name).map((a) => { try { return [new RegExp(`^(?:${a.pattern})`, 'i'), a.name]; } catch { return null; } }).filter(Boolean);
  const moduleRules = (s.moduleRules || []).map((a) => { try { return [new RegExp(a.pattern), a.name]; } catch { return null; } }).filter(Boolean);
  const ids = Object.fromEntries(Object.entries(s.identities || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const fmt = s.timezone ? new Intl.DateTimeFormat('en-CA', { timeZone: s.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }) : null;
  const moduleCache = new Map();
  return {
    s,
    dev(name, email) {
      const e = (email || '').toLowerCase();
      if (ids[e]) return ids[e];
      for (const [re, n] of aliases) if (re.test(name)) return n;
      return (name || e || 'Unknown').trim();
    },
    bot: (name, email) => bots.some((re) => re.test(name || '') || re.test(email || '')),
    excluded: (p) => exclude.some((re) => re.test(p)),
    day: (iso) => (fmt ? fmt.format(new Date(iso)) : iso.slice(0, 10)),
    module(p) {
      let m = moduleCache.get(p);
      if (m) return m;
      for (const [re, n] of moduleRules) if (re.test(p)) { m = n; break; }
      if (!m) { const parts = p.split('/'); m = parts.length > 1 ? parts.slice(0, Math.min(s.moduleDepth, parts.length - 1)).join('/') : '(root)'; }
      moduleCache.set(p, m);
      return m;
    },
  };
}

// rows: stored commits; repos: { id → name }; overrides: [{ repo_id, hash, type }].
function normalize(rows, repos, settings, overrides = []) {
  const R = makeRules(settings);
  const over = new Map(overrides.map((o) => [`${o.repo_id}:${o.hash}`, o.type]));
  const seen = new Set(), dupKeys = new Set();
  const out = [];
  const sorted = [...rows].sort((a, b) => (a.author_date < b.author_date ? -1 : a.author_date > b.author_date ? 1 : 0));
  for (const r of sorted) {
    // The same commit in two repositories (a fork or mirror) counts once.
    if (seen.has(r.hash)) continue;
    seen.add(r.hash);
    const parents = r.parents ? r.parents.split(' ').length : 0;
    const files = [];
    let excluded = 0;
    for (const [p, old, a, d, st] of JSON.parse(r.files || '[]')) {
      if (R.excluded(p)) { excluded++; continue; }
      const ext = extOf(p);
      files.push({ path: p, old, add: a || 0, del: d || 0, binary: a == null, status: st, module: R.module(p), ext, lang: LANGS[ext] || (ext ? ext.toUpperCase() : 'Other'), kind: fileKind(p) });
    }
    // Cherry-picks and rebased copies: same author, same author time, same subject → counted once.
    const dupKey = `${(r.author_email || '').toLowerCase()}|${r.author_date}|${r.subject}`;
    const dup = parents < 2 && dupKeys.has(dupKey);
    dupKeys.add(dupKey);
    const repo = repos[r.repo_id] || String(r.repo_id);
    const cl = classify({ subject: r.subject, parents, files });
    const o = over.get(`${r.repo_id}:${r.hash}`);
    const coauthors = [...(r.body || '').matchAll(/^Co-authored-by:\s*(.+?)\s*<([^>]+)>\s*$/gim)].map((m) => R.dev(m[1], m[2]));
    const dev = R.dev(r.author_name, r.author_email);
    const reverted = (r.body || '').match(/This reverts commit ([0-9a-f]{7,40})/i);
    out.push({
      id: `${r.repo_id}:${r.hash}`, repoId: r.repo_id, repo, hash: r.hash, parents, merge: parents > 1, dup,
      dev, name: r.author_name, email: (r.author_email || '').toLowerCase(), committer: R.dev(r.committer_name, r.committer_email),
      bot: R.bot(r.author_name, r.author_email), date: r.author_date, day: R.day(r.author_date), branch: r.branch,
      subject: r.subject || '', body: r.body || '', files, excludedFiles: excluded,
      add: sum(files, (f) => f.add), del: sum(files, (f) => f.del), size: sum(files, (f) => f.add + f.del),
      type: o || cl.type, confidence: o ? 'manual' : cl.confidence, reason: o ? 'Set by a manager.' : cl.reason, autoType: cl.type,
      coauthors: coauthors.filter((d) => d !== dev), reverts: reverted ? reverted[1] : null, quality: messageQuality(r.subject, r.body),
    });
  }
  return out;
}

// ---- scope: date range and filters
// scope: { from, to (inclusive YYYY-MM-DD), repos: [name], branch, devs: [name], team, module, dir, lang, ext, type }
function prevRange(from, to) {
  const len = daysBetween(from, to) + 1;
  return { from: addDays(from, -len), to: addDays(from, -1) };
}
function applyScope(all, scope, settings, range = scope) {
  const teams = (settings && settings.teams) || [];
  const team = scope.team && teams.find((t) => t.name === scope.team);
  const devs = new Set([...(scope.devs || []), ...(team ? team.members : [])]);
  const repos = new Set(scope.repos || []);
  const includeMerges = settings && settings.includeMerges;
  const fileFilter = scope.module || scope.dir || scope.lang || scope.ext;
  const out = [];
  for (const c of all) {
    if (c.day < range.from || c.day > range.to) continue;
    if (c.bot || c.dup) continue;
    if (c.merge && !includeMerges) continue;
    if (repos.size && !repos.has(c.repo)) continue;
    if (scope.branch && c.branch !== scope.branch) continue;
    if (devs.size && !devs.has(c.dev)) continue;
    if (scope.type && c.type !== scope.type) continue;
    if (!fileFilter) { out.push(c); continue; }
    const fs = c.files.filter((f) => (!scope.module || f.module === scope.module) && (!scope.dir || f.path.startsWith(scope.dir)) && (!scope.lang || f.lang === scope.lang) && (!scope.ext || f.ext === scope.ext.replace(/^\./, '')));
    if (!fs.length) continue;
    out.push({ ...c, files: fs, add: sum(fs, (f) => f.add), del: sum(fs, (f) => f.del), size: sum(fs, (f) => f.add + f.del) });
  }
  return out;
}

// ---- core aggregations
function fileStats(commits, range, settings) {
  const s = { ...DEFAULTS, ...settings };
  const recentFrom = addDays(range.to, -s.activeWindowDays);
  const end = Date.parse(range.to + 'T00:00:00Z');
  const files = new Map();
  for (const c of commits) {
    const age = (end - Date.parse(c.day + 'T00:00:00Z')) / DAY;
    const w = Math.pow(0.5, Math.max(0, age) / s.halfLifeDays);
    for (const f of c.files) {
      let x = files.get(f.path);
      if (!x) files.set(f.path, (x = { path: f.path, repo: c.repo, module: f.module, lang: f.lang, kind: f.kind, changes: 0, add: 0, del: 0, fixes: 0, reverts: 0, devs: new Map(), commitsBy: new Map(), recency: new Map(), recent: 0, recentDevs: new Set(), last: c.day, first: c.day, history: [] }));
      const v = f.add + f.del;
      x.changes++; x.add += f.add; x.del += f.del;
      if (c.type === 'bugfix') x.fixes++;
      if (c.type === 'revert') x.reverts++;
      x.devs.set(c.dev, (x.devs.get(c.dev) || 0) + v);
      x.commitsBy.set(c.dev, (x.commitsBy.get(c.dev) || 0) + 1);
      x.recency.set(c.dev, (x.recency.get(c.dev) || 0) + v * w);
      if (c.day >= recentFrom) { x.recent += v; x.recentDevs.add(c.dev); }
      if (c.day > x.last) x.last = c.day;
      if (c.day < x.first) x.first = c.day;
      x.history.push({ day: c.day, dev: c.dev, add: f.add, del: f.del, id: c.id, type: c.type });
    }
  }
  for (const x of files.values()) {
    const total = sum([...x.devs.values()]);
    const [owner, ov] = top(x.devs, 1)[0] || ['', 0];
    x.owner = owner; x.ownerShare = ratio(ov, total) ?? 0; x.volume = total; x.contributors = x.devs.size;
  }
  return files;
}

// Short-term churn: for each file, consecutive changes within `days`: Σ min(earlier lines added, later lines deleted).
function shortTermChurn(files, days) {
  let churn = 0, revisits = 0, changes = 0, own = 0;
  const byModule = new Map(), byDev = new Map();
  for (const f of files.values()) {
    const h = [...f.history].sort((a, b) => (a.day < b.day ? -1 : 1));
    changes += h.length;
    for (let i = 1; i < h.length; i++) {
      if (daysBetween(h[i - 1].day, h[i].day) > days) continue;
      const c = Math.min(h[i - 1].add, h[i].del);
      revisits++;
      if (h[i - 1].dev === h[i].dev) own++;
      churn += c;
      byModule.set(f.module, (byModule.get(f.module) || 0) + c);
      byDev.set(h[i - 1].dev, (byDev.get(h[i - 1].dev) || 0) + c);
    }
  }
  return { lines: churn, revisits, changes, revisitShare: ratio(revisits, changes), ownRevisitShare: ratio(own, revisits), byModule, byDev };
}

// Ownership of each module (or repo) by method: commits, volume, recency, files.
function ownership(files, key = 'module') {
  const groups = new Map();
  for (const f of files.values()) {
    const k = f[key];
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { key: k, files: 0, volume: 0, changes: 0, by: { commits: new Map(), volume: new Map(), recency: new Map(), files: new Map() }, last: f.last, recentDevs: new Set() }));
    g.files++; g.volume += f.volume; g.changes += f.changes;
    if (f.last > g.last) g.last = f.last;
    for (const d of f.recentDevs) g.recentDevs.add(d);
    for (const [d, v] of f.devs) { g.by.volume.set(d, (g.by.volume.get(d) || 0) + v); g.by.files.set(d, (g.by.files.get(d) || 0) + 1); }
    for (const [d, v] of f.commitsBy) g.by.commits.set(d, (g.by.commits.get(d) || 0) + v);
    for (const [d, v] of f.recency) g.by.recency.set(d, (g.by.recency.get(d) || 0) + v);
  }
  for (const g of groups.values()) {
    g.shares = {};
    for (const [m, map] of Object.entries(g.by)) {
      const total = sum([...map.values()]);
      g.shares[m] = top(map, 50).map(([d, v]) => [d, ratio(v, total) ?? 0]);
    }
    const s = g.shares.volume;
    g.primary = s[0] || null; g.secondary = s[1] || null; g.contributors = g.by.volume.size;
  }
  return groups;
}

// Bus factor: remove the developer who covers the most files until more than half the files have nobody left
// who holds at least `cover` of their change volume (or is their top contributor). Returns { factor, removed }.
function busFactor(fileList, cover = 0.25) {
  const files = fileList.filter((f) => f.volume > 0);
  if (!files.length) return { factor: null, removed: [], files: 0 };
  const covers = files.map((f) => new Set([...f.devs].filter(([d, v]) => v / f.volume >= cover || d === f.owner).map(([d]) => d)));
  const removed = [];
  const orphaned = () => covers.filter((s) => [...s].every((d) => removed.includes(d))).length;
  while (orphaned() <= files.length / 2) {
    const count = new Map();
    for (const s of covers) for (const d of s) if (!removed.includes(d)) count.set(d, (count.get(d) || 0) + 1);
    const next = top(count, 1)[0];
    if (!next) break;
    removed.push(next[0]);
  }
  return { factor: removed.length, removed, files: files.length };
}

// File risk from transparent factors; each factor is a percentile among files with enough changes.
function fileRisk(files, settings, criticality = {}) {
  const s = { ...DEFAULTS, ...settings };
  const list = [...files.values()].filter((f) => f.changes >= s.minFileChanges && f.kind === 'code');
  if (!list.length) return [];
  const factors = {
    frequency: list.map((f) => f.changes), churn: list.map((f) => f.add + f.del), corrective: list.map((f) => f.fixes), reverts: list.map((f) => f.reverts),
    concentration: list.map((f) => f.ownerShare), maintainers: list.map((f) => -f.recentDevs.size), recent: list.map((f) => f.recent),
  };
  const r = Object.fromEntries(Object.entries(factors).map(([k, v]) => [k, ranks(v)]));
  const names = { frequency: 'changes often', churn: 'many lines changed', corrective: 'frequent bug-fix commits', reverts: 'reverted changes', concentration: 'one main contributor', maintainers: 'few recent maintainers', recent: 'much recent change' };
  const weight = { critical: 1.5, high: 1.25 };
  return list.map((f, i) => {
    const parts = Object.fromEntries(Object.keys(factors).map((k) => [k, r[k][i]]));
    const base = sum(Object.values(parts)) / Object.keys(parts).length;
    const crit = criticality[f.module] || 'normal';
    const score = Math.min(1, base * (weight[crit] || 1));
    const why = Object.entries(parts).filter(([k, v]) => v >= 0.75 && (k !== 'reverts' || f.reverts) && (k !== 'corrective' || f.fixes)).map(([k]) => names[k]);
    return { path: f.path, repo: f.repo, module: f.module, score, level: score >= 0.7 ? 'high' : score >= 0.5 ? 'medium' : 'low', criticality: crit, factors: parts, why,
      changes: f.changes, lines: f.add + f.del, fixes: f.fixes, reverts: f.reverts, owner: f.owner, ownerShare: f.ownerShare, maintainers: f.recentDevs.size, contributors: f.contributors, last: f.last };
  }).sort((a, b) => b.score - a.score);
}

// ---- KPI definitions (value functions over a commit list and context)
function totals(cs, range, ctx) {
  const s = ctx.s;
  const real = cs.filter((c) => !c.merge);
  const byDev = countBy(real, (c) => c.dev);
  const days = new Map();
  for (const c of real) { if (!days.has(c.dev)) days.set(c.dev, new Set()); days.get(c.dev).add(c.day); }
  const active = [...days].filter(([, d]) => d.size >= 3).length;
  const sizes = real.map((c) => c.size);
  const added = sum(real, (c) => c.add), deleted = sum(real, (c) => c.del);
  const type = countBy(real, (c) => c.type);
  const files = new Set(real.flatMap((c) => c.files.map((f) => f.path)));
  return {
    contributors: byDev.size, active, repositories: new Set(cs.map((c) => c.repo)).size, commits: s.includeMerges ? cs.length : real.length, merges: cs.length - real.length,
    perActive: ratio(real.length, active), added, deleted, net: added - deleted, files: files.size, avgSize: ratio(sum(sizes), sizes.length), medianSize: median(sizes),
    activeDays: new Set(real.map((c) => c.day)).size, fixes: type.get('bugfix') || 0, features: type.get('feature') || 0, refactors: type.get('refactor') || 0,
    reverts: type.get('revert') || 0, revertRate: ratio(type.get('revert') || 0, real.length), fixRatio: ratio(type.get('bugfix') || 0, real.length), churnRate: ratio(deleted, added),
    testChanges: real.filter((c) => c.files.some((f) => f.kind === 'testing')).length, docChanges: real.filter((c) => c.files.some((f) => f.kind === 'documentation')).length,
    large: real.filter((c) => c.size >= s.largeLines).length, huge: real.filter((c) => c.size >= s.hugeLines).length,
  };
}

function knowledge(files, s) {
  const mods = [...ownership(files).values()].filter((g) => g.changes >= s.minModuleChanges);
  const concentrated = mods.filter((g) => g.primary && g.primary[1] >= s.thresholds.concentrationShare);
  return { modules: mods.length, concentrated: concentrated.length, share: ratio(concentrated.length, mods.length), list: concentrated };
}

// Splits [from, to] into n equal buckets (for sparklines).
function buckets(from, to, n) {
  const len = daysBetween(from, to) + 1;
  const size = Math.max(1, Math.ceil(len / n));
  const out = [];
  for (let start = from; start <= to; start = addDays(start, size)) out.push({ from: start, to: [addDays(start, size - 1), to].sort()[0] });
  return out;
}

const KPIS = [
  ['contributors', 'Total contributors', 0], ['active', 'Active contributors', 0], ['repositories', 'Repositories', 0], ['commits', 'Commits', 0], ['perActive', 'Commits per active contributor', 0],
  ['added', 'Lines added', 0], ['deleted', 'Lines deleted', 0], ['net', 'Net code change', 0], ['files', 'Files changed', 0], ['avgSize', 'Average commit size', 0], ['medianSize', 'Median commit size', 0],
  ['activeDays', 'Active contribution days', 0], ['fixes', 'Bug-fix commits (est.)', 0], ['features', 'Feature commits (est.)', 0], ['refactors', 'Refactoring commits (est.)', 0],
  ['revertRate', 'Revert rate', -1], ['churnRate', 'Code churn rate', 0], ['testChanges', 'Test-related changes', 0], ['docChanges', 'Documentation changes', 0],
  ['concentration', 'Knowledge concentration', -1], ['highRisk', 'High-risk files', -1], ['busFactor', 'Estimated bus factor', 1],
];

// ---- the engine: holds normalized commits and answers page requests
function createEngine({ rows, repos, settings, overrides, criticality = {}, demo = false }) {
  const R = makeRules(settings);
  const s = R.s;
  const all = normalize(rows, repos, s, overrides);
  const byId = new Map(all.map((c) => [c.id, c]));
  const dataRange = all.length ? { first: all[0].day, last: all.reduce((m, c) => (c.day > m ? c.day : m), all[0].day) } : null;
  const cache = new Map();
  const memo = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };

  function ctxFor(scope) {
    const key = JSON.stringify(scope);
    return memo('ctx' + key, () => {
      const range = { from: scope.from, to: scope.to };
      const pr = prevRange(range.from, range.to);
      const cur = applyScope(all, scope, s, range), prev = applyScope(all, scope, s, pr);
      const files = fileStats(cur.filter((c) => !c.merge), range, s);
      const prevFiles = fileStats(prev.filter((c) => !c.merge), pr, s);
      return { scope, range, prevRange: pr, cur, prev, files, prevFiles, s };
    });
  }
  const riskOf = (ctx) => memo('risk' + JSON.stringify(ctx.scope), () => fileRisk(ctx.files, s, criticality));

  function kpiValues(cs, files, range, ctx) {
    const t = totals(cs, range, ctx);
    const k = knowledge(files, s);
    const risk = fileRisk(files, s, criticality);
    const bf = busFactor([...files.values()], s.thresholds.coverShare);
    return { ...t, concentration: k.share, highRisk: risk.filter((r) => r.level === 'high').length, busFactor: bf.factor };
  }

  function overview(scope) {
    const ctx = ctxFor(scope);
    const now = kpiValues(ctx.cur, ctx.files, ctx.range, ctx), was = kpiValues(ctx.prev, ctx.prevFiles, ctx.prevRange, ctx);
    const bs = buckets(ctx.range.from, ctx.range.to, 12);
    const spark = bs.map((b) => totals(ctx.cur.filter((c) => c.day >= b.from && c.day <= b.to), b, ctx));
    const sparkKeys = new Set(['contributors', 'active', 'repositories', 'commits', 'perActive', 'added', 'deleted', 'net', 'files', 'avgSize', 'medianSize', 'activeDays', 'fixes', 'features', 'refactors', 'revertRate', 'churnRate', 'testChanges', 'docChanges']);
    const kpis = KPIS.map(([key, label, good]) => ({ key, label, good, value: now[key], prev: was[key], change: now[key] != null && was[key] ? (now[key] - was[key]) / Math.abs(was[key]) : null, spark: sparkKeys.has(key) ? spark.map((x) => x[key] ?? 0) : null, small: now.commits < 5 }));
    const weekly = series(ctx.cur, 'week', ctx.range);
    const repoBars = top(countBy(ctx.cur, (c) => c.repo), 20);
    const typeMix = top(countBy(ctx.cur.filter((c) => !c.merge), (c) => c.type), 20).map(([k, v]) => [LABELS[k], v, k]);
    return { kpis, weekly, repoBars, typeMix, changes: notableChanges(ctx), totals: now, prevTotals: was, buckets: bs };
  }

  // Commits, contributors, lines per day/week/month/quarter across the range (empty buckets included).
  function series(cs, unit, range) {
    const keyOf = { day: (d) => d, week: weekOf, month: monthOf, quarter: quarterOf }[unit];
    const keys = [];
    for (let d = range.from; d <= range.to; d = addDays(d, 1)) { const k = keyOf(d); if (keys[keys.length - 1] !== k) keys.push(k); }
    const m = new Map(keys.map((k) => [k, { key: k, commits: 0, add: 0, del: 0, devs: new Set(), files: new Set() }]));
    for (const c of cs) {
      if (c.merge) continue;
      const x = m.get(keyOf(c.day));
      if (!x) continue;
      x.commits++; x.add += c.add; x.del += c.del; x.devs.add(c.dev);
      for (const f of c.files) x.files.add(f.path);
    }
    return [...m.values()].map((x) => ({ key: x.key, commits: x.commits, add: x.add, del: x.del, net: x.add - x.del, contributors: x.devs.size, files: x.files.size }));
  }

  // Developers, repositories and modules whose commits changed by ≥ 50% (and ≥ 10 commits) against the previous period.
  function notableChanges(ctx) {
    const out = [];
    for (const [kind, f] of [['developer', (c) => c.dev], ['repository', (c) => c.repo], ['module', null]]) {
      const count = (cs) => (f ? countBy(cs.filter((c) => !c.merge), f) : countBy(cs.filter((c) => !c.merge).flatMap((c) => [...new Set(c.files.map((x) => x.module))]), (m) => m));
      const a = count(ctx.prev), b = count(ctx.cur);
      for (const k of new Set([...a.keys(), ...b.keys()])) {
        const x = a.get(k) || 0, y = b.get(k) || 0;
        if (Math.abs(y - x) >= 10 && (x === 0 || Math.abs(y - x) / x >= 0.5)) out.push({ kind, name: k, prev: x, now: y, change: x ? (y - x) / x : null });
      }
    }
    return out.sort((p, q) => Math.abs(q.now - q.prev) - Math.abs(p.now - p.prev)).slice(0, 15);
  }

  function activity(scope) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge);
    const weeks = series(ctx.cur, 'week', ctx.range);
    const devWeeks = new Map();
    for (const c of real) { if (!devWeeks.has(c.dev)) devWeeks.set(c.dev, new Set()); devWeeks.get(c.dev).add(weekOf(c.day)); }
    const nWeeks = weeks.length || 1;
    const consistency = [...devWeeks].map(([d, w]) => ({ dev: d, weeks: w.size, share: w.size / nWeeks, commits: real.filter((c) => c.dev === d).length })).sort((a, b) => b.share - a.share);
    const sizeBins = [[1, 10], [11, 50], [51, 200], [201, 500], [501, 2000], [2001, Infinity]];
    const sizeDist = sizeBins.map(([a, b]) => ({ label: b === Infinity ? `${a}+` : `${a}–${b}`, count: real.filter((c) => c.size >= a && c.size <= b).length }));
    const zero = real.filter((c) => c.size === 0).length;
    const perWeek = [...devWeeks.keys()].map((d) => real.filter((c) => c.dev === d).length / nWeeks);
    const freqBins = [[0, 1], [1, 3], [3, 5], [5, 10], [10, Infinity]];
    const freqDist = freqBins.map(([a, b]) => ({ label: b === Infinity ? `${a}+ / week` : `${a}–${b} / week`, count: perWeek.filter((x) => x >= a && x < b).length }));
    const devCommits = top(countBy(real, (c) => c.dev), 100);
    const total = real.length;
    const topN = Math.max(1, Math.ceil(devCommits.length * 0.2));
    const hhi = sum(devCommits, ([, v]) => Math.pow(v / (total || 1), 2));
    const moduleCommits = top(countBy(real.flatMap((c) => [...new Set(c.files.map((f) => f.module))]), (m) => m), 25);
    const repoMonthly = {};
    for (const c of real) { const k = monthOf(c.day); repoMonthly[c.repo] = repoMonthly[c.repo] || {}; repoMonthly[c.repo][k] = (repoMonthly[c.repo][k] || 0) + 1; }
    let net = 0;
    const growth = series(ctx.cur, 'month', ctx.range).map((m) => ({ key: m.key, net: (net += m.net) }));
    return {
      daily: series(ctx.cur, 'day', ctx.range), weekly: weeks, monthly: series(ctx.cur, 'month', ctx.range), quarterly: series(ctx.cur, 'quarter', ctx.range), prevWeekly: series(ctx.prev, 'week', ctx.prevRange),
      consistency, sizeDist, zeroSize: zero, freqDist, devCommits, devLines: top(sumBy(real, (c) => c.dev, (c) => c.size), 100), repoCommits: top(countBy(real, (c) => c.repo), 50), moduleCommits,
      concentration: { top20Share: ratio(sum(devCommits.slice(0, topN), ([, v]) => v), total), topN, hhi, contributors: devCommits.length }, repoMonthly, growth, changes: notableChanges(ctx),
      calendar: Object.fromEntries(countBy(real, (c) => c.day)),
    };
  }

  function types(scope) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge), prevReal = ctx.prev.filter((c) => !c.merge);
    const cur = countBy(real, (c) => c.type), prev = countBy(prevReal, (c) => c.type);
    const all = [...new Set([...cur.keys(), ...prev.keys()])].map((k) => ({ type: k, label: LABELS[k], now: cur.get(k) || 0, prev: prev.get(k) || 0, share: ratio(cur.get(k) || 0, real.length) })).sort((a, b) => b.now - a.now);
    const monthly = {};
    for (const c of real) { const m = monthOf(c.day); monthly[m] = monthly[m] || {}; monthly[m][c.type] = (monthly[m][c.type] || 0) + 1; }
    const byDev = {};
    for (const c of real) { byDev[c.dev] = byDev[c.dev] || {}; byDev[c.dev][c.type] = (byDev[c.dev][c.type] || 0) + 1; }
    const confidence = Object.fromEntries(countBy(real, (c) => c.confidence));
    const review = real.filter((c) => c.confidence === 'low').slice(-200).reverse().map((c) => ({ ...commitRef(c), reason: c.reason, confidence: c.confidence }));
    return { all, monthly, byDev, confidence, review, total: real.length };
  }

  function commitsPage(scope) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge);
    const q = real.map((c) => c.quality);
    const large = real.filter((c) => c.size >= s.largeLines).sort((a, b) => b.size - a.size);
    const monthly = series(ctx.cur, 'month', ctx.range).map((m) => {
      const cs = real.filter((c) => monthOf(c.day) === m.key);
      return { key: m.key, commits: cs.length, large: cs.filter((c) => c.size >= s.largeLines).length, medianSize: median(cs.map((c) => c.size)), quality: ratio(sum(cs, (c) => c.quality.score), cs.length) };
    });
    const sizes = real.map((c) => c.size);
    const mean = ratio(sum(sizes), sizes.length) || 0;
    const sd = Math.sqrt(ratio(sum(sizes, (x) => (x - mean) ** 2), sizes.length) || 0);
    const devQuality = [...countBy(real, (c) => c.dev).keys()].map((d) => { const cs = real.filter((c) => c.dev === d); return { dev: d, commits: cs.length, quality: ratio(sum(cs, (c) => c.quality.score), cs.length), conventional: ratio(cs.filter((c) => c.quality.conventional).length, cs.length), medianSize: median(cs.map((c) => c.size)), large: cs.filter((c) => c.size >= s.largeLines).length }; }).sort((a, b) => b.commits - a.commits);
    return {
      total: real.length, merges: ctx.cur.length - real.length, quality: ratio(sum(q, (x) => x.score), q.length), conventional: ratio(q.filter((x) => x.conventional).length, q.length),
      checks: Object.fromEntries(['length', 'specific', 'reference', 'detail'].map((k) => [k, ratio(q.filter((x) => x.checks[k]).length, q.length)])),
      large: large.slice(0, 50).map(commitRef), largeCount: large.length, hugeCount: real.filter((c) => c.size >= s.hugeLines).length, monthly, sizeMean: mean, sizeSd: sd, sizeCv: ratio(sd, mean), devQuality,
      largeLines: s.largeLines, hugeLines: s.hugeLines,
    };
  }

  function codeChanges(scope) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge);
    const fl = real.flatMap((c) => c.files.map((f) => ({ ...f, day: c.day })));
    const status = Object.fromEntries(countBy(fl, (f) => ({ A: 'created', D: 'deleted', R: 'renamed', M: 'modified' })[f.status] || 'modified'));
    const byLang = top(sumBy(fl, (f) => f.lang, (f) => f.add + f.del), 20);
    const byExt = top(sumBy(fl, (f) => f.ext || '(none)', (f) => f.add + f.del), 25);
    const byKind = top(sumBy(fl, (f) => f.kind, (f) => f.add + f.del), 10);
    return { monthly: series(ctx.cur, 'month', ctx.range), status, byLang, byExt, byKind, excluded: sum(real, (c) => c.excludedFiles), renames: fl.filter((f) => f.status === 'R').slice(-50).reverse().map((f) => ({ from: f.old, to: f.path, day: f.day })) };
  }

  function practices(scope) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge), prevReal = ctx.prev.filter((c) => !c.merge);
    const st = shortTermChurn(ctx.files, s.churnDays), stPrev = shortTermChurn(ctx.prevFiles, s.churnDays);
    const t = totals(ctx.cur, ctx.range, ctx), tp = totals(ctx.prev, ctx.prevRange, ctx);
    const monthly = series(ctx.cur, 'month', ctx.range).map((m) => {
      const cs = real.filter((c) => monthOf(c.day) === m.key);
      const testL = sum(cs, (c) => sum(c.files.filter((f) => f.kind === 'testing'), (f) => f.add + f.del)), prodL = sum(cs, (c) => sum(c.files.filter((f) => f.kind === 'code'), (f) => f.add + f.del));
      return { key: m.key, commits: cs.length, fixes: cs.filter((c) => c.type === 'bugfix').length, reverts: cs.filter((c) => c.type === 'revert').length, add: m.add, del: m.del,
        tests: cs.filter((c) => c.files.some((f) => f.kind === 'testing')).length, docs: cs.filter((c) => c.files.some((f) => f.kind === 'documentation')).length,
        features: cs.filter((c) => c.type === 'feature').length, refactors: cs.filter((c) => c.type === 'refactor').length, testRatio: ratio(testL, prodL) };
    });
    const files = [...ctx.files.values()];
    const corrective = files.filter((f) => f.fixes >= 2).sort((a, b) => b.fixes - a.fixes).slice(0, 30).map((f) => ({ path: f.path, module: f.module, fixes: f.fixes, changes: f.changes, owner: f.owner }));
    const repeated = files.filter((f) => f.changes >= s.minFileChanges).sort((a, b) => b.changes - a.changes).slice(0, 30).map((f) => ({ path: f.path, module: f.module, changes: f.changes, contributors: f.contributors, lines: f.add + f.del }));
    const reverts = real.filter((c) => c.type === 'revert').map((c) => { const target = c.reverts && all.find((x) => x.hash.startsWith(c.reverts)); return { ...commitRef(c), target: target ? commitRef(target) : null, sameAuthor: target ? target.dev === c.dev : null }; }).reverse();
    const revertFiles = files.filter((f) => f.reverts >= 2).sort((a, b) => b.reverts - a.reverts).slice(0, 20).map((f) => ({ path: f.path, reverts: f.reverts, changes: f.changes }));
    const testL = sum(real, (c) => sum(c.files.filter((f) => f.kind === 'testing'), (f) => f.add + f.del)), prodL = sum(real, (c) => sum(c.files.filter((f) => f.kind === 'code'), (f) => f.add + f.del));
    const testLp = sum(prevReal, (c) => sum(c.files.filter((f) => f.kind === 'testing'), (f) => f.add + f.del)), prodLp = sum(prevReal, (c) => sum(c.files.filter((f) => f.kind === 'code'), (f) => f.add + f.del));
    const devTests = top(countBy(real.filter((c) => c.files.some((f) => f.kind === 'testing')), (c) => c.dev), 30);
    const devDocs = top(countBy(real.filter((c) => c.files.some((f) => f.kind === 'documentation')), (c) => c.dev), 30);
    const moduleChurn = top(st.byModule, 20).map(([m, l]) => { const add = sum(files.filter((f) => f.module === m), (f) => f.add); return { module: m, lines: l, share: ratio(l, add) }; });
    const featureNoDocs = monthly.filter((m) => m.features >= 5 && m.docs === 0).map((m) => m.key);
    return {
      totals: t, prevTotals: tp, churn: { rate: t.churnRate, prevRate: tp.churnRate, shortTerm: st.lines, shortTermRate: ratio(st.lines, t.added), prevShortTermRate: ratio(stPrev.lines, tp.added), revisitShare: st.revisitShare, ownRevisitShare: st.ownRevisitShare, days: s.churnDays, moduleChurn, devChurn: top(st.byDev, 20) },
      monthly, corrective, repeated, reverts, revertFiles, testing: { commits: t.testChanges, prevCommits: tp.testChanges, share: ratio(t.testChanges, real.length), prevShare: ratio(tp.testChanges, prevReal.length), ratio: ratio(testL, prodL), prevRatio: ratio(testLp, prodLp), devTests },
      docs: { commits: t.docChanges, prevCommits: tp.docChanges, share: ratio(t.docChanges, real.length), devDocs, featureNoDocs },
      refactor: { commits: t.refactors, prevCommits: tp.refactors, devs: top(countBy(real.filter((c) => c.type === 'refactor'), (c) => c.dev), 20) },
    };
  }

  function ownershipPage(scope, method = 'volume') {
    const ctx = ctxFor(scope);
    const groups = [...ownership(ctx.files).values()].filter((g) => g.changes >= Math.min(s.minModuleChanges, 3)).sort((a, b) => b.volume - a.volume);
    const prevGroups = ownership(ctx.prevFiles);
    const devTotals = new Map();
    for (const g of groups) for (const [d, v] of g.shares[method]) devTotals.set(d, (devTotals.get(d) || 0) + v);
    const devs = top(devTotals, 14).map(([d]) => d);
    const matrix = groups.slice(0, 40).map((g) => ({ module: g.key, changes: g.changes, files: g.files, contributors: g.contributors, criticality: criticality[g.key] || 'normal', cells: devs.map((d) => (g.shares[method].find((x) => x[0] === d) || [d, 0])[1]), others: 1 - sum(devs, (d) => (g.shares[method].find((x) => x[0] === d) || [d, 0])[1]) }));
    const repoGroups = [...ownership(ctx.files, 'repo').values()].map((g) => ({ repo: g.key, shares: g.shares[method].slice(0, 6), contributors: g.contributors }));
    const changes = groups.map((g) => { const p = prevGroups.get(g.key); return p && p.primary && g.primary && p.primary[0] !== g.primary[0] ? { module: g.key, from: p.primary[0], fromShare: p.primary[1], to: g.primary[0], toShare: g.primary[1] } : null; }).filter(Boolean);
    return { method, devs, matrix, repoGroups, changes, modules: groups.length };
  }

  function knowledgePage(scope) {
    const ctx = ctxFor(scope);
    const groups = [...ownership(ctx.files).values()].filter((g) => g.changes >= s.minModuleChanges).sort((a, b) => b.volume - a.volume);
    const th = s.thresholds;
    const allTime = memo('allfiles', () => fileStats(all.filter((c) => !c.merge && !c.bot && !c.dup), { from: dataRange ? dataRange.first : scope.from, to: scope.to }, s));
    const lastChange = new Map();
    for (const f of allTime.values()) if (!lastChange.has(f.module) || f.last > lastChange.get(f.module)) lastChange.set(f.module, f.last);
    const stale = [...lastChange].filter(([, d]) => daysBetween(d, scope.to) > 180).sort((a, b) => (a[1] < b[1] ? -1 : 1)).slice(0, 30).map(([m, d]) => ({ module: m, last: d, criticality: criticality[m] || 'normal' }));
    const rows = groups.map((g) => ({ module: g.key, criticality: criticality[g.key] || 'normal', changes: g.changes, files: g.files, contributors: g.contributors, active: g.recentDevs.size,
      primary: g.primary, secondary: g.secondary, single: !g.secondary || g.secondary[1] < 0.1, silo: g.primary && g.primary[1] >= th.concentrationShare, noActiveSecondary: g.recentDevs.size <= 1,
      bus: busFactor([...ctx.files.values()].filter((f) => f.module === g.key), th.coverShare).factor }));
    const recs = [];
    for (const r of rows.filter((x) => x.silo || x.noActiveSecondary).slice(0, 12)) {
      const backup = r.secondary ? r.secondary[0] : null;
      recs.push({ module: r.module, criticality: r.criticality, owner: r.primary && r.primary[0], share: r.primary && r.primary[1],
        text: backup ? `Pair ${r.primary[0]} with ${backup} on ${r.module}; ${backup} has ${pct(r.secondary[1])} of its recent changes and could become the backup maintainer.` : `Nobody besides ${r.primary[0]} has a meaningful share of ${r.module}. Pick a backup maintainer and plan a walkthrough or pairing.`,
        docs: `Write or refresh documentation for ${r.module} (${r.files} files changed in this period).` });
    }
    const k = knowledge(ctx.files, s);
    return { rows, stale, recs, concentration: k, team: busFactor([...ctx.files.values()], th.coverShare) };
  }

  function busPage(scope) {
    const ctx = ctxFor(scope);
    const fl = [...ctx.files.values()];
    const th = s.thresholds;
    const repos = [...new Set(fl.map((f) => f.repo))].map((r) => ({ repo: r, ...busFactor(fl.filter((f) => f.repo === r), th.coverShare) }));
    const mods = [...new Set(fl.map((f) => f.module))].map((m) => { const x = fl.filter((f) => f.module === m); return { module: m, changes: sum(x, (f) => f.changes), criticality: criticality[m] || 'normal', ...busFactor(x, th.coverShare) }; })
      .filter((m) => m.changes >= s.minModuleChanges).sort((a, b) => a.factor - b.factor || b.changes - a.changes);
    return { team: busFactor(fl, th.coverShare), prevTeam: busFactor([...ctx.prevFiles.values()], th.coverShare), repos, modules: mods.slice(0, 60), cover: th.coverShare };
  }

  function collaboration(scope) {
    const ctx = ctxFor(scope);
    const fl = [...ctx.files.values()];
    const devs = top(countBy(ctx.cur.filter((c) => !c.merge), (c) => c.dev), 16).map(([d]) => d);
    const idx = new Map(devs.map((d, i) => [d, i]));
    const shared = devs.map(() => devs.map(() => 0));
    const seq = devs.map(() => devs.map(() => 0));
    for (const f of fl) {
      const ds = [...f.devs.keys()].filter((d) => idx.has(d));
      for (const a of ds) for (const b of ds) if (a !== b) shared[idx.get(a)][idx.get(b)]++;
      const h = [...f.history].sort((x, y) => (x.day < y.day ? -1 : 1));
      for (let i = 1; i < h.length; i++) if (h[i].dev !== h[i - 1].dev && idx.has(h[i].dev) && idx.has(h[i - 1].dev) && daysBetween(h[i - 1].day, h[i].day) <= 14) seq[idx.get(h[i - 1].dev)][idx.get(h[i].dev)]++;
    }
    const groups = ownership(ctx.files);
    const mods = [...groups.values()].sort((a, b) => b.volume - a.volume).slice(0, 20);
    const devModule = devs.map((d) => mods.map((g) => (g.shares.volume.find((x) => x[0] === d) || [d, 0])[1]));
    // Contributions to modules mostly maintained by someone else before this period.
    const before = memo('before' + scope.from, () => ownership(fileStats(all.filter((c) => !c.merge && !c.bot && !c.dup && c.day < scope.from), { from: '0000-01-01', to: scope.from }, s)));
    const others = devs.map((d) => {
      const mine = [...groups.values()].filter((g) => g.by.volume.get(d) && before.get(g.key) && before.get(g.key).primary && before.get(g.key).primary[0] !== d && before.get(g.key).primary[1] >= 0.5);
      return { dev: d, modules: mine.map((g) => g.key), count: mine.length };
    }).filter((x) => x.count);
    const coauthored = ctx.cur.filter((c) => c.coauthors.length).map((c) => ({ ...commitRef(c), coauthors: c.coauthors }));
    const isolated = [...groups.values()].filter((g) => g.changes >= s.minModuleChanges && g.contributors === 1).map((g) => ({ module: g.key, dev: g.primary[0], changes: g.changes }));
    const cross = top(countBy([...new Set(ctx.cur.map((c) => c.dev + '\x1f' + c.repo))], (k) => k.split('\x1f')[0]), 50).filter(([, n]) => n > 1);
    const monthly = series(ctx.cur, 'month', ctx.range).map((m) => {
      const fs = fileStats(ctx.cur.filter((c) => !c.merge && monthOf(c.day) === m.key), ctx.range, s);
      return { key: m.key, sharedFiles: [...fs.values()].filter((f) => f.contributors > 1).length, files: fs.size };
    });
    return { devs, shared, seq, modules: mods.map((g) => g.key), devModule, others, coauthored, isolated, cross, monthly };
  }

  function repositories(scope) {
    const ctx = ctxFor(scope);
    const names = [...new Set([...ctx.cur, ...ctx.prev].map((c) => c.repo))];
    const st = shortTermChurn(ctx.files, s.churnDays);
    return names.map((r) => {
      const cs = ctx.cur.filter((c) => c.repo === r), ps = ctx.prev.filter((c) => c.repo === r);
      const t = totals(cs, ctx.range, ctx), tp = totals(ps, ctx.prevRange, ctx);
      const fl = [...ctx.files.values()].filter((f) => f.repo === r);
      const recentFrom = addDays(ctx.range.to, -s.activeWindowDays);
      const maint = new Set(cs.filter((c) => c.day >= recentFrom && !c.merge).map((c) => c.dev));
      const real = cs.filter((c) => !c.merge);
      const stl = sum(fl.flatMap((f) => { const h = [...f.history].sort((a, b) => (a.day < b.day ? -1 : 1)); const o = []; for (let i = 1; i < h.length; i++) if (daysBetween(h[i - 1].day, h[i].day) <= s.churnDays) o.push(Math.min(h[i - 1].add, h[i].del)); return o; }));
      return { repo: r, ...t, prev: tp, maintainers: maint.size, maintainerNames: [...maint], shortTermRate: ratio(stl, t.added), largeShare: ratio(t.large, real.length), prevLargeShare: ratio(tp.large, ps.filter((c) => !c.merge).length),
        deps: real.filter((c) => c.type === 'dependencies').length, bus: busFactor(fl, s.thresholds.coverShare), growth: series(cs, 'month', ctx.range).map((m) => ({ key: m.key, net: m.net, commits: m.commits })), _st: st.lines };
    });
  }

  function modules(scope) {
    const ctx = ctxFor(scope);
    const groups = ownership(ctx.files), prev = ownership(ctx.prevFiles);
    const risk = riskOf(ctx);
    const fl = [...ctx.files.values()];
    const st = shortTermChurn(ctx.files, s.churnDays);
    return [...groups.values()].filter((g) => g.changes >= 3).map((g) => {
      const fs = fl.filter((f) => f.module === g.key);
      const add = sum(fs, (f) => f.add), del = sum(fs, (f) => f.del);
      const rk = risk.filter((r) => r.module === g.key);
      const p = prev.get(g.key);
      return { module: g.key, repo: fs[0] && fs[0].repo, criticality: criticality[g.key] || 'normal', changes: g.changes, prevChanges: p ? p.changes : 0, files: g.files, add, del, churn: ratio(del, add), shortTerm: ratio(st.byModule.get(g.key) || 0, add),
        fixes: sum(fs, (f) => f.fixes), reverts: sum(fs, (f) => f.reverts), contributors: g.contributors, active: g.recentDevs.size, primary: g.primary, secondary: g.secondary, last: g.last,
        bus: busFactor(fs, s.thresholds.coverShare).factor, highRisk: rk.filter((r) => r.level === 'high').length, riskScore: rk.length ? Math.max(...rk.map((r) => r.score)) : 0 };
    }).sort((a, b) => b.riskScore - a.riskScore || b.changes - a.changes);
  }

  function hotspots(scope) {
    const ctx = ctxFor(scope);
    return riskOf(ctx).slice(0, 150);
  }

  // ---- people
  function members(scope) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge), prevReal = ctx.prev.filter((c) => !c.merge);
    const devs = new Set(real.map((c) => c.dev));
    const teamOf = (d) => ((s.teams || []).find((t) => t.members.includes(d)) || {}).name || '';
    const nWeeks = Math.max(1, Math.ceil((daysBetween(ctx.range.from, ctx.range.to) + 1) / 7));
    return [...devs].map((d) => {
      const cs = real.filter((c) => c.dev === d), ps = prevReal.filter((c) => c.dev === d);
      const mods = new Set(cs.flatMap((c) => c.files.map((f) => f.module)));
      return { dev: d, team: teamOf(d), commits: cs.length, prevCommits: ps.length, activeDays: new Set(cs.map((c) => c.day)).size, weeksActive: new Set(cs.map((c) => weekOf(c.day))).size / nWeeks,
        add: sum(cs, (c) => c.add), del: sum(cs, (c) => c.del), medianSize: median(cs.map((c) => c.size)), modules: mods.size, repos: new Set(cs.map((c) => c.repo)).size,
        fixes: cs.filter((c) => c.type === 'bugfix').length, tests: cs.filter((c) => c.files.some((f) => f.kind === 'testing')).length, last: cs.length ? cs[cs.length - 1].day : null,
        weekly: series(cs, 'week', ctx.range).map((w) => w.commits) };
    }).sort((a, b) => a.dev.localeCompare(b.dev));
  }

  function profile(scope, dev) {
    const ctx = ctxFor(scope);
    const mine = all.filter((c) => c.dev === dev && !c.bot && !c.dup);
    const real = ctx.cur.filter((c) => !c.merge && c.dev === dev), prevReal = ctx.prev.filter((c) => !c.merge && c.dev === dev);
    const teamReal = ctx.cur.filter((c) => !c.merge);
    const emails = top(countBy(mine, (c) => c.email), 20).map(([e, n]) => ({ email: e, commits: n }));
    const names = top(countBy(mine, (c) => c.name), 20).map(([e, n]) => ({ name: e, commits: n }));
    const fl = real.flatMap((c) => c.files.map((f) => ({ ...f, day: c.day, type: c.type })));
    const langs = top(sumBy(fl, (f) => f.lang, (f) => f.add + f.del), 8);
    const modVol = sumBy(fl, (f) => f.module, (f) => f.add + f.del);
    const mods = top(modVol, 15);
    const groups = ownership(ctx.files);
    const shareIn = (m) => ((groups.get(m) && groups.get(m).shares.volume.find((x) => x[0] === dev)) || [dev, 0])[1];
    const repoTotals = countBy(teamReal, (c) => c.repo);
    const repos = top(countBy(real, (c) => c.repo), 20).map(([r, n]) => ({ repo: r, commits: n, share: ratio(n, repoTotals.get(r)) }));
    const t = totals(real, ctx.range, ctx), tp = totals(prevReal, ctx.prevRange, ctx);
    const nWeeks = Math.max(1, (daysBetween(ctx.range.from, ctx.range.to) + 1) / 7);
    const typeNow = countBy(real, (c) => c.type), typePrev = countBy(prevReal, (c) => c.type);
    const typesList = [...new Set([...typeNow.keys(), ...typePrev.keys()])].map((k) => ({ type: k, label: LABELS[k], now: typeNow.get(k) || 0, prev: typePrev.get(k) || 0, conf: Object.fromEntries(countBy(real.filter((c) => c.type === k), (c) => c.confidence)) })).sort((a, b) => b.now - a.now);
    const topFiles = top(countBy(fl, (f) => f.path), 15).map(([p, n]) => ({ path: p, changes: n, hot: (ctx.files.get(p) || {}).changes >= 10 }));
    const prevMods = new Set(prevReal.flatMap((c) => c.files.map((f) => f.module)));
    const curMods = new Set(fl.map((f) => f.module));
    const newMods = [...curMods].filter((m) => !prevMods.has(m) && (modVol.get(m) || 0) >= 50);
    const droppedMods = [...prevMods].filter((m) => !curMods.has(m));
    const totalVol = sum([...modVol.values()]);
    const entropy = totalVol ? -sum([...modVol.values()], (v) => (v / totalVol) * Math.log(v / totalVol)) : 0;
    const diversity = modVol.size > 1 ? entropy / Math.log(modVol.size) : 0;
    const owned = [...groups.values()].filter((g) => g.primary && g.primary[0] === dev && g.changes >= s.minModuleChanges).map((g) => ({ module: g.key, share: g.primary[1], changes: g.changes }));
    const risk = riskOf(ctx);
    const hotTouched = risk.filter((r) => r.level !== 'low' && ctx.files.get(r.path) && ctx.files.get(r.path).devs.has(dev)).slice(0, 10);
    const windows = [30, 60, 90, 180, 365].map((n) => {
      const from = addDays(scope.to, -n + 1), pf = addDays(from, -n), pt = addDays(from, -1);
      const w = mine.filter((c) => !c.merge && c.day >= from && c.day <= scope.to), wp = mine.filter((c) => !c.merge && c.day >= pf && c.day <= pt);
      return { days: n, commits: w.length, prevCommits: wp.length, lines: sum(w, (c) => c.size), activeDays: new Set(w.map((c) => c.day)).size, modules: new Set(w.flatMap((c) => c.files.map((f) => f.module))).size };
    });
    const largest = [...real].sort((a, b) => b.size - a.size).slice(0, 5).map(commitRef);
    const teamMedianCommits = median([...countBy(teamReal, (c) => c.dev).values()]);
    const timeline = series(mine.filter((c) => c.day <= scope.to), 'month', { from: mine.length ? mine[0].day : scope.from, to: scope.to }).slice(-24);
    const prof = {
      dev, emails, names, first: mine.length ? mine[0].day : null, last: mine.length ? mine[mine.length - 1].day : null, repos, langs, modules: mods.map(([m, v]) => ({ module: m, lines: v, share: shareIn(m) })),
      totals: t, prevTotals: tp, perWeek: real.length / nWeeks, perMonth: real.length / Math.max(1, nWeeks / 4.345), weeksActive: new Set(real.map((c) => weekOf(c.day))).size / Math.ceil(nWeeks),
      weekly: series(real, 'week', ctx.range), monthly: series(real, 'month', ctx.range), timeline, types: typesList, topFiles, newMods, droppedMods, diversity, crossModule: curMods.size, crossRepo: repos.length,
      owned, hotTouched, windows, largest, teamMedianCommits, calendar: Object.fromEntries(countBy(real, (c) => c.day)),
      contributions: { tests: real.filter((c) => c.files.some((f) => f.kind === 'testing')).length, docs: real.filter((c) => c.files.some((f) => f.kind === 'documentation')).length, refactors: typeNow.get('refactor') || 0, maintenance: (typeNow.get('maintenance') || 0) + (typeNow.get('dependencies') || 0) + (typeNow.get('configuration') || 0) },
    };
    prof.summary = summarize(prof, real, ctx);
    return prof;
  }

  // Evidence-based statements for a profile. Each carries the numbers and commits it rests on.
  function summarize(p, real, ctx) {
    const out = [];
    const refs = (cs) => cs.slice(0, 5).map(commitRef);
    const add = (section, text, evidence, commits = []) => out.push({ section, text, evidence, commits });
    if (!real.length) { add('Context needed', `No commits by ${p.dev} in this period.`, 'Commits in period: 0.'); return out; }
    add('Key contributions', `${p.totals.commits} commits across ${p.crossModule} modules and ${p.crossRepo} repositories, changing ${p.totals.added + p.totals.deleted} lines.`, `Period ${ctx.range.from} – ${ctx.range.to}.`, refs([...real].sort((a, b) => b.size - a.size)));
    if (p.owned.length) add('Demonstrated experience', `Main contributor to ${p.owned.slice(0, 4).map((o) => `${o.module} (${pct(o.share)})`).join(', ')}.`, 'Share of change volume in each module in this period.', refs(real.filter((c) => c.files.some((f) => p.owned.some((o) => o.module === f.module)))));
    const feats = real.filter((c) => c.type === 'feature');
    if (feats.length >= 3) add('Notable work', `${feats.length} commits classified as features.`, 'Estimated from commit messages and files.', refs(feats));
    if (p.contributions.refactors >= 5) add('Worth recognizing', `${p.contributions.refactors} refactoring commits.`, 'Estimated from commit messages.', refs(real.filter((c) => c.type === 'refactor')));
    if (p.contributions.tests >= 5) add('Worth recognizing', `${p.contributions.tests} commits touched test files.`, 'Commits changing files under test folders or named *.test / *.spec.', refs(real.filter((c) => c.files.some((f) => f.kind === 'testing'))));
    if (p.contributions.docs >= 3) add('Worth recognizing', `${p.contributions.docs} commits updated documentation.`, 'Commits changing Markdown, docs folders, README or CHANGELOG.', refs(real.filter((c) => c.files.some((f) => f.kind === 'documentation'))));
    if (p.newMods.length) add('Change in pattern', `Started working in ${p.newMods.slice(0, 5).join(', ')} this period.`, 'Modules with at least 50 lines changed now and none in the previous period.', refs(real.filter((c) => c.files.some((f) => p.newMods.includes(f.module)))));
    if (p.droppedMods.length >= 3) add('Change in pattern', `No changes this period in ${p.droppedMods.length} modules worked on in the previous period (${p.droppedMods.slice(0, 4).join(', ')}).`, 'Module lists, previous vs current period.');
    const pc = p.prevTotals.commits ? (p.totals.commits - p.prevTotals.commits) / p.prevTotals.commits : null;
    if (pc != null && Math.abs(pc) >= 0.5 && p.prevTotals.commits >= 10) add('Context needed', `Commits ${pc > 0 ? 'rose' : 'fell'} from ${p.prevTotals.commits} to ${p.totals.commits} against the previous period. Git cannot say why (scope, leave, reviews, work outside git).`, 'Commit counts, previous vs current period.');
    const silo = p.owned.filter((o) => o.share >= ctx.s.thresholds.concentrationShare);
    if (silo.length) add('Knowledge sharing', `Holds ${silo.map((o) => `${pct(o.share)} of ${o.module}`).join(', ')}. A good candidate to pair with someone or document these areas.`, 'Ownership share by change volume.');
    if (p.hotTouched.length) add('Development opportunity', `Works in ${p.hotTouched.length} files flagged as maintenance hotspots (${p.hotTouched.slice(0, 3).map((h) => h.path.split('/').pop()).join(', ')}). Could lead a cleanup.`, 'File risk factors in Repository Health.');
    const fixes = real.filter((c) => c.type === 'bugfix');
    if (fixes.length >= 5) add('One-on-one topic', `${fixes.length} bug-fix commits (${pct(fixes.length / real.length)}). Ask which areas generate the fixes; it is not evidence of who caused them.`, 'Estimated from commit messages.', refs(fixes));
    const large = real.filter((c) => c.size >= ctx.s.hugeLines);
    if (large.length) add('One-on-one topic', `${large.length} very large commits (≥ ${ctx.s.hugeLines} lines). Ask whether splitting them would help reviews.`, 'Commit size = lines added + deleted in included files.', refs(large));
    add('Context needed', 'Business impact, complexity, delivery, collaboration and work outside git are not visible here. Add them in Performance Reviews.', 'Git history only.');
    return out;
  }

  function compare(scope, kind, names) {
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge), prevReal = ctx.prev.filter((c) => !c.merge);
    const pick = kind === 'repository' ? (c) => [c.repo] : kind === 'module' ? (c) => [...new Set(c.files.map((f) => f.module))] : (c) => [c.dev];
    const metricsOf = (cs, range) => {
      const t = totals(cs, range, ctx);
      const fl = fileStats(cs, range, s);
      const mods = countBy(cs.flatMap((c) => [...new Set(c.files.map((f) => f.module))]), (m) => m);
      const tv = sum([...mods.values()]);
      const ent = tv && mods.size > 1 ? -sum([...mods.values()], (v) => (v / tv) * Math.log(v / tv)) / Math.log(mods.size) : 0;
      const nWeeks = Math.max(1, Math.ceil((daysBetween(range.from, range.to) + 1) / 7));
      return { commits: t.commits, lines: t.added + t.deleted, added: t.added, deleted: t.deleted, medianSize: t.medianSize, churn: t.churnRate, shortTerm: ratio(shortTermChurn(fl, s.churnDays).lines, t.added),
        consistency: new Set(cs.map((c) => weekOf(c.day))).size / nWeeks, fixes: t.fixes, features: t.features, refactors: t.refactors, tests: t.testChanges, docs: t.docChanges,
        modules: mods.size, diversity: ent, shared: [...fl.values()].filter((f) => f.contributors > 1).length, weekly: series(cs, 'week', range).map((w) => w.commits) };
    };
    const list = (names || []).map((n) => ({ name: n, now: metricsOf(real.filter((c) => pick(c).includes(n)), ctx.range), prev: metricsOf(prevReal.filter((c) => pick(c).includes(n)), ctx.prevRange) }));
    let teamMedian = null;
    if (kind === 'developer') {
      const devs = [...new Set(real.map((c) => c.dev))].map((d) => metricsOf(real.filter((c) => c.dev === d), ctx.range));
      teamMedian = Object.fromEntries(Object.keys(devs[0] || {}).filter((k) => k !== 'weekly').map((k) => [k, median(devs.map((x) => x[k]))]));
    }
    const options = kind === 'repository' ? [...new Set(real.map((c) => c.repo))] : kind === 'module' ? top(countBy(real.flatMap((c) => [...new Set(c.files.map((f) => f.module))]), (m) => m), 80).map(([m]) => m) : [...new Set(real.map((c) => c.dev))].sort();
    return { kind, list, teamMedian, options };
  }

  // Review preparation: git evidence per dimension. Manual data is stored and merged elsewhere.
  function review(scope, dev) {
    const p = profile(scope, dev);
    const ctx = ctxFor(scope);
    const real = ctx.cur.filter((c) => !c.merge && c.dev === dev);
    const refs = (cs) => cs.slice(0, 6).map(commitRef);
    const confidence = real.length >= 30 ? 'medium' : real.length >= 5 ? 'low' : 'very low';
    const dim = (key, label, evidence, metrics, commits, positives, discuss, missing) => ({ key, label, evidence, metrics, commits, positives, discuss, missing, confidence });
    const q = practices({ ...scope, devs: [dev] });
    return { dev, profile: p, dims: [
      dim('contributions', 'Engineering contributions', `${p.totals.commits} commits, ${p.totals.added + p.totals.deleted} lines changed, in ${p.crossRepo} repositories.`, { commits: p.totals.commits, prevCommits: p.prevTotals.commits, medianSize: p.totals.medianSize }, refs([...real].sort((a, b) => b.size - a.size)),
        p.summary.filter((x) => x.section === 'Key contributions' || x.section === 'Notable work').map((x) => x.text), ['Which of these changes had the most business impact?'], 'Business impact and task complexity are not in git.'),
      dim('ownership', 'Technical ownership', p.owned.length ? `Main contributor to ${p.owned.length} modules.` : 'Not the main contributor to any module with enough changes.', { owned: p.owned.length }, refs(real.filter((c) => c.files.some((f) => p.owned.some((o) => o.module === f.module)))),
        p.owned.slice(0, 4).map((o) => `${o.module}: ${pct(o.share)} of change volume`), p.owned.length ? ['Who else could maintain these modules?'] : [], 'Ownership is history of changes, not responsibility.'),
      dim('maintenance', 'Maintenance and refactoring', `${p.contributions.refactors} refactoring and ${p.contributions.maintenance} maintenance commits (estimated).`, { refactors: p.contributions.refactors, maintenance: p.contributions.maintenance }, refs(real.filter((c) => ['refactor', 'maintenance', 'dependencies'].includes(c.type))),
        p.contributions.refactors >= 5 ? ['Sustained refactoring work'] : [], [], 'Classification is estimated from messages.'),
      dim('testing', 'Testing contributions', `${p.contributions.tests} commits touched test files.`, { tests: p.contributions.tests, teamTestShare: q.testing.share }, refs(real.filter((c) => c.files.some((f) => f.kind === 'testing'))),
        p.contributions.tests >= 5 ? ['Regular test changes'] : [], p.contributions.tests === 0 ? ['How are this person\'s changes tested?'] : [], 'Test coverage and test quality are not in git.'),
      dim('documentation', 'Documentation contributions', `${p.contributions.docs} commits touched documentation.`, { docs: p.contributions.docs }, refs(real.filter((c) => c.files.some((f) => f.kind === 'documentation'))), p.contributions.docs >= 3 ? ['Keeps documentation up to date'] : [], [], 'Documentation outside the repository (wiki, Confluence) is not visible.'),
      dim('crossModule', 'Cross-module involvement', `${p.crossModule} modules; diversity ${(p.diversity * 100).toFixed(0)} / 100.`, { modules: p.crossModule, diversity: p.diversity, newModules: p.newMods.length }, refs(real.filter((c) => c.files.some((f) => p.newMods.includes(f.module)))),
        p.newMods.length ? [`Expanded into ${p.newMods.slice(0, 3).join(', ')}`] : [], [], 'Breadth is not better or worse by itself.'),
      dim('knowledge', 'Knowledge distribution', p.owned.filter((o) => o.share >= 0.75).length ? `Sole main contributor (≥ 75%) in ${p.owned.filter((o) => o.share >= 0.75).length} modules.` : 'No module where this person holds ≥ 75% of changes.', {}, [], [], p.owned.filter((o) => o.share >= 0.75).length ? ['Plan knowledge transfer for these modules'] : [], 'Mentoring and pairing are not visible in git.'),
      dim('practices', 'Engineering practices', `Message quality ${(ratio(sum(real, (c) => c.quality.score), real.length) || 0).toFixed(1)} / 4; ${pct(ratio(real.filter((c) => c.quality.conventional).length, real.length))} Conventional Commits; median commit ${p.totals.medianSize ?? '—'} lines.`, {}, refs(real.filter((c) => c.size >= s.hugeLines)),
        [], real.filter((c) => c.size >= s.hugeLines).length ? ['Very large commits: could they be split?'] : [], 'Code review quality is not in git.'),
      dim('trends', 'Historical contribution trends', p.windows.map((w) => `${w.days} days: ${w.commits} commits (previous ${w.prevCommits})`).join('; ') + '.', {}, [], [], [], 'Leave, onboarding and non-coding work explain many changes; ask first.'),
      dim('achievements', 'Notable technical achievements', p.largest.length ? `Largest changes: ${p.largest.slice(0, 3).map((c) => `${c.subject.slice(0, 60)} (${c.size} lines)`).join('; ')}.` : 'No commits in this period.', {}, p.largest, [], ['What was hardest about these changes?'], 'Size is not significance; confirm with the person.'),
    ] };
  }

  function drill(scope, d = {}) {
    const ctx = ctxFor(scope);
    let cs = ctx.cur;
    if (d.prev) cs = ctx.prev;
    if (d.dev) cs = cs.filter((c) => c.dev === d.dev);
    if (d.repo) cs = cs.filter((c) => c.repo === d.repo);
    if (d.module) cs = cs.filter((c) => c.files.some((f) => f.module === d.module));
    if (d.file) cs = cs.filter((c) => c.files.some((f) => f.path === d.file));
    if (d.type) cs = cs.filter((c) => c.type === d.type);
    if (d.day) cs = cs.filter((c) => c.day === d.day);
    if (d.week) cs = cs.filter((c) => weekOf(c.day) === d.week);
    if (d.month) cs = cs.filter((c) => monthOf(c.day) === d.month);
    if (d.kind === 'large') cs = cs.filter((c) => c.size >= s.largeLines);
    if (d.kind === 'huge') cs = cs.filter((c) => c.size >= s.hugeLines);
    if (d.kind === 'tests') cs = cs.filter((c) => c.files.some((f) => f.kind === 'testing'));
    if (d.kind === 'docs') cs = cs.filter((c) => c.files.some((f) => f.kind === 'documentation'));
    if (d.kind === 'coauthored') cs = cs.filter((c) => c.coauthors.length);
    if (d.ids) { const ids = new Set(d.ids); cs = all.filter((c) => ids.has(c.id)); }
    if (d.kind !== 'all-types') cs = cs.filter((c) => !c.merge || d.type === 'merge');
    const list = [...cs].reverse();
    return { total: list.length, commits: list.slice(0, 500).map((c) => ({ ...commitRef(c), id: c.id, email: c.email, body: c.body.slice(0, 600), confidence: c.confidence, reason: c.reason, coauthors: c.coauthors,
      files: c.files.slice(0, 40).map((f) => ({ path: f.path, old: f.old, add: f.add, del: f.del, status: f.status })), moreFiles: Math.max(0, c.files.length - 40) })) };
  }

  function search(q) {
    q = String(q || '').trim().toLowerCase();
    if (q.length < 2) return [];
    const out = [];
    const devs = [...new Set(all.map((c) => c.dev))].filter((d) => d.toLowerCase().includes(q)).slice(0, 6);
    for (const d of devs) out.push({ kind: 'developer', label: d });
    const mods = new Set(), files = new Set();
    for (const c of all) for (const f of c.files) { if (mods.size < 6 && f.module.toLowerCase().includes(q)) mods.add(f.module); if (files.size < 8 && f.path.toLowerCase().includes(q)) files.add(f.path); }
    for (const m of mods) out.push({ kind: 'module', label: m });
    for (const f of files) out.push({ kind: 'file', label: f });
    const cm = all.filter((c) => c.hash.startsWith(q) || c.subject.toLowerCase().includes(q)).slice(-8).reverse();
    for (const c of cm) out.push({ kind: 'commit', label: `${c.hash.slice(0, 8)} ${c.subject.slice(0, 70)}`, id: c.id, day: c.day });
    return out;
  }

  // Values for filter dropdowns.
  function options() {
    const real = all.filter((c) => !c.bot);
    const mods = top(countBy(real.flatMap((c) => [...new Set(c.files.map((f) => f.module))]), (m) => m), 300).map(([m]) => m).sort();
    return {
      repos: [...new Set(all.map((c) => c.repo))].sort(), branches: [...new Set(all.map((c) => c.branch).filter(Boolean))].sort(), devs: [...new Set(real.map((c) => c.dev))].sort((a, b) => a.localeCompare(b)),
      teams: (s.teams || []).map((t) => t.name), modules: mods, langs: top(countBy(real.flatMap((c) => c.files.map((f) => f.lang)), (l) => l), 40).map(([l]) => l),
      exts: top(countBy(real.flatMap((c) => c.files.map((f) => f.ext).filter(Boolean)), (e) => e), 50).map(([e]) => e), types: Object.keys(LABELS), range: dataRange,
    };
  }

  // Identities seen: raw name and email → developer, with commit counts, for the identity mapping screen.
  function identities() {
    const m = new Map();
    for (const c of all) {
      const k = c.name + '\x1f' + c.email;
      const x = m.get(k) || { name: c.name, email: c.email, dev: c.dev, bot: c.bot, commits: 0, last: c.day };
      x.commits++; if (c.day > x.last) x.last = c.day;
      m.set(k, x);
    }
    return [...m.values()].sort((a, b) => a.dev.localeCompare(b.dev) || b.commits - a.commits);
  }

  return { all, byId, settings: s, dataRange, demo, ctxFor, overview, activity, types, commitsPage, codeChanges, practices, ownershipPage, knowledgePage, busPage, collaboration, repositories, modules, hotspots, members, profile, compare, review, drill, search, options, identities, totals: (scope) => totals(ctxFor(scope).cur, scope, ctxFor(scope)), fileStatsFor: (scope) => ctxFor(scope).files };
}

function pct(x) { return x == null ? '—' : `${Math.round(x * 100)}%`; }

module.exports = { DEFAULTS, LANGS, createEngine, normalize, makeRules, applyScope, prevRange, fileStats, shortTermChurn, ownership, busFactor, fileRisk, totals, ranks, median, weekOf, monthOf, quarterOf, addDays, daysBetween, pct };
