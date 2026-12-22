// CodePush Desk: manage CodePush apps, deployments and releases.
const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme, safeStorage } = require('electron');
const { randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { PROVIDERS, serverUrl, client } = require('./api');

let win;

// Connections: [{ id, name, provider, url, key }], with the key encrypted by the OS keychain.
const file = () => path.join(app.getPath('userData'), 'connections.json');
function load() {
  let text;
  try { text = fs.readFileSync(file(), 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  try { return JSON.parse(text); } catch { throw new Error(`Saved connections are unreadable. Fix or remove ${file()}.`); }
}
function store(connections) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file() + '.tmp', JSON.stringify(connections, null, 2), { mode: 0o600 });
  fs.renameSync(file() + '.tmp', file());
}
// What the renderer sees: never the key.
const publicConnections = () => load().map(({ key, ...c }) => c);

async function addConnection({ provider, name, url, key }) {
  key = String(key || '').trim();
  if (!key) throw new Error('Enter an access key.');
  url = serverUrl(provider, url);
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure key storage is not available on this system.');
  await client({ url, key }).authenticate();
  const connection = { id: randomUUID(), provider, url, name: String(name || '').trim() || PROVIDERS[provider].label };
  store([...load(), { ...connection, key: safeStorage.encryptString(key).toString('base64') }]);
  return connection;
}

function connect(id) {
  const c = load().find((x) => x.id === id);
  if (!c) throw new Error('That connection was removed.');
  let key;
  try { key = safeStorage.decryptString(Buffer.from(c.key, 'base64')); } catch { throw new Error('The saved access key cannot be read. Remove this connection and add it again.'); }
  return client({ url: c.url, key });
}

const handlers = {
  providers: () => PROVIDERS,
  connections: publicConnections,
  addConnection,
  removeConnection: (id) => store(load().filter((c) => c.id !== id)),
  copy: (text) => clipboard.writeText(String(text)),
  pickBundle: async (kind) => {
    const r = await dialog.showOpenDialog(win, { properties: [kind === 'folder' ? 'openDirectory' : 'openFile'], title: 'Choose the update bundle' });
    return r.canceled ? null : r.filePaths[0];
  },
};
for (const name of ['apps', 'addApp', 'deployments', 'addDeployment', 'history', 'metrics', 'patch', 'promote', 'rollback', 'release']) {
  handlers[name] = ({ connection, ...arg }) => connect(connection)[name](arg);
}
for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(name, async (_e, arg) => {
    try {
      return { ok: true, data: await fn(arg) };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });
}

app.whenReady().then(() => {
  win = new BrowserWindow({
    width: 1120,
    height: 740,
    minWidth: 720,
    minHeight: 480,
    titleBarStyle: 'hiddenInset',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#101721' : '#f4f8fd',
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile('index.html');
});
app.on('window-all-closed', () => app.quit());
