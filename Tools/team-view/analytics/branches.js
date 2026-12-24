// Open work: remote branches not yet merged into the main branch. Git alone, so it works with any host.
// Git does not know about pull requests; a branch here may or may not have one.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { git, redact, parseLog, FORMAT } = require('./ingest');

const LONG_LIVED = /^(main|master|develop|development|production|HEAD|release\/.*)$/;

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

// Where the branches live: the main branch's remote, or the local branches when it has none.
async function location(repo, main) {
  const remotes = (await git(repo, ['remote'])).split('\n').filter(Boolean);
  const remote = remotes.find((r) => main.startsWith(r + '/'));
  return remote ? { remote, prefix: `refs/remotes/${remote}/` } : { remote: null, prefix: 'refs/heads/' };
}

// Would merging the branch change main? Trial merges write objects, so they go to a throwaway folder, never the repository.
function tryMerge(repo, env, main, sha) {
  return new Promise((resolve) => {
    execFile('git', ['-C', repo, 'merge-tree', '--write-tree', '--no-messages', main, sha], { env, maxBuffer: 1 << 26 }, (err, out) => {
      if (!err) resolve({ tree: out.trim() });
      else resolve({ conflict: err.code === 1 }); // 1 = conflicts; anything else (old git, unrelated histories) = unknown
    });
  });
}

// Commit dates (YYYY-MM-DD) of many tips in one call.
async function commitDays(repo, shas) {
  if (!shas.length) return new Map();
  const out = await git(repo, ['log', '--no-walk=unsorted', '--stdin', '--format=%H %cs'], { input: [...new Set(shas)].join('\n') + '\n' });
  return new Map(out.split('\n').filter(Boolean).map((l) => l.split(' ')));
}

