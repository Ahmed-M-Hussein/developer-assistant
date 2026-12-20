// CodePush management API client. Codemagic and the open source CodePush server share this API,
// so a provider is only a label and a server URL.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');
const yazl = require('yazl');

const PROVIDERS = {
  codemagic: { label: 'Codemagic', url: 'https://codepush.pro', keyHelp: 'In Codemagic, open OTA Updates, then Manage Access Keys.' },
  custom: { label: 'Self-hosted CodePush server', url: '', keyHelp: 'Create one on your server, or run: code-push access-key add' },
};

// The access key goes to this host, so plain http is accepted only for this computer.
function serverUrl(provider, url) {
  if (!Object.hasOwn(PROVIDERS, provider)) throw new Error('Unknown provider.');
  let parsed;
  try { parsed = new URL(PROVIDERS[provider].url || String(url || '').trim()); } catch { throw new Error('Enter a full server URL, such as https://codepush.example.com.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) throw new Error('The server URL must use https.');
  if (parsed.username || parsed.password) throw new Error('Remove the user name and password from the server URL.');
  return parsed.origin + parsed.pathname.replace(/\/+$/, '');
}

function errorMessage(status, text) {
  if (status === 401) return 'The server rejected this access key. It may be wrong or expired.';
  let body;
  try { body = JSON.parse(text); } catch {}
  if (Array.isArray(body)) return body.map((e) => `${e.field}: ${e.message}`).join('\n');
  if (body?.message) return body.message;
  return text && !/^\s*</.test(text) ? text.slice(0, 500) : `The server answered with HTTP ${status}.`;
}

// Same layout as the official CLI: entries keep the folder's own name as their root.
async function zipFolder(folder, target) {
  const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== '.DS_Store');
  if (!files.length) throw new Error('That folder is empty.');
  const zip = new yazl.ZipFile();
  const written = pipeline(zip.outputStream, fs.createWriteStream(target));
  const failed = new Promise((_, reject) => zip.on('error', reject)); // a file that cannot be read
  for (const e of files) {
    const full = path.join(e.parentPath, e.name);
    zip.addFile(full, path.relative(path.dirname(folder), full).split(path.sep).join('/'));
  }
  zip.end();
  await Promise.race([written, failed]);
}

function client({ url, key }) {
  async function request(method, parts, body) {
    const form = body instanceof FormData;
    let res;
    let text;
    try {
      res = await fetch(`${url}/${parts.map(encodeURIComponent).join('/')}`, {
        method,
        headers: {
          Accept: 'application/vnd.code-push.v2+json',
          Authorization: `Bearer ${key}`,
          ...(body && !form && { 'Content-Type': 'application/json' }),
        },
        body: form ? body : body && JSON.stringify(body),
        signal: form ? undefined : AbortSignal.timeout(30_000),
      });
      text = await res.text();
    } catch (e) {
      const reason = e.name === 'TimeoutError' ? 'it did not answer in 30 seconds' : e.cause?.code || e.cause?.message || e.message;
      // A lost reply does not mean a lost request, so do not invite a blind retry.
      throw new Error(`Could not reach ${new URL(url).host}: ${reason}.${method === 'GET' ? '' : ' The change may still have gone through; refresh before trying again.'}`);
    }
    if (!res.ok) throw new Error(errorMessage(res.status, text));
    if (method !== 'GET') return null;
    try { return JSON.parse(text); } catch { return null; }
  }
  const deployment = (app, name, ...rest) => ['apps', app, 'deployments', name, ...rest];
  const list = async (parts, field) => {
    const body = await request('GET', parts);
    if (!body?.[field]) throw new Error('Unexpected answer. Is this a CodePush server?');
    return body[field];
  };

  return {
    authenticate: () => request('GET', ['authenticated']),
    apps: () => list(['apps'], 'apps'),
    addApp: ({ name }) => request('POST', ['apps'], { name }),
    deployments: ({ app }) => list(['apps', app, 'deployments'], 'deployments'),
    addDeployment: ({ app, name }) => request('POST', ['apps', app, 'deployments'], { name }),
    history: ({ app, name }) => list(deployment(app, name, 'history'), 'history'),
    metrics: ({ app, name }) => list(deployment(app, name, 'metrics'), 'metrics'),
    patch: ({ app, name, label, info }) => request('PATCH', deployment(app, name, 'release'), { packageInfo: { ...info, label } }),
    promote: ({ app, name, target, label, info }) => request('POST', deployment(app, name, 'promote', target), { packageInfo: { ...info, label } }),
    rollback: ({ app, name, label }) => request('POST', deployment(app, name, 'rollback', label)),
    async release({ app, name, file, info }) {
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat) throw new Error('The bundle file or folder no longer exists.');
      if (/\.(zip|apk|aab|ipa)$/i.test(file)) throw new Error('Choose the bundle file or its folder, not an archive or app binary.');
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'codepush-desk-'));
      try {
        let upload = file;
        if (stat.isDirectory()) await zipFolder(file, (upload = path.join(temp, 'package.zip')));
        const form = new FormData();
        form.append('package', await fs.openAsBlob(upload), path.basename(upload));
        form.append('packageInfo', JSON.stringify(info));
        await request('POST', deployment(app, name, 'release'), form);
      } finally {
        fs.rmSync(temp, { recursive: true, force: true });
      }
    },
  };
}

module.exports = { PROVIDERS, serverUrl, client };
