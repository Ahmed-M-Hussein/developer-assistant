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
const thanks = require('./analytics/thanks');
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
    assert.ok((await service.sync())[0].added > 0);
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
    assert.equal((await service.sync())[0].added, 1);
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
  assert.deepStrictEqual(['aReed', 'AREED', 'Alex J. Reed', 'Not AReed'].map((x) => R.dev(x, 'x@y.z')), ['Alex Reed', 'Alex Reed', 'Alex Reed', 'Not AReed'], 'aliases match like Release Stats');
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

  // ---- thank-you pages
  const year = +demo.dataRange.last.slice(0, 4) - 1; // the demo history always reaches into the year before
  const data = thanks.collect(demo, year, 'Sara Haddad');
  const yearCommits = demo.all.filter((c) => c.dev === 'Sara Haddad' && !c.merge && !c.bot && !c.dup && c.day.startsWith(String(year))).length;
  assert.strictEqual(data.commits, yearCommits);
  assert.strictEqual(data.months.reduce((a, b) => a + b, 0), yearCommits, 'months add up to the commits');
  assert.ok(data.facts.length > 0 && data.facts.length <= thanks.LIMITS.facts && !data.facts.some((f) => f.includes('(root)')));
  const none = thanks.collect(eng, 2020, 'Alex Reed');
  assert.deepStrictEqual(none.facts, [], 'an empty year suggests nothing');
  for (const [id] of thanks.TEMPLATES) {
    for (const x of [data, none]) assert.ok(!/NaN|Infinity|undefined/.test(thanks.page(id, x, {})), `${id} draws`);
    const custom = thanks.page(id, data, { message: '<img src=x> & thanks', facts: [], from: '<b>Lead</b>' }, { demo: true });
    assert.ok(custom.includes('&lt;img src=x&gt; &amp; thanks') && !custom.includes('<img') && !custom.includes('<b>Lead'), `${id} escapes text`);
    assert.ok(!custom.includes('<ul>') && custom.includes('Sample data'), `${id}: cleared facts stay cleared, demo is labelled`);
  }
  assert.strictEqual(new Set(thanks.TEMPLATES.map(([id]) => id)).size, 48);
  assert.deepStrictEqual(Object.fromEntries(Object.entries(Object.groupBy(thanks.TEMPLATES, (t) => t[2])).map(([group, items]) => [group, items.length])),
    { Official: 6, Awards: 6, Casual: 6, Celebration: 6, Application: 6, Nature: 6, Minimal: 6, 'End of Year': 6 });
  assert.strictEqual(Object.values(data.calendar).reduce((sum, count) => sum + count, 0), yearCommits);
  const mapCells = (year, calendar) => [...thanks.page('commit-map', { ...data, year, calendar }).matchAll(/<rect [^>]+>/g)]
    .slice(0, -5).map(([cell]) => cell); // exclude the five legend swatches
  assert.strictEqual(mapCells(2025, {}).length, 365);
  const leap = mapCells(2012, { '2012-02-29': 8, '2012-12-31': 1 }); // Sunday start, 54 columns
  assert.strictEqual(leap.length, 366);
  assert.ok(leap[59].includes('y="42.00"') && leap[59].includes('#074b42'));
  assert.ok(leap[365].includes('y="36.00"') && leap[365].includes('#9ddcc2'));
  assert.ok(leap[0].includes('#e1e9e6'));
  assert.strictEqual(new Set(Object.values(data.messages).map(([m]) => m.text)).size, 5, 'one default per tone in use');
  for (const [id, , category] of thanks.TEMPLATES) {
    const suggestions = data.messages[category];
    assert.ok(suggestions.every((m) => m.text.includes('Sara') && m.text.length <= 320));
    assert.ok(thanks.page(id, data).includes(suggestions[0].text));
    assert.ok(!thanks.page(id, data, { message: '' }).includes(suggestions[0].text));
    const custom = thanks.page(id, data, { personal: { Casual: 'My note' }, message: 'Shared text' });
    assert.ok(custom.includes(category === 'Casual' ? 'My note' : 'Shared text'));
    assert.deepStrictEqual(none.messages[category].map((m) => m.label), ['Year']);
  }
  // Every tone offers four different wordings that name the person and fit; teammates start with different ones.
  for (const d of [data, none]) for (const list of Object.values(d.messages)) for (const { tones } of list) {
    assert.deepStrictEqual(Object.keys(tones).sort(), thanks.TONES.map(([id]) => id).sort());
    for (const texts of Object.values(tones)) {
      assert.strictEqual(new Set(texts).size, 4);
      assert.ok(texts.every((t) => t.includes(d.dev.split(' ')[0]) && t.length <= 320 && !/undefined|NaN|  /.test(t)), texts.join('\n'));
    }
  }
  const everyone = demo.options().devs.map((dev) => thanks.collect(demo, year, dev).variant);
  assert.strictEqual(new Set(everyone).size, 4);
  assert.ok(thanks.page('laurel', data, { tone: 'numbers' }).includes(data.messages.Official[0].tones.numbers[data.variant]));
  assert.ok(thanks.page('laurel', data, { tone: 'nope' }).includes(data.messages.Official[0].text));
  // Titles: the design's own unless the lead writes one, at a size that shrinks with its length.
  const titled = (id, title) => thanks.page(id, data, { title }).match(/<div class="title"[^>]*font-size:([\d.]+)mm"><span>([^<]*)<\/span>/).slice(1);
  for (const [id] of thanks.TEMPLATES) {
    assert.strictEqual(titled(id, '')[1], titled(id, undefined)[1]);
    assert.ok(titled(id, '')[1]);
    assert.strictEqual(titled(id, ' <b>Hi ')[1], '&lt;b&gt;Hi');
    assert.ok(+titled(id, 'Certificate of outstanding contribution to the whole engineering team')[0] < +titled(id, 'Hi')[0], id);
  }
  // Colors apply to their own design only, and only real colors get through.
  for (const [id] of thanks.TEMPLATES) {
    const own = thanks.PALETTES[id];
    assert.ok(Object.values(own).every((hex) => /^#[0-9a-f]{6}$/.test(hex)), id);
    const plain = thanks.page(id, data);
    assert.strictEqual(thanks.page(id, data, { colors: { other: { paper: '#123456' }, [id]: { paper: 'red;}', extra: '#123456' } } }), plain);
    const painted = thanks.page(id, data, { colors: { [id]: { paper: '#123456', art: '#0a7b3c' } } });
    assert.ok(painted.includes('style="--paper:#123456"'), id);
    if (own.art) assert.ok(painted.includes('#0a7b3c') && !painted.split('class="copy"')[0].includes(own.art), id);
  }
  // The artwork switch: on unless turned off.
  for (const [id] of thanks.TEMPLATES) {
    assert.ok(!thanks.page(id, data).includes(' plain"') && !thanks.page(id, data, { art: true }).includes(' plain"'));
    assert.ok(thanks.page(id, data, { art: false }).includes(' plain"'), id);
  }
  // Messages have no length limit and keep their line breaks; the size is the lead's choice times the measured fit.
  // One ready-made message per statistic; each person gets one from their own top statistics.
  const ready = thanks.readyMade(year);
  assert.deepStrictEqual(ready.map(([key]) => key).sort(), thanks.STATS.map(([key]) => key).sort());
  assert.strictEqual(new Set(ready.map(([, , text]) => text)).size, 10);
  assert.ok(ready.every(([, , text]) => text.includes(`throughout ${year}.\n\n`) && !text.includes('{')));
  const team10 = demo.options().devs.map((dev) => thanks.collect(demo, year, dev)).filter((d) => d.commits);
  assert.ok(team10.every((d) => d.stats.top.includes(d.stats.match) && d.matched === ready.find(([key]) => key === d.stats.match)[2]));
  assert.strictEqual(new Set(team10.map((d) => d.matched)).size, team10.length, 'teammates get different messages');
  assert.ok(none.matched.includes('outstanding performance'), 'an empty year still has a message');
  assert.ok(thanks.page('laurel', data, { matched: true }).includes(data.matched));
  assert.ok(thanks.page('laurel', data, { matched: true, message: 'Shared' }).includes('>Shared<'));
  const long = Array(40).fill('A long line of thanks. '.repeat(10).trim()).join('\n');
  assert.ok(thanks.page('laurel', data, { message: long }).includes(long));
  const sized = (given) => thanks.page('laurel', data, given).match(/<p dir="auto" style="font-size:([^"]+)em">/)[1];
  assert.deepStrictEqual([sized({}), sized({ textSize: 1.5 }), sized({ textSize: 1.5, fit: .5 }), sized({ textSize: 99 }), sized({ textSize: '1;color:red' })], ['1', '1.5', '0.75', '2', '1']);
  assert.ok(thanks.page('laurel', data, { opening: '<i>Cheers' }).includes('&lt;i&gt;Cheers'));
  // Only the matching test file should inform the testing message, even in a mixed commit.
  const fixture = {
    review: () => ({ profile: { calendar: {}, totals: { commits: 5 }, prevTotals: { commits: 0 },
      modules: [{ module: 'src/store' }], owned: [], repos: [] },
      dims: [{ key: 'testing', positives: ['Regular test changes'] }, { key: 'documentation', positives: [] }] }),
    ctxFor: () => ({ cur: Array(5).fill({ dev: 'Ali Reed', files: [
      { module: 'src/store', kind: 'documentation' }, { module: 'tests/cart', kind: 'testing' },
    ] }) }),
  };
  const ali = thanks.collect(fixture, year, 'Ali Reed');
  assert.deepStrictEqual(ali.messages.Casual.map((m) => m.label), ['Cart']);
  assert.ok(ali.messages.Casual[0].text.includes('Cart') && !ali.messages.Casual[0].text.includes('Store'));
  const change = (area, day, extra = {}) => ({ dev: 'Ali Reed', subject: 'fix: validation AD-12345', day,
    files: [{ module: 'src/containers', path: `src/containers/${area}/index.ts`, kind: 'code' }], ...extra });
  const history = [change('CreditCardDetails', '2026-02-11'), change('CreditCardDetails', '2026-05-07'),
    change('CreditCardDetails', '2026-08-05'), change('Shared', '2026-08-01'), change('IgnoreMe', '2026-08-06', { type: 'revert' }),
    change('Other', '2026-08-07', { dev: 'Other Person' }), change('SecretToken', '2026-08-01')];
  const focused = thanks.collect({ ...fixture, ctxFor: () => ({ cur: history }) }, 2026, 'Ali Reed');
  assert.deepStrictEqual(focused.facts, ['Credit Card Details · Validation']);
  assert.match(focused.messages.Application[0].text, /validation rules in Credit Card Details/);
  assert.match(focused.messages['End of Year'][0].text, /February to August/);
  assert.doesNotMatch(JSON.stringify(focused.messages), /containers|AD-12345|Secret|Other|IgnoreMe/);
  // A common feature touched on every developer's branch should carry less weight
  // than equally frequent work specific to one person. Repeated files count once.
  const team = ['Ali Reed', 'Bea West', 'Chris Hart'].flatMap((dev) => [
    change('Dashboard', '2026-04-02', { dev }), change('Dashboard', '2026-04-04', { dev }),
  ]);
  const rare = change('Finance', '2026-04-02');
  team.push(rare, change('Finance', '2026-04-04'));
  const ranked = thanks.collect({ ...fixture, ctxFor: () => ({ cur: team }) }, 2026, 'Ali Reed');
  assert.strictEqual(ranked.messages.Official[0].label, 'Finance');
  const only = change('Settings', '2026-01-01');
  only.files = Array(30).fill(only.files[0]);
  const isolated = thanks.collect({ ...fixture, ctxFor: () => ({ cur: [only] }) }, 2026, 'Ali Reed');
  assert.deepStrictEqual(isolated.facts, ['Settings']);
  for (const [path, module, subject, expected] of [
    ['packages/order-tracking/src/index.ts', 'packages/order-tracking', '', 'Order Tracking'],
    ['services/billing/invoice.go', 'services/billing', '', 'Billing'],
    ['libs/src/lib.rs', 'libs/src', 'feat(parser): handle escaped text', 'Parser'],
    ['main.py', '(root)', 'fix: date handling', 'Weather Station'],
    ['src/features/old/view.ts', 'Inventory Control', '', 'Inventory Control'],
    ['src/features/التقارير/index.ts', 'src/features', '', 'التقارير'],
    ['android/app/src/main/java/org/example/features/Search/View.kt', 'android/app', '', 'Search'],
  ]) {
    const cur = [{ dev: 'Ali Reed', repo: 'weather-station', subject, files: [{ module, path }] }];
    const result = thanks.collect({ ...fixture, ctxFor: () => ({ cur }) }, 2026, 'Ali Reed');
    assert.strictEqual(result.messages.Official[0].label, expected);
  }
  // Statistics: exact counts, the top four by standing in the team, and the lead's own choice.
  const { statistics, STATS } = require('./analytics/statistics');
  const did = (dev, day, type, kind = 'code', path = 'a.js') => ({ dev, day, type, repo: 'app', files: [{ path, module: 'src', kind }] });
  const year4 = [did('A', '2025-12-29', 'feature'), did('A', '2026-01-04', 'feature'), did('A', '2026-01-05', 'bugfix'), did('A', '2026-01-19', 'refactor', 'documentation', 'b.md'),
    ...Array.from({ length: 9 }, () => did('B', '2026-01-05', 'feature', 'testing'))];
  assert.deepStrictEqual(statistics(year4, 'A').values, { commits: 4, days: 4, features: 2, fixes: 1, streak: 2, areas: 1, files: 2, tests: 0, cleanups: 1, docs: 1 });
  assert.deepStrictEqual(statistics(year4, 'A').top, ['days', 'fixes', 'streak', 'files'], 'commits and features trail B, areas are equal');
  assert.deepStrictEqual(statistics(year4, 'Nobody').top, []);
  assert.strictEqual(STATS.length, 10);
  assert.strictEqual(data.stats.values.commits, data.commits);
  assert.strictEqual(data.stats.top.length, 4);
  const shown = (given) => (thanks.page('laurel', data, given).match(/<dt>/g) || []).length;
  assert.deepStrictEqual([shown({}), shown({ stats: [] }), shown({ stats: ['commits', 'nope'] })], [4, 0, 1]);
  // The commit map, commit chart and logo are optional on every design.
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const plots = (id, given, d = data) => (thanks.page(id, d, given).match(/class="plot"/g) || []).length;
  for (const [id] of thanks.TEMPLATES) {
    assert.deepStrictEqual([plots(id, {}), plots(id, { map: true }), plots(id, { chart: true })], [0, id === 'commit-map' ? 0 : 1, 1], id);
    assert.ok(thanks.page(id, data, { logo: png }).includes(`src="${png}"`));
    assert.ok(!/NaN|Infinity|undefined/.test(thanks.page(id, none, { map: true, chart: true })), `${id} draws an empty year`);
  }
  const bars = [...thanks.page('laurel', { ...data, months: [10, 5, ...Array(10).fill(0)] }, { chart: true }).matchAll(/class="bar"[^>]* height="([\d.]+)"/g)].map((m) => +m[1]);
  assert.deepStrictEqual(bars, [15, 7.5, ...Array(10).fill(0)]);
  for (const logo of ['https://example.com/a.png', 'data:image/svg+xml;base64,AAAA', `${png}" onerror="x`, 5]) assert.ok(!thanks.page('laurel', data, { logo }).includes('<img'));
  assert.throws(() => thanks.page('constructor', data));
  assert.throws(() => thanks.page('nope', data, {}));

  // ---- open branches, on a repository with its own server
  const { openBranches, openCommits, updateBranches } = require('./analytics/branches');
  const server = path.join(tmp, 'server.git'), work = path.join(tmp, 'work'), other = path.join(tmp, 'other');
  const at = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=Bob Stone', '-c', 'user.email=bob@example.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const put = (dir, f, text, msg) => { fs.writeFileSync(path.join(dir, f), text); at(dir, 'add', '-A'); at(dir, 'commit', '-qm', msg); };
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', server]);
  execFileSync('git', ['clone', '-q', server, work], { stdio: 'ignore' });
  at(work, 'checkout', '-q', '-B', 'main'); put(work, 'a.txt', 'one\n', 'start');
  for (const [b, f, t] of [['feature/new', 'b.txt', 'b\n'], ['feature/clash', 'a.txt', 'branch\n'], ['feature/squashed', 'c.txt', 'c\n'], ['feature/merged', 'd.txt', 'd\n'], ['release/1.0', 'e.txt', 'e\n']]) {
    at(work, 'checkout', '-q', '-b', b, 'main'); put(work, f, t, `work on ${b} token=abc123`);
  }
  at(work, 'checkout', '-q', 'main'); at(work, 'merge', '-q', '--no-ff', '--no-edit', 'feature/merged'); at(work, 'merge', '-q', '--squash', 'feature/squashed'); at(work, 'commit', '-qm', 'squash');
  put(work, 'a.txt', 'main\n', 'change a'); at(work, 'push', '-q', 'origin', '--all');
  const objectCount = () => at(work, 'count-objects');
  const before = objectCount();
  const open = await openBranches(work, 'origin/main', { since: '2000-01-01' });
  assert.deepStrictEqual(Object.fromEntries(open.map((b) => [b.name, b.state])), { 'feature/new': 'clean', 'feature/clash': 'conflict', 'feature/squashed': 'landed' }, 'merged and release branches are left out');
  assert.ok(open.every((b) => b.commits.length === 1 && b.commits[0].name === 'Bob Stone' && !b.commits[0].subject.includes('abc123')));
  assert.strictEqual(objectCount(), before, 'trial merges leave the repository untouched');
  assert.deepStrictEqual(await openBranches(work, 'origin/main', { since: '2999-01-01' }), []);
  assert.strictEqual((await openCommits(work, 'origin/main', { since: '2000-01-01' })).length, 2);
  assert.strictEqual((await openCommits(work, 'origin/main', { since: '2000-01-01', historyFrom: '2099-01-01' })).length, 0, 'the history start date applies');
  // The switch adds open work to the numbers and takes it out again.
  const ocfg = { repos: [{ path: work, branch: 'origin/main' }], settings: { aliases: [] } };
  const osvc = createService({ userData: fs.mkdtempSync(path.join(tmp, 'open-')), loadConfig: () => ocfg, saveConfig: (p) => Object.assign(ocfg, p), dialog: {}, BrowserWindow: null, getWin: () => null });
  await osvc.sync();
  const subjects = () => osvc.handlers['ta.commits']({ scope: { from: '2000-01-01', to: '2999-01-01' }, drill: {} }).commits.map((c) => c.subject).sort();
  const mainOnly = subjects();
  assert.ok(!mainOnly.some((s) => s.includes('feature/new')));
  assert.deepStrictEqual(await osvc.handlers['ta.includeOpen'](true), { errors: [] });
  assert.strictEqual(subjects().length, mainOnly.length + 2, 'new and clash are added; the squashed branch is not counted twice');
  await osvc.handlers['ta.includeOpen'](false);
  assert.deepStrictEqual(subjects(), mainOnly);


  execFileSync('git', ['clone', '-q', server, other], { stdio: 'ignore' });
  at(other, 'checkout', '-q', '-b', 'feature/later', 'origin/main'); put(other, 'f.txt', 'f\n', 'later'); at(other, 'push', '-q', 'origin', 'feature/later', ':feature/new');
  const live = await updateBranches(work, 'origin/main');
  assert.deepStrictEqual((await openBranches(work, 'origin/main', { since: '2000-01-01', live })).map((b) => b.name).sort(), ['feature/clash', 'feature/later', 'feature/squashed']);
  assert.ok(at(work, 'rev-parse', 'origin/feature/new'), 'an update deletes nothing locally');

  // Names that differ only in case cannot both be refs on this disk; both must still be read, and no other ref written.
  for (const [name, file] of [['feature/Case', 'g.txt'], ['FEATURE/case', 'h.txt']]) {
    at(other, 'checkout', '-q', '--detach', 'origin/main'); put(other, file, name, `work on ${name}`);
    at(other, 'push', '-q', 'origin', `HEAD:refs/heads/${name}`); at(server, 'pack-refs', '--all');
  }
  const refsBefore = at(work, 'for-each-ref');
  const both = await openBranches(work, 'origin/main', { since: '2000-01-01', live: await updateBranches(work, 'origin/main') });
  assert.deepStrictEqual(both.filter((b) => /case/i.test(b.name)).map((b) => [b.name, b.commits[0].subject]).sort(), [['FEATURE/case', 'work on FEATURE/case'], ['feature/Case', 'work on feature/Case']]);
  assert.strictEqual(at(work, 'for-each-ref'), refsBefore, 'an update writes no refs besides the main branch');
  at(other, 'checkout', '-q', '-B', 'tip', 'origin/main'); put(other, 'i.txt', 'i', 'main moves'); at(other, 'push', '-q', 'origin', 'tip:main');
  await updateBranches(work, 'origin/main');
  assert.strictEqual(at(work, 'log', '-1', '--format=%s', 'origin/main').trim(), 'main moves');
  at(other, 'push', '-qf', 'origin', 'tip~1:main'); await updateBranches(work, 'origin/main');

  // A local-only branch outside the previous fixed window, plus a remote-only tip.
  at(work, 'checkout', '-qb', 'feature/old', 'main');
  fs.writeFileSync(path.join(work, 'old.txt'), 'old work');
  at(work, 'add', 'old.txt');
  execFileSync('git', ['-C', work, '-c', 'user.name=Bob Stone', '-c', 'user.email=bob@example.com', 'commit', '-qm', 'older work'],
    { env: { ...process.env, GIT_AUTHOR_DATE: '2005-01-02T10:00:00Z', GIT_COMMITTER_DATE: '2005-01-02T10:00:00Z' } });
  const { allCommits, updateAllBranches } = require('./analytics/branches');
  const refs = await updateAllBranches(work);
  const extra = await allCommits(work, ['origin/main'], { live: refs });
  assert.ok(extra.every(c => c.branch && !c.branch.startsWith('refs/')));
  assert.strictEqual(extra.filter(c => c.subject.includes('release/1.0')).length, 1);
  assert.ok(extra.some(c => c.branch === 'origin/feature/later'));
  assert.ok(extra.some(c => c.branch === 'feature/old'));
  const job = require('./sync').createSync({ userData: tmp, loadConfig: () => ocfg, saveConfig: p => Object.assign(ocfg, p),
    syncAnalytics: osvc.sync, send() {}, git: { fetchRepo: async () => null, extract: async () => { throw Error('No releases'); } } });
  const setScope = (mode, days) => job.sync({ branchScope: { mode, days } });
  await assert.rejects(setScope('all', -1));
  const result = await setScope('all', 0);
  assert.deepStrictEqual(result.warnings, ['Release Stats: No releases']);
  assert.ok(subjects().includes('older work') && subjects().includes('later'));
  assert.strictEqual(ocfg.analytics.branchDays, 0);
  await setScope('all', 120);
  assert.ok(!subjects().includes('older work') && subjects().includes('later'));
  await setScope('configured', 0);
  assert.deepStrictEqual(subjects(), mainOnly);
  osvc.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Team analytics: all checks passed.');
})().catch((e) => { fs.rmSync(tmp, { recursive: true, force: true }); console.error(e); process.exit(1); });
