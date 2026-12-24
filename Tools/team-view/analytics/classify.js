// Commit type, estimated from the message and the files changed. Returns { type, confidence, reason }.
// Confidence: high (merge, revert, Conventional Commit prefix), medium (keywords or a clear file pattern), low (guess).

const TYPES = ['feature', 'bugfix', 'refactor', 'performance', 'security', 'testing', 'documentation', 'maintenance', 'configuration', 'database', 'infrastructure', 'dependencies', 'revert', 'merge', 'other', 'unknown'];
const LABELS = { feature: 'Feature', bugfix: 'Bug fix', refactor: 'Refactoring', performance: 'Performance', security: 'Security', testing: 'Testing', documentation: 'Documentation', maintenance: 'Maintenance',
  configuration: 'Configuration', database: 'Database', infrastructure: 'Infrastructure', dependencies: 'Dependency update', revert: 'Revert', merge: 'Merge', other: 'Other', unknown: 'Unknown' };

const CONVENTIONAL = { feat: 'feature', feature: 'feature', fix: 'bugfix', bugfix: 'bugfix', hotfix: 'bugfix', refactor: 'refactor', perf: 'performance', test: 'testing', tests: 'testing',
  docs: 'documentation', doc: 'documentation', chore: 'maintenance', style: 'maintenance', build: 'infrastructure', ci: 'infrastructure', deps: 'dependencies', dep: 'dependencies',
  security: 'security', sec: 'security', config: 'configuration', conf: 'configuration', db: 'database', migration: 'database', revert: 'revert' };
const CONVENTIONAL_RE = /^([a-z]+)(\([^)]*\))?!?:\s*\S/i;

// Keyword rules on the subject, in priority order.
const KEYWORDS = [
  ['security', /\b(security|vulnerab\w*|cve-\d+|xss|csrf|sql injection|sanitiz\w*|encrypt\w*|ssl pinning|jailbreak|root detection)\b/i],
  ['dependencies', /\b(bump|dependabot|renovate|upgrade[sd]?\s+\S+\s+(to|from)|update[sd]?\s+(dependenc\w*|packages?|libs?|librar\w*|pods?|sdk)|dependenc(y|ies))\b/i],
  ['bugfix', /\b(fix\w*|bug\w*|hot-?fix\w*|issue[s]?|crash\w*|defect\w*|broken|regression|error[s]?|wrong|incorrect)\b/i],
  ['performance', /\b(perf\w*|optimi[sz]\w*|speed\s?up|faster|slow|memory leak|cach(e|ing)|lazy load\w*)\b/i],
  ['refactor', /\b(refactor\w*|clean\s?-?up\w*|restructur\w*|renam\w*|simplif\w*|reorganiz\w*|extract\w*|move[ds]?\s+\S+\s+to|dead code)\b/i],
  ['testing', /\b(unit tests?|tests?|specs?|e2e|jest|detox|coverage|snapshot)\b/i],
  ['documentation', /\b(docs?|documentation|readme|changelog|comments?)\b/i],
  ['database', /\b(migration[s]?|schema|database|sql|realm)\b/i],
  ['infrastructure', /\b(pipeline|ci|cd|docker\w*|fastlane|jenkins|azure-pipelines|github actions|build script|gradle|xcode project)\b/i],
  ['configuration', /\b(config\w*|settings?|env\w*|feature flag[s]?|remote config)\b/i],
  ['feature', /\b(add\w*|implement\w*|feature\w*|introduc\w*|support\w*|new|creat\w*|enabl\w*|integrat\w*|story|screen|flow|journey)\b/i],
  ['maintenance', /\b(chore|updat\w*|chang\w*|adjust\w*|tweak\w*|lint\w*|format\w*|bump version|version bump|release)\b/i],
];

