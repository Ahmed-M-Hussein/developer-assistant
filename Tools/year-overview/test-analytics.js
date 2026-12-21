// Team analytics checks: builds a small git repository in a temp folder and runs ingestion, storage,
// classification, metrics, insights and reports against it. Run with `npm test`.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const db = require('./analytics/db');
const ingest = require('./analytics/ingest');
const E = require('./analytics/engine');
const { classify, messageQuality } = require('./analytics/classify');
const { insights, summary } = require('./analytics/insights');
const reports = require('./analytics/reports');
const { demoRows } = require('./analytics/demo');
const { createService } = require('./analytics/service');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-test-'));
const repo = path.join(tmp, 'repo');
fs.mkdirSync(repo);
let clock = Date.parse('2026-03-02T09:00:00Z');
function git(args, who = ['Alex Reed', 'alex@example.com']) {
  clock += 864e5; // one commit per day
  const date = new Date(clock).toISOString();
  return execFileSync('git', args, { cwd: repo, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: who[0], GIT_AUTHOR_EMAIL: who[1], GIT_COMMITTER_NAME: who[0], GIT_COMMITTER_EMAIL: who[1], GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
}
const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), text); };
const lines = (k, tag = 'x') => Array.from({ length: k }, (_, i) => `const ${tag}${i} = ${i};`).join('\n') + '\n';
const commit = (msg, who) => { git(['add', '-A'], who); git(['commit', '-q', '-m', msg], who); };
const BOB = ['Bob Stone', 'bob@example.com'];
const OLD = ['areed', 'old-laptop@example.com'];

git(['init', '-q', '-b', 'main']);
write('.mailmap', 'Alex Reed <alex@example.com> <old-laptop@example.com>\n');
write('src/auth/login.js', lines(40));
write('docs/README.md', '# Docs\n');
commit('feat: add login screen');
write('src/auth/login.js', lines(30) + lines(5, 'y'));
commit('fix: login crash on empty password\n\npassword=hunter2 was in the log', BOB);
write('src/auth/login.js', lines(30) + lines(5, 'y') + lines(3, 'z'));
commit('Handle the expired session case', OLD);
git(['mv', 'src/auth/login.js', 'src/auth/signin.js']); commit('refactor: rename login to signin');
write('src/ui/file ä.js', lines(12)); commit('feat: add widget', BOB);
write('package-lock.json', lines(500)); write('src/ui/file ä.js', lines(14)); commit('chore: bump deps');
write('src/ui/tmp.js', lines(3)); commit('test: temp file'); fs.rmSync(path.join(repo, 'src/ui/tmp.js')); commit('remove temp file');
write('src/api/client.js', lines(20)); commit('feat: api client\n\nCo-authored-by: Bob Stone <bob@example.com>');
write('src/api/client.js', lines(25)); commit('build(deps): bump axios', ['dependabot[bot]', '49699333+dependabot[bot]@users.noreply.github.com']);
const toRevert = (write('src/api/client.js', lines(21)), commit('feat: retry requests', BOB), git(['rev-parse', 'HEAD']).trim());
git(['revert', '--no-edit', toRevert]);
git(['checkout', '-q', '-b', 'feature']);
write('src/api/extra.js', lines(8)); commit('feat: extra endpoint', BOB);
git(['checkout', '-q', 'main']);
git(['merge', '-q', '--no-ff', '-m', "Merge branch 'feature'", 'feature']);
// A cherry-pick on a release branch: same author, time and subject as the original.
git(['checkout', '-q', '-b', 'release', 'HEAD~3']);
git(['cherry-pick', toRevert]);
git(['checkout', '-q', 'main']);

