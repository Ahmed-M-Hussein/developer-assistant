// Counts for thank-you pages, taken from one calendar year of commits.
const STATS = [
  ['commits', 'Commits', 'Commit'], ['days', 'Active days', 'Active day'], ['features', 'Features', 'Feature'], ['fixes', 'Bug fixes', 'Bug fix'],
  ['streak', 'Weeks in a row', 'Week in a row'], ['areas', 'Areas of the code', 'Area of the code'], ['files', 'Files worked on', 'File worked on'],
  ['tests', 'Test updates', 'Test update'], ['cleanups', 'Code cleanups', 'Code cleanup'], ['docs', 'Doc updates', 'Doc update'],
];
const TOP = 4;
const years = new WeakMap(); // commit list → counts per developer
const matches = new WeakMap(); // commit list → the statistic that picks each developer's message

function count(commits) {
  const of = (test) => commits.filter(test).length;
  const files = commits.flatMap((c) => c.files);
  const days = new Set(commits.map((c) => c.day).filter(Boolean));
  // Whole weeks since Monday, 5 January 1970, so consecutive weeks are consecutive numbers.
  const weeks = [...new Set([...days].map((d) => Math.floor((Date.parse(d) / 864e5 - 4) / 7)))].sort((a, b) => a - b);
  let streak = 0, run = 0;
  weeks.forEach((w, i) => { run = weeks[i - 1] === w - 1 ? run + 1 : 1; streak = Math.max(streak, run); });
  return {
    commits: commits.length, days: days.size, features: of((c) => c.type === 'feature'), fixes: of((c) => c.type === 'bugfix'), streak,
    areas: new Set(files.map((f) => f.module)).size, files: new Set(commits.flatMap((c) => c.files.map((f) => `${c.repo}:${f.path}`))).size,
    tests: of((c) => c.files.some((f) => f.kind === 'testing')), cleanups: of((c) => c.type === 'refactor'), docs: of((c) => c.files.some((f) => f.kind === 'documentation')),
  };
}

// values: every count for one developer. top: the counts where they stand highest in the team; equal standing keeps the order above.
function statistics(commits, dev) {
  const { values, top } = standing(commits, dev);
  return { values, top, match: matching(commits).get(dev) || 'commits' };
}

function standing(commits, dev) {
  if (!years.has(commits)) {
    years.set(commits, new Map(Object.entries(Object.groupBy(commits, (c) => c.dev)).map(([d, list]) => [d, count(list)])));
  }
  const team = years.get(commits), values = team.get(dev) || count([]);
  const ahead = (key) => [...team.values()].filter((v) => v[key] >= values[key]).length; // a shared count is no distinction
  const top = STATS.map(([key]) => key).filter((key) => values[key] > 0).sort((a, b) => ahead(a) - ahead(b)).slice(0, TOP);
  return { values, top };
}

// Each person's message follows one of their top statistics. Teammates get different ones while their own top statistics allow it.
function matching(commits) {
  if (!matches.has(commits)) {
    const chosen = new Map(), used = new Set();
    for (const dev of [...new Set(commits.map((c) => c.dev))].sort()) {
      const { top } = standing(commits, dev);
      const key = top.find((k) => !used.has(k)) || top[0];
      used.add(key);
      chosen.set(dev, key);
    }
    matches.set(commits, chosen);
  }
  return matches.get(commits);
}

module.exports = { STATS, TOP, statistics };
