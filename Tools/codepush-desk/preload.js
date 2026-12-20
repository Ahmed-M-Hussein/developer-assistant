const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: async (name, arg) => {
    const r = await ipcRenderer.invoke(name, arg);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
});
