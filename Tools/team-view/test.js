// Verify release extraction and dashboard metrics with synthetic Git repositories.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { extract } = require('./stats');
const M = require('./metrics');

// Pure metric rules (no git needed).
for (const b of ['fix/format-report', 'bugfix/x', 'bugFix/y', 'hotfix/z', 'fix-empty-export', 'AD-2001-fixing-report-export',
  'feature/AD-2002-app-crash-on-login', 'shared-library: fix/number-format', '(direct) fix: wrong locale', 'AD-2005-bug-in-cards']) assert.ok(M.isFix(b), `fix: ${b}`);
for (const b of ['feature/AD-2003-add-report-preview', 'chore/update-translations', 'AD-2004-prefix-handling', 'suffix-update', 'remove-recap-issue-banner', '(direct) Add bookmark icons'])
  assert.ok(!M.isFix(b), `not fix: ${b}`);
assert.strictEqual(M.isLate('2026-01-04', '2026-01-01', 3), false);
assert.strictEqual(M.isLate('2026-01-05', '2026-01-01', 3), true);
assert.strictEqual(M.isLate(null, '2026-01-01', 3), null);
assert.strictEqual(M.releaseKind('2026-08-31-1', 9), 'hotfix');
assert.strictEqual(M.releaseKind('2026-10-14', 2), 'follow-up');
assert.strictEqual(M.releaseKind('2026-10-20', 6), 'regular');
{
  const rows = [{ release: 'a', merged: '2026-01-10', developer: 'X', merger: 'X', complexity: 'simple', lines: 10, fix: true, late: true },
    { release: 'b', merged: '2026-01-20', developer: 'Y', merger: 'X', complexity: 'complex', lines: 900, fix: false, late: false }];
  const pers = M.periods(rows, [{ name: 'a', date: '2026-01-10', cut: '2026-01-04', pr: 1 }, { name: 'b', date: '2026-01-20', cut: '2026-01-16', pr: 2 }, { name: 'c', date: '2026-01-30', cut: '2026-01-28', pr: null, inProgress: true }], 3);
  assert.deepStrictEqual(pers.map((p) => [p.leadDays, p.gap]), [[6, null], [4, 10]], 'lead time and cadence');
  const devs = M.developers(rows, [{ developer: 'X', commits: 3, added: 10, deleted: 5 }]);
  assert.deepStrictEqual(devs.map((d) => [d.developer, d.changes, d.merged, d.selfMerged, d.fixShare]), [['X', 1, 2, 1, 1], ['Y', 1, 0, 0, 0]], 'developer merges');
}
assert.deepStrictEqual(M.activitySummary({ '2026-01-01': 2, '2026-01-02': 1, '2026-01-03': 5, '2026-01-05': 1, '2025-12-31': 9 }, 2026),
  { activeDays: 4, commits: 9, busiest: '2026-01-03', busiestCount: 5, streak: 3 }, 'activity summary');
{
  const rows = [
    { release: 'r1', merged: '2026-01-05', ticket: 'AD-1', branch: 'feature/AD-1-a', developer: 'A', merger: 'B', files: 2, lines: 10, complexity: 'simple', fix: false, late: false, repo: 'app', authors: { A: 3 } },
    { release: 'r2', merged: '2026-02-05', ticket: 'AD-1', branch: 'foundation: fix/AD-1-b', developer: 'C', merger: 'B', files: 20, lines: 900, complexity: 'complex', fix: true, late: true, repo: 'foundation', authors: { C: 2, A: 2 } },
    { release: 'r2', merged: '2026-02-06', ticket: 'cleanup', branch: 'cleanup', developer: 'A', merger: 'A', files: 1, lines: 4, complexity: 'simple', fix: false, late: false, repo: 'app', authors: { A: 1 } },
  ];
  const [t1, t2] = M.tickets(rows);
  assert.deepStrictEqual([t1.ticket, t1.periods, t1.developer, t1.developers, t1.commits, t1.repos, t1.complexity, t1.fix, t1.late, t1.days, t1.branches],
    ['AD-1', ['r1', 'r2'], 'A', 2, 7, ['app', 'foundation'], 'complex', true, true, 31, ['feature/AD-1-a', 'fix/AD-1-b']], 'ticket merge');
  assert.strictEqual(t2.jira, false, 'branch without ticket');
  const s = M.ticketSummary(rows);
  assert.deepStrictEqual([s.tickets, s.untracked, s.multiPeriod, s.multiDev, s.multiRepo, s.fixes], [1, 1, 1, 1, 1, 1], 'ticket summary');
}
console.log('OK: metric rules');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'team-view-test-'));
const git = (repo, args, day = '2025-12-01', author = 'Morgan Example') => {
  const date = day + 'T12:00:00Z';
  return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', ...args], {
    cwd: repo, encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: 'author@example.com', GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: 'author@example.com', GIT_COMMITTER_DATE: date },
  });
};
function commit(repo, file, contents, subject, day, author) {
  fs.writeFileSync(path.join(repo, file), contents);
  git(repo, ['add', file]);
  git(repo, ['commit', '-qm', subject], day, author);
}
function init(name) {
  const repo = path.join(temp, name);
  fs.mkdirSync(repo);
  git(repo, ['init', '-qb', 'main']);
  commit(repo, 'README.md', 'Example project\n', 'Initial commit', '2025-12-01');
  return repo;
}
const checkout = (repo, branch) => git(repo, ['switch', '-q', branch]);
const branch = (repo, name) => git(repo, ['switch', '-qc', name]);
const merge = (repo, ref, subject, date) => git(repo, ['merge', '-q', '--no-ff', '-m', subject, ref], date);