async function checkReviews(eng, scope) {
  const userData = path.join(tmp, 'reviews');
  fs.mkdirSync(userData);
  const configPath = path.join(userData, 'config.json');
  const loadConfig = () => JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const writeConfig = (config) => fs.writeFileSync(configPath, JSON.stringify(config));
  writeConfig({ repos: [{ path: repo, branch: 'main' }] });
  const service = createService({
    userData, loadConfig, saveConfig: (patch) => writeConfig({ ...loadConfig(), ...patch }),
    send: () => {}, dialog: { showSaveDialog: async () => ({ canceled: true }) },
    BrowserWindow: class {}, getWin: () => null,
  });
  const call = (name, args) => service.handlers[`ta.${name}`](args);
  const dev = BOB[0];
  const settings = (name, expectations) => call('settings', { roles: [{ name, expectations }], memberRoles: { [dev]: name } });
  const view = (period, opts = {}) => call('view', { page: 'reviews', scope: opts.scope || scope, arg: { dev, period, live: opts.live } });
  const save = (period, opts = {}) => call('review', { dev, period, scope, ...opts });
  const commits = (review) => review.dims.find((d) => d.key === 'contributions').metrics.commits;
  const readSaved = (period) => {
    const store = db.open(path.join(userData, 'analytics.db'));
    try { return store.review(dev, period).data; } finally { store.close(); }
  };
  try {
    assert.ok((await call('sync'))[0].added > 0);
    settings('Engineer', 'Own the API and document changes.');
    const draft = view('Spring');
    assert.equal(draft.role, 'Engineer');
    assert.equal(draft.expectations, 'Own the API and document changes.');
    assert.equal(draft.previous, null);
    const assessed = { dims: { contributions: { rating: 4, notes: 'Discuss ownership of the API.' } } };
    const first = save('Spring', { data: assessed });
    const saved = readSaved('Spring');
    assert.deepStrictEqual(saved.snapshot.scope, scope);
    assert.deepStrictEqual(saved.snapshot.dims, draft.dims);
    assert.equal(saved.snapshot.savedAt, first.savedAt);
    assert.equal(saved.snapshot.role, draft.role);
    assert.equal(saved.snapshot.expectations, draft.expectations);
    assert.deepStrictEqual(view('Spring').manual, assessed);

    write('src/api/new.js', lines(3));
    commit('feat: add another endpoint', BOB);
    assert.equal((await call('sync'))[0].added, 1);
    settings('Lead', 'Help another engineer own the API.');
    const reopened = view('Spring');
    assert.deepStrictEqual(reopened.dims, draft.dims);
    assert.equal(reopened.role, draft.role);
    assert.equal(reopened.expectations, draft.expectations);
    const live = view('Spring', { live: true });
    assert.equal(live.evidence.savedAt, null);
    assert.equal(commits(live), commits(draft) + 1);
    assert.equal(live.role, 'Lead');
    assert.equal(live.expectations, 'Help another engineer own the API.');

    const updated = { dims: { contributions: { rating: 5, notes: 'Updated notes.' } } };
    save('Spring', { data: updated, scope: { ...scope, to: '2026-05-01' } });
    assert.deepStrictEqual(readSaved('Spring'), { ...updated, snapshot: saved.snapshot });
    const report = reports.build(eng, 'review', scope, { dev, manual: readSaved('Spring') });
    assert.ok(report.sections.find((s) => s.title === 'Evidence').text[0].includes(scope.to));
    assert.deepStrictEqual(report.sections.find((s) => s.title === 'Role: Engineer').text, [draft.expectations]);
    assert.ok(report.sections.find((s) => s.title === 'Engineering contributions').text.includes(`Observed: ${draft.dims[0].evidence}`));
    assert.ok(!report.sections.some((s) => s.title === `${dev}: activity`), 'saved reports use frozen evidence throughout');
    save('Spring', { data: updated, refresh: true });
    assert.deepStrictEqual(view('Spring').dims, live.dims);
    assert.equal(view('Spring').role, 'Lead');

    save('Early', { scope: { ...scope, to: '2026-03-10' } });
    save('Future', { scope: { ...scope, to: '2026-05-31' } });
    save('Other member', { dev: 'Alex Reed', scope: { ...scope, to: '2026-05-02' } });
    assert.equal(view('Early').previous, null);
    assert.equal(view('Spring').previous.period, 'Early');
    assert.equal(view('Spring follow-up').previous.period, 'Spring', 'same end date is eligible');
    save('May', { scope: { ...scope, to: '2026-05-15' } });
    const previous = view('May').previous;
    assert.equal(previous.period, 'Spring', 'ignore future reviews, the current review and other members');
    assert.deepStrictEqual(previous.data.dims, updated.dims);

    call('passcode', { next: 'phase-five-test' });
    call('lock');
    assert.throws(() => view('May'), { message: 'LOCKED' });
    assert.throws(() => call('view', { page: 'reviews', scope }), { message: 'LOCKED' });
    assert.throws(() => save('May'), { message: 'LOCKED' });
    await assert.rejects(call('report', { kind: 'review', dev, period: 'May', scope }), { message: 'LOCKED' });
    call('unlock', { passcode: 'phase-five-test' });
    assert.equal(view('May').previous.period, 'Spring');
  } finally {
    service.close();
  }
}

