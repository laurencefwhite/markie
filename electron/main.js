const { app, BrowserWindow, WebContentsView, ipcMain, dialog, Menu, shell, nativeTheme, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { COLOURS } = require('../shared/highlights');

const MAC = process.platform === 'darwin';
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
// A tab's page does not load while Chromium counts the window as covered by other windows.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const MD_FILTERS = [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }, { name: 'All files', extensions: ['*'] }];
const OPEN_FILTERS = [
  { name: 'Markdown and Word', extensions: ['md', 'markdown', 'txt', 'docx'] },
  { name: 'Word document (imports to Markdown)', extensions: ['docx'] },
  ...MD_FILTERS
];
let win;
let splash;
let forceClose = false;
let closingAll = false;
let revealed = false;
// Each open document is a tab: its own view (and page) inside the one window.
const tabs = [];
let active = null;
let lastId = 0;
const STRIP = 38;

// A second launch (for example "Open with" on another file) hands its file to this one.
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

function send(action) {
  if (active) active.view.webContents.send('menu', action);
}

function buildMenu() {
  const item = (label, accelerator, action) => ({ label, accelerator, click: () => send(action) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{ role: 'appMenu' }] : []),
    {
      label: '&File',
      submenu: [
        item('&New', 'CmdOrCtrl+N', 'new'),
        item('&Open…', 'CmdOrCtrl+O', 'open'),
        item('&Save', 'CmdOrCtrl+S', 'save'),
        item('Save &as…', 'CmdOrCtrl+Shift+S', 'saveAs'),
        { type: 'separator' },
        item('&Import comments and highlights…', undefined, 'importAnnotations'),
        item('Export to &Word…', 'CmdOrCtrl+Shift+W', 'exportDocx'),
        item('Export to &PDF…', 'CmdOrCtrl+Shift+P', 'exportPdf'),
        item('Se&ttings…', 'CmdOrCtrl+,', 'settings'),
        { type: 'separator' },
        item('&Close tab', 'CmdOrCtrl+W', 'close'),
        ...(MAC ? [] : [{ role: 'quit', label: 'E&xit', accelerator: 'Ctrl+Q' }])
      ]
    },
    {
      label: '&Edit',
      submenu: [
        { role: 'undo', label: '&Undo' }, { role: 'redo', label: '&Redo' }, { type: 'separator' },
        { role: 'cut', label: 'Cu&t' }, { role: 'copy', label: '&Copy' }, { role: 'paste', label: '&Paste' },
        { role: 'selectAll', label: 'Select &all' }, { type: 'separator' },
        item('&Find…', 'CmdOrCtrl+F', 'find'),
        { type: 'separator' },
        item('&Highlight', 'CmdOrCtrl+Shift+H', 'highlight'),
        {
          label: 'Highlight c&olour',
          submenu: [
            ...Object.entries(COLOURS).map(([name, c]) => item(c.label, undefined, `highlight-${name}`)),
            { type: 'separator' },
            item('No highlight', undefined, 'highlight-none')
          ]
        }
      ]
    },
    {
      label: '&Insert',
      submenu: [
        item('Co&mment', 'CmdOrCtrl+Alt+M', 'comment'),
        item('&Highlight', undefined, 'highlight')
      ]
    },
    {
      label: '&View',
      submenu: [
        item('Toggle &WYSIWYG / Markdown', 'CmdOrCtrl+M', 'toggleMode'),
        item('&Comments panel', undefined, 'toggleComments'),
        item('&Document map', 'CmdOrCtrl+Shift+D', 'toggleMap'),
        { type: 'separator' },
        { label: '&Next tab', accelerator: 'Ctrl+Tab', click: () => switchTab(1) },
        { label: '&Previous tab', accelerator: 'Ctrl+Shift+Tab', click: () => switchTab(-1) },
        { type: 'separator' },
        { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
        { type: 'separator' }, { role: 'togglefullscreen' },
        { label: 'Toggle developer tools', accelerator: MAC ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: () => active && active.view.webContents.toggleDevTools() }
      ]
    }
  ]));
}

// The logo shows on its own while the editor and the document load; the main window
// appears once the document is in it.
function createSplash() {
  splash = new BrowserWindow({
    width: 360,
    height: 360,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    icon: ICON
  });
  splash.on('closed', () => { splash = null; });
  splash.loadFile(path.join(__dirname, '..', 'renderer', 'splash.html'));
}

