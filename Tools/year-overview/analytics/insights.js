// Manager's Action Center rules and period summaries. Every observation carries the numbers and commits behind it.
const { LABELS } = require('./classify');

const pct = (x) => (x == null ? '—' : `${Math.round(x * 100)}%`);
const n = (x) => (x == null ? '—' : Math.round(x).toLocaleString('en-US'));

function insights(engine, scope) {
  const s = engine.settings, th = s.thresholds;
  const ctx = engine.ctxFor(scope);
  const out = [];
  const detected = scope.to;
  const add = (o) => out.push({ detected, status: 'new', confidence: 'medium', repo: null, module: null, people: [], commits: [], ...o });
  const refs = (cs) => cs.slice(0, 6).map((c) => ({ id: c.id, repo: c.repo, hash: c.hash, short: c.hash.slice(0, 8), date: c.day, dev: c.dev, subject: c.subject }));
  const real = ctx.cur.filter((c) => !c.merge), prevReal = ctx.prev.filter((c) => !c.merge);
  const inModule = (m) => real.filter((c) => c.files.some((f) => f.module === m));
  const know = engine.knowledgePage(scope);
  const modules = engine.modules(scope);

  // 1, 13. Modules that depend on one contributor.
  for (const r of know.rows) {
    if (!r.primary || r.primary[1] < th.singleOwnerShare || r.active > 1) continue;
    const critical = r.criticality !== 'normal';
    add({ id: `single-owner:${r.module}`, title: critical ? `Critical module ${r.module} depends on one contributor` : `${r.module} needs knowledge transfer`, category: 'Knowledge risk', priority: critical ? 'high' : r.changes >= 50 ? 'medium' : 'low',
      description: `${r.primary[0]} made ${pct(r.primary[1])} of the changes to ${r.module} in this period, and nobody else changed it in the last ${s.activeWindowDays} days.`,
      evidence: [`${r.changes} file changes in ${r.files} files`, `Primary: ${r.primary[0]} (${pct(r.primary[1])})`, r.secondary ? `Next: ${r.secondary[0]} (${pct(r.secondary[1])})` : 'No second contributor', `Module bus factor: ${r.bus ?? '—'}`],
      module: r.module, people: [r.primary[0]], commits: refs(inModule(r.module)), confidence: r.changes >= 30 ? 'high' : 'medium',
      action: r.secondary ? `Ask ${r.primary[0]} to pair with ${r.secondary[0]} on the next change to ${r.module}, and document how it works.` : `Name a backup maintainer for ${r.module} and schedule a walkthrough with ${r.primary[0]}.` });
  }
  // 2. Repositories with few active maintainers.
  for (const r of engine.repositories(scope)) {
    if (r.commits >= 20 && r.maintainers <= th.minMaintainers) add({ id: `maintainers:${r.repo}`, title: `${r.repo} has ${r.maintainers} active maintainer${r.maintainers === 1 ? '' : 's'}`, category: 'Knowledge risk', priority: r.maintainers <= 1 ? 'high' : 'medium',
      description: `Only ${r.maintainerNames.join(' and ') || 'nobody'} committed to ${r.repo} in the last ${s.activeWindowDays} days of the period.`, evidence: [`${r.commits} commits in the period`, `Bus factor ${r.bus.factor ?? '—'} (${r.bus.removed.join(', ')})`],
      repo: r.repo, people: r.maintainerNames, confidence: 'high', action: `Have at least one more person make a change in ${r.repo} this month.` });
    // 14. Large commits rising.
    if (r.prevLargeShare != null && r.largeShare != null && r.large >= 5 && r.largeShare > r.prevLargeShare * th.largeIncrease) add({ id: `large:${r.repo}`, title: `More large commits in ${r.repo}`, category: 'Engineering practice', priority: 'low',
      description: `${pct(r.largeShare)} of commits changed ${s.largeLines}+ lines, up from ${pct(r.prevLargeShare)} in the previous period.`, evidence: [`${r.large} large commits`, `Previous share ${pct(r.prevLargeShare)}`], repo: r.repo,
      commits: refs(real.filter((c) => c.repo === r.repo && c.size >= s.largeLines).sort((a, b) => b.size - a.size)), action: 'Look at the largest commits: generated code, merges of long-lived branches, or work that could be split for review?' });
  }
  // 3. Modules with unusually high churn.
  const churnVals = modules.filter((m) => m.add >= 200 && m.shortTerm != null).map((m) => m.shortTerm).sort((a, b) => a - b);
  const medChurn = churnVals.length ? churnVals[churnVals.length >> 1] : null;
  for (const m of modules) if (medChurn && m.add >= 500 && m.shortTerm != null && m.shortTerm >= medChurn * th.churnRatio && m.shortTerm >= 0.2) add({ id: `churn:${m.module}`, title: `High short-term churn in ${m.module}`, category: 'Maintainability', priority: m.criticality !== 'normal' ? 'medium' : 'low',
    description: `${pct(m.shortTerm)} of lines added to ${m.module} were changed again within ${s.churnDays} days; the median module is ${pct(medChurn)}. Churn is normal during active development, so ask before concluding anything.`,
    evidence: [`${n(m.add)} lines added`, `${m.changes} file changes by ${m.contributors} people`, `${m.fixes} bug-fix file changes`], module: m.module, commits: refs(inModule(m.module)), confidence: 'low', action: 'Ask the main contributors whether requirements changed or the design is hard to work with.' });
  // 4. Files with repeated corrective changes.
  for (const f of [...ctx.files.values()].filter((x) => x.fixes >= th.correctiveFiles).sort((a, b) => b.fixes - a.fixes).slice(0, 8)) add({ id: `corrective:${f.path}`, title: `Repeated fixes in ${f.path.split('/').pop()}`, category: 'Maintainability', priority: f.fixes >= th.correctiveFiles * 2 ? 'medium' : 'low',
    description: `${f.path} was changed by ${f.fixes} commits classified as bug fixes in this period. A fix commit does not mean its author introduced the bug.`, evidence: [`${f.changes} changes in total`, `${f.contributors} contributors`, `Main contributor ${f.owner} (${pct(f.ownerShare)})`],
    module: f.module, repo: f.repo, people: [...f.devs.keys()].slice(0, 5), commits: refs(real.filter((c) => c.type === 'bugfix' && c.files.some((x) => x.path === f.path))), confidence: 'medium', action: 'Consider tests or a refactor for this file; review what the fixes have in common.' });
  // 5. Reverts increasing.
  const rv = real.filter((c) => c.type === 'revert').length, rvp = prevReal.filter((c) => c.type === 'revert').length;
  const rr = real.length ? rv / real.length : null, rrp = prevReal.length ? rvp / prevReal.length : null;
  if (rv >= 3 && rrp != null && rr > rrp * th.revertIncrease) add({ id: 'reverts:team', title: 'Revert frequency increased', category: 'Engineering practice', priority: 'medium', description: `${rv} reverts (${pct(rr)} of commits), up from ${rvp} (${pct(rrp)}) in the previous period. A revert does not mean the original change was poor work.`,
    evidence: [`Current ${rv} / ${real.length}`, `Previous ${rvp} / ${prevReal.length}`], commits: refs(real.filter((c) => c.type === 'revert').reverse()), confidence: 'high', action: 'Look at what was reverted and why: release pressure, integration problems, or missing checks before merge?' });
  // 6. Test changes dropped.
  const ts = real.length ? real.filter((c) => c.files.some((f) => f.kind === 'testing')).length / real.length : null, tsp = prevReal.length ? prevReal.filter((c) => c.files.some((f) => f.kind === 'testing')).length / prevReal.length : null;
  if (tsp != null && tsp >= 0.05 && ts < tsp * th.testDrop) add({ id: 'tests:team', title: 'Fewer commits touch tests', category: 'Engineering practice', priority: 'medium', description: `${pct(ts)} of commits changed test files, down from ${pct(tsp)}. More test files do not mean better coverage, but a drop is worth a question.`,
    evidence: [`Current ${pct(ts)}`, `Previous ${pct(tsp)}`], confidence: 'medium', action: 'Ask the team whether tests moved elsewhere or are being skipped under time pressure.' });
  // 7. Features without documentation.
  const feats = real.filter((c) => c.type === 'feature').length, docs = real.filter((c) => c.files.some((f) => f.kind === 'documentation')).length;
  if (feats >= th.featureNoDocs && docs === 0) add({ id: 'docs:team', title: 'Feature work without documentation changes', category: 'Engineering practice', priority: 'low', description: `${feats} commits classified as features and no commits changed documentation in the repositories.`,
    evidence: [`${feats} feature commits (estimated)`, '0 documentation commits'], confidence: 'low', action: 'Check whether documentation lives elsewhere (wiki); if not, agree when docs should be updated.' });
  // 8–12. People.
  const devs = [...new Set(real.map((c) => c.dev))];
  for (const d of devs) {
    const mine = real.filter((c) => c.dev === d), before = prevReal.filter((c) => c.dev === d);
    const modsNow = new Map(), modsBefore = new Set(before.flatMap((c) => c.files.map((f) => f.module)));
    for (const c of mine) for (const f of c.files) modsNow.set(f.module, (modsNow.get(f.module) || 0) + f.add + f.del);
    const fresh = [...modsNow].filter(([m, v]) => !modsBefore.has(m) && v >= 100).map(([m]) => m);
    if (before.length >= 10 && fresh.length >= th.newModules) add({ id: `expanded:${d}`, title: `${d} expanded into new areas`, category: 'Recognition', priority: 'low', description: `${d} changed ${fresh.length} modules this period that they did not touch in the previous one: ${fresh.slice(0, 5).join(', ')}.`,
      evidence: [`${mine.length} commits`, `${modsNow.size} modules in total`], people: [d], commits: refs(mine.filter((c) => c.files.some((f) => fresh.includes(f.module)))), confidence: 'medium', action: 'Recognize the broader involvement and ask what they learned; consider them as a backup maintainer.' });
    const repos = new Set(mine.map((c) => c.repo));
    if (repos.size >= 2 && mine.length >= 10) add({ id: `multirepo:${d}`, title: `${d} contributed across ${repos.size} repositories`, category: 'Recognition', priority: 'low', description: `${d} committed to ${[...repos].join(', ')} in this period.`, evidence: [...repos].map((r) => `${r}: ${mine.filter((c) => c.repo === r).length} commits`), people: [d], commits: refs(mine), confidence: 'high', action: 'Recognize cross-repository work.' });
    const refa = mine.filter((c) => c.type === 'refactor');
    if (refa.length >= th.refactorMin && refa.length / mine.length >= th.refactorShare) add({ id: `refactor:${d}`, title: `${d} did substantial refactoring`, category: 'Recognition', priority: 'low', description: `${refa.length} of ${d}'s ${mine.length} commits (${pct(refa.length / mine.length)}) were classified as refactoring.`, evidence: [`${refa.length} refactoring commits (estimated)`], people: [d], commits: refs(refa), confidence: 'medium', action: 'Recognize the maintenance work; it rarely shows up in feature lists.' });
    if (before.length >= th.patternMin && Math.abs(mine.length - before.length) / before.length >= th.patternChange) add({ id: `pattern:${d}`, title: `Contribution pattern changed for ${d}`, category: 'Context needed', priority: 'low', description: `${d} made ${mine.length} commits, against ${before.length} in the previous period. Git cannot tell why: leave, a new role, reviews, design or work outside the repositories are all common reasons.`,
      evidence: [`Current ${mine.length}`, `Previous ${before.length}`], people: [d], confidence: 'high', action: 'Ask in your next one-on-one, without assuming a cause.' });
  }
  // 10. Improved knowledge distribution: became a meaningful contributor (≥ 15%) to a module that had one owner before.
  const prevOwn = require('./engine').ownership(ctx.prevFiles), curOwn = require('./engine').ownership(ctx.files);
  for (const [m, g] of curOwn) {
    const p = prevOwn.get(m);
    if (!p || !p.primary || p.primary[1] < th.singleOwnerShare || g.changes < s.minModuleChanges) continue;
    for (const [d, share] of g.shares.volume) if (d !== p.primary[0] && share >= 0.15) add({ id: `spread:${m}:${d}`, title: `${d} broadened knowledge of ${m}`, category: 'Recognition', priority: 'low', description: `${m} was ${pct(p.primary[1])} ${p.primary[0]} in the previous period; ${d} now has ${pct(share)} of its changes.`, evidence: [`${g.changes} file changes`, `${g.contributors} contributors now`], module: m, people: [d, p.primary[0]], commits: refs(inModule(m).filter((c) => c.dev === d)), confidence: 'medium', action: `Recognize ${d} and consider making them the backup maintainer for ${m}.` });
  }
  const order = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => order[a.priority] - order[b.priority] || a.category.localeCompare(b.category));
}

