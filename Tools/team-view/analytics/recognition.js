// Local feature extraction. Each developer's year is a document, each product area a term.
// Avoid copying commit subjects, ticket IDs, file names or review notes onto printed pages.
const indexes = new WeakMap();
const generic = new Set(('src source app apps lib libs packages project main mobile web shared common core base store reducers actions selectors middleware services api data models types helpers utils utilities constants assets images styles components screens views pages containers modules features hooks ui navigation routes presentation domain config configs configuration tests test testing spec mocks docs documentation android ios locales languages translations strings resources dist build public internal index support code infrastructure workflows java kotlin swift python rust cmd pkg server client backend frontend com org net io www vendor node_modules target generated').split(' '));
const { CATEGORY_TONE, actions, wordings, general } = require('./wording');

function display(raw) {
  if (!raw || !/^\p{L}[\p{L}\p{M} _-]{1,38}$/u.test(raw) || generic.has(raw.toLowerCase())) return '';
  const words = raw.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2').replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[-_ ]+/).filter(Boolean);
  if (words.length > 5 || words.some((w) => /^(password|secret|token|key|private|credential)s?$/i.test(w))) return '';
  return words.map((w) => /^(ai|api|ci|ui|sms|qr|otp)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)).join(' ');
}

function areaOf(file) {
  const dirs = file.path ? file.path.split('/').slice(0, -1) : [];
  // Respect configured module aliases first, then look beyond generic module roots.
  const module = display(file.module?.split('/').pop());
  if (module && (!dirs.length || !dirs.join('/').startsWith(file.module + '/') && dirs.join('/') !== file.module)) return module;
  if (dirs.some((part) => /^(assets|locales|translations|vendor|generated|node_modules)$/i.test(part))) return '';
  const boundary = dirs.findLastIndex((part) => /^(containers|features|screens|modules|pages|packages|services|crates|apps)$/i.test(part));
  const candidates = boundary >= 0 ? dirs.slice(boundary + 1) : dirs;
  return (boundary < 0 && module) || candidates.map(display).find(Boolean) || module;

}

// Only allow curated concepts in generated text. Match subjects within one feature at a time.
const concepts = [
  ['validation', /\bvalidat(?:e|es|ing|ion)\b/i],
  ['error handling', /\b(?:error handling|error messages?|handle errors?)\b/i],
  ['accessibility', /\b(?:accessibility|a11y|voiceover|screen reader)\b/i],
  ['retry logic', /\bretr(?:y|ies)\b/i],
  ['empty states', /\bempty states?\b/i],
  ['translations', /\b(?:translat\w+|locali[sz]ation|i18n|l10n)\b/i],
  ['navigation', /\b(?:navigation|deep links?|deeplink)\b/i],
  ['search', /\bsearch\b/i],
  ['notifications', /\bnotifications?\b/i],
  ['layouts', /\blayouts?\b/i],
  ['loading states', /\b(?:loading state|skeleton|loader)\b/i],
  ['database migrations', /\b(?:database|schema|sql) migrations?\b/i],
  ['caching', /\b(?:cache|caching)\b/i],
  ['automated builds', /\b(?:build pipeline|continuous integration|ci pipeline|github actions)\b/i],
  ['API documentation', /\b(?:api docs?|api documentation|openapi)\b/i],
  ['exports', /\bexport(?:s|ing)?\b/i],
];

