// Extract release and contribution statistics from Git history.
// Read-only: runs only `git log`, `git diff`, `git for-each-ref` and (separately) `git fetch`.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const metrics = require('./metrics');

const DEFAULTS = {
  appName: 'Project',
  complexity: { simpleFiles: 3, simpleLines: 100, mediumFiles: 15, mediumLines: 500 },
  skipFiles: ['package-lock\\.json$', 'Podfile\\.lock$', 'yarn\\.lock$', '\\.pbxproj$', '\\.snap$'],
  skipLineFiles: ['^patches/'],
  lateDays: 3,
  aliases: [],
};

function git(repo, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', repo, ...args], { maxBuffer: 512 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(new Error(`git ${args.join(' ')} failed in ${repo}: ${(stderr || err.message).trim()}`), { killed: err.killed }));
      else resolve(stdout);
    });
  });
}

// Fetch the main branch, release/* and additional analytics refs on that remote in one request.
// A full `git fetch` fails on macOS when the remote has branches that differ only in case (FEATURE/x and feature/x).
// Never prompt for credentials. Time out if the remote is unreachable.
// Returns null on success, else { offline, message }.
async function fetchRepo(repo, branch, branches = []) {
  const [remote, ...rest] = String(branch || '').split('/');
  const name = rest.join('/');
  if (!name || !remote) return null; // Local branch.
  const specs = [`+refs/heads/release/*:refs/remotes/${remote}/release/*`];
  for (const ref of new Set(branches)) {
    if (ref !== branch && ref.startsWith(remote + '/') && !ref.startsWith(remote + '/release/')) {
      specs.push(`+refs/heads/${ref.slice(remote.length + 1)}:refs/remotes/${ref}`);
    }
  }
  specs.unshift(`+refs/heads/${name}:refs/remotes/${remote}/${name}`);
  try {
    await git(repo, ['fetch', '--no-tags', remote, ...specs], { timeout: 60000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=20' } });
    return null;
  } catch (e) {
    const offline = e.killed || /could not resolve host|failed to connect|connection (refused|timed out)|timed out|network is unreachable|unable to access/i.test(e.message);
    const line = e.message.split('\n').find((l) => /^(fatal|error):/.test(l.trim())) || e.message.split('\n')[0];
    return { offline, message: e.killed ? 'timed out after 60 s' : line.trim() };
  }
}

// The repository's main branch: the first remote branch found from a list of usual names.
async function detectBranch(repo) {
  for (const b of ['origin/develop', 'origin/production', 'origin/main', 'origin/master']) {
    try { await git(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${b}`]); return b; } catch { /* try next */ }
  }
  try { return (await git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim(); } catch { /* none */ }
  await git(repo, ['rev-parse', '--git-dir']); // throws "not a git repository"
  return 'HEAD';
}

async function releaseBranches(repo, year, mainBranch) {
  const remote = mainBranch.split('/')[0];
  const [refs, merged] = await Promise.all([
    git(repo, ['for-each-ref', '--no-merged', mainBranch, '--sort=-committerdate', '--format=%(refname:short)|%(committerdate:short)', `refs/remotes/${remote}/release/*`]),
    git(repo, ['log', mainBranch, '--merges', '--first-parent', `--until=${year}-12-31T23:59:59`, '--date=short', '--format=%ad|%s', '-E', '--grep=^(Pull request #|Merged PR )[0-9]+: [Rr]elease', '--']),
  ]);
  const last = (merged.split('\n').find(Boolean) || '').split('|')[0] || `${year}-01-01`;
  return refs.split('\n').filter(Boolean).map((l) => { const [ref, date] = l.split('|'); return { ref, date }; })
    .filter((b) => b.date >= last && b.date <= `${year}-12-31`);
}

// Run fn over items with limited concurrency; results keep input order.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

// Counter that keeps insertion order, so ties resolve like Python's Counter.most_common(1).
class Counter extends Map {
  add(k, n = 1) { this.set(k, (this.get(k) || 0) + n); }
  top() { let best = null, bv = -Infinity; for (const [k, v] of this) if (v > bv) { best = k; bv = v; } return best; }
}

const lines = (s) => s.split('\n').filter((l, i, a) => l !== '' || i < a.length - 1); // like str.splitlines()
const records = (raw, n) => raw.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => [...r.split('\x1f'), ...Array(n).fill('')].slice(0, n));
const short = (ref) => ref.replace(/^[^/]+\//, '');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const pyStrip = (s) => s.replace(/^\s+|\s+$/g, '');

function keyOf(branch) {
  const t = branch.match(/AD-?\d{4,6}/i);
  return t ? t[0].toUpperCase().replace(/AD/g, 'AD-').replace(/AD--/g, 'AD-') : pyStrip(branch).toLowerCase().replace(/^(feature|feat|fix|bugfix)\//, '');
}

function branchOf(subject, body) {
  let m = subject.match(/^Merge (?:remote-tracking )?branch '(?:origin\/)?([^']+)'(?: of \S+)?(?: into (\S+))?/);
  if (m) return [m[1], m[2] || ''];
  m = subject.match(/^(?:Pull request #|Merged PR )\d+: (.*)/);
  if (m) {
    const f = body.match(/from (\S+) to (\S+)/);
    return f ? [f[1], f[2]] : [m[1], ''];
  }
  return [null, null];
}

function makeRules(settings) {
  const s = { ...DEFAULTS, ...settings, complexity: { ...DEFAULTS.complexity, ...(settings && settings.complexity) } };
  const aliases = s.aliases.filter((a) => a.pattern && a.name).map((a) => [new RegExp(`^(?:${a.pattern})`, 'i'), a.name]);
  const skip = s.skipFiles.filter(Boolean).map((p) => new RegExp(p));
  const skipLines = [...skip, ...s.skipLineFiles.filter(Boolean).map((p) => new RegExp(p))];
  const c = s.complexity;
  return {
    s,
    dev: (name) => { for (const [re, real] of aliases) if (re.test(name)) return real; return name; },
    skipFile: (f) => skip.some((re) => re.test(f)),
    skipLineFile: (f) => skipLines.some((re) => re.test(f)),
    cx: (files, lns) => (files <= c.simpleFiles && lns < c.simpleLines ? 'simple' : files <= c.mediumFiles && lns <= c.mediumLines ? 'medium' : 'complex'),
  };
}

// Sum `--numstat` lines into a file set and added/deleted totals.
function numstat(text, rules, acc = { files: new Set(), add: 0, del: 0 }, dedupe = true) {
  for (const l of text.split('\n')) {
    const p = l.split('\t');
    if (p.length < 3) continue;
    const f = p.slice(2).join('\t');
    if ((dedupe && acc.files.has(f)) || rules.skipFile(f)) continue;
    acc.files.add(f);
    if (p[0] !== '-') { acc.add += +p[0]; acc.del += +p[1]; }
  }
  return acc;
}

// Per-author commits and lines from `git log --no-merges --numstat --format=\x1e%an\x1f%as`.
// `activity` collects commits per author per day (author date): { name: { 'YYYY-MM-DD': n } }.
function authorStats(log, rules, name, into = new Map(), activity = {}) {
  for (const rec of log.split('\x1e').slice(1)) {
    const ls = rec.replace(/^\n+|\n+$/g, '').split('\n');
    const [author, day] = ls[0].split('\x1f');
    const n = name(author);
    if (day) { const a = activity[n] || (activity[n] = {}); a[day] = (a[day] || 0) + 1; }
    const st = into.get(n) || { developer: n, commits: 0, added: 0, deleted: 0 };
    into.set(n, st);
    st.commits++;
    for (const l of ls.slice(1)) {
      const p = l.split('\t');
      if (p.length >= 3 && p[0] !== '-' && !rules.skipLineFile(p.slice(2).join('\t'))) { st.added += +p[0]; st.deleted += +p[1]; }
    }
  }
  return into;
}

// ---- Release extraction -------------------------------------------------------------------------
async function appStats(repo, main, year, extraRef, rules, progress) {
  const G = (...a) => git(repo, a);
  const mainName = short(main);
  const intoMain = new RegExp(`^(release|${escapeRe(mainName)})`);
  const SKIP = new RegExp(`^(origin/)?(release|develop|master|main|${escapeRe(mainName)}|update[-/]release|hotfix/release)`, 'i');

  // Release PRs merged into the main branch: the last one before the year is the baseline.
  progress('Finding releases');
  const all = [];
  for (const line of lines(await G('log', main, '--merges', `--since=${year - 1}-10-01`, '--reverse', '--date-order', '--format=%H|%ad|%s|%b', '--date=short', '--'))) {
    const parts = line.split('|');
    if (parts.length < 4) continue;
    const [h, d, s] = parts;
    const m = s.match(/^(?:Pull request #|Merged PR )(\d+): [Rr]elease[/ ]?(.*)/);
    if (m && pyStrip(m[2])) all.push({ sha: h, tip: h + '^2', date: d, pr: m[1], name: 'release/' + pyStrip(m[2]).replace(/ /g, '-') });
  }
  const start = `${year}-01-01`, end = `${year + 1}-01-01`;
  const firstIn = all.findIndex((r) => r.date >= start);
  if (firstIn < 0 && !extraRef) throw new Error(`No release pull requests merged into ${main} in ${year}.`);
  const rel = all.slice(Math.max(0, (firstIn < 0 ? all.length : firstIn) - 1)).filter((r) => r.date < end);
  if (extraRef) rel.push({ sha: extraRef, tip: extraRef, date: pyStrip(await G('log', '-1', '--format=%ad', '--date=short', extraRef, '--')), pr: null, name: extraRef.split('origin/').pop() });
  if (rel.length < 2) throw new Error(`Need a baseline release before ${year} and at least one release in ${year}.`);

  const reverted = new Set();
  for (const s of lines(await G('log', '--all', `--since=${start}`, '--format=%s'))) {
    const m = s.match(/Revert "Merge branch '([^']+)'.*into (release\/[\w-]+)/);
    if (m) reverted.add(m[1] + '\0' + m[2]);
  }

  const out = [];
  const newChange = (k, br) => ({ key: k, branch: br, authors: new Counter(), mergers: new Counter(), files: new Set(), add: 0, del: 0 });
  for (let r = 1; r < rel.length; r++) {
    const prev = rel[r - 1], cur = rel[r];
    progress(`Release ${r} of ${rel.length - 1}: ${cur.name}`, r / (rel.length - 1));
    const changes = new Map(), synced = new Map();
    const todo = [];
    for (const [h, parents, merger, cd, s, b] of records(await G('log', `${prev.tip}..${cur.tip}`, '--merges', '--format=%H%x1f%P%x1f%an%x1f%cs%x1f%s%x1f%b%x1e'), 6)) {
      const [br, into] = branchOf(s, b);
      if (br && SKIP.test(br) && into && !intoMain.test(into) && !synced.has(into)) synced.set(into, h);
      const ps = parents.split(/\s+/).filter(Boolean);
      if (!br || SKIP.test(br) || ps.length < 2) continue;
      if (into && !intoMain.test(into)) continue; // merge into another feature branch
      if (reverted.has(br + '\0' + cur.name)) continue;
      todo.push({ br, into, merger, cd, p1: ps[0], p2: ps[1] });
    }
    const got = await mapLimit(todo, 8, (t) => Promise.all([G('log', `${t.p1}..${t.p2}`, '--no-merges', '--format=%an'), G('diff', '--numstat', `${t.p1}...${t.p2}`)]));
    todo.forEach((t, i) => {
      const k = keyOf(t.br);
      if (!changes.has(k)) changes.set(k, newChange(k, t.br));
      const c = changes.get(k);
      c.mergers.add(rules.dev(t.merger), t.into.startsWith('release') ? 2 : 1);
      // When the change entered the release: its latest merge into the release branch.
      const toRel = t.into.startsWith('release');
      if (toRel ? !c.enteredRel || t.cd > c.entered : !c.enteredRel && (!c.entered || t.cd > c.entered)) { c.entered = t.cd; c.enteredRel = toRel; }
      for (const a of lines(got[i][0])) c.authors.add(rules.dev(a));
      numstat(got[i][1], rules, c);
    });
    // A feature committed straight onto the release branch (no merge of its own): only when no feature merges were found.
    if (!changes.size) {
      for (const [br, h] of synced) {
        const k = keyOf(br);
        if (changes.has(k)) continue;
        const c = newChange(k, br);
        changes.set(k, c);
        const log = await G('log', `${prev.tip}..${h}`, '--first-parent', '--no-merges', '--numstat', '--format=\x1e%an');
        for (const rec of log.split('\x1e').slice(1)) {
          const ls = rec.replace(/^\n+|\n+$/g, '').split('\n');
          c.authors.add(rules.dev(ls[0]));
          numstat(ls.slice(1).join('\n'), rules, c, false);
        }
        c.mergers.add(rules.dev(pyStrip(await G('log', '-1', '--format=%an', cur.sha))));
      }
    }
    const items = [...changes.values()].filter((c) => c.authors.size).map((c) => ({
      key: c.key, branch: c.branch, dev: c.authors.top(), merger: c.mergers.top(), files: c.files.size, lines: c.add + c.del, entered: c.entered || null, authors: Object.fromEntries(c.authors),
    }));
    // The release was cut when the first branch was merged into it.
    const relDates = todo.filter((t) => t.into.startsWith('release')).map((t) => t.cd);
    const cut = (relDates.length ? relDates : todo.map((t) => t.cd)).sort()[0] || null;
    const last = out[out.length - 1];
    if (last && last.name === cur.name) {
      const seen = new Set(last.changes.map((i) => i.key));
      last.changes.push(...items.filter((i) => !seen.has(i.key)));
      last.date = cur.date;
      if (cut && (!last.cut || cut < last.cut)) last.cut = cut;
      continue;
    }
    out.push({ name: cur.name, pr: cur.pr, date: cur.date, cut, changes: items });
  }

  progress('Counting commits');
  const log = await G('log', `${rel[0].tip}..${rel[rel.length - 1].tip}`, '--no-merges', '--numstat', '--format=\x1e%an\x1f%as');
  const activity = {};
  const devstats = [...authorStats(log, rules, rules.dev, new Map(), activity).values()].sort((a, b) => b.commits - a.commits);
  const baseline = rel[0];
  const reverts = await revertsIn(repo, `${rel[0].tip}..${rel[rel.length - 1].tip}`);
  return { releases: out, devstats, activity, reverts, revertedBranches: [...reverted].map((k) => k.split('\0')), baseline: { name: baseline.name, date: baseline.date, sha: baseline.sha, time: pyStrip(await G('log', '-1', '--format=%cI', baseline.sha)) } };
}

// `Revert "…"` commits in a range.
async function revertsIn(repo, range) {
  const out = await git(repo, ['log', range, '--format=%cs%x1f%an%x1f%s', '--grep=^Revert "']);
  return out.split('\n').filter(Boolean).map((l) => { const [date, author, subject] = l.split('\x1f'); return { repo: path.basename(repo), date, author, subject }; });
}

// ---- foundation.py ------------------------------------------------------------------------
// Every first-parent landing on `main` after `since` (and up to `until`, if given) is a change:
// a release PR expands into its feature merges, a feature merge is one change, a direct commit is one change.
async function foundationStats(repo, main, since, until, rules, progress, directPrefix = 'foundation: ') {
  const G = (...a) => git(repo, a);
  const mainName = short(main), name = path.basename(repo);
  const SKIP = new RegExp(`^(origin/)?(release|develop|master|main|production|${escapeRe(mainName)}|update[-/]release|hotfix/release)`, 'i');
  const intoMain = new RegExp(`^(release|${escapeRe(mainName)})`, 'i');
  const authors = async (rng) => { const c = new Counter(); for (const a of lines(await G('log', rng, '--no-merges', '--format=%an'))) c.add(a); return c; };
  const diff = async (...rng) => numstat(await G('diff', '--numstat', ...rng), rules);

  progress(`Reading ${name}`);
  const last = async (when) => pyStrip(await G('log', main, '--first-parent', `--until=${when}`, '-1', '--format=%H', '--'));
  const base = await last(since);
  const tip = until ? await last(until) : main;
  if (!base) throw new Error(`${main} has no commit before ${since.slice(0, 10)} in ${name}.`);
  const entries = records(await G('log', `${base}..${tip}`, '--first-parent', '--reverse', '--format=%H%x1f%P%x1f%an%x1f%ad%x1f%s%x1f%b%x1e', '--date=short'), 6);
  // Each landing becomes a list of changes; landings are independent, so read them in parallel.
  let done = 0;
  const landed = await mapLimit(entries, 6, async ([h, parents, an, date, s, b]) => {
    const res = [];
    const ps = parents.split(/\s+/).filter(Boolean);
    if (ps.length < 2) { // direct commit
      const d = await diff(`${h}^`, h);
      if (d.files.size) res.push({ date, key: /AD-?\d{4,6}/i.test(s) ? keyOf(s) : directPrefix + [...s].slice(0, 60).join(''), branch: '(direct) ' + [...s].slice(0, 80).join(''), authors: new Counter([[an, 1]]), merger: an, ...d });
    } else {
      const [br] = branchOf(s, b);
      const [p1, p2] = ps;
      if (br && /^release/i.test(br)) { // release PR: expand the feature merges inside the release branch
        for (const [, fp, fan, fs, fb] of records(await G('log', `${p1}..${p2}`, '--merges', '--format=%H%x1f%P%x1f%an%x1f%s%x1f%b%x1e'), 5)) {
          const [fbr, into] = branchOf(fs, fb);
          const qs = fp.split(/\s+/).filter(Boolean);
          if (!fbr || SKIP.test(fbr) || qs.length < 2) continue;
          if (into && !intoMain.test(into)) continue;
          const au = await authors(`${qs[0]}..${qs[1]}`);
          if (!au.size) continue;
          res.push({ date, key: keyOf(fbr), branch: fbr, authors: au, merger: fan, ...(await diff(`${qs[0]}...${qs[1]}`)) });
        }
      } else if (br && !SKIP.test(br)) {
        const au = await authors(`${p1}..${p2}`);
        if (au.size) res.push({ date, key: keyOf(br), branch: br, authors: au, merger: an, ...(await diff(`${p1}...${p2}`)) });
      }
    }
    progress(`${name}: ${++done} of ${entries.length} landings`, done / entries.length);
    return res;
  });
  const log = await G('log', `${base}..${tip}`, '--no-merges', '--numstat', '--format=\x1e%an\x1f%as');
  const activity = {};
  const devstats = [...authorStats(log, rules, (n) => n, new Map(), activity).values()];
  return { name, base, reverts: await revertsIn(repo, `${base}..${tip}`), changes: landed.flat(), devstats, activity };
}

// ---- build.py -----------------------------------------------------------------------------
const pad = (n) => n.replace(/(\d{4})-(\d{1,2})-(\d{1,2})/, (_, y, m, d) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);

// Release mode: the first repository's releases, with every other repository's changes folded in.
function build(app, extras, rules) {
  const { dev } = rules;
  const rels = app.releases.map((r) => ({
    name: pad(r.name.replace('release/', '')), date: r.date, pr: r.pr ? +r.pr : null, cut: r.cut,
    rows: r.changes.map((c) => ({ ticket: c.key, branch: c.branch, developer: dev(c.dev), merger: dev(c.merger), app_files: c.files, app_lines: c.lines, f_files: 0, f_lines: 0, entered: c.entered, authors: { ...c.authors } })),
  }));
  for (const f of extras.flatMap((x) => x.changes.map((c) => ({ ...c, repo: x.name })))) {
    let i = rels.findIndex((r) => r.date >= f.date);
    if (i < 0) i = rels.length - 1;
    let target = null;
    for (const k of [i, i - 1]) if (k >= 0 && !target) target = rels[k].rows.find((x) => x.ticket === f.key) || null;
    if (!target) {
      const au = new Counter();
      for (const [a, n] of f.authors) au.add(dev(a), n);
      target = { ticket: f.key, branch: `${f.repo}: ${f.branch}`, developer: au.top(), merger: dev(f.merger), app_files: 0, app_lines: 0, f_files: 0, f_lines: 0, authors: {} };
      rels[i].rows.push(target);
    }
    for (const [a, c] of f.authors) target.authors[dev(a)] = (target.authors[dev(a)] || 0) + c;
    target.f_files += f.files.size; target.f_lines += f.add + f.del;
  }
  const rows = [];
  for (const r of rels) for (const x of r.rows) {
    const files = x.app_files + x.f_files, lns = x.app_lines + x.f_lines;
    rows.push({ release: r.name, merged: r.date, pr: r.pr, ticket: x.ticket, branch: x.branch, developer: x.developer, merger: x.merger, files, lines: lns,
      complexity: rules.cx(files, lns), repo: x.app_files && x.f_files ? 'app+foundation' : x.f_files ? 'foundation' : 'app', foundation_files: x.f_files, foundation_lines: x.f_lines,
      fix: metrics.isFix(x.branch), entered: x.entered || null, late: metrics.isLate(x.entered, r.cut, rules.s.lateDays), authors: x.authors });
  }
  const releases = rels.map((r) => ({ name: r.name, date: r.date, pr: r.pr, cut: r.cut, inProgress: !r.pr }));
  return { rows, releases, devstats: sumDevstats([app.devstats, ...extras.map((x) => x.devstats)], dev) };
}

function sumDevstats(lists, dev) {
  const stats = new Map();
  for (const s of lists.flat()) {
    const n = dev(s.developer);
    const st = stats.get(n) || { developer: n, commits: 0, added: 0, deleted: 0 };
    stats.set(n, st);
    st.commits += s.commits; st.added += s.added; st.deleted += s.deleted;
  }
  return [...stats.values()].sort((a, b) => b.commits - a.commits);
}

// Git mode: every change that landed on each repository's main branch in the year, grouped by month.
// The same ticket in the same month across repositories is one change.
function buildGit(results, rules) {
  const { dev } = rules;
  const byKey = new Map();
  const all = results.flatMap((x) => x.changes.map((c) => ({ ...c, repo: x.name }))).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const f of all) {
    const month = f.date.slice(0, 7), k = month + '\0' + f.key;
    let x = byKey.get(k);
    if (!x) {
      x = { release: month, merged: f.date, ticket: f.key, branch: results.length > 1 ? `${f.repo}: ${f.branch}` : f.branch, authors: new Counter(), merger: dev(f.merger), files: 0, lines: 0, repos: [] };
      byKey.set(k, x);
    }
    for (const [a, n] of f.authors) x.authors.add(dev(a), n);
    x.files += f.files.size; x.lines += f.add + f.del;
    if (!x.repos.includes(f.repo)) x.repos.push(f.repo);
    x.merged = f.date;
  }
  const rows = [...byKey.values()].map((x) => ({
    release: x.release, merged: x.merged, pr: null, ticket: x.ticket, branch: x.branch, developer: x.authors.top(), merger: x.merger,
    files: x.files, lines: x.lines, complexity: rules.cx(x.files, x.lines), repo: x.repos.join('+'),
    fix: metrics.isFix(x.branch), entered: x.merged, late: null, authors: Object.fromEntries(x.authors),
  }));
  return { rows, devstats: sumDevstats(results.map((x) => x.devstats), dev) };
}

// The annual recap's DATA object.
function overviewData(rows, devstats, mode = 'releases') {
  const L = { simple: 's', medium: 'm', complex: 'c' };
  const releases = [];
  for (const r of rows) {
    if (!releases.length || releases[releases.length - 1].r !== r.release) releases.push({ r: r.release, d: mode === 'git' ? r.release + '-15' : r.merged, pr: r.pr, c: [] });
    releases[releases.length - 1].c.push([r.ticket, r.developer, r.merger, L[r.complexity], r.files, r.lines]);
  }
  const dv = new Map();
  const get = (n) => { if (!dv.has(n)) dv.set(n, { n, ch: 0, s: 0, m: 0, c: 0, cm: 0, ad: 0, de: 0, rl: new Set() }); return dv.get(n); };
  for (const r of rows) { const x = get(r.developer); x.ch++; x[L[r.complexity]]++; x.rl.add(r.release); }
  for (const s of devstats) Object.assign(get(s.developer), { cm: s.commits, ad: s.added, de: s.deleted });
  const devs = [...dv.values()].map((x) => ({ ...x, rl: x.rl.size }));
  const mg = new Counter();
  for (const r of rows) mg.add(r.merger);
  const mergers = [...mg].map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v);
  return { releases, devs, mergers };
}

function summary(rows, devstats, releases) {
  const n = { simple: 0, medium: 0, complex: 0 };
  for (const r of rows) n[r.complexity]++;
  const sum = (k) => devstats.reduce((t, s) => t + s[k], 0);
  return { releases: releases.length, changes: rows.length, ...n, developers: devstats.length, commits: sum('commits'), added: sum('added'), deleted: sum('deleted') };
}

// Full run. opts: { repos: [{ path, branch }], year, mode: 'releases' | 'git', extraRef?, settings? }.
// Release mode reads releases from the first repository and folds the others in.
async function extract(opts, onProgress = () => {}) {
  const rules = makeRules(opts.settings);
  const year = +opts.year, mode = opts.mode === 'git' ? 'git' : 'releases';
  const repos = (opts.repos || []).filter((r) => r && r.path).map((r) => ({ ...r }));
  if (!repos.length) throw new Error('Add at least one repository.');
  for (const r of repos) if (!r.branch) r.branch = await detectBranch(r.path);
  const step = (text, frac) => onProgress({ text, frac });
  let built, baseline = null, app = null;
  const extras = [], results = [];
  if (mode === 'releases') {
    app = await appStats(repos[0].path, repos[0].branch, year, opts.extraRef || null, rules, step);
    baseline = app.baseline;
    // Other repositories' changes count from the moment the baseline release was merged.
    for (const r of repos.slice(1)) extras.push(await foundationStats(r.path, r.branch, baseline.time, null, rules, step));
    built = build(app, extras, rules);
  } else {
    for (const r of repos) results.push(await foundationStats(r.path, r.branch, `${year - 1}-12-31T23:59:59`, `${year}-12-31T23:59:59`, rules, step, `${path.basename(r.path)}: `));
    built = buildGit(results, rules);
    if (!built.rows.length) throw new Error(`Nothing landed on the main branch in ${year}.`);
  }
  const { rows, devstats } = built;
  const reverts = (mode === 'releases' ? [app.reverts, ...extras.map((x) => x.reverts)] : results.map((x) => x.reverts)).flat();
  // Commits per developer per day, across repositories, with aliases applied.
  const activity = {};
  for (const src of mode === 'releases' ? [app, ...extras] : results) {
    for (const [who, ds] of Object.entries(src.activity)) {
      const a = activity[rules.dev(who)] || (activity[rules.dev(who)] = {});
      for (const [d, c] of Object.entries(ds)) a[d] = (a[d] || 0) + c;
    }
  }
  const data = overviewData(rows, devstats, mode);
  return {
    rows, devstats, data, releases: built.releases || [], reverts, activity, lateDays: rules.s.lateDays,
    summary: summary(rows, devstats, data.releases),
    meta: { year, mode, repos, extraRef: mode === 'releases' ? opts.extraRef || null : null, baseline, lastDate: rows.reduce((m, r) => (r.merged > m ? r.merged : m), ''), builtAt: new Date().toISOString(), settings: rules.s },
  };
}

module.exports = { DEFAULTS, summary, extract, fetchRepo, releaseBranches, detectBranch };

// Fill overview.html's placeholders. Text in DATA is escaped so a branch name can't close the <script>.
function renderOverview(template, result) {
  const { year, mode, repos, extraRef, lastDate, settings } = result.meta;
  const git = mode === 'git', main = short(repos[0].branch);
  const names = repos.map((r) => path.basename(r.path));
  const c = settings.complexity;
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const day = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const built = new Date(result.meta.builtAt).toISOString().slice(0, 10);
  const branches = repos.map((r, i) => `${r.branch} of ${names[i]}`).join(', ');
  const rules = [
    git ? `A change is anything that landed on the main branch in ${year} (${branches}): a merged branch or a direct commit. A release pull request counts as the branches merged into it.`
      : `A release is a "Release/…" pull request merged into ${main} of ${names[0]} in ${year}; two pull requests with the same release name count once.`,
    git ? 'Changes are grouped by the month they landed. The same ticket in the same month counts once.'
      : 'A change is one Jira ticket (AD-xxxxx), or one branch when there is no ticket. Branches reverted from a release are left out.',
    `Simple: up to ${c.simpleFiles} files and under ${c.simpleLines} lines. Medium: up to ${c.mediumFiles} files and ${c.mediumLines} lines. Complex: anything bigger.`,
    !git && names.length > 1 && `Includes ${names.slice(1).join(', ')}. Each of their changes counts in the first release merged on or after it reached its main branch. When that release has the same ticket, the files and lines are added to it; otherwise it counts as its own change. Their commits and lines count toward each developer.`,
    `Built from the git history on ${day(built)}, ${built.slice(0, 4)}.` +
      (extraRef ? ` ${extraRef.split('origin/').pop()} isn't merged into ${main} yet, so it's read from its branch and may still change.` : '') +
      ' Names are as git recorded them, merged where one person used several.',
  ].filter(Boolean).map((r) => `<li>${esc(r)}</li>`).join('\n      ');
  const days = Math.round((Date.parse(lastDate) - Date.UTC(year, 0, 1)) / 864e5);
  const data = JSON.stringify({ ...result.data, year, days, mode, main }).replace(/</g, '\\u003c');
  const name = settings.appName;
  const fill = {
    TITLE: esc(`${name} ${year} Team View`), PERIOD: esc(`${name} · Jan 1 – ${day(lastDate)}, ${year}`), YEAR: year, RULES: rules, DATA: data,
    HEADLINE: git ? 'A year of <em data-count="changes">0</em> changes' : 'A year of <em data-count="releases">0</em> releases',
    UNIT: git ? 'month' : 'release', UNIT_TITLE: git ? 'Month' : 'Release',
    SHIPPED: git ? `that landed in ${year}` : `shipped in a ${year} release`,
    MERGED_INTO: git ? 'the main branch' : 'its release branch',
  };
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (k in fill ? fill[k] : m));
}

module.exports.renderOverview = renderOverview;

// Fill dashboard.html. `prev` is the comparison year's result, or null.
function renderDashboard(template, result, prev) {
  const pack = (r) => r && {
    year: r.meta.year, lateDays: r.lateDays, releases: r.releases, reverts: r.reverts, devstats: r.devstats,
    activity: Object.fromEntries(Object.entries(r.activity || {}).map(([who, ds]) => [who, Object.fromEntries(Object.entries(ds).filter(([d]) => d.startsWith(String(r.meta.year))))])),
    rows: r.rows.map((x) => ({ release: x.release, merged: x.merged, ticket: x.ticket, branch: x.branch, developer: x.developer, merger: x.merger, files: x.files, lines: x.lines, complexity: x.complexity, fix: x.fix, late: x.late, repo: x.repo, authors: x.authors })),
  };
  const { year, mode, repos, settings, builtAt } = result.meta;
  const title = `${settings.appName} · ${year} ${mode === 'git' ? 'engineering' : 'release'} dashboard`;
  const data = { mode, year, prevYear: prev ? prev.meta.year : null, title, lateDays: result.lateDays, repos: repos.map((r) => path.basename(r.path)), built: builtAt.slice(0, 10), cur: pack(result), prev: pack(prev) };
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const fill = { TITLE: esc(title), METRICS: fs.readFileSync(path.join(__dirname, 'metrics.js'), 'utf8'), DATA: JSON.stringify(data).replace(/</g, '\\u003c') };
  return template.replace(/\{\{(TITLE|METRICS|DATA)\}\}/g, (_, k) => fill[k]);
}

module.exports.renderDashboard = renderDashboard;
