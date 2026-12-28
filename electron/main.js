const { app, BrowserWindow, ipcMain, dialog, Menu, shell, nativeTheme } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportDocument, stampedName } = require('../core/exporter');
const { importDocx } = require('../core/importer');
const { readAnnotations } = require('../core/annotations');
const { COLOURS } = require('../shared/highlights');

const ICON = path.join(__dirname, '..', 'build', 'icon.ico');

// The app was called "Markie Mark"; carry its settings across to the new name once.
const userData = app.getPath('userData');
const oldUserData = path.join(app.getPath('appData'), 'Markie Mark');
if (!fs.existsSync(userData) && fs.existsSync(oldUserData)) {
  try {
    fs.cpSync(oldUserData, userData, { recursive: true });
  } catch (e) { /* start with fresh settings */ }
}
app.setAppUserModelId('Markie');

const MD_FILTERS = [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }, { name: 'All files', extensions: ['*'] }];
const OPEN_FILTERS = [
  { name: 'Markdown and Word', extensions: ['md', 'markdown', 'txt', 'docx'] },
  { name: 'Word document (imports to Markdown)', extensions: ['docx'] },
  ...MD_FILTERS
];
let win;
let dirty = false;
let forceClose = false;

function send(action) {
  if (win) win.webContents.send('menu', action);
}

function buildMenu() {
  const item = (label, accelerator, action) => ({ label, accelerator, click: () => send(action) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: '&File',
      submenu: [
        item('New', 'CmdOrCtrl+N', 'new'),
        item('Open…', 'CmdOrCtrl+O', 'open'),
        item('Save', 'CmdOrCtrl+S', 'save'),
        item('Save as…', 'CmdOrCtrl+Shift+S', 'saveAs'),
        { type: 'separator' },
        item('Import comments and highlights…', undefined, 'importAnnotations'),
        item('Export to Word…', 'CmdOrCtrl+Shift+W', 'exportDocx'),
        item('Export to PDF…', 'CmdOrCtrl+Shift+P', 'exportPdf'),
        item('Settings…', 'CmdOrCtrl+,', 'settings'),
        { type: 'separator' },
        item('Close', 'CmdOrCtrl+W', 'close'),
        { role: 'quit' }
      ]
    },
    {
      label: '&Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' },
        item('Highlight', 'CmdOrCtrl+Shift+H', 'highlight'),
        {
          label: 'Highlight colour',
          submenu: [
            ...Object.entries(COLOURS).map(([name, c]) => item(c.label, undefined, `highlight-${name}`)),
            { type: 'separator' },
            item('No highlight', undefined, 'highlight-none')
          ]
        },
        item('Comment', 'CmdOrCtrl+Alt+M', 'comment')
      ]
    },
    {
      label: '&View',
      submenu: [
        item('Toggle WYSIWYG / Markdown', 'CmdOrCtrl+M', 'toggleMode'),
        item('Comments panel', undefined, 'toggleComments'),
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }
      ]
    }
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 850,
    minWidth: 640,
    minHeight: 420,
    title: 'Markie',
    icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('close', (e) => {
    if (!dirty || forceClose) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Save', "Don't save", 'Cancel'], defaultId: 0, cancelId: 2,
      message: 'Save changes before closing?'
    });
    if (choice === 2) e.preventDefault();
    else if (choice === 0) {
      e.preventDefault();
      send('saveAndClose');
    }
  });
}

// A .docx is converted to a new .md beside it, which is then opened.
async function readDoc(filePath, opts = {}) {
  if (path.extname(filePath).toLowerCase() === '.docx') {
    const mdPath = await importDocx(filePath, opts);
    return { path: mdPath, content: fs.readFileSync(mdPath, 'utf8'), importedFrom: filePath };
  }
  return { path: filePath, content: fs.readFileSync(filePath, 'utf8') };
}

ipcMain.handle('open', async (e, opts) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: OPEN_FILTERS });
  return r.canceled ? null : readDoc(r.filePaths[0], opts);
});

ipcMain.handle('openPath', (e, filePath, opts) => readDoc(filePath, opts));

ipcMain.handle('startupFile', (e, opts) => {
  const isDocument = (a) => {
    try { return /\.(md|markdown|txt|docx)$/i.test(a) && fs.statSync(a).isFile(); } catch (err) { return false; }
  };
  const arg = process.argv.slice(1).find((a) => !a.startsWith('-') && isDocument(a));
  return arg ? readDoc(path.resolve(arg), opts) : null;
});

ipcMain.handle('save', async (e, { filePath, content, saveAs }) => {
  let target = filePath;
  if (!target || saveAs) {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: target || path.join(app.getPath('documents'), 'Untitled.md'), filters: MD_FILTERS
    });
    if (r.canceled) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, content, 'utf8');
  return target;
});

ipcMain.handle('export', async (e, { kind, markdown, docPath, options }) => {
  const ext = kind === 'pdf' ? 'pdf' : 'docx';
  const dir = docPath ? path.dirname(docPath) : app.getPath('documents');
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(dir, stampedName(docPath, ext)),
    filters: [{ name: kind === 'pdf' ? 'PDF' : 'Word document', extensions: [ext] }]
  });
  if (r.canceled) return null;
  await exportDocument(kind, markdown, r.filePath, { ...options, baseDir: docPath ? path.dirname(docPath) : undefined });
  return r.filePath;
});

// Reads the comments and highlights in a PDF or Word copy of the document, for the editor to place.
ipcMain.handle('importAnnotations', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'], filters: [{ name: 'PDF or Word document', extensions: ['pdf', 'docx'] }]
  });
  if (r.canceled) return null;
  return { path: r.filePaths[0], annotations: await readAnnotations(r.filePaths[0]) };
});

ipcMain.handle('userName', () => {
  try { return os.userInfo().username; } catch (e) { return ''; }
});

ipcMain.handle('chooseTemplate', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'], filters: [{ name: 'Word template', extensions: ['docx', 'dotx'] }]
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('openExternal', (e, filePath) => shell.openPath(filePath));

ipcMain.on('state', (e, state) => {
  dirty = state.dirty;
  if (win) win.setTitle(`${state.dirty ? '• ' : ''}${state.name} – Markie`);
});

// Settings are kept in a file in the user data folder, written as soon as one changes,
// so that they survive however the app is closed.
const SETTINGS_FILE = path.join(userData, 'settings.json');

ipcMain.on('settingsLoad', (e) => {
  try {
    e.returnValue = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch (err) {
    e.returnValue = null;
  }
});

ipcMain.on('settingsSave', (e, settings) => {
  try {
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) { /* the settings stay in force for this session */ }
});

// The window frame and menus follow the theme chosen in the settings.
ipcMain.on('theme', (e, theme) => {
  nativeTheme.themeSource = ['light', 'dark'].includes(theme) ? theme : 'system';
});

// Closing this way still asks about unsaved changes (the window's 'close' handler).
ipcMain.on('closeWindow', () => {
  if (win) win.close();
});

ipcMain.on('closeNow', () => {
  forceClose = true;
  if (win) win.close();
});

app.whenReady().then(() => {
  buildMenu();
  createWindow();
});

app.on('window-all-closed', () => app.quit());
