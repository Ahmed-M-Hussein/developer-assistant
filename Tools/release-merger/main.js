// Release Merger: merges a list of branches into a release branch, pausing on conflicts.
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, nativeTheme } = require('electron');
const fs = require('fs');
const path = require('path');
const { execFile, spawn } = require('child_process');
const ai = require('./ai');

// Apps launched from Finder get a minimal PATH; make sure git and `code` are found.
if (process.platform !== 'win32') process.env.PATH = [process.env.PATH, '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'].join(':');

let win;
// ponytail: single in-memory run, one merge at a time. Fine for a desktop tool.
let state = fresh();
function fresh() {
  return { status: 'idle', repo: '', release: '', items: [], current: -1, conflictFiles: [], message: '', log: [] };
}
// AI-resolved merges use the user's template from AI settings; everything else keeps git's default message.
function commitArgs(item) {
  if (!item.ai) return ['--no-edit'];
  const s = ai.publicSettings();
  const vars = { branch: item.name, release: state.release, files: state.conflictFiles.join(', '), model: s.model, provider: s.providers[s.provider].label };
  const m = s.commitMessage.replace(/\{(branch|release|files|model|provider)\}/g, (_, k) => vars[k]).trim();
  return m ? ['-m', m] : ['--no-edit'];
}
const busy = () => ['running', 'conflict'].includes(state.status);
const emit = () => win && !win.isDestroyed() && win.webContents.send('state', state);

function git(repo, args) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: repo, maxBuffer: 20 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: stdout.trim(), err: stderr.trim() });
    });
  });
}

function log(text, kind = 'info') {
  state.log.push({ t: Date.now(), kind, text });
  if (state.log.length > 500) state.log.shift();
  emit();
}

async function unmergedFiles(repo) {
  const r = await git(repo, ['diff', '--name-only', '--diff-filter=U']);
  return r.out ? r.out.split('\n') : [];
}

function openInVSCode(repo, files) {
  const args = [repo, ...files.map((f) => path.join(repo, f))];
  // On Windows `code` is a .cmd shim, which needs cmd.exe to run.
  const [cmd, pre] = process.platform === 'win32' ? ['cmd.exe', ['/c', 'code']] : ['code', []];
  const child = spawn(cmd, [...pre, ...args], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => log('Could not launch VS Code ("code" command not found). Install it from VS Code: Shell Command → Install "code".', 'warn'));
  child.unref();
}

// Merge items from state.current onward until a conflict, error, or the end.
async function run() {
  const { repo } = state;
  state.status = 'running';
  for (; state.current < state.items.length; state.current++) {
    if (state.stopRequested) return finishStop();
    const item = state.items[state.current];
    if (item.status !== 'pending') continue;
    item.status = 'merging';
    log(`Merging ${item.name} into ${state.release}…`);
    const r = await git(repo, ['merge', '--no-ff', '--no-edit', item.name]);
    if (r.ok) {
      item.status = r.out.includes('Already up to date') ? 'uptodate' : 'merged';
      log(item.status === 'uptodate' ? `${item.name} already up to date.` : `Merged ${item.name}.`, 'ok');
      continue;
    }
    const files = await unmergedFiles(repo);
    if (files.length) {
      item.status = 'conflict';
      state.status = 'conflict';
      state.conflictFiles = files;
      state.continueError = '';
      state.message = `Conflict merging ${item.name}. Fix the files in VS Code, then press Continue.`;
      if (state.stopRequested) {
        try {
          await abortConflict();
          return finishStop();
        } catch (error) {
          state.stopRequested = false;
          state.continueError = error.message;
        }
      }
      log(`Conflict in ${files.length} file(s) while merging ${item.name}.`, 'warn');
      if (state.aiAuto) return autoResolve(item);
      openInVSCode(repo, files);
      return;
    }
    item.status = 'failed';
    state.status = 'error';
    state.message = r.err || r.out || 'git merge failed';
    await git(repo, ['merge', '--abort']);
    log(`Merge of ${item.name} failed: ${state.message}`, 'error');
    return;
  }
  if (state.stopRequested) return finishStop();
  state.status = 'done';
  state.conflictFiles = [];
  const skipped = state.items.filter((item) => item.status === 'skipped').length;
  state.message = skipped
    ? `Finished merging into ${state.release}. Skipped ${skipped} ${skipped === 1 ? 'branch' : 'branches'}.`
    : `All branches merged into ${state.release}.`;
  log(state.message, 'ok');
}

function fail(message) {
  state.status = 'error';
  state.message = message;
  log(message, 'error');
}