function showWindow() {
  if (win && !revealed) {
    revealed = true;
    win.setOpacity(1);
    win.show();
    layout();
    if (active) active.view.webContents.focus();
  }
  if (splash) splash.close();
}

function layout() {
  if (!win) return;
  const [width, height] = win.getContentSize();
  const top = tabs.length > 1 ? STRIP : 0;
  for (const tab of tabs) {
    tab.view.setVisible(tab === active);
    if (tab === active) tab.view.setBounds({ x: 0, y: top, width, height: Math.max(0, height - top) });
  }
}

// The strip of tabs (shown once there is more than one) and the window title follow the tabs.
function updateTabs() {
  if (!win) return;
  win.webContents.send('tabs', tabs.map((t) => ({ id: t.id, name: t.name, path: t.path, dirty: t.dirty, active: t === active })));
  if (active) win.setTitle(`${active.dirty ? '• ' : ''}${active.name} – Markie`);
}

function activate(tab) {
  active = tab;
  layout();
  updateTabs();
  tab.view.webContents.focus();
}

function switchTab(delta) {
  if (tabs.length < 2) return;
  activate(tabs[(tabs.indexOf(active) + delta + tabs.length) % tabs.length]);
}

const tabOf = (e) => tabs.find((t) => t.view.webContents === e.sender);

