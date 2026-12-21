const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: async (name, arg) => {
    const r = await ipcRenderer.invoke(name, arg);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
});

// Only macOS draws window buttons inside the title bar, so only it needs room for them.
window.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add(`platform-${process.platform}`));