// Branches with a last commit on or after `since` (YYYY-MM-DD) that are not merged into `main`.
// live: branch name → commit on the server, from updateBranches. Without it, the refs of the last fetch are used.
async function openBranches(repo, main, { since, live = null } = {}) {
  const { prefix } = await location(repo, main);
  const base = (await git(repo, ['rev-parse', '--verify', `${main}^{commit}`])).trim();
  const tips = live ? [...live] : (await git(repo, ['for-each-ref', '--format=%(refname)%1f%(objectname)', prefix]))
    .split('\n').filter(Boolean).map((l) => { const [ref, sha] = l.split('\x1f'); return [ref.slice(prefix.length), sha]; });
  const days = await commitDays(repo, tips.map(([, sha]) => sha));
  const recent = tips.map(([name, sha]) => ({ name, sha, last: days.get(sha) })).filter((b) => b.last >= since && !LONG_LIVED.test(b.name));
  const unmerged = new Set(recent.length ? (await git(repo, ['rev-list', '--stdin'], { input: [...recent.map((b) => b.sha), `^${base}`].join('\n') + '\n' })).split('\n') : []);
  const refs = recent.filter((b) => unmerged.has(b.sha)).sort((x, y) => y.last.localeCompare(x.last));
  const mainTree = (await git(repo, ['rev-parse', `${base}^{tree}`])).trim();
  const objects = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'objects'])).trim());
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'team-view-merge-'));
  const env = { ...process.env, GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: objects };
  try {
    return await mapLimit(refs, 6, async (b) => {
      const [merge, log] = await Promise.all([
        tryMerge(repo, env, base, b.sha),
        git(repo, ['log', `${base}..${b.sha}`, '--no-merges', '--format=%aN%x1f%aE%x1f%as%x1f%s']),
      ]);
      const commits = log.split('\n').filter(Boolean).map((l) => { const [name, email, day, subject] = l.split('\x1f'); return { name, email, day, subject: redact(subject) }; });
      // "landed": a squash or rebase merge already brought the same content to main.
      const state = merge.tree ? (merge.tree === mainTree ? 'landed' : 'clean') : merge.conflict ? 'conflict' : 'unknown';
      return { ...b, state, commits };
    });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

// Full commits of the open branches, in the form ingest stores. Branches whose content already landed are skipped.
async function openCommits(repo, main, { historyFrom, ...opts }) {
  const open = (await openBranches(repo, main, opts)).filter((b) => b.state !== 'landed');
  const lists = await mapLimit(open, 6, async (b) => parseLog(await git(repo, ['log', `${main}..${b.sha}`, '--no-merges', '-M', '--numstat', '--summary', `--format=${FORMAT}`, ...(historyFrom ? [`--since=${historyFrom}`] : [])]), b.name));
  return [...new Map(lists.flat().map((c) => [c.hash, c])).values()]; // branches can share commits
}

// Asks the server for its branches and downloads their missing commits. Returns branch name → commit.
// Only the branches in `track` are written as refs. Writing all of them fails on macOS and Windows when
// the server has names that differ only in case (FEATURE/x and feature/x), because both map to one file.
async function updateRemote(repo, remote, track = []) {
  const opts = { timeout: 180000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=20' } };
  const tips = new Map((await git(repo, ['ls-remote', '--heads', remote], opts)).split('\n').filter(Boolean)
    .map((l) => { const [sha, ref] = l.split('\t'); return [ref.slice('refs/heads/'.length), sha]; }));
  const missing = async () => {
    if (!tips.size) return [];
    const out = await git(repo, ['cat-file', '--batch-check'], { input: [...tips.values()].join('\n') + '\n' });
    const gone = new Set(out.split('\n').filter((l) => l.endsWith(' missing')).map((l) => l.split(' ')[0]));
    return [...tips].filter(([, sha]) => gone.has(sha)).map(([name]) => name);
  };
  const specs = [...(await missing()).map((name) => `refs/heads/${name}`), ...track.filter((name) => tips.has(name)).map((name) => `+refs/heads/${name}:refs/remotes/${remote}/${name}`)];
  if (specs.length) await git(repo, ['fetch', '--no-tags', '--no-prune', '--no-auto-gc', '--no-write-fetch-head', '--refmap=', '--stdin', remote], { ...opts, input: specs.join('\n') + '\n' });
  for (const name of await missing()) tips.delete(name); // rewritten on the server between the two calls
  return tips;
}

async function updateBranches(repo, main) {
  const { remote } = await location(repo, main);
  return remote ? updateRemote(repo, remote, [main.slice(remote.length + 1)]) : null;
}

// Every remote: refs/remotes/<remote>/<branch> → commit.
async function updateAllBranches(repo) {
  const live = new Map();
  for (const remote of (await git(repo, ['remote'])).split('\n').filter(Boolean)) {
    for (const [name, sha] of await updateRemote(repo, remote)) live.set(`refs/remotes/${remote}/${name}`, sha);
  }
  return live;
}

// Read all tips in one walk, even when the list exceeds the OS command-line limit.
// Git emits each shared commit once. %S identifies the tip that introduced it.
async function allCommits(repo, configured, { since = '', historyFrom, live } = {}) {
  const refs = (await git(repo, ['for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(symref)', 'refs/heads', ...(live ? [] : ['refs/remotes'])]))
    .split('\n').map((l) => l.split('\x1f')).filter(([ref, , symbolic]) => ref && !symbolic);
  const tips = [...refs, ...(live || [])];
  const days = await commitDays(repo, tips.map(([, sha]) => sha));
  const names = new Map();
  for (const [ref, sha] of tips) if (days.get(sha) >= since && !names.has(sha)) names.set(sha, ref.replace(/^refs\/(heads|remotes)\//, ''));
  if (!names.size) return [];
  const args = ['log', '--stdin', '-M', '--numstat', '--summary', '--format=' + FORMAT.replace('%x1d', '%x1f%S%x1d')];
  if (historyFrom) args.push('--since=' + historyFrom);
  // Exclude the normal sync's history and keep extras replaceable when the limit changes.
  const input = [...names.keys(), ...configured.map((ref) => '^' + ref)].join('\n') + '\n';
  return parseLog(await git(repo, args, { input })).map((c) => ({ ...c, branch: names.get(c.branch) ?? c.branch }));
}

module.exports = { openBranches, openCommits, updateBranches, allCommits, updateAllBranches };
