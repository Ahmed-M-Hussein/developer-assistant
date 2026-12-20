const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { client, serverUrl } = require('../Tools/codepush-desk/api.js');

async function serve(t, reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('latin1') });
    const [status, body] = reply(req);
    res.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return { seen, api: client({ url: `http://127.0.0.1:${server.address().port}`, key: 'secret' }) };
}

test('access keys only go to https servers or this computer', () => {
  assert.equal(serverUrl('codemagic', 'https://evil.example'), 'https://codepush.pro');
  assert.equal(serverUrl('custom', ' https://cp.example.com/api/ '), 'https://cp.example.com/api');
  assert.equal(serverUrl('custom', 'http://localhost:3000'), 'http://localhost:3000');
  for (const bad of ['http://cp.example.com', 'http://localhost.example.com', 'ftp://localhost', 'cp.example.com', '']) assert.throws(() => serverUrl('custom', bad));
  assert.throws(() => serverUrl('constructor', 'https://cp.example.com'));
});

test('release zips a folder under its own name and sends the metadata', async (t) => {
  const { seen, api } = await serve(t, () => [201, {}]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codepush-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'CodePush');
  fs.mkdirSync(path.join(folder, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'main.jsbundle'), 'bundle');
  fs.writeFileSync(path.join(folder, 'assets', 'a.png'), 'image');
  await api.release({ app: 'me@x.io:My App', name: 'Staging', file: folder, info: { appVersion: '1.0.0', rollout: 20 } });

  const [r] = seen;
  assert.equal(r.url, '/apps/me%40x.io%3AMy%20App/deployments/Staging/release');
  assert.equal(r.headers.authorization, 'Bearer secret');
  assert.equal(r.headers.accept, 'application/vnd.code-push.v2+json');
  for (const part of ['name="package"', 'CodePush/main.jsbundle', 'CodePush/assets/a.png', '{"appVersion":"1.0.0","rollout":20}']) assert.ok(r.body.includes(part), part);

  fs.writeFileSync(path.join(root, 'app.zip'), '');
  await assert.rejects(api.release({ app: 'a', name: 'b', file: path.join(root, 'app.zip'), info: {} }), /not an archive/);
  assert.equal(seen.length, 1);
});

test('patch, promote and rollback always name the release', async (t) => {
  const { seen, api } = await serve(t, () => [201, {}]);
  await api.patch({ app: 'A', name: 'Staging', label: 'v2', info: { rollout: 50 } });
  await api.promote({ app: 'A', name: 'Staging', target: 'Production', label: 'v2', info: {} });
  await api.rollback({ app: 'A', name: 'Production', label: 'v1' });
  assert.deepEqual(seen.map((r) => [r.method, r.url, r.body]), [
    ['PATCH', '/apps/A/deployments/Staging/release', '{"packageInfo":{"rollout":50,"label":"v2"}}'],
    ['POST', '/apps/A/deployments/Staging/promote/Production', '{"packageInfo":{"label":"v2"}}'],
    ['POST', '/apps/A/deployments/Production/rollback/v1', ''],
  ]);
});

test('server errors stay readable', async (t) => {
  const replies = [[401, ''], [400, [{ field: 'appVersion', message: 'Field is invalid' }]], [409, 'Identical package'], [502, '<html>'], [200, '<html>']];
  const { api } = await serve(t, () => replies.shift());
  for (const expected of [/rejected this access key/, /appVersion: Field is invalid/, /^Error: Identical package$/, /HTTP 502/, /CodePush server\?/]) await assert.rejects(api.apps(), expected);
});

test('user shares count store builds and ignore drifted counters', () => {
  const { adoption, pending, percent } = require('../Tools/codepush-desk/adoption.js');
  const metrics = { v1: { active: 200, installed: 5000 }, v2: { active: 500 }, v3: { active: -4 }, '1.2.0': { active: 300 } };
  assert.deepEqual(adoption(metrics, 'v2'), { total: 1000, updated: 700, latest: 500 });
  assert.deepEqual(adoption(metrics, undefined), { total: 1000, updated: 700, latest: 0 });
  assert.deepEqual([{ downloaded: 50, installed: 44, failed: 1 }, { downloaded: 1, installed: 3 }, {}, undefined].map(pending), [5, 0, 0, 0]);
  assert.deepEqual([[0, 0], [0, 10], [1, 1000], [999, 1000], [10, 10], [1, 3]].map(([a, b]) => percent(a, b)), ['–', '0%', '<1%', '>99%', '100%', '33%']);
});