(async () => {
  // ---- parsing helpers
  assert.deepStrictEqual(ingest.expandRename('src/{a => b}/x.js'), ['src/a/x.js', 'src/b/x.js']);
  assert.deepStrictEqual(ingest.expandRename('src/{ => sub}/x.js'), ['src/x.js', 'src/sub/x.js']);
  assert.strictEqual(ingest.unquote('"src/\\303\\244.js"'), 'src/ä.js');
  assert.ok(!ingest.redact('token ghp_abcdefghijklmnopqrstuvwxyz0123456789 password=secret').includes('secret'));
  assert.ok(!ingest.redact('ghp_abcdefghijklmnopqrstuvwxyz0123456789').includes('ghp_abc'));

  // ---- ingestion and storage
  const store = db.open(path.join(tmp, 'a.db'));
  const row = store.repo(repo, 'repo');
  let res = await ingest.syncRepo(store, row, { branches: ['main', 'release'] });
  const all = store.commits('0000', '9999');
  assert.strictEqual(res.added, all.length);
  assert.ok(all.every((c) => !/hunter2/.test(c.body || '')), 'secrets are redacted before storage');
  const renamed = all.find((c) => c.subject.startsWith('refactor: rename'));
  assert.deepStrictEqual(JSON.parse(renamed.files).map((f) => [f[0], f[1], f[4]]), [['src/auth/signin.js', 'src/auth/login.js', 'R']]);
  const quoted = all.find((c) => c.subject === 'feat: add widget');
  assert.strictEqual(JSON.parse(quoted.files)[0][0], 'src/ui/file ä.js', 'quoted paths are unquoted');
  const statuses = all.flatMap((c) => JSON.parse(c.files).map((f) => f[4]));
  assert.ok(statuses.includes('A') && statuses.includes('D') && statuses.includes('M'));

  // Incremental: only the new commit is read.
  write('src/api/client.js', lines(22)); commit('fix: timeout', BOB);
  res = await ingest.syncRepo(store, store.repo(repo, 'repo'), { branches: ['main', 'release'] });
  assert.strictEqual(res.added, 1, 'incremental sync reads only new commits');
  res = await ingest.syncRepo(store, store.repo(repo, 'repo'), { branches: ['main', 'release'] });
  assert.strictEqual(res.added, 0);

  // ---- normalization
  const settings = { ...E.DEFAULTS, aliases: [] };
  const rows = store.commits('0000', '9999');
  const eng = E.createEngine({ rows, repos: { [row.id]: 'repo' }, settings, overrides: [], criticality: {} });
  const by = (s) => eng.all.find((c) => c.subject === s);
  assert.strictEqual(by('Handle the expired session case').dev, 'Alex Reed', '.mailmap is applied');
  assert.ok(by('build(deps): bump axios').bot, 'dependabot is a bot');
  assert.deepStrictEqual(by('feat: api client').coauthors, ['Bob Stone']);
  assert.strictEqual(by('chore: bump deps').files.some((f) => f.path === 'package-lock.json'), false, 'lock files are excluded');
  assert.strictEqual(by('chore: bump deps').excludedFiles, 1);
  const rev = eng.all.find((c) => c.type === 'revert');
  assert.ok(rev && rev.reverts && toRevert.startsWith(rev.reverts.slice(0, 7)));
  assert.ok(eng.all.find((c) => c.merge).type === 'merge');
  const retries = eng.all.filter((c) => c.subject === 'feat: retry requests');
  assert.strictEqual(retries.length, 2);
  assert.strictEqual(retries.filter((c) => !c.dup).length, 1, 'a cherry-pick counts once');

  const scope = { from: '2026-03-01', to: '2026-04-30' };
  const ov = eng.overview(scope);
  const kpi = (k) => ov.kpis.find((x) => x.key === k).value;
  const counted = eng.all.filter((c) => !c.bot && !c.dup && !c.merge && c.day >= scope.from && c.day <= scope.to);
  assert.strictEqual(kpi('commits'), counted.length, 'commit count excludes bots, merges and duplicates');
  assert.strictEqual(kpi('contributors'), 2);

  // Every page computes on real data, on an empty period and with filters, without NaN.
  const empty = { from: '2020-01-01', to: '2020-01-31' };
  const filtered = { ...scope, devs: ['Bob Stone'], module: 'src/api' };
  for (const sc of [scope, empty, filtered]) {
    const out = [eng.overview(sc), eng.activity(sc), eng.types(sc), eng.commitsPage(sc), eng.codeChanges(sc), eng.practices(sc), eng.ownershipPage(sc, 'recency'), eng.knowledgePage(sc), eng.busPage(sc),
      eng.collaboration(sc), eng.repositories(sc), eng.modules(sc), eng.hotspots(sc), eng.members(sc), eng.profile(sc, 'Alex Reed'), eng.compare(sc, 'developer', ['Alex Reed', 'Bob Stone']), eng.review(sc, 'Bob Stone'),
      insights(eng, sc), summary(eng, sc), summary(eng, sc, { dev: 'Bob Stone' }), eng.drill(sc, { type: 'feature' })];
    const json = JSON.stringify(out);
    assert.ok(!/NaN|Infinity/.test(json), `no NaN or Infinity for ${JSON.stringify(sc)}`);
    for (const k of Object.keys(reports.KINDS)) {
      const r = reports.build(eng, k, sc, { dev: 'Bob Stone', manual: {} });
      assert.ok(reports.toCsv(r, {}).length && reports.toHtml(r, {}).includes('</html>') && reports.toXls(r, {}).includes('</Workbook>'));
    }
  }
  assert.strictEqual(eng.drill(filtered, {}).commits.every((c) => c.dev === 'Bob Stone'), true);
  const R = E.makeRules({ ...settings, aliases: [{ pattern: 'AReed|Alex (J\\. )?Reed', name: 'Alex Reed' }] });
  assert.deepStrictEqual(['aReed', 'AREED', 'Alex J. Reed', 'Not AReed'].map((x) => R.dev(x, 'x@y.z')), ['Alex Reed', 'Alex Reed', 'Alex Reed', 'Not AReed'], 'aliases match like Year Overview');
  store.close();
  await checkReviews(eng, scope);

  // ---- classification
  const C = (subject, files = [['src/a.js']], parents = 1) => classify({ subject, parents, files: files.map(([p]) => ({ path: p, kind: require('./analytics/classify').fileKind(p) })) });
  assert.deepStrictEqual([C('feat(auth): add sso').type, C('feat(auth): add sso').confidence], ['feature', 'high']);
  assert.strictEqual(C('Revert "feat: x"').type, 'revert');
  assert.strictEqual(C("Merge branch 'x'", undefined, 2).type, 'merge');
  assert.strictEqual(C('update', [['src/a.test.js'], ['src/b.spec.ts']]).type, 'testing');
  assert.strictEqual(C('Fixed crash when list is empty').type, 'bugfix');
  assert.strictEqual(C('wip').type, 'unknown');
  assert.ok(messageQuality('fix: handle empty list in cart (AB-123)', '').score > messageQuality('fix', '').score);

  // ---- metrics on hand-made inputs
  const file = (devs) => { const m = new Map(Object.entries(devs)); const volume = [...m.values()].reduce((a, b) => a + b, 0); const owner = [...m].sort((a, b) => b[1] - a[1])[0][0]; return { devs: m, volume, owner }; };
  assert.deepStrictEqual(E.busFactor([file({ a: 10 }), file({ a: 10 }), file({ b: 10 })]), { factor: 1, removed: ['a'], files: 3 });
  assert.strictEqual(E.busFactor([file({ a: 5, b: 5 }), file({ a: 5, b: 5 })]).factor, 2, 'shared files need both people gone');
  assert.strictEqual(E.busFactor([]).factor, null);
  const hist = new Map([['f', { module: 'm', history: [{ day: '2026-01-01', dev: 'a', add: 10, del: 0 }, { day: '2026-01-05', dev: 'b', add: 0, del: 4 }, { day: '2026-03-01', dev: 'a', add: 0, del: 9 }] }]]);
  const st = E.shortTermChurn(hist, 21);
  assert.deepStrictEqual([st.lines, st.revisits, st.ownRevisitShare], [4, 1, 0], 'only changes within the window count');

  // ---- demo data is complete and labelled
  const d = demoRows();
  const demo = E.createEngine({ rows: d.rows, repos: d.repos, settings, overrides: [], criticality: {}, demo: true });
  assert.ok(demo.demo && demo.all.length > 1000);
  assert.ok(insights(demo, { from: '2026-01-01', to: '2026-06-30' }).length > 0);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Team analytics: all checks passed.');
})().catch((e) => { fs.rmSync(tmp, { recursive: true, force: true }); console.error(e); process.exit(1); });
