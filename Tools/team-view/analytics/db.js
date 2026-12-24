// Team analytics storage: one SQLite file through Node's built-in node:sqlite.
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS repos (id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL, branches TEXT NOT NULL DEFAULT '[]', tips TEXT NOT NULL DEFAULT '{}', last_sync TEXT, commits INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS commits (repo_id INTEGER NOT NULL, hash TEXT NOT NULL, parents TEXT NOT NULL, author_name TEXT, author_email TEXT, committer_name TEXT, committer_email TEXT,
  author_date TEXT NOT NULL, commit_date TEXT NOT NULL, subject TEXT, body TEXT, branch TEXT, files TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (repo_id, hash));
CREATE INDEX IF NOT EXISTS commits_date ON commits (author_date);
CREATE TABLE IF NOT EXISTS tags (repo_id INTEGER NOT NULL, name TEXT NOT NULL, hash TEXT, date TEXT, PRIMARY KEY (repo_id, name));
CREATE TABLE IF NOT EXISTS overrides (repo_id INTEGER NOT NULL, hash TEXT NOT NULL, type TEXT NOT NULL, PRIMARY KEY (repo_id, hash));
CREATE TABLE IF NOT EXISTS insights (id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'new', note TEXT, review_date TEXT, follow_up TEXT, first_seen TEXT, updated TEXT);
CREATE TABLE IF NOT EXISTS reviews (developer TEXT NOT NULL, period TEXT NOT NULL, data TEXT NOT NULL, updated TEXT, PRIMARY KEY (developer, period));
CREATE TABLE IF NOT EXISTS criticality (module TEXT PRIMARY KEY, level TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS open_work (repo_id INTEGER PRIMARY KEY, commits TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (ts TEXT NOT NULL, action TEXT NOT NULL, detail TEXT);
`;

function open(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  const now = () => new Date().toISOString();
  const api = {
    db,
    close: () => db.close(),
    tx(fn) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    repo(path, name) {
      db.prepare('INSERT OR IGNORE INTO repos (path, name) VALUES (?, ?)').run(path, name);
      const r = db.prepare('SELECT * FROM repos WHERE path = ?').get(path);
      return { ...r, branches: JSON.parse(r.branches), tips: JSON.parse(r.tips) };
    },
    repos: () => db.prepare('SELECT * FROM repos ORDER BY id').all().map((r) => ({ ...r, branches: JSON.parse(r.branches), tips: JSON.parse(r.tips) })),
    removeRepo(id) {
      api.tx(() => { for (const t of ['commits', 'tags', 'overrides', 'open_work']) db.prepare(`DELETE FROM ${t} WHERE repo_id = ?`).run(id); db.prepare('DELETE FROM repos WHERE id = ?').run(id); });
    },
    resetRepo(id) {
      api.tx(() => { for (const t of ['commits', 'tags']) db.prepare(`DELETE FROM ${t} WHERE repo_id = ?`).run(id); db.prepare("UPDATE repos SET tips = '{}', commits = 0, last_sync = NULL WHERE id = ?").run(id); });
    },
    saveSync(id, tips, branches) {
      const n = db.prepare('SELECT COUNT(*) n FROM commits WHERE repo_id = ?').get(id).n;
      db.prepare('UPDATE repos SET tips = ?, branches = ?, last_sync = ?, commits = ? WHERE id = ?').run(JSON.stringify(tips), JSON.stringify(branches), now(), n, id);
    },
    insertCommits(repoId, list) {
      const st = db.prepare(`INSERT OR IGNORE INTO commits (repo_id, hash, parents, author_name, author_email, committer_name, committer_email, author_date, commit_date, subject, body, branch, files)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      let added = 0;
      api.tx(() => { for (const c of list) added += Number(st.run(repoId, c.hash, c.parents.join(' '), c.authorName, c.authorEmail, c.committerName, c.committerEmail, c.authorDate, c.commitDate, c.subject, c.body, c.branch, JSON.stringify(c.files)).changes); });
      return added;
    },
    // Commits on unmerged branches: replaced as a whole on every read, never mixed into the main history.
    saveOpenWork(repoId, list) {
      const rows = list.map((c) => ({ repo_id: repoId, hash: c.hash, parents: c.parents.join(' '), author_name: c.authorName, author_email: c.authorEmail, committer_name: c.committerName, committer_email: c.committerEmail,
        author_date: c.authorDate, commit_date: c.commitDate, subject: c.subject, body: c.body, branch: c.branch, files: JSON.stringify(c.files) }));
      db.prepare('INSERT OR REPLACE INTO open_work (repo_id, commits) VALUES (?, ?)').run(repoId, JSON.stringify(rows));
    },
    openWork: () => db.prepare('SELECT commits FROM open_work').all().flatMap((r) => JSON.parse(r.commits)),
    saveTags(repoId, tags) {
      api.tx(() => {
        db.prepare('DELETE FROM tags WHERE repo_id = ?').run(repoId);
        const st = db.prepare('INSERT OR REPLACE INTO tags (repo_id, name, hash, date) VALUES (?, ?, ?, ?)');
        for (const t of tags) st.run(repoId, t.name, t.hash, t.date);
      });
    },
    // Commits with author date in [from, to), as stored rows.
    commits(from, to, repoIds) {
      const ids = repoIds && repoIds.length ? ` AND repo_id IN (${repoIds.map(Number).join(',')})` : '';
      return db.prepare(`SELECT * FROM commits WHERE author_date >= ? AND author_date < ?${ids}`).all(from, to);
    },
    range: () => db.prepare('SELECT MIN(author_date) first, MAX(author_date) last, COUNT(*) n FROM commits').get(),
    tags: () => db.prepare('SELECT * FROM tags').all(),
    overrides: () => db.prepare('SELECT * FROM overrides').all(),
    setOverride(repoId, hash, type) {
      if (type) db.prepare('INSERT OR REPLACE INTO overrides (repo_id, hash, type) VALUES (?, ?, ?)').run(repoId, hash, type);
      else db.prepare('DELETE FROM overrides WHERE repo_id = ? AND hash = ?').run(repoId, hash);
    },
    insights: () => db.prepare('SELECT * FROM insights').all(),
    seeInsights(ids) {
      const st = db.prepare("INSERT OR IGNORE INTO insights (id, status, first_seen, updated) VALUES (?, 'new', ?, ?)");
      const t = now();
      api.tx(() => { for (const id of ids) st.run(id, t, t); });
    },
    updateInsight(id, p) {
      const cur = db.prepare('SELECT * FROM insights WHERE id = ?').get(id) || { status: 'new', first_seen: now() };
      const next = { ...cur, ...p, id, updated: now() };
      db.prepare('INSERT OR REPLACE INTO insights (id, status, note, review_date, follow_up, first_seen, updated) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, next.status, next.note || null, next.review_date || null, next.follow_up || null, next.first_seen, next.updated);
      return next;
    },
    review: (developer, period) => { const r = db.prepare('SELECT * FROM reviews WHERE developer = ? AND period = ?').get(developer, period); return r ? { ...r, data: JSON.parse(r.data) } : null; },
    reviews: () => db.prepare('SELECT developer, period, updated FROM reviews ORDER BY updated DESC').all(),
    reviewsFor: (developer) => db.prepare('SELECT * FROM reviews WHERE developer = ?').all(developer).map((r) => ({ ...r, data: JSON.parse(r.data) })),
    saveReview(developer, period, data) { db.prepare('INSERT OR REPLACE INTO reviews (developer, period, data, updated) VALUES (?, ?, ?, ?)').run(developer, period, JSON.stringify(data), now()); },
    criticality: () => Object.fromEntries(db.prepare('SELECT * FROM criticality').all().map((r) => [r.module, r.level])),
    setCriticality(module, level) {
      if (level && level !== 'normal') db.prepare('INSERT OR REPLACE INTO criticality (module, level) VALUES (?, ?)').run(module, level);
      else db.prepare('DELETE FROM criticality WHERE module = ?').run(module);
    },
    audit(action, detail) { db.prepare('INSERT INTO audit (ts, action, detail) VALUES (?, ?, ?)').run(now(), action, detail == null ? null : String(detail)); },
    auditLog: (limit = 300) => db.prepare('SELECT * FROM audit ORDER BY ts DESC LIMIT ?').all(limit),
    // Retention: drop commits older than the cutoff (ISO date). Manual notes are kept.
    prune(before) { return Number(db.prepare('DELETE FROM commits WHERE author_date < ?').run(before).changes); },
  };
  return api;
}

module.exports = { open };
