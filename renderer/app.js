(function () {
  const host = window.markieHost;
  const { HEADING_SCHEMES, PARA_SCHEMES, FONTS, cssContent } = window.MarkieSchemes;
  const $ = (id) => document.getElementById(id);

  const DEFAULTS = {
    font: 'Template default', headingScheme: 'legal', paraNumbering: false,
    paraScheme: 'plain', previewNumbering: true, templatePath: '', author: '', initials: '',
    theme: 'system', textWidth: 40, highlight: 'yellow', commentWidth: 0, docMap: false, docMapView: 'headings', spelling: 'en-GB'
  };
  // The desktop app keeps its settings in a file (see electron/main.js); the web version,
  // and a desktop install from before the file existed, in the browser's local storage.
  let settings = { ...DEFAULTS };
  try {
    const stored = host.loadSettings && host.loadSettings();
    settings = { ...DEFAULTS, ...(stored || JSON.parse(localStorage.getItem('markie.settings') || '{}')) };
  } catch (e) { /* storage unavailable */ }

  const doc = { path: null, dirty: false, saved: '' };
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => settings.theme === 'dark' || (settings.theme !== 'light' && systemDark.matches);

  const editor = new toastui.Editor({
    el: $('editor'),
    height: '100%',
    initialEditType: 'wysiwyg',
    previewStyle: 'vertical',
    usageStatistics: false,
    frontMatter: true,
    theme: isDark() ? 'dark' : 'light',
    placeholder: 'Say hello to Markie…',
    initialValue: '',
    plugins: [MarkiePandoc.plugin],
    widgetRules: MarkiePandoc.widgetRules
  });
  const comments = MarkiePandoc.comments;
  let osUser = '';
  let panel = 'auto';

  const numberingStyle = document.createElement('style');
  document.head.appendChild(numberingStyle);

  function markdown() {
    // In the Markdown view the text is saved as typed; paragraphs are separated only for the WYSIWYG view.
    return MarkiePandoc.fromEditor(editor.getMarkdown(), { raw: !editor.isWysiwygMode() });
  }

  function baseName(p) {
    return p ? p.split(/[\\/]/).pop() : 'Untitled.md';
  }

  function updateState() {
    $('docName').textContent = doc.path || 'Untitled.md';
    $('docName').title = doc.path || '';
    $('dirty').textContent = doc.dirty ? '● unsaved' : '';
    host.setState({ dirty: doc.dirty, name: baseName(doc.path), path: doc.path });
  }

  function updateWords(md) {
    const text = (md === undefined ? markdown() : md).replace(/^---[\s\S]*?\n---\n/, '').replace(/\[[^\]\n]*\]\{\.comment-(?:start|end)[^}\n]*\}/g, '');
    const n = (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
    $('words').textContent = `${n} word${n === 1 ? '' : 's'}`;
  }

  function checkDirty(md) {
    doc.dirty = (md === undefined ? markdown() : md) !== doc.saved;
    updateState();
  }

  // Converting the whole document back to Markdown is slow in a long document, so an edit
  // marks the document unsaved at once and the exact check and word count follow a pause.
  let loading = false;
  let pending = null;
  function settle() {
    clearTimeout(pending);
    pending = null;
    const md = markdown();
    checkDirty(md);
    updateWords(md);
  }
  function touched() {
    if (loading) return;
    if (!doc.dirty) {
      doc.dirty = true;
      updateState();
    }
    clearTimeout(pending);
    pending = setTimeout(settle, 300);
  }

  function formatDate(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  function commentCard(id) {
    const card = document.createElement('div');
    card.className = 'cm-card';
    card.dataset.id = id;
    card.innerHTML = '<div class="cm-head"><span class="cm-meta"></span><button title="Delete comment">✕</button></div>'
      + '<div class="cm-quote"></div><textarea rows="2" placeholder="Comment"></textarea>';
    const text = card.querySelector('textarea');
    text.addEventListener('input', () => {
      comments.setText(id, text.value);
      touched();
    });
    card.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      comments.remove(id);
    });
    card.addEventListener('click', (e) => comments.select(id, e.target !== text, true));
    return card;
  }

  // The panel shows while the document has comments, unless it has been closed.
  function renderComments() {
    const list = editor.isWysiwygMode() ? comments.list() : [];
    const box = $('commentList');
    const keep = new Set();
    list.forEach((c, i) => {
      const card = [...box.children].find((el) => el.dataset.id === c.id) || commentCard(c.id);
      if (box.children[i] !== card) box.insertBefore(card, box.children[i] || null);
      card.querySelector('.cm-meta').textContent = (c.author || 'No author') + (c.date ? ` · ${formatDate(c.date)}` : '');
      card.querySelector('.cm-quote').textContent = c.anchored.length > 90 ? `${c.anchored.slice(0, 90)}…` : c.anchored;
      const text = card.querySelector('textarea');
      if (document.activeElement !== text && text.value !== c.text) text.value = c.text;
      card.classList.toggle('active', c.id === comments.active());
      keep.add(card);
    });
    [...box.children].forEach((el) => keep.has(el) || el.remove());
    $('commentHint').hidden = list.length > 0;
    $('comments').hidden = !editor.isWysiwygMode() || panel === 'hidden' || (panel === 'auto' && !list.length);
    const added = comments.takeAdded();
    if (added) showComment(added, true);
  }

  function showComment(id, focus) {
    if (panel === 'hidden') panel = 'auto';
    $('comments').hidden = false;
    const card = [...$('commentList').children].find((el) => el.dataset.id === id);
    if (!card) return;
    card.scrollIntoView({ block: 'nearest' });
    if (focus) card.querySelector('textarea').focus();
  }

  function setAuthor() {
    comments.author = settings.author || osUser;
  }

  let messageTimer;
  function flash(text, opts = {}) {
    const el = $('message');
    el.className = opts.error ? 'error' : '';
    el.textContent = text;
    if (opts.link) {
      const a = document.createElement('a');
      a.href = '#';
      a.textContent = 'Open';
      a.onclick = (e) => { e.preventDefault(); opts.link(); };
      el.append(' ', a);
    }
    clearTimeout(messageTimer);
    if (!opts.sticky) messageTimer = setTimeout(() => { el.textContent = ''; }, opts.error ? 12000 : 8000);
  }

  // Relative image paths in the document resolve against the document's folder.
  function setBase(filePath) {
    if (host.kind !== 'desktop') return;
    let base = document.querySelector('base');
    if (!filePath) {
      if (base) base.remove();
      return;
    }
    if (!base) base = document.head.appendChild(document.createElement('base'));
    const dir = filePath.replace(/\\/g, '/').replace(/[^/]*$/, '');
    base.href = 'file:///' + encodeURI(dir.replace(/^\/+/, '')).replace(/#/g, '%23').replace(/\?/g, '%3F');
  }

  // If the WYSIWYG view cannot take the content, show the file as-is in the Markdown view,
  // so the editor never holds an empty or partial copy that a save would write over the file.
  function setContent(content) {
    try {
      if (editor.isWysiwygMode()) {
        editor.setMarkdown(MarkiePandoc.toEditor(content), false);
        const md = markdown();
        if (!content.trim() || md.trim()) return { shown: true, md };
      } else {
        editor.setMarkdown(content, false);
        return { shown: true, md: markdown() };
      }
    } catch (e) { /* fall through */ }
    editor.changeMode('markdown', true);
    editor.setMarkdown(content, false);
    syncModeButton();
    return { shown: false, md: markdown() };
  }

  function load(file) {
    const content = file ? file.content : '';
    setBase(file ? file.path : null);
    let shown;
    let md;
    loading = true;
    try {
      ({ shown, md } = setContent(content));
    } finally {
      loading = false;
    }
    clearTimeout(pending);
    pending = null;
    doc.path = file ? file.path : null;
    panel = 'auto';
    if (!shown) flash('This file could not be shown in the WYSIWYG view, so it is open in the Markdown view.', { error: true });
    else if (file && file.importedFrom) flash(`Imported from ${baseName(file.importedFrom)} – the Word file is unchanged`);
    doc.saved = md;
    doc.dirty = false;
    updateState();
    updateWords(md);
    editor.moveCursorToStart();
    MarkieMap.render();
  }

  function cleanError(e) {
    return String((e && e.message) || e).replace(/^Error invoking remote method '\w+': (Error: )?/, '');
  }

  // A Word document numbered by paragraph comes in as top-level lists; with numbered
  // paragraphs on, those become plain paragraphs that the export numbers again.
  function importOptions() {
    return { unlistNumbered: settings.paraNumbering };
  }

  function confirmDiscard() {
    if (pending) settle();
    return !doc.dirty || confirm('Discard unsaved changes?');
  }

  // A failed save is reported, and leaves the document marked as unsaved.
  async function save(saveAs) {
    let content;
    let target;
    try {
      content = markdown();
      target = await host.save(doc.path, content, saveAs);
    } catch (e) {
      flash(`Not saved: ${cleanError(e)}`, { error: true, sticky: true });
      return false;
    }
    if (!target) return false;
    doc.path = target;
    doc.saved = content;
    doc.dirty = false;
    updateState();
    flash('Saved');
    return true;
  }

  async function exportAs(kind) {
    const label = kind === 'pdf' ? 'PDF' : 'Word';
    flash(`Exporting to ${label}…`, { sticky: true });
    document.body.classList.add('busy');
    try {
      const options = {
        font: settings.font, headingScheme: settings.headingScheme, paraNumbering: settings.paraNumbering,
        paraScheme: settings.paraScheme, templatePath: settings.templatePath || undefined,
        author: comments.author, initials: settings.initials
      };
      const out = await host.exportDoc(kind, markdown(), doc.path, options);
      if (!out) return flash('');
      flash(`Exported ${baseName(out)}`, host.openExternal ? { link: () => host.openExternal(out) } : {});
    } catch (e) {
      flash(`${label} export failed: ${cleanError(e)}`, { error: true, sticky: true });
    } finally {
      document.body.classList.remove('busy');
    }
  }

  function toggleMode() {
    editor.changeMode(editor.isWysiwygMode() ? 'markdown' : 'wysiwyg');
    syncModeButton();
  }

  function syncModeButton() {
    $('modeBtn').textContent = editor.isWysiwygMode() ? 'Markdown' : 'WYSIWYG';
  }

  function toggleSettings() {
    $('settings').hidden = !$('settings').hidden;
  }

  const actions = {
    // The desktop app opens another tab; the web version has one document, which is replaced.
    new: () => (host.newTab ? host.newTab() : confirmDiscard() && load(null)),
    open: async () => {
      if (!host.newTab && !confirmDiscard()) return;
      try {
        const file = await host.open(importOptions());
        if (file) load(file);
      } catch (e) {
        flash(cleanError(e), { error: true });
      }
    },
    save: () => save(false),
    saveAs: () => save(true),
    saveAndClose: async () => {
      if (await save(false)) host.closeNow();
      else if (host.closeAborted) host.closeAborted();
    },
    exportDocx: () => exportAs('docx'),
    exportPdf: () => exportAs('pdf'),
    toggleMode,
    settings: toggleSettings,
    close: () => {
      if (pending) settle();
      if (host.closeWindow) host.closeWindow();
    },
    quit: () => host.quit && host.quit(),
    undo: () => editor.exec('undo'),
    redo: () => editor.exec('redo'),
    cut: () => document.execCommand('cut'),
    copy: () => document.execCommand('copy'),
    selectAll: () => document.execCommand('selectAll'),
    find: () => MarkieFind.open(),
    nextTab: () => host.switchTab && host.switchTab(1),
    prevTab: () => host.switchTab && host.switchTab(-1),
    highlight: () => MarkieTools.apply('highlight'),
    underline: () => editor.exec('underline'),
    comment: () => MarkieTools.apply('comment'),
    toggleMap: () => MarkieMap.toggle(),
    toggleComments: () => {
      panel = $('comments').hidden ? 'shown' : 'hidden';
      renderComments();
    },
    importAnnotations: async () => {
      if (!host.importAnnotations) return;
      try {
        const r = await host.importAnnotations();
        if (!r) return;
        if (!editor.isWysiwygMode()) toggleMode();
        const done = comments.importAnnotations(r.annotations);
        const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
        flash(`${baseName(r.path)}: ${n(done.highlights, 'highlight')} and ${n(done.comments, 'comment')} imported`
          + (done.skipped ? `, ${n(done.skipped, 'comment')} already here` : '')
          + (done.unplaced.length ? `, ${done.unplaced.length} not placed (text not found)` : ''), { error: done.unplaced.length > 0 });
      } catch (e) {
        flash(cleanError(e), { error: true });
      }
    }
  };
  for (const colour of [...MarkieHighlights.NAMES, 'none']) {
    actions[`highlight-${colour}`] = () => MarkieTools.pick(colour);
  }

  // Editor preview of the chosen numbering, mirroring what the Word export produces.
  function renderNumbering() {
    const root = '.toastui-editor-contents';
    let css = '';
    // The counters are created once, on the document, and the headings and paragraphs only set
    // them back to 0 (counter-set). A counter-reset on a heading would start a new counter that
    // Chromium carries on from across later headings, so subsections would not restart.
    const hs = HEADING_SCHEMES[settings.headingScheme];
    const headings = settings.previewNumbering && hs.levels && hs.levels.length;
    const paras = settings.previewNumbering && settings.paraNumbering;
    if (headings || paras) css += `${root} { counter-reset: mh1 mh2 mh3 mh4 mh5 mh6 mp1 mp2 mp3 mp4; }\n`;
    if (headings) {
      hs.levels.forEach((lvl, i) => {
        const lower = hs.levels.slice(i + 1).map((_, j) => `mh${i + j + 2} 0`).join(' ') || 'none';
        css += `${root} > h${i + 1} { counter-increment: mh${i + 1}; counter-set: ${lower}; }\n`;
        css += `${root} > h${i + 1}::before { content: ${cssContent(lvl[1], hs.levels, 'mh')}; color: var(--num); }\n`;
      });
      css += `${root} > .mm-unnumbered { counter-increment: none; counter-set: none; }\n`;
      css += `${root} > .mm-unnumbered::before { content: none; }\n`;
    }
    if (paras) {
      const ps = PARA_SCHEMES[settings.paraScheme] || PARA_SCHEMES.plain;
      const content = (i) => cssContent(ps.levels[i][1], ps.levels, 'mp');
      const para = `${root} > p:not(:has(> br:only-child)):not(.mm-image):not(.mm-doc-title):not(.mm-doc-subtitle):not(.mm-fndef):not(.mm-div):not(.mm-styled)`;
      css += `${para} { counter-increment: mp1; counter-set: mp2 0; position: relative; padding-left: 3em; }\n`;
      css += `${para}::before { content: ${content(0)}; position: absolute; left: 0; color: var(--num); }\n`;
      let sel = `${root} > ol`;
      for (let i = 1; i < 4; i++) {
        css += `${sel} > li { counter-increment: mp${i + 1}; counter-reset: mp${i + 2}; }\n`;
        css += `${sel} > li::before { content: ${content(i)}; direction: ltr; text-align: left; width: 3em; margin-left: -3.2em; color: var(--num); }\n`;
        css += `${sel} { padding-left: ${i === 1 ? 6 : 3}em; }\n`;
        sel += ' > li > ol';
      }
    }
    if (settings.font !== 'Template default') {
      css += `${root}, ${root} p, ${root} li, ${root} h1, ${root} h2, ${root} h3, ${root} h4, ${root} h5, ${root} h6 { font-family: "${settings.font}", var(--doc-font); }\n`;
    }
    numberingStyle.textContent = css;
  }

  // Light, dark or the system's setting, for Markie's own colours and for the editor's.
  function applyTheme() {
    const dark = isDark();
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const ui = document.querySelector('.toastui-editor-defaultUI');
    if (ui && ui.classList.contains('toastui-editor-dark') !== dark) ui.classList.toggle('toastui-editor-dark', dark);
  }

  // The width of the text column, as a share of the window's editor area (40% by default),
  // so that it changes as the window is resized.
  function applyTextWidth() {
    const full = settings.textWidth >= 100;
    document.documentElement.style.setProperty('--text-width', `${Math.min(100, settings.textWidth)}%`);
    document.documentElement.style.setProperty('--text-max', full ? '100%' : '1400px');
    $('textWidthValue').textContent = full ? 'full width' : `${settings.textWidth}% of the window (560–1400px)`;
  }

  // The comments panel takes two thirds of the space beside the text column, until it is
  // dragged to a width of its own (commentWidth, in pixels; 0 means not yet dragged).
  function applyCommentWidth() {
    const w = window.innerWidth;
    let width = settings.commentWidth;
    if (!width) {
      const column = settings.textWidth >= 100 ? w : Math.min(w, Math.max(560, Math.min(1400, w * settings.textWidth / 100)));
      width = 0.67 * (w - column) / 2;
    }
    $('comments').style.width = `${Math.round(Math.max(220, Math.min(w * 0.6, width)))}px`;
  }

  function initCommentGrip() {
    const grip = $('commentGrip');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      grip.classList.add('dragging');
    });
    grip.addEventListener('pointermove', (e) => {
      if (!grip.classList.contains('dragging')) return;
      settings.commentWidth = Math.round(window.innerWidth - e.clientX);
      applyCommentWidth();
    });
    const done = () => {
      if (!grip.classList.contains('dragging')) return;
      grip.classList.remove('dragging');
      persist();
    };
    grip.addEventListener('pointerup', done);
    grip.addEventListener('pointercancel', done);
    window.addEventListener('resize', applyCommentWidth);
  }

  function fill(select, entries) {
    select.innerHTML = '';
    for (const [value, label] of entries) select.add(new Option(label, value));
  }

  function renderExample() {
    const hs = HEADING_SCHEMES[settings.headingScheme];
    const ps = PARA_SCHEMES[settings.paraScheme];
    const fmt = (levels, i) => levels[i][1].replace(/%(\d)/g, (m, n) => {
      const f = levels[n - 1][0];
      return { decimal: '1', lowerLetter: 'a', upperLetter: 'A', lowerRoman: 'i', upperRoman: 'I' }[f];
    });
    const lines = [];
    if (hs.levels && hs.levels.length) {
      for (let i = 0; i < 3; i++) lines.push(`<div style="padding-left:${i}em"><b>${fmt(hs.levels, i)}</b>&nbsp; Heading ${i + 1}</div>`);
    } else {
      lines.push(`<div><b>${hs.levels ? '' : '(template)'}</b> Heading 1</div>`);
    }
    if (settings.paraNumbering) {
      for (let i = 0; i < 3; i++) lines.push(`<div style="padding-left:${i * 1.5}em">${fmt(ps.levels, i)}&nbsp; Paragraph</div>`);
    }
    $('example').innerHTML = lines.join('');
    $('paraScheme').disabled = !settings.paraNumbering;
  }

  function renderTemplate() {
    $('templateName').textContent = settings.templatePath ? baseName(settings.templatePath) : 'Built-in (reference.docx)';
    $('templateName').title = settings.templatePath || '';
  }

  function persist() {
    try { localStorage.setItem('markie.settings', JSON.stringify(settings)); } catch (e) { /* ignore */ }
    if (host.saveSettings) host.saveSettings(settings);
    renderNumbering();
    renderExample();
    renderTemplate();
    MarkieMap.refresh();
  }

  // Shows the current settings in the drawer's controls and applies them.
  function showSettings(save = true) {
    for (const id of ['font', 'headingScheme', 'paraScheme', 'spelling', 'theme', 'textWidth', 'author', 'initials']) $(id).value = settings[id];
    for (const id of ['paraNumbering', 'previewNumbering']) $(id).checked = settings[id];
    if (host.setTheme) host.setTheme(settings.theme);
    MarkieTools.setColour(settings.highlight);
    setAuthor();
    applyTheme();
    applyTextWidth();
    applyCommentWidth();
    MarkieMap.set(settings.docMap, settings.docMapView);
    if (save) persist();
    else {
      renderNumbering();
      renderExample();
      renderTemplate();
    }
  }

  function initSettings() {
    fill($('font'), FONTS.map((f) => [f, f]));
    fill($('headingScheme'), Object.entries(HEADING_SCHEMES).map(([k, v]) => [k, v.label]));
    fill($('paraScheme'), Object.entries(PARA_SCHEMES).map(([k, v]) => [k, v.label]));
    $('revertDefaults').onclick = () => {
      if (!confirm('Revert all settings to their defaults?')) return;
      settings = { ...DEFAULTS };
      showSettings();
    };
    for (const id of ['font', 'headingScheme', 'paraScheme', 'spelling']) {
      $(id).value = settings[id];
      $(id).onchange = () => { settings[id] = $(id).value; persist(); };
    }
    $('theme').value = settings.theme;
    $('theme').onchange = () => {
      settings.theme = $('theme').value;
      if (host.setTheme) host.setTheme(settings.theme);
      applyTheme();
      persist();
    };
    $('textWidth').value = settings.textWidth;
    $('textWidth').oninput = () => {
      settings.textWidth = Number($('textWidth').value);
      applyTextWidth();
      applyCommentWidth();
      persist();
    };
    for (const id of ['author', 'initials']) {
      $(id).value = settings[id];
      $(id).onchange = () => { settings[id] = $(id).value.trim(); setAuthor(); persist(); };
    }
    for (const id of ['paraNumbering', 'previewNumbering']) {
      $(id).checked = settings[id];
      $(id).onchange = () => { settings[id] = $(id).checked; persist(); };
    }
    if (host.chooseTemplate) {
      $('chooseTemplate').onclick = async () => {
        const p = await host.chooseTemplate();
        if (p) { settings.templatePath = p; persist(); }
      };
      $('resetTemplate').onclick = () => { settings.templatePath = ''; persist(); };
    } else {
      $('templateRow').hidden = true;
    }
    persist();
  }

  // A click on a link in the WYSIWYG view opens it. A click that ends a selection does not,
  // so that the text of a link can still be selected; the Markdown view shows the address to edit.
  $('editor').addEventListener('click', (e) => {
    const a = e.button === 0 && e.target.closest && e.target.closest('.toastui-editor-ww-container a[href]');
    if (!a) return;
    e.preventDefault();
    const url = a.getAttribute('href');
    if (!window.getSelection().isCollapsed) return;
    host.openLink(url).then((problem) => problem && flash(problem, { error: true }), (err) => flash(cleanError(err), { error: true }));
  });

  document.querySelectorAll('[data-action]').forEach((b) => {
    b.addEventListener('click', () => actions[b.dataset.action]());
  });
  host.onMenu((action) => actions[action] && actions[action]());

  // Markie's shortcuts are taken here, ahead of the editor: the editor has its own use for some
  // of the same keys (Ctrl+S is its strikethrough), and a key the page has used never reaches
  // the application menu.
  const SHORTCUTS = {
    s: 'save', 'shift+s': 'saveAs', o: 'open', n: 'new', m: 'toggleMode', ',': 'settings', w: 'close', f: 'find',
    tab: 'nextTab', 'shift+tab': 'prevTab', q: 'quit',
    'shift+h': 'highlight', 'alt+m': 'comment', u: 'underline', 'shift+d': 'toggleMap', 'shift+w': 'exportDocx', 'shift+p': 'exportPdf'
  };
  // With Alt (Option on a Mac) held, the key pressed is taken from its position on the
  // keyboard: on a Mac, Option changes the character a key gives (Option+M is µ).
  const keyOf = (e) => (e.altKey && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : e.key).toLowerCase();

  // Windows opens a menu with Alt and its letter, and an item with the item's letter (Alt+I, M
  // inserts a comment). A Mac has no such keys, so there the same pairs are taken here, with Option.
  const MENU_KEYS = {
    f: { n: 'new', o: 'open', s: 'save', a: 'saveAs', i: 'importAnnotations', w: 'exportDocx', p: 'exportPdf', t: 'settings', c: 'close', x: 'quit' },
    e: { u: 'undo', r: 'redo', t: 'cut', c: 'copy', a: 'selectAll', f: 'find', h: 'highlight' },
    i: { m: 'comment', h: 'highlight' },
    v: { w: 'toggleMode', c: 'toggleComments', d: 'toggleMap', n: 'nextTab', p: 'prevTab' }
  };
  let menuKeys = null;
  document.addEventListener('keydown', (e) => {
    if (!/Mac/.test(navigator.platform) || ['Alt', 'Shift', 'Control', 'Meta'].includes(e.key)) return;
    const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
    const plain = !(e.ctrlKey || e.metaKey);
    if (menuKeys) {
      const action = plain && menuKeys[key];
      menuKeys = null;
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      actions[action]();
    } else if (plain && e.altKey && !e.shiftKey && MENU_KEYS[key]) {
      e.preventDefault();
      e.stopPropagation();
      menuKeys = MENU_KEYS[key];
      const chosen = menuKeys;
      setTimeout(() => { if (menuKeys === chosen) menuKeys = null; }, 4000);
    }
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const action = SHORTCUTS[(e.shiftKey ? 'shift+' : '') + (e.altKey ? 'alt+' : '') + keyOf(e)];
    if (!action || !actions[action]) return;
    e.preventDefault();
    e.stopPropagation();
    actions[action]();
  }, true);

  editor.on('change', touched);
  editor.on('changeMode', (mode) => {
    syncModeButton();
    // The Markdown view shows the file exactly as saved (YAML title, ==highlight==);
    // the WYSIWYG view gets the editor's own form of the same content.
    const md = editor.getMarkdown();
    const converted = mode === 'wysiwyg' ? MarkiePandoc.toEditor(md) : MarkiePandoc.fromEditor(md);
    if (converted !== md) {
      loading = true;
      try {
        editor.setMarkdown(converted, false);
      } finally {
        loading = false;
      }
    }
    renderComments();
    MarkieMap.render();
  });
  comments.onChange(renderComments);
  comments.onChange(MarkieMap.refresh);
  comments.onSelect((id) => showComment(id, false));
  setAuthor();
  if (host.userName) host.userName().then((name) => { osUser = name || ''; setAuthor(); });
  MarkieTools.attach(editor);
  MarkieFind.attach(editor);
  MarkieMap.attach(editor, {
    settings: () => settings,
    open: settings.docMap,
    view: settings.docMapView,
    onState: (open, view) => {
      settings.docMap = open;
      settings.docMapView = view;
      persist();
    }
  });
  // A setting changed in another tab applies here too (and is not saved again from here).
  if (host.onSettings) {
    host.onSettings((changed) => {
      settings = { ...DEFAULTS, ...changed };
      showSettings(false);
    });
  }
  MarkieTools.setColour(settings.highlight);
  document.addEventListener('markie-colour', (e) => {
    if (settings.highlight === e.detail) return;
    settings.highlight = e.detail;
    persist();
  });
  document.addEventListener('markie-mode', (e) => {
    if (e.detail === 'highlight') flash('Highlighting: each selection is highlighted. Esc to finish.', { sticky: true });
    else if (e.detail === 'comment') flash('Commenting: each selection gets a comment. Esc to finish.', { sticky: true });
    else flash('');
  });
  // Nothing fails silently: an unexpected error is shown in the status bar.
  window.addEventListener('error', (e) => flash(`Error: ${e.message}`, { error: true, sticky: true }));
  window.addEventListener('unhandledrejection', (e) => flash(`Error: ${cleanError(e.reason)}`, { error: true, sticky: true }));
  window.markieApp = { editor, actions };

  initSettings();
  if (host.setTheme) host.setTheme(settings.theme);
  applyTheme();
  applyTextWidth();
  applyCommentWidth();
  initCommentGrip();
  systemDark.addEventListener('change', applyTheme);
  // The editor rewrites its own class list when it redraws, which would drop the theme.
  new MutationObserver(applyTheme).observe(document.querySelector('.toastui-editor-defaultUI'), { attributes: true, attributeFilter: ['class'] });
  host.startupFile(importOptions()).then(load, (e) => {
    load(null);
    flash(cleanError(e), { error: true });
  }).finally(() => host.ready && host.ready());
})();
