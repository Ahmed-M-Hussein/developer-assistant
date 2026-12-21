const { contextBridge, ipcRenderer } = require('electron');

const call = async (name, arg) => {
  const r = await ipcRenderer.invoke(name, arg);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('api', {
  call,
  onProgress: (fn) => ipcRenderer.on('progress', (_e, p) => fn(p)),
  onWarnings: (fn) => ipcRenderer.on('warnings', (_e, w) => fn(w)),
  onTaProgress: (fn) => ipcRenderer.on('ta-progress', (_e, p) => fn(p)),
});

// Only macOS draws window buttons inside the title bar, so only it needs room for them.
window.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add(`platform-${process.platform}`));
