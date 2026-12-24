// Dashboard metrics, shared by the app (Node) and the dashboard page (browser).
// Everything here is worked out from git history only: the quality numbers are proxies, not defect counts.
(function (root) {
  const DAY = 864e5;
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
  const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const share = (n, d) => (d ? n / d : 0);

  // A bug fix: a fix/, bugfix/ or hotfix/ branch (or a "fix: …" direct commit), or a ticket branch whose name says fix, issue, crash or bug.
  const FIX_PREFIX = /^(origin\/)?(bug-?fix|hot-?fix|fix)[/_\- :]/i;
  const FIX_WORD = /(^|[^a-z])(fix|fixes|fixed|fixing|bug|bugs|bugfix|hotfix|issue|issues|crash|crashes)([^a-z]|$)/i;
  function isFix(branch) {
    const b = String(branch || '').replace(/^[^\s:]+: /, '').replace(/^\(direct\) /, '');
    return FIX_PREFIX.test(b) || (/AD-?\d{4,6}/i.test(b) && FIX_WORD.test(b));
  }

  // Late addition: the change entered the release branch more than `lateDays` days after the release was cut (its first merge).
  function isLate(entered, cut, lateDays) {
    if (!entered || !cut) return null;
    return days(cut, entered) > lateDays;
  }

  // A hotfix release has a suffix after its date (2026-08-31-1); a quick follow-up is merged within 2 days of the previous one.
  function releaseKind(name, gap) {
    if (/^\d{4}-\d{2}-\d{2}-./.test(name)) return 'hotfix';
    if (gap != null && gap <= 2) return 'follow-up';
    return 'regular';
  }

  function totals(rows, devstats) {
    const n = { simple: 0, medium: 0, complex: 0 };
    for (const r of rows) n[r.complexity]++;
    const sum = (k) => devstats.reduce((t, s) => t + s[k], 0);
    const added = sum('added'), deleted = sum('deleted');
    return {
      periods: new Set(rows.map((r) => r.release)).size, changes: rows.length, ...n,
      developers: new Set([...rows.map((r) => r.developer), ...devstats.filter((s) => s.commits).map((s) => s.developer)]).size,
      commits: sum('commits'), added, deleted, churn: share(deleted, added),
      fixShare: share(rows.filter((r) => r.fix).length, rows.length), complexShare: share(n.complex, rows.length),
      avgLines: avg(rows.map((r) => r.lines)) || 0,
    };
  }

  // One row per developer. With `period`, change columns cover that release or month only; commits and lines always cover the year.
  function developers(rows, devstats, period) {
    const sel = period ? rows.filter((r) => r.release === period) : rows;
    const m = new Map();
    const get = (n) => {
      if (!m.has(n)) m.set(n, { developer: n, changes: 0, simple: 0, medium: 0, complex: 0, lines: 0, fixes: 0, periods: new Set(), merged: 0, selfMerged: 0, late: 0, commits: 0, added: 0, deleted: 0 });
      return m.get(n);
    };
    for (const r of sel) {
      const d = get(r.developer);
      d.changes++; d[r.complexity]++; d.lines += r.lines; d.periods.add(r.release);
      if (r.fix) d.fixes++;
      if (r.late) d.late++;
      if (r.merger === r.developer) d.selfMerged++;
      get(r.merger).merged++;
    }
    for (const s of devstats) if (!period || m.has(s.developer)) Object.assign(get(s.developer), { commits: s.commits, added: s.added, deleted: s.deleted });
    return [...m.values()].map((d) => ({
      ...d, periods: d.periods.size, avgLines: d.changes ? Math.round(d.lines / d.changes) : 0, fixShare: share(d.fixes, d.changes),
      churn: share(d.deleted, d.added),
    })).sort((a, b) => b.changes - a.changes || b.commits - a.commits);
  }

  // Scorecard per release (or month), in order.
  function periods(rows, releases, lateDays) {
    const info = new Map((releases || []).map((r) => [r.name, r]));
    const order = [];
    const by = new Map();
    for (const r of rows) { if (!by.has(r.release)) { by.set(r.release, []); order.push(r.release); } by.get(r.release).push(r); }
    let prevDate = null;
    return order.map((name) => {
      const rs = by.get(name), rel = info.get(name) || {};
      const count = (k) => { const c = new Map(); for (const r of rs) c.set(r[k], (c.get(r[k]) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1])[0] || ['', 0]; };
      const date = rel.date || rs[rs.length - 1].merged;
      const gap = rel.date && prevDate ? days(prevDate, rel.date) : null;
      if (rel.date) prevDate = rel.date;
      return {
        name, date, pr: rel.pr || null, cut: rel.cut || null, inProgress: !!rel.inProgress,
        changes: rs.length, simple: rs.filter((r) => r.complexity === 'simple').length, medium: rs.filter((r) => r.complexity === 'medium').length, complex: rs.filter((r) => r.complexity === 'complex').length,
        developers: new Set(rs.map((r) => r.developer)).size, topDeveloper: count('developer'), mainMerger: count('merger'),
        fixShare: share(rs.filter((r) => r.fix).length, rs.length), late: rs.filter((r) => r.late).length,
        leadDays: rel.cut && rel.date && !rel.inProgress ? days(rel.cut, rel.date) : null, gap, kind: rel.name ? releaseKind(name, gap) : 'month',
      };
    });
  }

  function quality(rows, devstats, pers, reverts) {
    const t = totals(rows, devstats);
    const tickets = new Map();
    for (const r of rows) if (/^AD-\d+$/.test(r.ticket)) { if (!tickets.has(r.ticket)) tickets.set(r.ticket, new Set()); tickets.get(r.ticket).add(r.release); }
    const rework = [...tickets].filter(([, s]) => s.size > 1).map(([ticket, s]) => ({ ticket, periods: [...s] })).sort((a, b) => b.periods.length - a.periods.length);
    return {
      fixShare: t.fixShare, fixes: rows.filter((r) => r.fix).length,
      reverts: reverts || [], rework, reworkShare: share(rework.length, tickets.size),
      complexShare: t.complexShare, biggest: [...rows].sort((a, b) => b.lines - a.lines).slice(0, 10),
      hotfixes: pers.filter((p) => p.kind === 'hotfix' || p.kind === 'follow-up'),
      churn: t.churn, late: rows.filter((r) => r.late).length,
    };
  }

  function delivery(pers) {
    const merged = pers.filter((p) => p.pr || (p.kind !== 'month' && !p.inProgress));
    const gaps = merged.map((p) => p.gap).filter((g) => g != null);
    const leads = merged.map((p) => p.leadDays).filter((g) => g != null);
    return { cadenceMedian: median(gaps), cadenceAvg: avg(gaps), leadMedian: median(leads), leadAvg: avg(leads), leadMax: leads.length ? Math.max(...leads) : null, inProgress: pers.filter((p) => p.inProgress) };
  }

  // Everything the dashboard shows. `prev` is the same for the comparison year, or null.
  function dashboard(cur, prev) {
    const build = (r) => {
      const pers = periods(r.rows, r.releases, r.lateDays);
      return { totals: totals(r.rows, r.devstats), periods: pers, developers: developers(r.rows, r.devstats), quality: quality(r.rows, r.devstats, pers, r.reverts), delivery: delivery(pers) };
    };
    const now = build(cur);
    // No comparison year: compare the first half of the year with the second.
    const halves = cur.rows.length ? (() => {
      const mid = `${cur.year}-07-01`;
      const h = (rs) => ({ changes: rs.length, fixShare: share(rs.filter((r) => r.fix).length, rs.length), complexShare: share(rs.filter((r) => r.complexity === 'complex').length, rs.length), developers: new Set(rs.map((r) => r.developer)).size, avgLines: avg(rs.map((r) => r.lines)) || 0 });
      return { first: h(cur.rows.filter((r) => r.merged < mid)), second: h(cur.rows.filter((r) => r.merged >= mid)) };
    })() : null;
    return { now, prev: prev ? build(prev) : null, halves };
  }

  // Activity for one developer in a year from { 'YYYY-MM-DD': commits }: active days, busiest day, longest run of active days.
  function activitySummary(days, year) {
    const ds = Object.keys(days || {}).filter((d) => d.startsWith(String(year))).sort();
    let best = null, streak = 0, run = 0, prev = null;
    for (const d of ds) {
      if (!best || days[d] > days[best]) best = d;
      run = prev && Math.round((Date.parse(d) - Date.parse(prev)) / DAY) === 1 ? run + 1 : 1;
      streak = Math.max(streak, run);
      prev = d;
    }
    return { activeDays: ds.length, commits: ds.reduce((t, d) => t + days[d], 0), busiest: best, busiestCount: best ? days[best] : 0, streak };
  }

  // One entry per ticket: every change with the same ticket key, across releases or months and repositories.
  // A ticket is an AD-xxxxx key; other changes are branches without a ticket.
  const isTicket = (k) => /^AD-\d+$/.test(k);
  function tickets(rows) {
    const m = new Map();
    for (const r of rows) {
      let t = m.get(r.ticket);
      if (!t) m.set(r.ticket, (t = { ticket: r.ticket, jira: isTicket(r.ticket), periods: [], first: r.merged, last: r.merged, authors: {}, mergers: [], branches: [], repos: [], changes: 0, files: 0, lines: 0, fix: false, late: false, sizes: [] }));
      t.changes++; t.files += r.files; t.lines += r.lines; t.fix = t.fix || !!r.fix; t.late = t.late || !!r.late; t.sizes.push(r.complexity);
      if (!t.periods.includes(r.release)) t.periods.push(r.release);
      if (r.merged < t.first) t.first = r.merged;
      if (r.merged > t.last) t.last = r.merged;
      for (const [a, c] of Object.entries(r.authors || { [r.developer]: 1 })) t.authors[a] = (t.authors[a] || 0) + c;
      if (!t.mergers.includes(r.merger)) t.mergers.push(r.merger);
      const b = String(r.branch).replace(/^[^\s:]+: /, '');
      if (!t.branches.includes(b)) t.branches.push(b);
      for (const p of String(r.repo || '').split('+').filter(Boolean)) if (!t.repos.includes(p)) t.repos.push(p);
    }
    const rank = { simple: 0, medium: 1, complex: 2 };
    return [...m.values()].map((t) => {
      const devs = Object.entries(t.authors).sort((a, b) => b[1] - a[1]);
      return { ...t, developer: devs[0] ? devs[0][0] : '', developers: devs.length, commits: devs.reduce((s, d) => s + d[1], 0),
        complexity: t.sizes.reduce((a, b) => (rank[b] > rank[a] ? b : a), 'simple'), days: days(t.first, t.last) };
    }).sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0));
  }

  function ticketSummary(rows) {
    const ts = tickets(rows), j = ts.filter((t) => t.jira);
    return {
      tickets: j.length, untracked: ts.length - j.length, coverage: share(rows.filter((r) => isTicket(r.ticket)).length, rows.length),
      multiPeriod: j.filter((t) => t.periods.length > 1).length, multiDev: j.filter((t) => t.developers > 1).length,
      multiRepo: j.filter((t) => t.repos.length > 1).length, fixes: j.filter((t) => t.fix).length, late: j.filter((t) => t.late).length,
      medianLines: median(j.map((t) => t.lines)), medianCommits: median(j.map((t) => t.commits)),
    };
  }

  const api = { tickets, ticketSummary, activitySummary, isFix, isLate, releaseKind, days, median, totals, developers, periods, quality, delivery, dashboard };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Metrics = api;
})(this);
