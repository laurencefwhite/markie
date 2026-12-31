// Browser fallback for window.markieHost when the page is served by server/server.js instead of Electron.
(function () {
  if (window.markieHost) return;

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  let dirty = false;
  window.addEventListener('beforeunload', (e) => {
    if (dirty) e.preventDefault();
  });

  window.markieHost = {
    kind: 'web',
    open: () => new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.md,.markdown,.txt,text/markdown,text/plain';
      input.onchange = async () => {
        const file = input.files[0];
        resolve(file ? { path: file.name, content: await file.text() } : null);
      };
      input.click();
    }),
    startupFile: async () => null,
    save: async (filePath, content, saveAs) => {
      let name = filePath || 'Untitled.md';
      if (saveAs || !filePath) {
        name = prompt('Save as', name);
        if (!name) return null;
      }
      download(new Blob([content], { type: 'text/markdown' }), name);
      return name;
    },
    exportDoc: async (kind, markdown, docPath, options) => {
      const res = await fetch('api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, markdown, docPath, options })
      });
      if (!res.ok) throw new Error(await res.text());
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || `export.${kind}`;
      download(await res.blob(), name);
      return name;
    },
    chooseTemplate: null,
    openExternal: null,
    openLink: async (url) => {
      if (!/^(https?:|mailto:)/i.test(url)) return 'Only web and email links open from the web version.';
      window.open(url, '_blank', 'noopener');
      return null;
    },
    setState: (state) => {
      dirty = state.dirty;
      document.title = `${state.dirty ? '• ' : ''}${state.name} – Markie`;
    },
    closeNow: () => {},
    onMenu: () => {}
  };
})();
