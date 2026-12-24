const $ = (id) => document.getElementById(id);
const { call } = window.api;
const fmt = new Intl.NumberFormat('en-US');
let config;
let busy = false;

function toast(text, ok) {
  const t = $('toast');
  (document.querySelector('dialog[open]') || document.body).append(t); // an open dialog covers the page
  t.textContent = text;
  t.classList.toggle('ok', !!ok);
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 5000);
}
function setStatus(label, kind = '') {
  $('pillLabel').textContent = label;
  $('pill').className = 'status ' + kind;
}

// ---- Setup --------------------------------------------------------------------------------
let repos = [];
let mode = 'releases';
const base = (p) => p.split(/[\\/]/).filter(Boolean).pop();

function setMode(m) {
  mode = m;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  $('modeInfo').textContent = m === 'git'
    ? 'Every branch and commit that landed on each repository\'s main branch in the year, grouped by month.'
    : 'Release pull requests merged into the first repository\'s main branch. Changes from the other repositories are added to those releases.';
  $('extraGroup').hidden = m === 'git';
  renderRepos();
}
document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { setMode(b.dataset.mode); saveOptions(); }));

function renderRepos() {
  $('emptyHint').textContent = repos.length
    ? 'Sync once to update Release Stats and Team Analytics.'
    : 'Add a local Git repository to see what shipped, when it landed, and who contributed.';
  $('emptyAction').textContent = repos.length ? 'Sync all' : 'Add Repository';
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.append(u); return s; };
  $('repos').replaceChildren(...repos.map((r, i) => {
    const name = el('span', { className: 'name', title: r.path }, base(r.path));
    if (mode === 'releases' && repos.length > 1 && i === 0) name.append(el('span', { className: 'role' }, 'Releases'));
    const controls = el('div', { className: 'controls' });
    if (mode === 'releases' && i > 0) {
      const up = el('button', { type: 'button', title: 'Use for releases', ariaLabel: `Use ${base(r.path)} for releases` }, icon('i-up'));
      up.addEventListener('click', () => { repos.unshift(...repos.splice(i, 1)); changed(); });
      controls.append(up);
    }
    const rm = el('button', { type: 'button', title: 'Remove', ariaLabel: `Remove ${base(r.path)}` }, icon('i-x'));
    rm.addEventListener('click', () => { repos.splice(i, 1); changed(); });
    controls.append(rm);
    const input = el('input', { type: 'text', value: r.branch, spellcheck: false, ariaLabel: `Main branch of ${base(r.path)}` });
    input.addEventListener('change', () => { r.branch = input.value.trim(); changed(); });
    return el('li', { className: 'repo' }, name, controls, el('span', { className: 'path' }, r.path), el('label', { className: 'branch' }, 'Main branch', input));
  }));
}
function changed() {
  renderRepos();
  saveOptions();
  loadBranches();
}

async function loadBranches() {
  const sel = $('extraRef');
  const keep = config?.extraRef;
  sel.replaceChildren(new Option('None', ''));
  const first = repos[0];
  if (!first) { $('extraInfo').textContent = 'Add a repository first.'; return; }
  try {
    const year = +$('year').value;
    const list = await call('releaseBranches', { repo: first.path, branch: first.branch, year });
    for (const b of list) sel.add(new Option(`${b.ref.replace(/^[^/]+\//, '')} · ${b.date}`, b.ref));
    $('extraInfo').textContent = list.length ? `${list.length} release branch${list.length === 1 ? '' : 'es'} from ${year} newer than the last merged release.` : `No unmerged release branches newer than the last merged release in ${year}.`;
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  } catch (e) {
    $('extraInfo').textContent = 'Couldn’t list release branches: ' + e.message;
  }
}

$('addRepo').addEventListener('click', async () => {
  try {
    const r = await call('addRepo');
    if (!r) return;
    if (repos.some((x) => x.path === r.path)) return toast(`${base(r.path)} is already in the list.`);
    repos.push(r);
    changed();
  } catch (e) { toast(e.message); }
});
function scanOptions() {
  return { repos, mode, year: +$('year').value, compareYear: $('compareYear').value ? +$('compareYear').value : '',
    extraRef: mode === 'releases' ? $('extraRef').value : '' };
}
function saveOptions() {
  if (!config || !$('year').value || !$('year').checkValidity() || !$('compareYear').checkValidity()) return;
  const opts = scanOptions();
  Object.assign(config, opts);
  call('saveScanOptions', opts).catch((e) => toast(e.message));
}
$('year').addEventListener('change', () => { $('extraRef').value = ''; saveOptions(); loadBranches(); });
$('compareYear').addEventListener('change', saveOptions);
$('extraRef').addEventListener('change', saveOptions);
$('emptyAction').addEventListener('click', () => $(repos.length ? 'run' : 'addRepo').click());

// ---- Scan ---------------------------------------------------------------------------------
function progress(p) {
  $('progressText').textContent = p.text;
  const bar = $('progressBar');
  if (typeof p.frac === 'number') bar.value = p.frac; else bar.removeAttribute('value');
}
window.api.onProgress(progress);

