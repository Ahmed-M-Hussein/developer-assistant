// Demo mode: synthetic commits shaped like stored rows. Clearly labelled in the app; never mixed with real data.
function demoRows(end = new Date().toISOString().slice(0, 10), days = 540) {
  let seed = 42;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 2147483648);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const people = [['Sara Haddad', 'sara@example.com', ['payments', 'checkout'], 1.4], ['Omar Nasser', 'omar@example.com', ['auth', 'profile'], 1.0], ['Lina Fares', 'lina@example.com', ['reporting', 'docs'], 0.8],
    ['Ahmed Saleh', 'ahmed@example.com', ['auth', 'payments', 'core'], 1.2], ['Maya Khalil', 'maya@example.com', ['core', 'ci'], 0.6], ['Yusuf Amin', 'yusuf@example.com', ['checkout', 'reporting'], 0.9]];
  const files = { payments: ['src/payments/PaymentForm.tsx', 'src/payments/api.ts', 'src/payments/validation.ts', 'src/payments/__tests__/api.test.ts'], checkout: ['src/checkout/Cart.tsx', 'src/checkout/Summary.tsx', 'src/checkout/__tests__/Cart.test.tsx'],
    auth: ['src/auth/login.ts', 'src/auth/session.ts', 'src/auth/__tests__/session.test.ts'], profile: ['src/profile/Profile.tsx', 'src/profile/Settings.tsx'], reporting: ['src/reporting/charts.ts', 'src/reporting/export.ts'],
    docs: ['docs/architecture.md', 'README.md'], core: ['src/core/http.ts', 'src/core/store.ts', 'src/core/utils.ts'], ci: ['.github/workflows/ci.yml', 'package.json'] };
  const verbs = [['feat', 'add'], ['fix', 'fix'], ['refactor', 'refactor'], ['test', 'add tests for'], ['docs', 'document'], ['chore', 'update'], ['perf', 'speed up']];
  const rows = [];
  const endT = Date.parse(end + 'T00:00:00Z');
  for (let d = days; d >= 0; d--) {
    const t = endT - d * 864e5;
    const dow = new Date(t).getUTCDay();
    if (dow === 5 || dow === 6) continue;
    for (const [name, email, areas, rate] of people) {
      // Omar moves to reporting work in the last 90 days; Lina is away for a month.
      if (name === 'Lina Fares' && d > 200 && d < 230) continue;
      const k = Math.floor(rnd() * 3 * rate);
      for (let i = 0; i < k; i++) {
        const area = name === 'Omar Nasser' && d < 90 && rnd() < 0.5 ? 'reporting' : pick(areas);
        const [type, verb] = rnd() < 0.03 ? ['revert', 'Revert'] : pick(verbs);
        const fs = [...new Set([pick(files[area]), rnd() < 0.4 ? pick(files[area]) : null].filter(Boolean))];
        const big = rnd() < 0.04 ? 20 : 1;
        const hash = Array.from({ length: 40 }, () => '0123456789abcdef'[Math.floor(rnd() * 16)]).join('');
        const date = new Date(t + (9 + Math.floor(rnd() * 9)) * 36e5).toISOString().replace('.000Z', '+00:00');
        const subject = type === 'revert' ? `Revert "feat(${area}): add option"` : `${type}(${area}): ${verb} ${pick(['validation', 'error handling', 'layout', 'caching', 'retry logic', 'empty state', 'export'])}`;
        rows.push({ repo_id: area === 'docs' || area === 'ci' ? 2 : 1, hash, parents: 'p', author_name: name, author_email: email, committer_name: name, committer_email: email, author_date: date, commit_date: date,
          subject, body: rnd() < 0.05 ? `Co-authored-by: ${pick(people)[0]} <${pick(people)[1]}>` : '', branch: 'main',
          files: JSON.stringify(fs.map((p) => [p, null, Math.floor(rnd() * 60 * big) + 1, Math.floor(rnd() * 30 * big), rnd() < 0.05 ? 'A' : 'M'])) });
      }
    }
  }
  return { rows, repos: { 1: 'demo-app', 2: 'demo-platform' } };
}

module.exports = { demoRows };
