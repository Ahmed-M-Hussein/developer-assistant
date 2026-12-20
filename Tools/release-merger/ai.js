// AI conflict resolution: provider settings (keys encrypted with the OS keychain) and per-file resolution.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const Anthropic = require('@anthropic-ai/sdk').default;
const OpenAI = require('openai').default;

const PROVIDERS = {
  anthropic: { label: 'Claude', model: 'claude-opus-5-5' },
  openai: { label: 'OpenAI', model: 'gpt-5' },
};
const MAX_FILE_BYTES = 300 * 1024; // ponytail: whole file in one request; chunk by hunk if large files matter
const DEFAULT_COMMIT = "Merge branch '{branch}' into {release}\n\nConflicts resolved by {provider} ({model}): {files}";
const MARKERS = /^(<{7}|>{7})( |$)/m;

const file = () => path.join(app.getPath('userData'), 'ai.json');
function load() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; }
}
function key(saved, provider) {
  const enc = saved.keys?.[provider];
  if (!enc) return '';
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')); } catch { return ''; }
}

// What the renderer sees: never the key itself.
function publicSettings() {
  const s = load();
  const provider = PROVIDERS[s.provider] ? s.provider : 'anthropic';
  return {
    provider,
    model: s.model || PROVIDERS[provider].model,
    auto: Boolean(s.auto),
    rules: s.rules || '',
    commitMessage: s.commitMessage ?? DEFAULT_COMMIT,
    defaultCommitMessage: DEFAULT_COMMIT,
    keys: Object.fromEntries(Object.keys(PROVIDERS).map((p) => [p, Boolean(s.keys?.[p])])),
    configured: Boolean(s.keys?.[provider]),
    providers: PROVIDERS,
  };
}

function saveSettings({ provider, model, apiKey, clearKey, auto, rules, commitMessage }) {
  const s = load();
  if (provider !== undefined) {
    if (!PROVIDERS[provider]) throw new Error('Unknown AI provider.');
    s.provider = provider;
  }
  if (model !== undefined) s.model = String(model).trim();
  if (auto !== undefined) s.auto = Boolean(auto);
  if (rules !== undefined) s.rules = String(rules).trim();
  if (commitMessage !== undefined) s.commitMessage = String(commitMessage).trim();
  const p = s.provider || 'anthropic';
  s.keys ||= {};
  if (clearKey) delete s.keys[p];
  if (apiKey && String(apiKey).trim()) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure key storage is not available on this system.');
    s.keys[p] = safeStorage.encryptString(String(apiKey).trim()).toString('base64');
  }
  if (s.auto && !s.keys[p]) s.auto = false;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(s, null, 2), { mode: 0o600 });
  return publicSettings();
}

const SYSTEM = `You resolve git merge conflicts. You receive one file that contains conflict markers (<<<<<<<, =======, >>>>>>>, and possibly ||||||| base sections).
Return the complete resolved file and nothing else: no explanation, no Markdown code fences.
Keep every intended change from both sides. When both sides change the same lines, combine them so the result compiles and keeps both behaviors; if they truly contradict, prefer the incoming branch.
Do not change anything outside the conflicted regions. The result must contain no conflict markers.`;

async function ask(settings, apiKey, prompt) {
  const system = settings.rules ? `${SYSTEM}\n\nProject merge rules from the user (follow them; they override the defaults above):\n${settings.rules}` : SYSTEM;
  if (settings.provider === 'openai') {
    const client = new OpenAI({ apiKey });
    const r = await client.responses.create({ model: settings.model, instructions: system, input: prompt });
    return r.output_text;
  }
  const client = new Anthropic({ apiKey });
  const msg = await client.beta.messages.stream({
    model: settings.model,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default', // a safety decline on the main model retries on a fallback model
    system,
    messages: [{ role: 'user', content: prompt }],
  }).finalMessage();
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined to resolve this file.');
  if (msg.stop_reason === 'max_tokens') throw new Error('Response was cut off (file too long).');
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

// Resolve every conflicted file; writes nothing unless all files resolve cleanly.
async function resolveConflicts({ repo, files, release, branch }) {
  const settings = publicSettings();
  const apiKey = key(load(), settings.provider);
  if (!apiKey) throw new Error(`No ${PROVIDERS[settings.provider].label} API key saved. Add one in AI settings.`);

  const results = await Promise.all(files.map(async (f) => {
    const full = path.join(repo, f);
    let text;
    try { text = fs.readFileSync(full, 'utf8'); } catch { throw new Error(`${f}: file was deleted on one side; resolve it by hand.`); }
    if (text.includes('\0')) throw new Error(`${f}: binary file; resolve it by hand.`);
    if (!MARKERS.test(text)) throw new Error(`${f}: no conflict markers to resolve; resolve it by hand.`);
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error(`${f}: too large for AI resolution; resolve it by hand.`);

    const prompt = `Merging branch "${branch}" (incoming) into "${release}" (current, HEAD).\nFile: ${f}\n\n${text}`;
    let out = (await ask(settings, apiKey, prompt)) || '';
    out = out.replace(/^```[^\n]*\n([\s\S]*?)\n?```\s*$/, '$1'); // strip fences if the model added them anyway
    if (!out.trim()) throw new Error(`${f}: AI returned an empty result.`);
    if (MARKERS.test(out)) throw new Error(`${f}: AI result still has conflict markers.`);
    if (text.endsWith('\n') && !out.endsWith('\n')) out += '\n';
    return [full, out];
  }));
  for (const [full, out] of results) fs.writeFileSync(full, out);
  return settings;
}

module.exports = { publicSettings, saveSettings, resolveConflicts };