// initial: the file the tab opens with, if any (its page asks for it with 'startupFile').
function openTab(initial) {
  const view = new WebContentsView({
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#17191e' : '#f7f5f0');
  const tab = { id: ++lastId, view, initial: initial || null, path: null, name: 'Untitled.md', dirty: false };
  tabs.push(tab);
  win.contentView.addChildView(view);
  view.webContents.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  view.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  activate(tab);
  return tab;
}

function destroyTab(tab) {
  const i = tabs.indexOf(tab);
  if (i < 0) return;
  tabs.splice(i, 1);
  win.contentView.removeChildView(tab.view);
  tab.view.webContents.close();
  if (active === tab) activate(tabs[Math.min(i, tabs.length - 1)]);
  else {
    layout();
    updateTabs();
  }
}

// Asks about unsaved changes; resolves to whether the tab may now be closed.
function confirmClose(tab) {
  if (!tab.dirty) return Promise.resolve(true);
  activate(tab);
  // Enter saves; Esc or the dialog's close box cancels (cancelId 2 is not a button).
  const choice = dialog.showMessageBoxSync(win, {
    type: 'question', title: 'Markie', buttons: ['Save', "Don't save"], defaultId: 0, cancelId: 2, noLink: true,
    message: `Save changes to ${tab.name} before closing?`
  });
  if (choice === 2) return Promise.resolve(false);
  if (choice === 1) return Promise.resolve(true);
  return new Promise((resolve) => {
    tab.saved = (ok) => {
      tab.saved = null;
      resolve(ok);
    };
    tab.view.webContents.send('menu', 'saveAndClose');
  });
}

// Closing the last tab closes the window.
async function closeTab(tab) {
  if (!tab || tab.closing || closingAll) return;
  tab.closing = true;
  try {
    if (!(await confirmClose(tab))) return;
  } finally {
    tab.closing = false;
  }
  if (tabs.length > 1) return destroyTab(tab);
  forceClose = true;
  win.close();
}

const samePath = (x, y) => path.resolve(x).toLowerCase() === path.resolve(y).toLowerCase();
const pristine = (tab) => tab && !tab.path && !tab.dirty && !tab.initial;

// A file that is already open is shown, not opened twice; otherwise it gets a tab of its own,
// which replaces an untouched "Untitled" tab if that is all there is.
function openInTab(filePath) {
  const existing = tabs.find((t) => (t.path && samePath(t.path, filePath)) || (t.initial && samePath(t.initial, filePath)));
  if (existing) return activate(existing);
  const spare = tabs.length === 1 && pristine(tabs[0]) ? tabs[0] : null;
  openTab(filePath);
  if (spare) destroyTab(spare);
}

function isDocument(a) {
  try { return /\.(md|markdown|txt|docx)$/i.test(a) && fs.statSync(a).isFile(); } catch (err) { return false; }
}

function documentArg(argv, dir) {
  const arg = argv.slice(1).map((x) => (x.startsWith('-') ? x : path.resolve(dir, x))).find((x) => !x.startsWith('-') && isDocument(x));
  return arg || null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 850,
    minWidth: 640,
    minHeight: 420,
    show: false,
    title: 'Markie',
    icon: ICON,
    webPreferences: { preload: path.join(__dirname, 'tabs-preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  // A tab's page does not load in a hidden window either, so until the first document is ready
  // the window is on screen but fully transparent.
  win.setOpacity(0);
  win.showInactive();
  win.loadFile(path.join(__dirname, '..', 'renderer', 'tabs.html'));
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('resize', layout);
  const first = openTab(macFile || documentArg(process.argv, process.cwd()));
  // If the page never reports that it is ready, the window is shown anyway.
  first.view.webContents.once('did-finish-load', () => setTimeout(showWindow, 5000));
  first.view.webContents.once('did-fail-load', showWindow);
  win.on('closed', () => {
    win = null;
    active = null;
    tabs.length = 0;
    if (splash) splash.close();
  });
  win.on('close', (e) => {
    if (forceClose || !tabs.some((t) => t.dirty)) return;
    e.preventDefault();
    if (closingAll) return;
    closingAll = true;
    (async () => {
      for (const tab of [...tabs]) {
        if (!(await confirmClose(tab))) return;
      }
      forceClose = true;
      win.close();
    })().finally(() => { closingAll = false; });
  });
}

// A .docx is converted to a new .md beside it, which is then opened.
async function readDoc(filePath, opts = {}) {
  if (path.extname(filePath).toLowerCase() === '.docx') {
    const mdPath = await require('../core/importer').importDocx(filePath, opts);
    return { path: mdPath, content: fs.readFileSync(mdPath, 'utf8'), importedFrom: filePath };
  }
  return { path: filePath, content: fs.readFileSync(filePath, 'utf8') };
}

// The chosen file loads into the asking tab if that is an untouched "Untitled", otherwise into a tab of its own.
ipcMain.handle('open', async (e, opts) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: OPEN_FILTERS });
  if (r.canceled) return null;
  const tab = tabOf(e);
  const existing = tabs.find((t) => t.path && samePath(t.path, r.filePaths[0]));
  if (existing) {
    activate(existing);
    return null;
  }
  if (pristine(tab)) return readDoc(r.filePaths[0], opts);
  openTab(r.filePaths[0]);
  return null;
});

ipcMain.handle('startupFile', (e, opts) => {
  const tab = tabOf(e);
  const initial = tab && tab.initial;
  if (tab) tab.initial = null;
  return initial ? readDoc(initial, opts) : null;
});

// Quitting closes the window, which asks about unsaved changes tab by tab.
ipcMain.on('quit', () => app.quit());
ipcMain.on('newTab', () => openTab(null));
ipcMain.on('switchTab', (e, delta) => switchTab(delta));
ipcMain.on('tabNew', () => openTab(null));
ipcMain.on('tabsReady', updateTabs);
ipcMain.on('tabActivate', (e, id) => {
  const tab = tabs.find((t) => t.id === id);
  if (tab) activate(tab);
});
ipcMain.on('tabClose', (e, id) => closeTab(tabs.find((t) => t.id === id)));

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
  const { exportDocument, stampedName } = require('../core/exporter');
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
  return { path: r.filePaths[0], annotations: await require('../core/annotations').readAnnotations(r.filePaths[0]) };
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

// The file a link points to: a file: address in any of its spellings (file:///C:/…, file:\\\C:\…,
// file://server/share/…), or a path, which is taken from the document's folder unless it is absolute.
function linkedFile(url, baseDir) {
  if (!/^file:/i.test(url) && /^[a-z][a-z0-9+.-]+:/i.test(url)) return null;
  const decode = (x) => { try { return decodeURIComponent(x); } catch (err) { return x; } };
  const target = (x) => {
    if (!/^file:/i.test(x)) return x;
    const rest = x.slice(5).replace(/\\/g, '/');
    const drive = /^\/*([a-z]:\/.*)$/i.exec(rest);
    return drive ? drive[1] : (/^\/\/[^/]/.test(rest) ? rest : rest.replace(/^\/+/, '/'));
  };
  // The editor hands over the address percent-encoded (a space as %20, a backslash as %5C).
  const candidates = [];
  for (const x of [decode(url), url]) candidates.push(target(x), target(x).replace(/[#?].*$/, ''));
  const paths = candidates.map((c) => path.resolve(baseDir || '', c));
  return paths.find((p) => fs.existsSync(p)) || paths[0];
}

const RUNS_CODE = /\.(exe|com|bat|cmd|msi|msp|ps1|vbs|vbe|js|jse|wsf|wsh|scr|lnk|hta|reg|jar|cpl|pif|url|py)$/i;

// A link clicked in the document: a web or email address opens in the default browser or mail
// program; a Markdown or text file opens in a tab; any other file or folder opens as Windows would
// open it, after a warning if that would run it as a program. Returns a message if nothing opened.
ipcMain.handle('openLink', async (e, url) => {
  if (/^(https?:|mailto:)/i.test(url)) {
    shell.openExternal(url);
    return null;
  }
  const tab = tabOf(e);
  const file = linkedFile(url, tab && tab.path ? path.dirname(tab.path) : null);
  if (!file) return `This kind of link does not open from Markie: ${url}`;
  if (!(tab && tab.path) && !/^file:/i.test(url) && !path.isAbsolute(url)) return 'Save the document first: this link is relative to its folder.';
  if (!fs.existsSync(file)) return `Not found: ${file}`;
  if (/\.(md|markdown|txt)$/i.test(file) && fs.statSync(file).isFile()) {
    openInTab(file);
    return null;
  }
  if (RUNS_CODE.test(file)) {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Run', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true,
      message: `This link runs a program or script:\n${file}`,
      detail: 'Run it only if you trust this document.'
    });
    if (choice !== 0) return null;
  }
  return (await shell.openPath(file)) || null;
});

ipcMain.on('ready', showWindow);

ipcMain.on('state', (e, state) => {
  const tab = tabOf(e);
  if (!tab) return;
  tab.dirty = state.dirty;
  tab.name = state.name;
  tab.path = state.path || null;
  updateTabs();
});

// Settings are kept in a file in the user data folder, written as soon as one changes,
// so that they survive however the app is closed.
const SETTINGS_FILE = path.join(userData, 'settings.json');

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch (err) {
    return null;
  }
}

// UK English unless US English is chosen. macOS picks the spelling language itself.
function applySpelling(settings) {
  if (MAC) return;
  const lang = settings && settings.spelling === 'en-US' ? 'en-US' : 'en-GB';
  try { session.defaultSession.setSpellCheckerLanguages([lang]); } catch (err) { /* keep the current language */ }
}

ipcMain.on('settingsLoad', (e) => {
  try {
    e.returnValue = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch (err) {
    e.returnValue = null;
  }
});

// A change made in one tab is passed to the others.
ipcMain.on('settingsSave', (e, settings) => {
  applySpelling(settings);
  for (const tab of tabs) {
    if (tab.view.webContents !== e.sender) tab.view.webContents.send('settings', settings);
  }
  try {
    fs.mkdirSync(userData, { recursive: true });
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) { /* the settings stay in force for this session */ }
});

// The window frame and menus follow the theme chosen in the settings.
ipcMain.on('theme', (e, theme) => {
  nativeTheme.themeSource = ['light', 'dark'].includes(theme) ? theme : 'system';
});

// Ctrl+W closes the tab, asking about unsaved changes.
ipcMain.on('closeWindow', (e) => closeTab(tabOf(e)));

// The page's answers to 'saveAndClose': saved (so the tab can go), or not saved after all.
ipcMain.on('closeNow', (e) => {
  const tab = tabOf(e);
  if (tab && tab.saved) tab.saved(true);
});

ipcMain.on('closeAborted', (e) => {
  const tab = tabOf(e);
  if (tab && tab.saved) tab.saved(false);
});

// macOS passes a double-clicked file in an event, not on the command line.
let macFile = null;
app.on('open-file', (e, file) => {
  e.preventDefault();
  if (!isDocument(file)) return;
  if (win) openInTab(file);
  else macFile = file;
});

app.on('second-instance', (e, argv, dir) => {
  if (!win) return;
  const file = documentArg(argv, dir);
  if (file) openInTab(file);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (active) active.view.webContents.focus();
});

app.whenReady().then(() => {
  if (!primary) return;
  applySpelling(readSettings());
  createSplash();
  buildMenu();
  createWindow();
});

app.on('window-all-closed', () => app.quit());