async function start({ repo, release, branches, fetch }) {
  if (busy()) throw new Error('A merge is already in progress.');
  repo = String(repo || '').trim();
  release = String(release || '').trim();
  branches = (branches || []).map((b) => String(b).trim()).filter(Boolean);
  if (!repo || !fs.existsSync(repo)) throw new Error('Repository folder does not exist.');
  if (!release) throw new Error('Release branch is required.');
  if (!branches.length) throw new Error('Add at least one branch to merge.');

  const top = await git(repo, ['rev-parse', '--show-toplevel']);
  if (!top.ok) throw new Error('That folder is not a git repository.');
  repo = top.out;
  if ((await git(repo, ['status', '--porcelain', '--untracked-files=no'])).out)
    throw new Error('Working tree has uncommitted changes. Commit or stash them first.');

  state = fresh();
  const aiSettings = ai.publicSettings();
  Object.assign(state, { repo, release, aiAuto: aiSettings.auto && aiSettings.configured, status: 'running', items: branches.map((name) => ({ name, status: 'pending' })), current: 0 });
  emit();

  if (fetch) {
    log('Fetching from remotes…');
    const f = await git(repo, ['fetch', '--all', '--prune']);
    log(f.ok ? 'Fetch complete.' : `Fetch failed: ${f.err}`, f.ok ? 'ok' : 'warn');
  }
  if (state.stopRequested) return finishStop();
  for (const ref of [release, ...branches]) {
    const exists = await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (state.stopRequested) return finishStop();
    if (!exists.ok) return fail(`Branch not found: ${ref}`);
  }
  const co = await git(repo, ['checkout', release]);
  if (state.stopRequested) return finishStop();
  if (!co.ok) return fail(`Checkout of ${release} failed: ${co.err}`);
  log(`Checked out ${release}.`, 'ok');
  run();
}

// Auto-merge with AI: resolve, commit, and keep going. Any failure pauses for manual resolution.
async function autoResolve(item) {
  state.status = 'running';
  state.message = '';
  log(`Resolving ${state.conflictFiles.length} file(s) with AI…`);
  try {
    const s = await resolveWithAi();
    if (state.stopRequested) {
      await abortConflict();
      return finishStop();
    }
    log(`AI (${s.providers[s.provider].label} ${s.model}) resolved: ${state.conflictFiles.join(', ')}`, 'ok');
    item.ai = true;
    await finishMerge();
  } catch (e) {
    if (state.stopRequested) {
      await abortConflict().catch(() => {});
      return finishStop();
    }
    state.status = 'conflict';
    state.continueError = `AI could not resolve this merge: ${e.message}`;
    state.message = `Conflict merging ${item.name}. Fix the files in VS Code, then press Continue.`;
    log(state.continueError, 'error');
    openInVSCode(state.repo, state.conflictFiles);
  }
}

function resolveWithAi() {
  const item = state.items[state.current];
  return ai.resolveConflicts({ repo: state.repo, files: state.conflictFiles, release: state.release, branch: item.name });
}

// Manual button: AI writes the files; the user reviews them, then presses Continue.
async function aiResolve() {
  if (state.status !== 'conflict') throw new Error('No conflict to resolve.');
  const s = await resolveWithAi();
  state.items[state.current].ai = true;
  state.continueError = '';
  log(`AI (${s.providers[s.provider].label} ${s.model}) resolved: ${state.conflictFiles.join(', ')}. Review, then Continue.`, 'ok');
  openInVSCode(state.repo, state.conflictFiles);
}

async function cont() {
  if (state.status !== 'conflict') throw new Error('Nothing to continue.');
  try {
    await finishMerge();
    state.continueError = '';
  } catch (e) {
    state.continueError = e.message; // shown in the conflict card until fixed
    log(`Continue blocked: ${e.message}`, 'error');
    throw e;
  }
}