const TEST_RE = /(^|\/)(__tests__|__mocks__|tests?|spec|specs|e2e|androidTest|testing)(\/|$)|\.(test|spec)\.[a-z]+$|Tests?\.(swift|kt|java|m)$/i;
const DOC_RE = /(\.(md|mdx|rst|adoc|txt)$|(^|\/)(docs?|documentation)\/|(^|\/)(README|CHANGELOG|CONTRIBUTING|LICENSE)[^/]*$)/i;
const DEP_RE = /(^|\/)(package(-lock)?\.json|yarn\.lock|pnpm-lock\.yaml|Podfile(\.lock)?|Gemfile(\.lock)?|build\.gradle(\.kts)?|gradle\.properties|requirements\.txt|Pipfile(\.lock)?|go\.(mod|sum)|Cargo\.(toml|lock)|pom\.xml|Package\.(swift|resolved))$/;
const INFRA_RE = /(^|\/)(\.github|\.circleci|\.gitlab-ci\.yml|azure-pipelines[^/]*|Jenkinsfile|Dockerfile|docker-compose[^/]*|fastlane|\.buildkite|terraform|k8s|helm|scripts\/ci)(\/|$)/i;
const DB_RE = /(^|\/)(migrations?|db|database|schema)(\/|$)|\.(sql|prisma)$/i;
const CONFIG_RE = /(\.(ya?ml|plist|xcconfig|properties|ini|toml|env(\.[a-z]+)?)$|(^|\/)\.env|(^|\/)(config|configs|settings)(\/|$)|\.config\.[jt]s$|(^|\/)(tsconfig|babel\.config|metro\.config|app)\.json$)/i;

const GENERIC = /^(wip|fix|fixes|update|updates|changes?|misc|stuff|test|temp|tmp|minor|\.+|-+|commit|save|done|ok|asdf+|merge|code review|cr|review comments?|fix(ed)? conflicts?|resolve conflicts?)\s*\.?$/i;

function fileKind(p) {
  if (TEST_RE.test(p)) return 'testing';
  if (DOC_RE.test(p)) return 'documentation';
  if (DEP_RE.test(p)) return 'dependencies';
  if (INFRA_RE.test(p)) return 'infrastructure';
  if (DB_RE.test(p)) return 'database';
  if (CONFIG_RE.test(p)) return 'configuration';
  return 'code';
}

function classify({ subject = '', parents = 1, files = [] }) {
  const s = subject.trim();
  if (parents > 1) return { type: 'merge', confidence: 'high', reason: 'Merge commit (more than one parent).' };
  if (/^revert\b|^Revert "/i.test(s)) return { type: 'revert', confidence: 'high', reason: 'Message starts with "Revert".' };
  const cc = s.match(CONVENTIONAL_RE);
  if (cc && CONVENTIONAL[cc[1].toLowerCase()]) return { type: CONVENTIONAL[cc[1].toLowerCase()], confidence: 'high', reason: `Conventional Commit prefix "${cc[1]}".` };
  // All files of one kind is a strong signal.
  const kinds = new Set(files.map((f) => fileKind(f.path || f[0])));
  if (kinds.size === 1 && !kinds.has('code')) { const k = [...kinds][0]; return { type: k, confidence: 'medium', reason: `Every changed file is a ${LABELS[k].toLowerCase()} file.` }; }
  for (const [type, re] of KEYWORDS) {
    const m = s.match(re);
    if (m) return { type, confidence: type === 'maintenance' || type === 'feature' ? 'low' : 'medium', reason: `Message mentions "${m[0]}".` };
  }
  if (!s || GENERIC.test(s) || s.length < 4) return { type: 'unknown', confidence: 'low', reason: 'Message too short or generic to classify.' };
  return { type: 'other', confidence: 'low', reason: 'No keyword or file pattern matched.' };
}

// Message quality: 0–4 points. Subject 10–72 characters, not generic, has a ticket or Conventional prefix, has a body or explains with 4+ words.
function messageQuality(subject = '', body = '') {
  const s = subject.trim();
  const checks = {
    length: s.length >= 10 && s.length <= 72,
    specific: !GENERIC.test(s) && s.split(/\s+/).length >= 3,
    reference: CONVENTIONAL_RE.test(s) || /\b[A-Z][A-Z0-9]+-\d+\b|#\d+/.test(s + ' ' + body),
    detail: body.trim().length >= 20 || s.split(/\s+/).length >= 6,
  };
  return { score: Object.values(checks).filter(Boolean).length, checks, conventional: CONVENTIONAL_RE.test(s) && !!CONVENTIONAL[s.match(CONVENTIONAL_RE)[1].toLowerCase()] };
}

module.exports = { classify, messageQuality, fileKind, TYPES, LABELS, TEST_RE, DOC_RE };
