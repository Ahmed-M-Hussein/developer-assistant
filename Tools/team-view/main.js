// Team View: a year of releases from git history, shown as an animated overview.
const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const { createSync } = require('./sync');
const stats = require('./stats');

// Apps launched from Finder get a minimal PATH; make sure git is found.
if (process.platform !== 'win32') process.env.PATH = [process.env.PATH, '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'].join(':');

// Existing installations keep their settings, analytics database and browser storage.
const profile = (name) => path.join(app.getPath('appData'), name);
const previousProfile = ['Year Overview', 'Insight Desk'].map(profile).find((dir) => fs.existsSync(dir));
const hasProfile = ['config.json', 'analytics.db'].some((file) => fs.existsSync(path.join(app.getPath('userData'), file)));
if (previousProfile && !hasProfile) app.setPath('userData', previousProfile);

let win;
let coordinator;

const configFile = () => path.join(app.getPath('userData'), 'config.json');
const overviewFile = () => path.join(app.getPath('userData'), 'overview.html');
const dashboardFile = () => path.join(app.getPath('userData'), 'dashboard.html');
function loadConfig() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch {
    // First run: take the choices saved by the app's earlier name, Release Stats.
    try {
      const old = JSON.parse(fs.readFileSync(path.join(app.getPath('appData'), 'release-stats', 'config.json'), 'utf8'));
      const { appBranch = 'origin/develop', foundationBranch = 'origin/production', ...settings } = old.settings || {};
      c = { year: old.year, extraRef: old.extraRef, settings,
        repos: [old.appRepo && { path: old.appRepo, branch: appBranch }, old.foundationRepo && { path: old.foundationRepo, branch: foundationBranch }].filter(Boolean) };
    } catch { /* nothing to take */ }
  }
  return { repos: [], year: new Date().getFullYear(), mode: 'releases', extraRef: '', ...c, settings: { ...stats.DEFAULTS, ...c.settings } };
}
function saveConfig(patch) {
  const c = { ...loadConfig(), ...patch };
  fs.writeFileSync(configFile(), JSON.stringify(c, null, 2));
  return c;
}

function validateSettings(s) {
  const num = (v) => Number.isInteger(+v) && +v >= 0;
  if (!Object.values(s.complexity || {}).every(num)) throw new Error('Complexity limits must be whole numbers.');
  if (!num(s.lateDays)) throw new Error('Late additions must be a whole number of days.');
  for (const p of [...s.skipFiles, ...s.skipLineFiles, ...s.aliases.map((a) => a.pattern)]) {
    try { new RegExp(p); } catch (e) { throw new Error(`Invalid pattern ${p}: ${e.message}`); }
  }
  return { ...s, lateDays: +s.lateDays, complexity: Object.fromEntries(Object.entries(s.complexity).map(([k, v]) => [k, +v])) };
}

const send = (ch, d) => win && !win.isDestroyed() && win.webContents.send(ch, d);

function scanOptions(opts) {
  return { repos: opts.repos, year: +opts.year, compareYear: opts.compareYear ? +opts.compareYear : '',
    mode: opts.mode === 'git' ? 'git' : 'releases', extraRef: opts.extraRef || '' };
}

const csv = (rows) => {
  const cols = Object.keys(rows[0] || {});
  const cell = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
};

async function exportData({ what, format }) {
  const result = coordinator.result();
  if (!result) throw new Error('Run a scan first.');
  const rows = what === 'changes' ? result.rows : result.devstats;
  const name = `${what === 'changes' ? 'changes' : 'devstats'}-${result.meta.year}.${format}`;
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name), filters: [{ name: format.toUpperCase(), extensions: [format] }] });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, format === 'csv' ? csv(rows) : JSON.stringify({ rows, meta: result.meta }, null, 1));
  return r.filePath;
}

// Management summary: the dashboard printed to PDF (print styles: light theme, no controls).
async function exportPdf() {
  const result = coordinator.result();
  if (!result || !fs.existsSync(dashboardFile())) throw new Error('Run a scan first.');
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), `dashboard-${result.meta.year}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled) return null;
  const pw = new BrowserWindow({ show: false, width: 1400, height: 1000 });
  try {
    await pw.loadFile(dashboardFile());
    fs.writeFileSync(r.filePath, await pw.webContents.printToPDF({ pageSize: 'A4', landscape: true, printBackground: true, margins: { marginType: 'default' } }));
  } finally {
    pw.destroy();
  }
  return r.filePath;
}

const handlers = {
  config: () => loadConfig(),
  defaults: () => stats.DEFAULTS,
  saveSettings: (s) => saveConfig({ settings: validateSettings(s) }).settings,
  addRepo: async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Add git repository' });
    if (r.canceled) return null;
    const p = r.filePaths[0];
    return { path: p, branch: await stats.detectBranch(p).catch(() => { throw new Error(`${path.basename(p)} is not a git repository.`); }) };
  },
  saveRepos: (repos) => saveConfig({ repos }).repos,
  releaseBranches: ({ repo, branch, year }) => stats.releaseBranches(repo, year, branch),
  saveScanOptions: (opts) => { saveConfig(scanOptions(opts)); },
  syncState: () => coordinator.state(),
  sync: ({ options, full, join, branchScope } = {}) => coordinator.sync({ options: options && scanOptions(options), full, join, branchScope }),
  exportData,
  openPage: (which) => { const f = which === 'dashboard' ? dashboardFile() : overviewFile(); return fs.existsSync(f) && shell.openPath(f); },
  exportPdf,
};
function register(list) {
  for (const [name, fn] of Object.entries(list)) {
    ipcMain.handle(name, async (_e, arg) => {
      try {
        return { ok: true, data: await fn(arg) };
      } catch (e) {
        return { ok: false, error: e.message };
      }
    });
  }
}
register(handlers);

app.whenReady().then(() => {
  // Team analytics: local SQLite store and engine, see analytics/service.js.
  const service = require('./analytics/service').createService({ userData: app.getPath('userData'), loadConfig, saveConfig, dialog, BrowserWindow, getWin: () => win });
  coordinator = createSync({ userData: app.getPath('userData'), loadConfig, saveConfig, syncAnalytics: service.sync, send });
  register(service.handlers);
  app.on('will-quit', () => service.close());
  const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#1b1317' : '#fcf6f8');
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 560,
    titleBarStyle: 'hiddenInset',
    backgroundColor: windowBackground(),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  nativeTheme.on('updated', () => {
    if (!win.isDestroyed()) win.setBackgroundColor(windowBackground());
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => (shell.openExternal(url), { action: 'deny' }));
  win.webContents.on('will-frame-navigate', (e) => { if (!e.isMainFrame && !e.url.startsWith('file:')) { e.preventDefault(); shell.openExternal(e.url); } });
});
app.on('window-all-closed', () => app.quit());