// Dismissed warnings stay hidden until the next sync, which clears the list.
const dismissed = () => JSON.parse(localStorage.getItem('dismissed-warnings') || '[]');
function showReport({ report, warnings }) {
  const shown = warnings.filter((w) => !dismissed().includes(w));
  $('warnings').replaceChildren(...shown.map((w) => {
    const box = Object.assign(document.createElement('div'), { className: 'warn-box' });
    const close = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Dismiss', ariaLabel: `Dismiss: ${w}` });
    close.addEventListener('click', () => {
      localStorage.setItem('dismissed-warnings', JSON.stringify([...dismissed(), w]));
      box.remove();
      if (!$('warnings').children.length) setStatus('Ready', report ? 'done' : '');
    });
    box.append(Object.assign(document.createElement('span'), { textContent: w }), close);
    return box;
  }));
  if (report) {
    const { summary: s, meta } = report;
    $('summary').replaceChildren(...[
      [meta.year, ''], [s.releases, meta.mode === 'git' ? 'months' : 'releases'], [s.changes, 'changes'], [s.commits, 'commits'], [s.developers, 'developers'],
      [`${s.simple} / ${s.medium} / ${s.complex}`, 'simple / medium / complex'],
    ].flatMap(([v, l], i) => [i ? ' · ' : '', Object.assign(document.createElement('b'), { textContent: i && typeof v === 'number' ? fmt.format(v) : v }), ' ' + l]));
    $('resultsBar').hidden = false;
    $('empty').hidden = true;
    for (const id of ['overview', 'dashboard']) if ($(id).src !== report[id]) $(id).src = report[id];
    showView(view);
  }
  if (shown.length) setStatus('Check sync', 'conflict');
  else if (report) setStatus('Ready', 'done');
}

async function sync(join = false) {
  if (busy) return;
  busy = true;
  $('run').disabled = $('emptyAction').disabled = true;
  $('error').hidden = true;
  $('progress').hidden = false;
  localStorage.removeItem('dismissed-warnings');
  setStatus('Syncing', 'running');
  try {
    const done = await call('sync', join ? { join } : { options: scanOptions() });
    showReport(done);
    await loadBranches();
  } catch (e) {
    $('error').textContent = e.message;
    $('error').hidden = false;
    setStatus('Failed', 'error');
  } finally {
    busy = false;
    $('run').disabled = $('emptyAction').disabled = false;
    $('progress').hidden = true;
  }
}
$('run').addEventListener('click', () => sync());

const exportOptions = $('exportOptions');
exportOptions.addEventListener('click', (e) => {
  if (e.target.closest('button')) {
    exportOptions.open = false;
    exportOptions.querySelector('summary').focus();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (!exportOptions.contains(e.target)) exportOptions.open = false;
});
exportOptions.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && exportOptions.open) {
    exportOptions.open = false;
    exportOptions.querySelector('summary').focus();
  }
});

document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', async () => {
  const [what, format] = b.dataset.export.split(':');
  try {
    const file = await call('exportData', { what, format });
    if (file) toast('Saved ' + file, true);
  } catch (e) { toast(e.message); }
}));
// Dashboard and annual recap share the results area.
let view = sessionStorage.getItem('release-view') === 'overview' ? 'overview' : 'dashboard';
function showView(v) {
  view = v;
  sessionStorage.setItem('release-view', v);
  document.querySelectorAll('[data-view]').forEach((b) => { b.setAttribute('aria-pressed', String(b.dataset.view === v)); b.setAttribute('aria-selected', String(b.dataset.view === v)); });
  $('dashboard').hidden = v !== 'dashboard';
  $('overview').hidden = v !== 'overview';
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
$('openOverview').addEventListener('click', () => call('openPage', view));
$('exportPdf').addEventListener('click', async () => {
  try {
    const file = await call('exportPdf');
    if (file) toast('Saved ' + file, true);
  } catch (e) { toast(e.message); }
});

// ---- Settings -----------------------------------------------------------------------------
const lines = (id) => $(id).value.split('\n').map((l) => l.trim()).filter(Boolean);
function fillSettings(s) {
  $('appName').value = s.appName;
  $('lateDays').value = s.lateDays;
  for (const k of ['simpleFiles', 'simpleLines', 'mediumFiles', 'mediumLines']) $(k).value = s.complexity[k];
  $('aliases').value = s.aliases.map((a) => `${a.pattern} => ${a.name}`).join('\n');
  $('skipFiles').value = s.skipFiles.join('\n');
  $('skipLineFiles').value = s.skipLineFiles.join('\n');
}
function readSettings() {
  const aliases = lines('aliases').map((l) => {
    const i = l.lastIndexOf('=>');
    if (i < 0) throw new Error(`Alias line needs "=>": ${l}`);
    return { pattern: l.slice(0, i).trim(), name: l.slice(i + 2).trim() };
  });
  return {
    appName: $('appName').value.trim() || 'App',
    lateDays: $('lateDays').value,
    complexity: Object.fromEntries(['simpleFiles', 'simpleLines', 'mediumFiles', 'mediumLines'].map((k) => [k, $(k).value])),
    aliases,
    skipFiles: lines('skipFiles'),
    skipLineFiles: lines('skipLineFiles'),
  };
}
$('settingsOpen').addEventListener('click', () => {
  fillSettings(config.settings);
  $('settingsError').hidden = true;
  $('settingsDialog').showModal();
});
$('settingsCancel').addEventListener('click', () => $('settingsDialog').close());
$('settingsReset').addEventListener('click', async () => fillSettings(await call('defaults')));
$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    config.settings = await call('saveSettings', readSettings());
    $('settingsDialog').close();
    loadBranches();
  } catch (err) {
    $('settingsError').textContent = err.message;
    $('settingsError').hidden = false;
  }
});

(async () => {
  const [cfg, state] = await Promise.all([call('config'), call('syncState')]);
  config = cfg;
  repos = config.repos;
  $('year').value = config.year;
  $('compareYear').value = config.compareYear === undefined ? config.year - 1 : config.compareYear;
  setMode(config.mode);
  showReport(state);
  if (state.running) {
    if (state.progress) progress(state.progress);
    await sync(true);
  } else await loadBranches();
})();
