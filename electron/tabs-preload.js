const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('markieTabs', {
  onTabs: (cb) => ipcRenderer.on('tabs', (e, tabs) => cb(tabs)),
  activate: (id) => ipcRenderer.send('tabActivate', id),
  close: (id) => ipcRenderer.send('tabClose', id),
  create: () => ipcRenderer.send('tabNew'),
  ready: () => ipcRenderer.send('tabsReady')
});
