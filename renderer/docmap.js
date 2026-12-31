// The document map: a panel on the left listing either the document's headings or its
// highlighted and commented phrases, in document order. A click on an entry goes to it.
(function () {
  const { HEADING_SCHEMES } = window.MarkieSchemes;
  const QUOTE_MAX = 90;
  let editor = null;
  let getSettings = () => ({});
  let onState = () => {};
  let open = false;
  let view = 'headings';
  let timer = null;
  const $ = (id) => document.getElementById(id);

  const roman = (n) => {
    let s = '';
    for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) {
      while (n >= v) { s += r; n -= v; }
    }
    return s;
  };
  const letter = (n) => {
    let s = '';
    while (n > 0) { n -= 1; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); }
    return s;
  };
  const FORMAT = {
    decimal: String, lowerLetter: letter, upperLetter: (n) => letter(n).toUpperCase(),
    lowerRoman: roman, upperRoman: (n) => roman(n).toUpperCase()
  };

  // The heading numbers the editor shows (see renderNumbering in app.js), or none.
  function numberer() {
    const s = getSettings();
    const scheme = HEADING_SCHEMES[s.headingScheme];
    const levels = s.previewNumbering && scheme && scheme.levels;
    if (!levels || !levels.length) return () => '';
    const counters = [0, 0, 0, 0, 0, 0];
    return (h) => {
      if (h.unnumbered || h.level > levels.length) return '';
      counters[h.level - 1] += 1;
      for (let i = h.level; i < counters.length; i++) counters[i] = 0;
      return levels[h.level - 1][1].replace(/%(\d)/g, (m, n) => FORMAT[levels[n - 1][0]](counters[n - 1]));
    };
  }

  const clip = (text) => (text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX)}…` : text);

  function item(className, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `dm-item ${className}`;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', onClick);
    return b;
  }

  function headingItems() {
    const number = numberer();
    return MarkiePandoc.outline().filter((h) => h.text).map((h) => {
      const b = item(`dm-h dm-h${h.level}`, () => MarkiePandoc.reveal(h.pos, 'start'));
      const n = number(h);
      if (n) {
        const num = document.createElement('span');
        num.className = 'dm-num';
        num.textContent = n;
        b.appendChild(num);
      }
      b.append(h.text);
      b.title = h.text;
      return b;
    });
  }

  function noteItems() {
    return MarkiePandoc.annotations().map((a) => {
      if (a.kind === 'highlight') {
        const b = item(`dm-hl dm-hl-${a.colour}`, () => MarkiePandoc.reveal(a.from));
        const text = document.createElement('span');
        text.className = 'dm-hl-text';
        text.textContent = clip(a.text.trim());
        b.appendChild(text);
        b.title = a.text;
        return b;
      }
      const b = item('dm-cm', () => MarkiePandoc.comments.select(a.id, true, true));
      const head = document.createElement('span');
      head.className = 'dm-cm-text';
      head.textContent = a.text.trim() ? clip(a.text.trim()) : '(comment at a point)';
      const note = document.createElement('span');
      note.className = 'dm-cm-note';
      note.textContent = clip(`${a.author ? `${a.author}: ` : ''}${a.comment || '(no text)'}`);
      b.append(head, note);
      b.title = a.comment;
      return b;
    });
  }

  function render() {
    clearTimeout(timer);
    timer = null;
    $('docmap').hidden = !open;
    if (!open) return;
    for (const t of document.querySelectorAll('#docmap [data-view]')) t.classList.toggle('active', t.dataset.view === view);
    const list = $('docmapList');
    const hint = $('docmapHint');
    list.replaceChildren();
    if (!editor.isWysiwygMode()) {
      hint.textContent = 'The map is shown in the WYSIWYG view.';
      hint.hidden = false;
      return;
    }
    const items = view === 'headings' ? headingItems() : noteItems();
    list.append(...items);
    hint.textContent = view === 'headings' ? 'No headings yet.' : 'No highlights or comments yet.';
    hint.hidden = items.length > 0;
  }

  // Edits arrive in bursts, so the list is rebuilt after a pause.
  function refresh() {
    if (!open) return;
    clearTimeout(timer);
    timer = setTimeout(render, 250);
  }

  function set(nextOpen, nextView) {
    open = !!nextOpen;
    if (nextView === 'headings' || nextView === 'notes') view = nextView;
    render();
  }

  function attach(ed, opts) {
    editor = ed;
    getSettings = opts.settings;
    onState = opts.onState;
    for (const t of document.querySelectorAll('#docmap [data-view]')) {
      t.addEventListener('click', () => {
        set(open, t.dataset.view);
        onState(open, view);
      });
    }
    set(opts.open, opts.view);
  }

  function toggle() {
    set(!open, view);
    onState(open, view);
  }

  window.MarkieMap = { attach, set, toggle, refresh, render };
})();
