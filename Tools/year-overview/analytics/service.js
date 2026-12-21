// Team analytics service for the Electron main process: storage, sync, engine cache, IPC handlers.
const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
const db = require('./db');
const ingest = require('./ingest');
const E = require('./engine');
const { insights, summary } = require('./insights');
const reports = require('./reports');
const { METRICS, UNAVAILABLE } = require('./dictionary');
const { demoRows } = require('./demo');
const { LABELS, TYPES } = require('./classify');

function createService({ userData, loadConfig, saveConfig, send, dialog, BrowserWindow, getWin }) {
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
      engine = E.createEngine({ rows: store.commits('0000', '9999'), repos, settings: s, overrides: store.overrides(), criticality: store.criticality() });
    }
    return engine;
  }

  // Repositories come from the Year Overview repository list; branches from analytics settings (default: the repo's main branch).
  function repoList() {
    const s = settings();
    return (cfg().repos || []).map((r) => ({ path: r.path, name: path.basename(r.path), branches: (s.branches && s.branches[r.path] && s.branches[r.path].length) ? s.branches[r.path] : [r.branch].filter(Boolean) }));
  }

  async function sync({ full = false } = {}) {
    if (syncing) throw new Error('A sync is already running.');
    const list = repoList();
    if (!list.length) throw new Error('Add a repository in Year overview or Settings first.');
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
          const res = await ingest.syncRepo(store, fresh, { branches: r.branches, since: s.since || '', progress: (p) => send('ta-progress', { text: p.text, frac: (i + (p.frac || 0)) / list.length }) });
          out.push({ repo: r.name, ...res });
        } catch (e) {
          out.push({ repo: r.name, error: e.message });
        }
      }
      if (+s.retentionYears > 0) {
        const cut = new Date(Date.now() - s.retentionYears * 365.25 * 864e5).toISOString().slice(0, 10);
        const removed = store.prune(cut);
        if (removed) store.audit('retention', `Removed ${removed} commits before ${cut}`);
      }
      store.audit(full ? 'full-sync' : 'sync', out.map((o) => `${o.repo}: ${o.error || `+${o.added}`}`).join('; '));
      engine = null;
      send('ta-progress', { text: 'Done', frac: 1 });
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
    return { from: scope.from, to: scope.to, scope, savedAt: new Date().toISOString(), ...roleOf(dev), dims: e.review(scope, dev).dims, demo: e.demo };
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
    const m = { ...meta, generated: new Date().toISOString().slice(0, 16).replace('T', ' '), demo };
    const ext = format === 'excel' ? 'xls' : format;
    const name = `${r.title.replace(/[^\w -]+/g, '').replace(/\s+/g, '-').toLowerCase()}-${scope.from}-${scope.to}.${ext}`;
    const res = await dialog.showSaveDialog(getWin(), { defaultPath: path.join(require('electron').app.getPath('downloads'), name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (res.canceled) return null;
    if (format === 'csv') fs.writeFileSync(res.filePath, reports.toCsv(r, m));
    else if (format === 'excel') fs.writeFileSync(res.filePath, reports.toXls(r, m));
    else {
      const tmp = path.join(userData, 'report.html');
      fs.writeFileSync(tmp, reports.toHtml(r, m));
      const pw = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { javascript: false } });
      try { await pw.loadFile(tmp); fs.writeFileSync(res.filePath, await pw.webContents.printToPDF({ pageSize: 'A4', landscape: true, printBackground: true })); } finally { pw.destroy(); fs.rmSync(tmp, { force: true }); }
    }
    store.audit('report-exported', `${kind} ${format}${dev ? ' ' + dev : ''}`);
    return res.filePath;
  }

  const handlers = {
    'ta.status': status,
    'ta.sync': sync,
    'ta.view': view,
    'ta.commits': ({ scope, drill }) => getEngine().drill(scope, drill),
    'ta.search': ({ q }) => getEngine().search(q),
    'ta.blame': blame,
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
  return { handlers, close: () => store.close() };
}

module.exports = { createService };
