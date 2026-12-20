// CodePush counts active devices under each release label (v1, v2…) and, for devices that run the
// build from the store with no update, under its app version. Their sum is every known user,
// which is the same total the official CLI uses.
const count = (m) => Math.max(0, m?.active || 0); // server counters can drift below zero

function adoption(metrics, latest) {
  const result = { total: 0, updated: 0, latest: count(metrics[latest]) };
  for (const [label, m] of Object.entries(metrics)) {
    result.total += count(m);
    if (/^v\d+$/.test(label)) result.updated += count(m);
  }
  return result;
}

// Devices that downloaded a release but have not installed it yet, counted like the official CLI.
const pending = (m) => Math.max(0, (m?.downloaded || 0) - (m?.installed || 0) - (m?.failed || 0));

// Rounds without claiming "none" or "everyone" when that is not true.
function percent(part, total) {
  if (!total) return '–';
  const value = (part / total) * 100;
  if (value > 0 && value < 1) return '<1%';
  if (value > 99 && value < 100) return '>99%';
  return `${Math.round(value)}%`;
}

if (typeof module !== 'undefined') module.exports = { adoption, pending, percent };