async function finishMerge() {
  const { repo } = state;
  const item = state.items[state.current];

  // User already committed the merge themselves (VS Code, terminal): accept it if the branch is in HEAD.
  if (!(await git(repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).ok) {
    if (!(await git(repo, ['merge-base', '--is-ancestor', item.name, 'HEAD'])).ok)
      throw new Error(`No merge in progress and ${item.name} is not in ${state.release}. Was the merge aborted? Use Skip, or merge it again.`);
    return advance(item, 'Merge was committed outside the app');
  }

  const stillMarked = state.conflictFiles.filter((f) => {
    try {
      return /^(<{7}|>{7})( |$)/m.test(fs.readFileSync(path.join(repo, f), 'utf8'));
    } catch {
      return false; // file deleted = resolved by deletion
    }
  });
  if (stillMarked.length) throw new Error(`Conflict markers still present in: ${stillMarked.join(', ')}`);

  await git(repo, ['add', '-A', '--', ...state.conflictFiles]);
  const left = await unmergedFiles(repo);
  if (left.length) throw new Error(`Still unresolved: ${left.join(', ')}`);
  const c = await git(repo, ['commit', ...commitArgs(item)]);
  if (!c.ok) throw new Error(c.err || c.out);
  advance(item, 'Resolved and committed');
}

function advance(item, what) {
  item.status = 'merged';
  item.resolved = true;
  state.conflictFiles = [];
  state.continueError = '';
  state.message = '';
  state.status = 'running';
  log(`${what}: ${item.name}.`, 'ok');
  state.current++;
  run();
}

async function skip() {
  if (state.status !== 'conflict') throw new Error('Nothing to skip.');
  await abortConflict();
  state.items[state.current].status = 'skipped';
  state.continueError = '';
  state.conflictFiles = [];
  state.status = 'running';
  log(`Skipped ${state.items[state.current].name} (merge aborted).`, 'warn');
  state.current++;
  run();
}

async function abort() {
  if (state.status === 'running') {
    state.stopRequested = true;
    log('Stopping after the current Git operation finishes.');
  } else if (state.status === 'conflict') {
    await abortConflict();
    finishStop();
  }
}

async function abortConflict() {
  const result = await git(state.repo, ['merge', '--abort']);
  if (!result.ok && (await git(state.repo, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'])).ok) {
    throw new Error(result.err || 'Git could not abort the current merge.');
  }
}

function finishStop() {
  for (const i of state.items) if (['pending', 'merging', 'conflict'].includes(i.status)) i.status = 'cancelled';
  state.status = 'aborted';
  state.stopRequested = false;
  state.conflictFiles = [];
  state.continueError = '';
  state.message = 'Run stopped. Branches already merged stay committed on the release branch.';
  log(state.message, 'warn');
}

async function listBranches(repo) {
  if (!repo || !fs.existsSync(repo)) return [];
  const r = await git(repo, ['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', 'refs/heads', 'refs/remotes']);
  return r.ok ? r.out.split('\n').filter((b) => b && !b.endsWith('/HEAD')) : [];
}

const handlers = {
  openNitroHubQueue: async (release) => {
    if (typeof release !== 'string' || !release.trim() || /[\r\n\0]/.test(release)) {
      throw new Error('Enter a release branch first.');
    }
    clipboard.writeText(release.trim());
    try {
      await shell.openExternal('nitrohub://queue');
    } catch {
      throw new Error('Branch copied. Could not open Queue. Install or update NitroHub Agent.');
    }
    return true;
  },
  state: () => state,
  start,
  continue: cont,
  skip,
  abort,
  aiResolve,
  aiSettings: () => ai.publicSettings(),
  aiSave: (s) => ai.saveSettings(s || {}),
  reset: () => { if (!busy()) state = fresh(); emit(); },
  branches: (repo) => listBranches(repo),
  openConflicts: () => state.repo && openInVSCode(state.repo, state.conflictFiles),
  openFile: (f) => state.repo && openInVSCode(state.repo, [f]),
  pickRepo: async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose git repository' });
    return r.canceled ? null : r.filePaths[0];
  },
};
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(name, async (_e, arg) => {
    try {
      return { ok: true, data: await fn(arg) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

// release-merger://add?release=<branch>&branch=<a>&branch=<b> (sent by Azure Review Desk) queues branches in the UI.
const PROTOCOL = 'release-merger';
let pendingImport = null;
function handleUrl(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (u.protocol !== PROTOCOL + ':') return;
  const branches = u.searchParams.getAll('branch').map((b) => b.trim()).filter(Boolean);
  if (!branches.length) return;
  const data = { release: (u.searchParams.get('release') || '').trim(), branches };
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
    win.webContents.send('import', data);
    if (win.isMinimized()) win.restore();
    win.focus();
  } else pendingImport = data;
}
if (!app.requestSingleInstanceLock()) {
  app.quit();
  return; // CommonJS module scope: stops this second instance before it opens a window
}
app.on('second-instance', (_e, argv) => {
  const url = argv.find((a) => a.startsWith(PROTOCOL + '://'));
  if (url) handleUrl(url);
  else if (win) win.focus();
});
app.on('open-url', (event, url) => { event.preventDefault(); handleUrl(url); });
if (process.defaultApp) app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient(PROTOCOL);
const startUrl = process.argv.find((a) => a.startsWith(PROTOCOL + '://'));
if (startUrl) handleUrl(startUrl);

app.whenReady().then(() => {
  const windowBackground = () => nativeTheme.shouldUseDarkColors ? '#15131b' : '#f8f6fb';
  win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 720,
    minHeight: 540,
    titleBarStyle: 'hiddenInset',
    backgroundColor: windowBackground(),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  nativeTheme.on('updated', () => {
    if (!win.isDestroyed()) win.setBackgroundColor(windowBackground());
  });
  win.loadFile('index.html');
  win.webContents.on('did-finish-load', () => {
    if (pendingImport) win.webContents.send('import', pendingImport);
    pendingImport = null;
  });
  win.webContents.setWindowOpenHandler(({ url }) => (shell.openExternal(url), { action: 'deny' }));
});
app.on('window-all-closed', () => app.quit());
