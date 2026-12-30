// Team analytics service for the Electron main process: storage, sync, engine cache, IPC handlers.
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const db = require('./db');
const ingest = require('./ingest');
const E = require('./engine');
const { insights, summary } = require('./insights');
const reports = require('./reports');
const { openBranches, openCommits, updateBranches, allCommits } = require('./branches');
const thanks = require('./thanks');
const { METRICS, UNAVAILABLE } = require('./dictionary');
const { demoRows } = require('./demo');
const { LABELS, TYPES } = require('./classify');

function createService({ userData, loadConfig, saveConfig, dialog, BrowserWindow, getWin }) {
  const store = db.open(path.join(userData, 'analytics.db'));
  let engine = null, syncing = false, unlocked = false;
  const cfg = () => loadConfig();
  const settings = () => {
    const c = cfg();
    const a = c.analytics || {};
    return { ...E.DEFAULTS, ...a, thresholds: { ...E.DEFAULTS.thresholds, ...(a.thresholds || {}) }, aliases: (c.settings && c.settings.aliases) || [], demo: !!a.demo };
  };
  const saveSettings = (patch) => { const c = cfg(); saveConfig({ analytics: { ...(c.analytics || {}), ...patch } }); engine = null; return settings(); };
  const locked = () => { const p = settings().passcode; return !!(p && p.hash) && !unlocked; };
  const needUnlock = () => { if (locked()) throw new Error('LOCKED'); };

  function getEngine() {
    if (engine) return engine;
    const s = settings();
    if (s.demo) {
      const d = demoRows();
      engine = E.createEngine({ rows: d.rows, repos: d.repos, settings: s, overrides: [], criticality: store.criticality(), demo: true });
    } else {
      const repos = Object.fromEntries(store.repos().map((r) => [r.id, r.name]));
      engine = E.createEngine({ rows: [...store.commits('0000', '9999'), ...(s.includeOpen ? store.openWork() : [])], repos, // main history first: it wins when a commit is in both
        settings: s, overrides: store.overrides(), criticality: store.criticality() });
    }
    return engine;
  }

  // Repositories come from the Release Stats repository list; branches from analytics settings (default: the repo's main branch).
  function repoList(config = cfg()) {
    const s = config.analytics || {};
    return (config.repos || []).map((r) => ({ path: r.path, name: path.basename(r.path), branches: (s.branches && s.branches[r.path] && s.branches[r.path].length) ? s.branches[r.path] : [r.branch].filter(Boolean) }));
  }

  async function sync({ full = false, progress = () => {}, config = cfg(), liveRefs = new Map() } = {}) {
    if (syncing) throw new Error('A sync is already running.');
    const list = repoList(config);
    if (!list.length) throw new Error('Add a repository in Release Stats or Settings first.');
    syncing = true;
    const s = settings();
    const out = [];
    try {
      // Repositories removed from the list are removed from the database too.
      for (const r of store.repos()) if (!list.some((x) => x.path === r.path)) { store.removeRepo(r.id); store.audit('repo-removed', r.path); }
      for (const [i, r] of list.entries()) {
        const row = store.repo(r.path, r.name);
        if (full) store.resetRepo(row.id);
        const fresh = store.repo(r.path, r.name);
        try {
          const res = await ingest.syncRepo(store, fresh, { branches: r.branches, since: s.since || '', progress: (p) => progress({ text: p.text, frac: (i + (p.frac || 0)) / list.length }) });
          out.push({ repo: r.name, ...res });
        } catch (e) {
          out.push({ repo: r.name, error: e.message });
        }
      }
      if (s.allBranches) {
        progress({ text: 'Reading all branches…', frac: 1 });
        for (const r of list) {
          try {
            const live = liveRefs.get(r.path);
            const remote = r.branches[0].split('/')[0];
            const prefix = 'refs/remotes/' + remote + '/';
            if (live && r.branches[0].includes('/')) liveBranches.set(r.path, new Map([...live].filter(([ref]) => ref.startsWith(prefix)).map(([ref, sha]) => [ref.slice(prefix.length), sha])));
            else liveBranches.delete(r.path);
            const retention = +s.retentionYears > 0 ? daysAgo(Math.floor(s.retentionYears * 365.25)) : '';
            const extra = await allCommits(r.path, r.branches, { live, since: daysAgo(s.branchDays), historyFrom: [s.since || '', retention].sort().pop() });
            store.saveOpenWork(store.repo(r.path, r.name).id, extra);
          } catch (err) { out.push({ repo: r.name, error: err.message }); }
        }
      } else if (s.includeOpen) {
        progress({ text: 'Reading open branches…', frac: 1 });
        for (const error of await readOpenWork({ update: true })) out.push({ repo: 'Open branches', error });
      }
      if (+s.retentionYears > 0) {
        const cut = new Date(Date.now() - s.retentionYears * 365.25 * 864e5).toISOString().slice(0, 10);
        const removed = store.prune(cut);
        if (removed) store.audit('retention', `Removed ${removed} commits before ${cut}`);
      }
      store.audit(full ? 'full-sync' : 'sync', out.map((o) => `${o.repo}: ${o.error || `+${o.added}`}`).join('; '));
      engine = null;
      return out;
    } finally {
      syncing = false;
    }
  }

  function status() {
    const s = settings();
    const e = getEngine();
    return { demo: !!s.demo, repos: store.repos().map((r) => ({ id: r.id, path: r.path, name: r.name, branches: r.branches, lastSync: r.last_sync, commits: r.commits })), configured: repoList(), range: e.dataRange, commits: e.all.length,
      locked: locked(), hasPasscode: !!(s.passcode && s.passcode.hash), syncing, options: e.options(), settings: { ...s, passcode: undefined }, defaults: { ...E.DEFAULTS }, types: TYPES.map((t) => [t, LABELS[t]]) };
  }

  function insightList(scope) {
    const e = getEngine();
    const list = insights(e, scope);
    if (!e.demo) store.seeInsights(list.map((i) => i.id));
    const saved = new Map(store.insights().map((r) => [r.id, r]));
    return list.map((i) => { const x = saved.get(i.id) || {}; return { ...i, status: x.status || 'new', note: x.note || '', reviewDate: x.review_date || '', followUp: x.follow_up || '', firstSeen: x.first_seen || i.detected }; });
  }

  function view({ page, scope, arg = {} }) {
    const e = getEngine();
    switch (page) {
      case 'overview': return { ...e.overview(scope), summary: summary(e, scope), actions: insightList(scope).filter((i) => i.status === 'new' || i.status === 'acknowledged').slice(0, 6) };
      case 'actions': return { list: insightList(scope) };
      case 'members': return { list: e.members(scope) };
      case 'profile': return arg.dev ? e.profile(scope, arg.dev) : null;
      case 'compare': return e.compare(scope, arg.kind || 'developer', arg.names || []);
      case 'trends': return e.activity(scope);
      case 'types': return e.types(scope);
      case 'commits': return e.commitsPage(scope);
      case 'changes': return e.codeChanges(scope);
      case 'churn': case 'bugfix': case 'reverts': case 'testing': case 'docs': return e.practices(scope);
      case 'ownership': return e.ownershipPage(scope, arg.method || 'volume');
      case 'knowledge': return e.knowledgePage(scope);
      case 'bus': return e.busPage(scope);
      case 'collaboration': return e.collaboration(scope);
      case 'repositories': return { list: e.repositories(scope) };
      case 'modules': return { list: e.modules(scope) };
      case 'hotspots': return { list: e.hotspots(scope) };
      case 'risks': return { modules: e.modules(scope).slice(0, 30), files: e.hotspots(scope).slice(0, 40), insights: insightList(scope).filter((i) => !['Recognition', 'Context needed'].includes(i.category)) };
      case 'reviews': {
        needUnlock();
        if (!arg.dev) return { reviews: store.reviews(), rubric: settings().rubric, devs: e.options().devs };
        store.audit('review-opened', arg.dev);
        return reviewView(scope, arg.dev, arg.period || 'default', !!arg.live);
      }
      case 'reports': return { kinds: reports.KINDS, devs: e.options().devs };
      case 'thanks': return thanksView(arg);
      case 'dictionary': return { metrics: METRICS, unavailable: UNAVAILABLE };
      case 'identities': return { list: e.identities() };
      case 'audit': needUnlock(); return { list: store.auditLog() };
      default: throw new Error(`Unknown page ${page}`);
    }
  }

  // ---- reviews: role expectations, saved evidence, previous review
  function roleOf(dev) {
    const s = settings();
    const role = (s.memberRoles || {})[dev] || '';
    const r = (s.roles || []).find((x) => x.name === role);
    return { role, expectations: r ? r.expectations || '' : '' };
  }
  // The git evidence a review is written against, frozen when the review is saved.
  function snapshot(scope, dev) {
    const e = getEngine();
    return { from: scope.from, to: scope.to, scope, savedAt: new Date().toISOString(), ...roleOf(dev), dims: e.review(scope, dev).dims, demo: e.demo, includeOpen: !e.demo && !!settings().includeOpen, allBranches: !e.demo && !!settings().allBranches };
  }
  // The member's latest other review that ends no later than this one.
  function previousReview(dev, period, end) {
    return store.reviewsFor(dev).filter((r) => r.period !== period)
      .map((r) => ({ period: r.period, updated: r.updated, data: r.data, end: (r.data.snapshot && r.data.snapshot.to) || String(r.updated).slice(0, 10) }))
      .filter((r) => r.end <= end)
      .sort((a, b) => b.end.localeCompare(a.end) || b.updated.localeCompare(a.updated) || a.period.localeCompare(b.period))[0] || null;
  }
  function reviewView(scope, dev, period, live) {
    const saved = store.review(dev, period);
    const { snapshot: snap, ...manual } = (saved && saved.data) || {};
    const ev = snap && !live ? snap : snapshot(scope, dev);
    return { dev, period, dims: ev.dims, evidence: { from: ev.from, to: ev.to, savedAt: snap && !live ? snap.savedAt : null, hasSaved: !!snap }, role: ev.role, expectations: ev.expectations,
      manual, rubric: settings().rubric, previous: previousReview(dev, period, ev.to) };
  }

  // ---- open work: unmerged branches, read from git when the page opens
  const liveBranches = new Map(); // repository path → branch commits on the server, known after an update
  const daysAgo = (days) => days ? E.addDays(new Date().toISOString().slice(0, 10), -days) : '';
  async function updateLive(r) {
    try { liveBranches.set(r.path, await updateBranches(r.path, r.branches[0])); return null; } catch (err) { return `${r.name}: could not update from the server. ${err.message}`; }
  }
  // Stores the commits of open branches for the "Include open branches" switch. Returns error messages.
  async function readOpenWork({ update = false } = {}) {
    const errors = await Promise.all(repoList().filter((r) => r.branches.length).map(async (r) => {
      const offline = update ? await updateLive(r) : null;
      try {
        store.saveOpenWork(store.repo(r.path, r.name).id, await openCommits(r.path, r.branches[0], { since: daysAgo(settings().branchDays ?? 90), historyFrom: settings().since, live: liveBranches.get(r.path) }));
      } catch (err) { return [offline, `${r.name}: ${err.message}`]; }
      return offline;
    }));
    engine = null;
    return errors.flat().filter(Boolean);
  }
  async function setIncludeOpen(on) {
    if (syncing) throw new Error('A sync is running. Try again when it finishes.');
    const errors = on && !settings().demo ? await readOpenWork() : [];
    saveSettings({ includeOpen: !!on, allBranches: false });
    store.audit('include-open-branches', on ? 'on' : 'off');
    return { errors };
  }

  async function branchesView({ days = 30, update = false } = {}) {
    const s = settings();
    if (s.demo) return { demo: true, list: [], landed: 0, errors: [], repos: [], checked: false };
    const R = E.makeRules(s);
    const since = daysAgo(Math.min(365000, Math.max(0, +days || 0)));
    const repos = repoList().filter((r) => r.branches.length), errors = [], list = [];
    await Promise.all(repos.map(async (r) => {
      const main = r.branches[0];
      if (update) { const error = await updateLive(r); if (error) errors.push(error); }
      try {
        for (const b of await openBranches(r.path, main, { since, live: liveBranches.get(r.path) })) {
          const people = new Map();
          for (const c of b.commits) if (!R.bot(c.name, c.email)) { const d = R.dev(c.name, c.email); people.set(d, (people.get(d) || 0) + 1); }
          if (!people.size) continue; // only merges or automated commits
          const devs = [...people].sort((x, y) => y[1] - x[1]).map(([d]) => d);
          const dates = b.commits.map((c) => c.day).sort();
          list.push({ repo: r.name, main, branch: b.name, state: b.state, last: b.last, first: dates[0], commits: b.commits.length, dev: devs[0], others: devs.slice(1), subject: b.commits[0].subject });
        }
      } catch (err) { errors.push(`${r.name}: ${err.message}`); }
    }));
    return { list: list.filter((b) => b.state !== 'landed'), landed: list.filter((b) => b.state === 'landed').length, errors, repos: repos.map((r) => ({ name: r.name, main: r.branches[0] })), checked: repos.length > 0 && repos.every((r) => liveBranches.has(r.path)) };
  }

  async function blame({ module, scope }) {
    const e = getEngine();
    if (e.demo) throw new Error('Git blame needs a real repository; it is not available in demo mode.');
    const files = [...e.fileStatsFor(scope).values()].filter((f) => f.module === module);
    const repoName = files[0] && files[0].repo;
    const repo = store.repos().find((r) => r.name === repoName);
    if (!repo) throw new Error('No files for this module in the period.');
    const branch = (repo.branches && repo.branches[0]) || 'HEAD';
    const R = E.makeRules(settings());
    const raw = await ingest.blame(repo.path, branch, files.map((f) => f.path));
    const by = new Map();
    for (const r of raw) { const d = R.dev(r.name, r.email); by.set(d, (by.get(d) || 0) + r.lines); }
    const total = [...by.values()].reduce((a, b) => a + b, 0);
    return { module, branch, files: Math.min(files.length, 300), total, shares: [...by].sort((a, b) => b[1] - a[1]).map(([d, l]) => [d, total ? l / total : 0, l]) };
  }

  function scrypt(code, salt) { return crypto.scryptSync(String(code), salt, 32).toString('hex'); }

  async function report({ kind, scope, format, dev, period, meta }) {
    if (kind === 'review') needUnlock();
    const e = getEngine();
    const manual = kind === 'review' && dev ? ((store.review(dev, period || 'default') || {}).data || {}) : null;
    const snap = manual && manual.snapshot;
    let demo = e.demo;
    if (snap) {
      scope = snap.scope;
      meta = { ...meta, period: `${scope.from} – ${scope.to} (saved evidence)`, prevPeriod: '', filters: reports.filterText(scope) };
      demo = snap.demo ?? e.demo;
    }
    const r = reports.build(e, kind, scope, { dev, manual, role: dev && kind === 'review' ? roleOf(dev) : null });
    const open = snap ? snap.includeOpen : settings().includeOpen && !e.demo;
    const all = snap ? snap.allBranches : settings().allBranches;
    const m = { ...meta, filters: [meta.filters, open && (all ? 'all branches included' : 'open branches included')].filter(Boolean).join(', '), generated: new Date().toISOString().slice(0, 16).replace('T', ' '), demo };
    const ext = format === 'excel' ? 'xls' : format;
    const name = `${r.title.replace(/[^\w -]+/g, '').replace(/\s+/g, '-').toLowerCase()}-${scope.from}-${scope.to}.${ext}`;
    const res = await dialog.showSaveDialog(getWin(), { defaultPath: path.join(require('electron').app.getPath('downloads'), name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (res.canceled) return null;
    if (format === 'csv') fs.writeFileSync(res.filePath, reports.toCsv(r, m));
    else if (format === 'excel') fs.writeFileSync(res.filePath, reports.toXls(r, m));
    else await printPdf(reports.toHtml(r, m), res.filePath, { landscape: true });
    store.audit('report-exported', `${kind} ${format}${dev ? ' ' + dev : ''}`);
    return res.filePath;
  }

  // ---- thank-you pages: a calendar year, not the selected period, and never the filters
  function thanksView({ year, dev } = {}) {
    const e = getEngine();
    const first = e.dataRange ? +e.dataRange.first.slice(0, 4) : new Date().getFullYear(), last = e.dataRange ? +e.dataRange.last.slice(0, 4) : first;
    const y = Math.min(last, Math.max(first, +year || last));
    const devs = e.members(thanks.yearScope(y)).filter((m) => m.commits).map((m) => m.dev).sort((a, b) => a.localeCompare(b));
    const who = devs.includes(dev) ? dev : devs[0];
    const data = who ? collectThanks(e, y, who) : null;
    return { year: y, years: Array.from({ length: last - first + 1 }, (_, i) => last - i), devs, dev: who, facts: data?.facts || [], suggestions: data?.messages || [], variant: data?.variant || 0, tones: thanks.TONES, categoryTone: thanks.CATEGORY_TONE, openings: thanks.OPENINGS, titles: thanks.TITLES, readyMade: thanks.readyMade(y), match: data?.stats.match, matched: data?.matched, statistics: thanks.STATS, stats: data?.stats, templates: thanks.TEMPLATES, palettes: thanks.PALETTES, message: thanks.MESSAGE, limits: thanks.LIMITS, css: thanks.CSS };
  }
  // Kept until the engine is rebuilt, so typing a message does not recount everyone's year.
  const thanksData = new WeakMap();
  function collectThanks(e, year, dev) {
    if (!thanksData.has(e)) thanksData.set(e, new Map());
    const known = thanksData.get(e), key = `${year}|${dev}`;
    if (!known.has(key)) known.set(key, thanks.collect(e, year, dev));
    return known.get(key);
  }
  // One { design: html } per page; every design unless one is named.
  const thanksPreview = ({ year, pages, template }) => {
    const e = getEngine();
    const ids = template ? [template] : thanks.TEMPLATES.map(([id]) => id);
    return pages.map(({ dev, given }) => Object.fromEntries(ids.map((id) => [id, thanks.page(id, collectThanks(e, year, dev), given, { demo: e.demo })])));
  };
  async function thanksExport({ year, template, pages }) {
    if (!pages || !pages.length) throw new Error('No developers with commits in this year.');
    const e = getEngine();
    const html = thanks.documentHtml(pages.map((p) => thanks.page(template, collectThanks(e, year, p.dev), p.given, { demo: e.demo })));
    const who = pages.length === 1 ? pages[0].dev.replace(/[^\p{L}\p{N}_ -]+/gu, '').trim().replace(/\s+/g, '-').toLowerCase() : 'team';
    const res = await dialog.showSaveDialog(getWin(), { defaultPath: path.join(require('electron').app.getPath('downloads'), `thank-you-${who || 'page'}-${year}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (res.canceled) return null;
    await printPdf(html, res.filePath, { preferCSSPageSize: true });
    store.audit('thanks-exported', `${template} ${year} ${pages.length === 1 ? pages[0].dev : `${pages.length} developers`}`);
    return res.filePath;
  }

  async function printPdf(html, file, options) {
    const tmp = path.join(userData, 'report.html');
    fs.writeFileSync(tmp, html);
    const pw = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { javascript: false } });
    try { await pw.loadFile(tmp); fs.writeFileSync(file, await pw.webContents.printToPDF({ pageSize: 'A4', printBackground: true, ...options })); } finally { pw.destroy(); fs.rmSync(tmp, { force: true }); }
  }

  const handlers = {
    'ta.status': status,
    'ta.view': view,
    'ta.commits': ({ scope, drill }) => getEngine().drill(scope, drill),
    'ta.search': ({ q }) => getEngine().search(q),
    'ta.blame': blame,
    'ta.branches': branchesView,
    'ta.includeOpen': setIncludeOpen,
    'ta.insight': ({ id, patch }) => {
      const p = {};
      if (patch.status) p.status = patch.status;
      if ('note' in patch) p.note = patch.note;
      if ('reviewDate' in patch) p.review_date = patch.reviewDate;
      if ('followUp' in patch) p.follow_up = patch.followUp;
      store.audit('insight', `${id}: ${Object.keys(p).join(', ')}`);
      return store.updateInsight(id, p);
    },
    'ta.override': ({ repoId, hash, type }) => { store.setOverride(repoId, hash, type); store.audit('type-override', `${hash.slice(0, 8)} → ${type || 'automatic'}`); engine = null; return true; },
    // refresh: replace the saved evidence with the current period's; otherwise keep what the review was written against.
    'ta.review': ({ dev, period, data, scope, refresh }) => {
      needUnlock();
      const p = period || 'default';
      const old = store.review(dev, p);
      const { snapshot: _, ...manual } = data || {};
      const snap = !refresh && old && old.data.snapshot ? old.data.snapshot : snapshot(scope, dev);
      store.saveReview(dev, p, { ...manual, snapshot: snap });
      store.audit('review-saved', `${dev} ${p}${refresh || !(old && old.data.snapshot) ? ' (evidence saved)' : ''}`);
      return { savedAt: snap.savedAt, from: snap.from, to: snap.to };
    },
    'ta.criticality': ({ module, level }) => { store.setCriticality(module, level); store.audit('criticality', `${module} → ${level}`); engine = null; return true; },
    'ta.settings': (patch) => {
      for (const k of ['exclude', 'bots']) if (patch[k]) for (const p of patch[k]) { try { new RegExp(p); } catch (err) { throw new Error(`Invalid pattern ${p}: ${err.message}`); } }
      for (const r of patch.moduleRules || []) { try { new RegExp(r.pattern); } catch (err) { throw new Error(`Invalid module rule ${r.pattern}: ${err.message}`); } }
      if (patch.timezone) { try { new Intl.DateTimeFormat('en-US', { timeZone: patch.timezone }); } catch { throw new Error(`Unknown timezone ${patch.timezone}`); } }
      if ('demo' in patch) store.audit('demo', patch.demo ? 'on' : 'off');
      const s = saveSettings(patch);
      return { ...s, passcode: undefined };
    },
    'ta.report': report,
    'ta.thanksPreview': thanksPreview,
    'ta.thanksExport': thanksExport,
    'ta.unlock': ({ passcode }) => {
      const p = settings().passcode;
      if (!p || !p.hash) return true;
      const ok = crypto.timingSafeEqual(Buffer.from(scrypt(passcode, p.salt), 'hex'), Buffer.from(p.hash, 'hex'));
      store.audit(ok ? 'unlocked' : 'unlock-failed', '');
      if (!ok) throw new Error('Wrong passcode.');
      unlocked = true;
      return true;
    },
    'ta.lock': () => { unlocked = false; return true; },
    'ta.passcode': ({ current, next }) => {
      const p = settings().passcode;
      if (p && p.hash && scrypt(current || '', p.salt) !== p.hash) throw new Error('Current passcode is wrong.');
      if (next) { const salt = crypto.randomBytes(16).toString('hex'); saveSettings({ passcode: { salt, hash: scrypt(next, salt) } }); unlocked = true; } else saveSettings({ passcode: null });
      store.audit('passcode', next ? 'set' : 'removed');
      return true;
    },
    'ta.resetData': () => { for (const r of store.repos()) store.resetRepo(r.id); store.audit('data-reset', ''); engine = null; return true; },
  };
  return { handlers, sync, close: () => store.close() };
}

module.exports = { createService };
