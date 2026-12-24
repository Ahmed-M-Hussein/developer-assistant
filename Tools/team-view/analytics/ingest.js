// Team analytics: reads git history into the database. Read-only on the repositories:
// runs only `git log`, `git for-each-ref`, `git rev-parse`, `git cat-file -e` and (on demand) `git blame`.
const { execFile } = require('child_process');
const path = require('path');

function git(repo, args, { input, ...opts } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['-C', repo, ...args], { maxBuffer: 1024 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]} failed in ${path.basename(repo)}: ${(stderr || err.message).trim().split('\n')[0]}`));
      else resolve(stdout);
    });
    if (input != null) {
      child.stdin.on('error', reject);
      child.stdin.end(input);
    }
  });
}

const FORMAT = '%x1e%H%x1f%P%x1f%aN%x1f%aE%x1f%cN%x1f%cE%x1f%aI%x1f%cI%x1f%s%x1f%b%x1d';

// Values that look like secrets are replaced before anything is stored.
const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted private key]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, '[redacted]'],
  [/\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)(\s*[:=]\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1$2[redacted]'],
];
const redact = (s) => SECRETS.reduce((t, [re, rep]) => t.replace(re, rep), s || '');

// Undo git's C-style quoting of unusual paths ("a\303\251.txt").
function unquote(p) {
  if (!p.startsWith('"')) return p;
  const bytes = [];
  const s = p.slice(1, -1);
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') { bytes.push(...Buffer.from(s[i])); continue; }
    const n = s[++i];
    if (/[0-7]/.test(n)) { bytes.push(parseInt(s.slice(i, i + 3), 8)); i += 2; } else bytes.push(({ n: 10, t: 9, '"': 34, '\\': 92 })[n] ?? n.charCodeAt(0));
  }
  return Buffer.from(bytes).toString('utf8');
}

// "src/{old => new}/a.js" or "old.js => new.js" → [oldPath, newPath]. Plain paths → [null, path].
function expandRename(p) {
  const brace = p.match(/^(.*)\{(.*) => (.*)\}(.*)$/);
  if (brace) {
    const [, pre, a, b, post] = brace;
    const join = (mid) => (pre + mid + post).replace(/\/\//g, '/');
    return [join(a), join(b)];
  }
  const plain = p.match(/^(.*) => (.*)$/);
  return plain ? [plain[1], plain[2]] : [null, p];
}

// Parses `git log -M --numstat --summary --format=FORMAT`. Files: [path, oldPath, added, deleted, status].
// Status: A created, D deleted, R renamed, M modified; added/deleted are null for binary files.
function parseLog(out, branch) {
  const commits = [];
  for (const rec of out.split('\x1e')) {
    if (!rec.trim()) continue;
    const end = rec.indexOf('\x1d');
    const [hash, parents, authorName, authorEmail, committerName, committerEmail, authorDate, commitDate, subject, body, source] = rec.slice(0, end).split('\x1f');
    const files = new Map();
    for (const line of rec.slice(end + 1).split('\n')) {
      if (!line) continue;
      const ns = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (ns) {
        const [oldP, newP] = expandRename(unquote(ns[3]));
        files.set(newP, [newP, oldP, ns[1] === '-' ? null : +ns[1], ns[2] === '-' ? null : +ns[2], oldP ? 'R' : 'M']);
        continue;
      }
      const sm = line.match(/^ (create|delete) mode \d+ (.+)$/);
      if (sm) { const f = files.get(unquote(sm[2])); if (f) f[4] = sm[1] === 'create' ? 'A' : 'D'; }
    }
    const co = [...(body || '').matchAll(/^Co-authored-by:\s*(.+?)\s*<([^>]+)>\s*$/gim)].map((m) => [m[1], m[2]]);
    commits.push({
      hash, parents: parents ? parents.split(' ') : [], authorName, authorEmail, committerName, committerEmail, authorDate, commitDate,
      subject: redact(subject), body: redact((body || '').trim()), branch: branch ?? source?.replace(/^refs\/(heads|remotes)\//, ''), files: [...files.values()], coauthors: co,
    });
  }
  return commits;
}

async function detectBranches(repo) {
  const refs = (await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/remotes', 'refs/heads'])).split('\n').filter(Boolean);
  for (const b of ['origin/develop', 'origin/main', 'origin/master', 'origin/production', 'develop', 'main', 'master']) if (refs.includes(b)) return [b];
  return [(await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()];
}

async function exists(repo, hash) {
  try { await git(repo, ['cat-file', '-e', `${hash}^{commit}`]); return true; } catch { return false; }
}

// Reads new commits on each branch since the last sync, plus tags. Returns { added, tips, tags }.
async function syncRepo(store, repoRow, { branches, since, progress = () => {} }) {
  const repo = repoRow.path;
  await git(repo, ['rev-parse', '--git-dir']);
  const list = branches && branches.length ? branches : await detectBranches(repo);
  const tips = {};
  const known = [];
  for (const t of Object.values(repoRow.tips || {})) if (await exists(repo, t)) known.push(t);
  let added = 0;
  for (const [i, b] of list.entries()) {
    progress({ text: `${repoRow.name}: reading ${b}…`, frac: i / list.length });
    const tip = (await git(repo, ['rev-parse', '--verify', `${b}^{commit}`])).trim();
    tips[b] = tip;
    if (known.includes(tip)) continue;
    const args = ['log', tip, '-M', '--numstat', '--summary', `--format=${FORMAT}`];
    if (known.length) args.push('--not', ...known);
    else if (since) args.push(`--since=${since}`);
    const commits = parseLog(await git(repo, args), b);
    progress({ text: `${repoRow.name}: storing ${commits.length.toLocaleString('en-US')} commits from ${b}…`, frac: (i + 0.5) / list.length });
    added += store.insertCommits(repoRow.id, commits);
    known.push(tip);
  }
  const tagOut = await git(repo, ['for-each-ref', 'refs/tags', '--format=%(refname:short)%1f%(*objectname)%1f%(objectname)%1f%(creatordate:iso-strict)']);
  const tags = tagOut.split('\n').filter(Boolean).map((l) => { const [name, deref, obj, date] = l.split('\x1f'); return { name, hash: deref || obj, date }; });
  store.saveTags(repoRow.id, tags);
  store.saveSync(repoRow.id, tips, list);
  return { added, tips, tags: tags.length, branches: list };
}

// Current line ownership of files by `git blame` (author name and email per line). Nothing is stored.
async function blame(repo, branch, files, limit = 300) {
  const counts = {};
  for (const f of files.slice(0, limit)) {
    let out;
    try { out = await git(repo, ['blame', '--line-porcelain', '-w', branch, '--', f]); } catch { continue; }
    let name = '';
    for (const l of out.split('\n')) {
      if (l.startsWith('author ')) name = l.slice(7);
      else if (l.startsWith('author-mail ')) { const k = name + '\x1f' + l.slice(12).replace(/[<>]/g, ''); counts[k] = (counts[k] || 0) + 1; }
    }
  }
  return Object.entries(counts).map(([k, lines]) => { const [name, email] = k.split('\x1f'); return { name, email, lines }; });
}

module.exports = { git, parseLog, expandRename, unquote, redact, syncRepo, detectBranches, blame, FORMAT };
