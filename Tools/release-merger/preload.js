const { contextBridge, ipcRenderer } = require('electron');

const call = async (name, arg) => {
  const r = await ipcRenderer.invoke(name, arg);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('api', {
  supportsNitroHub: ['darwin', 'win32'].includes(process.platform),
  call,
  onImport: (fn) => ipcRenderer.on('import', (_e, d) => fn(d)),
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
});

// Only macOS draws window buttons inside the title bar, so only it needs room for them.
window.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add(`platform-${process.platform}`));
