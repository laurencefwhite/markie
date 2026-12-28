// Find (Ctrl+F): a small bar over the editor. Matches are marked with the CSS highlight API,
// so the document itself is not touched; closing the bar selects the current match.
window.MarkieFind = (function () {
  const HIDDEN = '.mm-hidden, .mm-attr, .mm-cm-icon, .mm-cm-end, [data-front-matter], [hidden]';
  const BLOCK = 'p, li, h1, h2, h3, h4, h5, h6, td, th, pre, blockquote, div';
  const LIMIT = 5000;
  let editor;
  let bar;
  let input;
  let count;
  let matches = [];
  let current = -1;
  let timer = null;

  function root() {
    const els = editor.getEditorElements();
    const el = editor.isWysiwygMode() ? els.wwEditor : els.mdEditor;
    return el && (el.matches('.ProseMirror') ? el : el.querySelector('.ProseMirror'));
  }

  function search() {
    matches = [];
    const query = input.value.toLowerCase();
    const el = root();
    if (!query || !el) return;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest(HIDDEN) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
    });
    let block = null;
    let nodes = [];
    let text = '';
    const point = (offset, end) => {
      let i = nodes.length - 1;
      while (i > 0 && (nodes[i].start > offset || (end && nodes[i].start === offset))) i--;
      return [nodes[i].node, offset - nodes[i].start];
    };
    const flush = () => {
      const lower = text.toLowerCase();
      for (let at = lower.indexOf(query); at >= 0 && matches.length < LIMIT; at = lower.indexOf(query, at + query.length)) {
        const range = document.createRange();
        range.setStart(...point(at, false));
        range.setEnd(...point(at + query.length, true));
        matches.push(range);
      }
      nodes = [];
      text = '';
    };
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const b = node.parentElement.closest(BLOCK);
      if (b !== block) {
        flush();
        block = b;
      }
      nodes.push({ node, start: text.length });
      text += node.data;
    }
    flush();
  }

  function scroller(el) {
    for (let p = el; p; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    }
    return null;
  }

  function paint(reveal) {
    CSS.highlights.delete('mm-find');
    CSS.highlights.delete('mm-find-current');
    const range = matches[current];
    if (matches.length) CSS.highlights.set('mm-find', new Highlight(...matches));
    if (range) CSS.highlights.set('mm-find-current', new Highlight(range));
    count.textContent = !input.value ? '' : !matches.length ? 'No results'
      : `${current + 1} of ${matches.length}${matches.length >= LIMIT ? '+' : ''}`;
    bar.classList.toggle('none', !!input.value && !matches.length);
    if (!range || !reveal) return;
    const box = scroller(range.startContainer.parentElement);
    if (!box) return;
    const r = range.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top < b.top + 40 || r.bottom > b.bottom - 40) box.scrollTop += r.top - (b.top + b.height / 2);
  }

  // A new search starts from the first match at or below the top of the view.
  function fresh() {
    search();
    const el = root();
    const top = el ? (scroller(el) || el).getBoundingClientRect().top : 0;
    current = matches.findIndex((m) => m.getBoundingClientRect().bottom >= top);
    if (current < 0 && matches.length) current = 0;
    paint(true);
  }

  // The document changed under the bar: the matches are found again, keeping the place.
  function refresh() {
    if (bar.hidden) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const at = current;
      search();
      current = matches.length ? Math.min(Math.max(at, 0), matches.length - 1) : -1;
      paint(false);
    }, 200);
  }

  function step(delta) {
    if (!matches.length) return;
    current = (current + delta + matches.length) % matches.length;
    paint(true);
  }

  function close() {
    if (bar.hidden) return;
    const range = matches[current];
    bar.hidden = true;
    clearTimeout(timer);
    CSS.highlights.delete('mm-find');
    CSS.highlights.delete('mm-find-current');
    matches = [];
    editor.focus();
    if (range && range.startContainer.isConnected) {
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }

  function open() {
    const chosen = String(window.getSelection());
    bar.hidden = false;
    if (chosen && chosen.length <= 200 && !/\n/.test(chosen)) input.value = chosen;
    input.focus();
    input.select();
    fresh();
  }

  function attach(ed) {
    editor = ed;
    bar = document.createElement('div');
    bar.className = 'mm-find';
    bar.hidden = true;
    bar.innerHTML = '<input type="text" placeholder="Find" spellcheck="false"><span class="mm-find-count"></span>'
      + '<button data-step="-1" title="Previous (Shift+Enter)">↑</button><button data-step="1" title="Next (Enter)">↓</button>'
      + '<button data-close title="Close (Esc)">✕</button>';
    input = bar.querySelector('input');
    count = bar.querySelector('.mm-find-count');
    document.getElementById('editor').appendChild(bar);
    input.addEventListener('input', fresh);
    bar.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    bar.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.step) step(Number(b.dataset.step));
      else close();
    });
    editor.on('change', refresh);
    editor.on('changeMode', () => { if (!bar.hidden) setTimeout(fresh, 0); });
  }

  return { attach, open, close };
})();
