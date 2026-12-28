const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('markieHost', {
  kind: 'desktop',
  open: (opts) => ipcRenderer.invoke('open', opts),
  startupFile: (opts) => ipcRenderer.invoke('startupFile', opts),
  save: (filePath, content, saveAs) => ipcRenderer.invoke('save', { filePath, content, saveAs }),
  exportDoc: (kind, markdown, docPath, options) => ipcRenderer.invoke('export', { kind, markdown, docPath, options }),
  importAnnotations: () => ipcRenderer.invoke('importAnnotations'),
  userName: () => ipcRenderer.invoke('userName'),
  loadSettings: () => ipcRenderer.sendSync('settingsLoad'),
  saveSettings: (settings) => ipcRenderer.send('settingsSave', settings),
  setTheme: (theme) => ipcRenderer.send('theme', theme),
  chooseTemplate: () => ipcRenderer.invoke('chooseTemplate'),
  openExternal: (filePath) => ipcRenderer.invoke('openExternal', filePath),
  setState: (state) => ipcRenderer.send('state', state),
  closeWindow: () => ipcRenderer.send('closeWindow'),
  closeNow: () => ipcRenderer.send('closeNow'),
  onMenu: (cb) => ipcRenderer.on('menu', (e, action) => cb(action))
});