function indexYear(commits) {
  if (indexes.has(commits)) return indexes.get(commits);
  const byDeveloper = new Map(), frequency = new Map();
  for (const c of commits) {
    if (c.merge || c.bot || c.dup || c.type === 'revert') continue;
    const areas = new Map();
    let repoOnly = false;
    for (const f of c.files) {
      const name = areaOf(f);
      if (!name) continue;
      if (!areas.has(name)) areas.set(name, new Set());
      areas.get(name).add(f.kind);
    }
    // Flat projects can still identify work through Conventional Commit scopes or repository names.
    if (!areas.size && c.files.length) {
      const scope = c.subject?.match(/^[a-z]+\(([^)]+)\)!?:/i)?.[1];
      repoOnly = !display(scope);
      const fallback = display(scope) || display(c.repo);
      if (fallback) areas.set(fallback, new Set(c.files.map((f) => f.kind)));
    }
    if (!areas.size || areas.size > 8) continue;
    if (!byDeveloper.has(c.dev)) byDeveloper.set(c.dev, new Map());
    const topics = byDeveloper.get(c.dev);
    const subject = c.subject || '';
    for (const [name, kinds] of areas) {
      if (!topics.has(name)) {
        frequency.set(name, (frequency.get(name) || 0) + 1);
        topics.set(name, { name, repoOnly, days: new Set(), months: new Set(), details: new Map(), weight: 0 });
      }
      const t = topics.get(name);
      t.repoOnly &&= repoOnly;
      const matches = subject.toLowerCase().replace(/[^\p{L}\p{M}]/gu, '').includes(name.toLowerCase().replaceAll(' ', ''));
      t.weight += (matches ? 1.5 : 1) / areas.size;
      if (c.day) { t.days.add(c.day); t.months.add(+c.day.slice(5, 7)); }
      const record = (key) => t.details.set(key, (t.details.get(key) || 0) + 1);
      if (kinds.has('testing')) record('tests');
      if (kinds.has('documentation')) record('documentation');
      if (areas.size === 1 || matches) {
        for (const [key, pattern] of concepts) if (pattern.test(subject)) record(key);
        if (c.confidence !== 'low' && c.type === 'bugfix') record('bug fixes');
        if (c.confidence !== 'low' && c.type === 'refactor') record('refactoring');
      }
    }
  }
  const index = { byDeveloper, frequency };
  indexes.set(commits, index);
  return index;
}

function rankedTopics(commits, p, positives, dev) {
  const { byDeveloper, frequency } = indexYear(commits);
  const topics = byDeveloper.get(dev);
  if (!topics) return [];
  const owned = new Set(p.owned.map((o) => display(o.module.split('/').pop())));
  const values = [...topics.values()];
  const hasFeature = values.some((t) => !t.repoOnly);
  return values.filter((t) => !hasFeature || !t.repoOnly).map((t) => {
    const idf = 1 + Math.log((1 + byDeveloper.size) / (1 + frequency.get(t.name)));
    const primary = positives.has('ownership') && owned.has(t.name);
    const score = Math.sqrt(t.weight) * idf * (1 + Math.log1p(t.days.size)) * (primary ? 1.25 : 1);
    const details = [...t.details].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1]);
    const strong = { tests: 'testing', documentation: 'documentation', refactoring: 'maintenance' };
    const detail = details.find(([key]) => positives.has(strong[key])) || details.find(([key]) => !strong[key] && key !== 'bug fixes') || details[0];
    return { ...t, score, primary, detail: detail?.[0], dates: [...t.months].sort((a, b) => a - b) };
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, 4);
}

function recognition(commits, profile, positives, year, dev, values) {
  const topics = rankedTopics(commits, profile, positives, dev);
  const first = dev.trim().split(/\s+/)[0].slice(0, 30);
  const facts = topics.slice(0, 3).map((t) => {
    if (t.detail) return `${t.name} · ${t.detail[0].toUpperCase() + t.detail.slice(1)}`;
    if (t.primary) return `Main contributor to ${t.name}`;
    return t.dates.length > 1 ? `${t.name} · Contributions across ${t.dates.length} months` : t.name;
  });
  // Teammates get different wordings, so pages handed out together do not read the same.
  const variant = Math.max(0, [...new Set(commits.map((c) => c.dev))].sort().indexOf(dev)) % 4;
  const drafts = topics.map((t) => ({ label: t.name, topic: t, tones: wordings(t, first, year, topics.find((x) => x !== t && x.days.size >= 2), values) }));
  if (!drafts.length) drafts.push({ label: 'Year', tones: general(first, year) });
  // Per category, the topics that suit it best first. text is the wording this person gets by default.
  const messages = Object.fromEntries(Object.entries(CATEGORY_TONE).map(([key, tone]) => {
    const score = ({ topic }) => {
      if (!topic) return 0;
      if (key === 'End of Year') return topic.score * Math.sqrt(topic.dates.length || 1);
      if (key === 'Application' && topic.detail) return topic.score * 1.6;
      if (key === 'Casual' && actions[topic.detail]?.[1]) return topic.score * 1.3;
      return topic.score;
    };
    return [key, [...drafts].sort((a, b) => score(b) - score(a)).map(({ label, tones }) => ({ label, text: tones[tone][variant], tones }))];
  }));
  return { facts, messages, variant };
}

module.exports = { recognition };
