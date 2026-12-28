// The tab strip of the desktop window; the documents themselves are separate views (see electron/main.js).
(function () {
  const host = window.markieTabs;
  const box = document.getElementById('tabs');

  host.onTabs((tabs) => {
    box.textContent = '';
    for (const t of tabs) {
      const tab = document.createElement('div');
      tab.className = t.active ? 'tab active' : 'tab';
      tab.title = t.path || t.name;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = t.name;
      const close = document.createElement('button');
      close.textContent = '✕';
      close.title = 'Close tab (Ctrl+W)';
      if (t.dirty) {
        const dot = document.createElement('span');
        dot.className = 'dot';
        dot.textContent = '●';
        tab.append(dot);
      }
      tab.append(name, close);
      tab.addEventListener('mousedown', (e) => {
        if (e.target === close) return;
        if (e.button === 1) host.close(t.id);
        else if (e.button === 0) host.activate(t.id);
      });
      close.addEventListener('click', () => host.close(t.id));
      box.appendChild(tab);
    }
  });
  document.getElementById('new').addEventListener('click', () => host.create());
  host.ready();
})();
