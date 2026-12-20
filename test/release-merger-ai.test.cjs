const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

// Runs the real merge engine on a real conflict, with the AI call stubbed.
async function merge(t, { commitMessage, resolve }) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'release-merger-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const commit = (text) => { fs.writeFileSync(path.join(repo, 'a.txt'), text); git('add', '.'); git('commit', '-m', text.trim()); };
  git('init', '-b', 'release/1');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  commit('base\n');
  git('checkout', '-b', 'feature/$&');
  commit('incoming\n');
  git('checkout', 'release/1');
  commit('current\n');

  const handlers = new Map();
  const electron = { app: { requestSingleInstanceLock: () => false, quit() {} }, ipcMain: { handle: (name, fn) => handlers.set(name, fn) } };
  const settings = { provider: 'anthropic', model: 'test-model', auto: true, configured: true, commitMessage, providers: { anthropic: { label: 'Claude' } } };
  const ai = { publicSettings: () => settings, resolveConflicts: async () => { resolve(path.join(repo, 'a.txt')); return settings; } };
  const child = { ...require('node:child_process'), spawn: () => ({ on() {}, unref() {} }) }; // never opens VS Code
  const source = fs.readFileSync(require.resolve('../Tools/release-merger/main.js'), 'utf8');
  vm.runInNewContext('(function () {' + source + '\n})()', {
    process: { platform: process.platform, env: { ...process.env } },
    require: (name) => ({ electron, './ai': ai, child_process: child })[name] || require(name),
  });
  const started = await handlers.get('start')(null, { repo, release: 'release/1', branches: ['feature/$&'] });
  assert.equal(started.ok, true, started.error);
  let state;
  for (let i = 0; i < 200; i++) {
    state = (await handlers.get('state')()).data;
    if (state.status !== 'running') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  return { state, git };
}
const combine = (file) => fs.writeFileSync(file, 'current\nincoming\n');

test('auto-merge commits the AI resolution with the message template', async (t) => {
  const { state, git } = await merge(t, { commitMessage: '{branch} > {release}: {files} by {provider} {model}', resolve: combine });
  assert.equal(state.status, 'done', state.continueError);
  assert.equal(git('log', '-1', '--format=%s'), 'feature/$& > release/1: a.txt by Claude test-model');
  assert.equal(git('log', '-1', '--format=%P').split(' ').length, 2);
  assert.equal(git('show', 'HEAD:a.txt'), 'current\nincoming');
});

test('an empty template keeps the default Git message', async (t) => {
  const { state, git } = await merge(t, { commitMessage: '', resolve: combine });
  assert.equal(state.status, 'done', state.continueError);
  assert.match(git('log', '-1', '--format=%s'), /^Merge branch 'feature\/\$&' into release\/1/);
});

test('a failed AI resolution pauses without committing', async (t) => {
  const { state, git } = await merge(t, { commitMessage: 'x', resolve: () => { throw Error('declined'); } });
  assert.equal(state.status, 'conflict');
  assert.match(state.continueError, /declined/);
  assert.equal(git('log', '-1', '--format=%s'), 'current');
});