(async () => {
  const app = init('sample-app');
  const library = init('shared-library');

  branch(app, 'release/2025-12-20');
  commit(app, 'version.txt', '1.0\n', 'Set baseline version', '2025-12-19');
  checkout(app, 'main');
  merge(app, 'release/2025-12-20', 'Merged PR 1: release/2025-12-20', '2025-12-20');

  branch(app, 'release/2026-01-12');
  branch(app, 'feature/AD-1001-report');
  commit(app, 'report.js', 'export const ready = true;\n', 'Add report', '2026-01-05', 'Alex R.');
  checkout(app, 'release/2026-01-12');
  merge(app, 'feature/AD-1001-report', "Merge branch 'feature/AD-1001-report' into release/2026-01-12", '2026-01-08');
  checkout(app, 'main');
  merge(app, 'release/2026-01-12', 'Pull request #2: Release/2026-01-12', '2026-01-12');

  branch(app, 'release/2026-02-10');
  branch(app, 'fix/AD-1002-empty-title');
  commit(app, 'title.js', 'export const title = "Report";\n', 'Handle empty title', '2026-02-02', 'Blair Example');
  checkout(app, 'release/2026-02-10');
  merge(app, 'fix/AD-1002-empty-title', "Merge branch 'fix/AD-1002-empty-title' into release/2026-02-10", '2026-02-06');
  checkout(app, 'main');

  commit(library, 'schema.js', 'export const version = 1;\n', 'AD-1001: Add report schema', '2026-01-09', 'Blair Example');

  // A working-tree path can have the same name as the branch being scanned.
  fs.writeFileSync(path.join(library, 'main'), 'ambiguous path');
  const opts = { year: 2026, repos: [app, library].map((repo) => ({ path: repo, branch: 'main' })),
    settings: { aliases: [{ pattern: 'Alex R[.]', name: 'Alex Example' }] } };
  const r = await extract({ ...opts, mode: 'releases', extraRef: 'release/2026-02-10' });
  assert.deepStrictEqual(r.rows.map(({ release, ticket, developer, merger, files, repo, fix }) => [release, ticket, developer, merger, files, repo, fix]), [
    ['2026-01-12', 'AD-1001', 'Alex Example', 'Morgan Example', 2, 'app+foundation', false],
    ['2026-02-10', 'AD-1002', 'Blair Example', 'Morgan Example', 1, 'app', true],
  ]);
  assert.strictEqual(r.summary.commits, 3);
  for (const row of r.devstats) {
    assert.strictEqual(Object.values(r.activity[row.developer]).reduce((a, b) => a + b, 0), row.commits);
  }
  assert.deepStrictEqual(M.dashboard({ ...r, year: 2026 }, null).now.delivery.inProgress.map((p) => p.name), ['2026-02-10']);
  console.log('OK: release extraction, unmerged releases and matching tickets across repositories');

  const g = await extract({ ...opts, mode: 'git' });
  assert.strictEqual(g.summary.commits, 2);
  assert.deepStrictEqual(g.data.releases.map((entry) => entry.r), ['2026-01']);
  assert.deepStrictEqual(g.rows.map(({ ticket, release, files }) => [ticket, release, files]), [['AD-1001', '2026-01', 2]]);
  console.log('OK: all-changes extraction counts only commits on the selected branches');

  const { createSync } = require('./sync');
  const { createService } = require('./analytics/service');
  const userData = path.join(temp, 'user-data');
  fs.mkdirSync(userData);
  let config = { ...opts, mode: 'git', compareYear: '' };
  const loadConfig = () => config;
  const saveConfig = (patch) => { config = { ...config, ...patch }; };
  const service = createService({ userData, loadConfig, saveConfig });
  let fetches = 0;
  const events = [];
  const deps = { userData, loadConfig, saveConfig, syncAnalytics: service.sync,
    git: { fetchRepo: async () => { fetches++; return null; }, extract }, send: (_, p) => events.push(p.text) };
  try {
    const job = createSync(deps);
    assert.ok(!job.state().report);
    const started = job.sync();
    assert.ok(job.state().running);
    assert.strictEqual(job.sync({ join: true }), started, 'navigation joins the existing job');
    assert.strictEqual(job.sync(), started, 'concurrent clicks share one job');
    const done = await started;
    assert.ok(!done.running);
    assert.deepStrictEqual(done.warnings, []);
    assert.strictEqual(fetches, 2, 'one fetch per repo');
    assert.ok(events.some((s) => s.includes('Team Analytics')) && events.some((s) => s.includes('Release Stats')));
    assert.ok(service.handlers['ta.status']().commits > 0);
    assert.deepStrictEqual(done.report.summary, g.summary);
    const restored = createSync(deps);
    assert.deepStrictEqual(restored.state().report.summary, g.summary);
    assert.deepStrictEqual(restored.result().rows, JSON.parse(JSON.stringify(g.rows)));
    assert.strictEqual(fetches, 2, 'opening the report does not fetch again');
    commit(library, 'schema.js', 'export const version = 2;\n', 'AD-1004: Change schema', '2026-03-05');
    const updated = await restored.sync({ options: { ...opts, mode: 'git', compareYear: '' } });
    assert.strictEqual(updated.analytics[1].added, 1);
    assert.strictEqual(updated.report.summary.commits, g.summary.commits + 1);
    const failed = await restored.sync({ options: { year: 2030 } });
    assert.ok(failed.warnings.some((w) => w.includes('Release Stats')));
    assert.deepStrictEqual(failed.report.summary, updated.report.summary);
    assert.deepStrictEqual(createSync(deps).state().report.summary, updated.report.summary);
    fs.unlinkSync(path.join(userData, 'release-report.json'));
    assert.deepStrictEqual(createSync(deps).state().report.summary, updated.report.summary, 'legacy HTML report recovers');
    console.log('OK: shared sync, navigation, incremental updates, exports, restart and failed refresh recovery');
  } finally { service.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  fs.rmSync(temp, { recursive: true, force: true });
});
