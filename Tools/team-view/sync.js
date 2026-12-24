// One main-process job survives navigation between both renderers.
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const stats = require('./stats');
const { updateAllBranches } = require('./analytics/branches');

function createSync({ userData, loadConfig, saveConfig, syncAnalytics, send, git = stats }) {
  const cache = path.join(userData, 'release-report.json');
  const dashboard = path.join(userData, 'dashboard.html');
  const overview = path.join(userData, 'overview.html');
  let active, progress, last, warnings = [];
  const update = (p) => { progress = p; send('progress', p); };
  const fileUrl = (file) => pathToFileURL(file).href + '?t=' + fs.statSync(file).mtimeMs;

  // Previous builds kept HTML only. Read the embedded JSON without executing the report.
  function restore() {
    if (!fs.existsSync(dashboard) || !fs.existsSync(overview)) return;
    try {
      if (fs.existsSync(cache)) {
        const saved = JSON.parse(fs.readFileSync(cache, 'utf8'));
        if (saved.result?.summary && saved.result.meta && Array.isArray(saved.result.rows) && Array.isArray(saved.result.devstats)) {
          last = saved.result;
          warnings = saved.warnings || [];
          return;
        }
      }
      const match = fs.readFileSync(dashboard, 'utf8').match(/^const DATA = (.+);$/m);
      if (!match) return;
      const { cur, year, mode, built, repos } = JSON.parse(match[1]);
      const { rows, devstats } = cur;
      last = { rows, devstats, meta: { year, mode, builtAt: built, repos, legacy: true },
        summary: stats.summary(rows, devstats, [...new Set(rows.map((r) => r.release))]) };
      warnings = ['Showing the previous dashboard. Sync all to refresh both views and restore full export details.'];
    } catch { warnings = ['The saved release report could not be read. Sync all to rebuild it.']; }
  }
  restore();

  function state() {
    const notices = [...warnings];
    if (last && !last.meta.legacy) {
      const cfg = loadConfig();
      if (cfg.year !== last.meta.year || cfg.mode !== last.meta.mode || JSON.stringify(cfg.repos) !== JSON.stringify(last.meta.repos)) {
        notices.push('Showing the last saved report. Sync all to apply the current settings.');
      }
    }
    return { running: !!active, progress, warnings: notices, report: last && {
      summary: last.summary, meta: last.meta, dashboard: fileUrl(dashboard), overview: fileUrl(overview),
    } };
  }

  function publish(result, previous) {
    const template = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
    const { rows, devstats, meta, summary } = result;
    const snapshot = { rows, devstats, meta, summary };
    const files = [
      [dashboard, stats.renderDashboard(template('dashboard.html'), result, previous)],
      [overview, stats.renderOverview(template('overview.html'), result)],
      [cache, JSON.stringify({ result: snapshot, warnings })],
    ];
    // Finish extraction and stage all three outputs before replacing the last good report.
    for (const [file, contents] of files) fs.writeFileSync(file + '.tmp', contents, { mode: 0o600 });
    for (const [file] of files) fs.renameSync(file + '.tmp', file);
    last = snapshot;
  }

  async function perform({ full = false, options, branchScope } = {}) {
    const cfg = { ...loadConfig(), ...options };
    if (!cfg.repos.length || cfg.repos.some((r) => !r.path || !r.branch)) throw new Error('Add a repository and select its main branch first.');
    if (branchScope) {
      const { mode, days } = branchScope;
      if (!['configured', 'open', 'all'].includes(mode) || !Number.isInteger(days) || days < 0 || days > 365000) {
        throw new Error('Choose a branch scope and enter a whole number of days from 0 to 365000.');
      }
      cfg.analytics = { ...cfg.analytics, includeOpen: mode !== 'configured', allBranches: mode === 'all', branchDays: days };
    }
    if (options || branchScope) saveConfig({ ...options, ...(branchScope && { analytics: cfg.analytics }) });
    warnings = [];
    update({ text: 'Fetching repositories…', frac: 0 });
    const liveRefs = new Map();
    const errors = await Promise.all(cfg.repos.map(async (r) => {
      const failed = await git.fetchRepo(r.path, r.branch, cfg.analytics?.branches?.[r.path] || []);
      if (failed || !cfg.analytics?.allBranches) return failed;
      try { liveRefs.set(r.path, await updateAllBranches(r.path)); }
      catch (error) { return error; }
    }));
    errors.forEach((error, i) => {
      if (error) warnings.push(`${path.basename(cfg.repos[i].path)}: ${error.offline ? 'Server unreachable.' : error.message} Using local refs, which may be out of date.`);
    });
    update({ text: 'Updating Team Analytics…', frac: .1 });
    let analytics = [];
    try {
      analytics = await syncAnalytics({ full, liveRefs, config: cfg, progress: (p) => update({ text: p.text, frac: .1 + .4 * (p.frac || 0) }) });
      for (const r of analytics) if (r.error) warnings.push(`Team Analytics · ${r.repo}: ${r.error}`);
    } catch (error) { warnings.push('Team Analytics: ' + error.message); }

    const extract = (year, extraRef, start, share) => git.extract({ ...cfg, year, extraRef }, (p) =>
      update({ text: `Release Stats · ${year} · ${p.text}`, frac: start + share * (p.frac || 0) }));
    const comparison = cfg.compareYear ?? (cfg.year - 1);
    try {
      const result = await extract(cfg.year, cfg.mode === 'git' ? null : cfg.extraRef || null, .5, comparison ? .24 : .48);
      let previous = null;
      if (comparison) {
        try { previous = await extract(comparison, null, .74, .24); }
        catch (error) { warnings.push(`No ${comparison} comparison: ${error.message} Comparing the two halves of ${cfg.year}.`); }
      }
      publish(result, previous);
    } catch (error) {
      warnings.push(`Release Stats: ${error.message}${last ? ' Showing the last successful report.' : ''}`);
    }
    return analytics;
  }

  function sync(args) {
    if (active) return active;
    if (args?.join) return state();
    active = perform(args).finally(() => { active = null; progress = null; })
      .then((analytics) => ({ ...state(), analytics }));
    return active;
  }
  return { state, sync, result: () => last };
}

module.exports = { createSync };