// Period summary: answers the brief's questions with numbers from the engine. Every line names its source.
function summary(engine, scope, { dev } = {}) {
  const ctx = engine.ctxFor(scope);
  const ov = engine.overview(scope);
  const t = ov.totals, p = ov.prevTotals;
  const ch = (a, b) => (b ? `${a >= b ? '+' : '−'}${Math.abs(Math.round(((a - b) / b) * 100))}%` : 'no previous data');
  const real = ctx.cur.filter((c) => !c.merge);
  const ins = insights(engine, scope);
  const repos = ov.repoBars.slice(0, 3);
  const know = engine.knowledgePage(scope);
  const lines = [];
  const q = (question, answers) => lines.push({ question, answers: answers.filter(Boolean) });
  q('What changed during this period?', [`${n(t.commits)} commits by ${t.contributors} contributors (${ch(t.commits, p.commits)} commits, previous ${n(p.commits)}).`, `${n(t.added)} lines added and ${n(t.deleted)} deleted; net ${n(t.net)}.`, ...ov.changes.slice(0, 4).map((c) => `${c.kind} ${c.name}: ${c.prev} → ${c.now} commits.`)]);
  q('What were the major engineering contributions?', [...[...real].sort((a, b) => b.size - a.size).slice(0, 5).map((c) => `${c.dev}: ${c.subject.slice(0, 90)} (${c.hash.slice(0, 8)}, ${c.size} lines).`), `${t.features} feature, ${t.fixes} bug-fix and ${t.refactors} refactoring commits (estimated from messages).`]);
  q('Which repositories received the most changes?', repos.map(([r, v]) => `${r}: ${n(v)} commits.`));
  q('What engineering risks increased?', ins.filter((i) => i.category !== 'Recognition' && i.category !== 'Context needed' && i.priority !== 'low').slice(0, 6).map((i) => `${i.title}.`).concat(t.revertRate > (p.revertRate || 0) ? [`Revert rate ${pct(t.revertRate)} (previous ${pct(p.revertRate)}).`] : []));
  q('What engineering risks decreased?', [t.highRisk < p.highRisk ? `High-risk files: ${p.highRisk} → ${t.highRisk}.` : null, t.busFactor > p.busFactor ? `Bus factor: ${p.busFactor} → ${t.busFactor}.` : null, t.concentration < p.concentration ? `Knowledge concentration: ${pct(p.concentration)} → ${pct(t.concentration)}.` : null, t.revertRate < p.revertRate ? `Revert rate: ${pct(p.revertRate)} → ${pct(t.revertRate)}.` : null].filter(Boolean).concat(['(Only measured indicators; absence of a line means no measured decrease.)']));
  q('Where is knowledge concentrated?', know.rows.filter((r) => r.silo).slice(0, 6).map((r) => `${r.module}: ${r.primary[0]} holds ${pct(r.primary[1])}.`).concat([`Team bus factor ${know.team.factor ?? '—'} (${know.team.removed.join(', ')}).`]));
  q('Which contributions deserve recognition?', ins.filter((i) => i.category === 'Recognition').slice(0, 6).map((i) => `${i.title}.`));
  q('What should I investigate?', ins.filter((i) => ['Maintainability', 'Engineering practice'].includes(i.category)).slice(0, 6).map((i) => `${i.title}: ${i.action}`));
  q('What should I discuss in one-on-ones?', ins.filter((i) => i.category === 'Context needed' || i.category === 'Recognition').slice(0, 6).map((i) => `${i.people.join(', ')}: ${i.title}.`));
  q('What actions should I take?', ins.filter((i) => i.priority !== 'low').slice(0, 6).map((i) => i.action));
  if (dev) {
    const prof = engine.profile(scope, dev);
    return { kind: 'individual', dev, lines: prof.summary.map((x) => ({ question: x.section, answers: [x.text + ' ' + x.evidence] })), totals: prof.totals };
  }
  return { lines, totals: t, prevTotals: p, insights: ins.length };
}

module.exports = { insights, summary, LABELS };
