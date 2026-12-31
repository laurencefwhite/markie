// The highlight and comment tools, and the floating palette shown over selected text.
//   click         highlight the selection in the current colour / comment on it
//   hold          (highlight only) the colour menu
//   double-click  stay in the tool: every new selection is highlighted / commented on,
//                 until Esc or another click on the tool
(function () {
  const { COLOURS, NAMES } = window.MarkieHighlights;
  const HOLD_MS = 450;
  const CALLOUT = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3.5 3h13a1.5 1.5 0 0 1 '
    + '1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H9.5L5.5 18v-4h-2A1.5 1.5 0 0 1 2 12.500v-8A1.500 1.500 0 0 1 3.500 3z" fill="none" '
    + 'stroke="currentColor" stroke-width="1.600" stroke-linejoin="round"/></svg>';
  const LABELS = {
    highlight: 'Highlight – click: current colour; hold: choose a colour; double-click: keep highlighting (Esc to finish)',
    comment: 'Comment (Ctrl+Alt+M) – double-click: keep commenting (Esc to finish)'
  };
  let editor = null;
  let colour = 'yellow';
  let mode = null;
  let menu = null;
  let palette = null;
  let pointerDown = false;
  // After a click inside a highlight: the highlight's range, which the palette then acts on.
  let target = null;
  let targetPoint = null;
  const buttons = [];

  const wysiwyg = () => editor && editor.isWysiwygMode();

  function inEditor(node) {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(el && el.closest('#editor .ProseMirror'));
  }

  function hasSelection() {
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed && inEditor(sel.anchorNode) && inEditor(sel.focusNode);
  }

  function refresh() {
    for (const b of buttons) {
      b.classList.toggle('mm-on', mode === b.dataset.tool);
      if (b.dataset.tool === 'highlight') b.style.setProperty('--tool-colour', COLOURS[colour].rgb);
    }
  }

  function setColour(name) {
    if (!COLOURS[name]) return;
    colour = name;
    refresh();
    document.dispatchEvent(new CustomEvent('markie-colour', { detail: name }));
  }

  // The palette's buttons act on the highlight that was clicked, where it was shown for one.
  function useTarget() {
    if (target && editor) editor.setSelection(target[0], target[1]);
    target = null;
  }

  function setMode(next) {
    mode = next;
    refresh();
    document.dispatchEvent(new CustomEvent('markie-mode', { detail: mode }));
  }

  // keep: add the highlight without taking it off text that already has it
  function apply(tool, keep) {
    if (!editor) return;
    useTarget();
    if (tool === 'highlight') editor.exec('highlight', { colour, apply: !!keep });
    else editor.exec('addComment');
  }

  function closeMenu() {
    if (menu) menu.remove();
    menu = null;
  }

  function openMenu(anchor) {
    closeMenu();
    menu = document.createElement('div');
    menu.className = 'mm-hl-menu';
    for (const name of [...NAMES, 'none']) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mm-hl-swatch';
      b.title = name === 'none' ? 'No highlight' : COLOURS[name].label;
      if (name === 'none') b.textContent = '✕';
      else b.style.background = COLOURS[name].rgb;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        if (name === 'none') {
          useTarget();
          editor.exec('highlight', { colour: 'none' });
        } else {
          setColour(name);
          apply('highlight', true);
        }
        closeMenu();
      });
      menu.appendChild(b);
    }
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(r.left, window.innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${r.bottom + 6}px`;
  }

  function button(tool) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `mm-tool mm-tool-${tool}`;
    b.dataset.tool = tool;
    b.setAttribute('aria-label', LABELS[tool]);
    if (tool === 'highlight') b.textContent = 'ab';
    else b.innerHTML = CALLOUT;
    let timer = null;
    let held = false;
    // The editor keeps the focus and the selection while the tool is used.
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('pointerdown', () => {
      held = false;
      if (tool !== 'highlight') return;
      timer = setTimeout(() => {
        held = true;
        openMenu(b);
      }, HOLD_MS);
    });
    for (const name of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(name, () => clearTimeout(timer));
    let single = null;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (held) {
        held = false;
        return;
      }
      closeMenu();
      clearTimeout(single);
      if (e.detail >= 2) setMode(tool);
      else if (mode) setMode(null);
      // A comment waits a moment, in case this is the first click of a double-click.
      else if (tool === 'comment') single = setTimeout(() => apply(tool, false), 280);
      else apply(tool, false);
    });
    buttons.push(b);
    refresh();
    return b;
  }

  function formatButton(command, label, title) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `mm-tool mm-format-${command}`;
    b.textContent = label;
    b.title = title;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      useTarget();
      editor.exec(command);
    });
    return b;
  }

  function hidePalette() {
    if (palette) palette.hidden = true;
  }

  // The palette sits just above the selected text, or below it when there is no room above.
  function placePalette() {
    if (!palette) return;
    // In a tool's mode the palette is shown only for a right-clicked highlight.
    if (pointerDown || menu || !(target || hasSelection()) || (mode && !target)) return hidePalette();
    const rect = target ? { left: targetPoint[0], width: 0, top: targetPoint[1] - 12, bottom: targetPoint[1] + 12, height: 24 }
      : window.getSelection().getRangeAt(0).getBoundingClientRect();
    if (!rect.width && !rect.height) return hidePalette();
    palette.hidden = false;
    const top = rect.top - palette.offsetHeight - 8;
    const floor = document.getElementById('editor').getBoundingClientRect().top + 44;
    palette.style.top = `${top < floor ? rect.bottom + 8 : top}px`;
    const left = rect.left + rect.width / 2 - palette.offsetWidth / 2;
    palette.style.left = `${Math.max(4, Math.min(left, window.innerWidth - palette.offsetWidth - 4))}px`;
  }

  // In a tool's mode, each selection made in the WYSIWYG view is highlighted or commented on.
  // Otherwise, a plain click inside a highlight brings up the palette for that highlight.
  function afterSelection(click) {
    if (click && !mode && wysiwyg() && !hasSelection() && inEditor(click.target)) {
      target = MarkiePandoc.highlightAt(click.clientX, click.clientY);
      targetPoint = [click.clientX, click.clientY];
    }
    if (mode && wysiwyg() && hasSelection()) {
      apply(mode, true);
      if (mode === 'highlight') {
        const [, to] = editor.getSelection();
        editor.setSelection(to, to);
      }
    }
    placePalette();
  }

  function attach(ed) {
    editor = ed;
    palette = document.createElement('div');
    palette.className = 'mm-palette';
    palette.hidden = true;
    palette.append(formatButton('bold', 'B', 'Bold (Ctrl+B)'), formatButton('italic', 'I', 'Italic (Ctrl+I)'),
      formatButton('underline', 'U', 'Underline (Ctrl+U)'), formatButton('strike', 'S', 'Strikethrough'), button('highlight'), button('comment'));
    for (const b of palette.querySelectorAll('[data-tool]')) b.title = LABELS[b.dataset.tool];
    document.body.appendChild(palette);

    document.addEventListener('pointerdown', (e) => {
      if (menu && !menu.contains(e.target)) closeMenu();
      if (!e.target.closest('.mm-palette, .mm-hl-menu')) {
        pointerDown = true;
        target = null;
        hidePalette();
      }
    }, true);
    document.addEventListener('pointerup', (e) => {
      const selecting = pointerDown;
      pointerDown = false;
      // A right click only brings up the palette (see contextmenu below); it never applies a tool.
      if (selecting && e.button === 2) setTimeout(placePalette, 0);
      else if (selecting) setTimeout(() => afterSelection(e.button === 0 ? e : null), 0);
    }, true);
    document.addEventListener('keyup', (e) => {
      if (e.key === 'Shift' || e.shiftKey) setTimeout(afterSelection, 0);
      else setTimeout(placePalette, 0);
    }, true);
    document.addEventListener('keydown', (e) => {
      if (target && !(e.target.closest && e.target.closest('.mm-palette'))) {
        target = null;
        hidePalette();
      }
      if (e.key !== 'Escape' || !(menu || mode)) return;
      e.preventDefault();
      closeMenu();
      setMode(null);
    }, true);
    // A right click on a highlight brings up the palette for it too, in a tool's mode as well.
    document.addEventListener('contextmenu', (e) => {
      if (!wysiwyg() || !inEditor(e.target)) return;
      const range = MarkiePandoc.highlightAt(e.clientX, e.clientY);
      if (!range) return;
      e.preventDefault();
      target = range;
      targetPoint = [e.clientX, e.clientY];
      placePalette();
    }, true);
    document.addEventListener('scroll', placePalette, true);
    window.addEventListener('resize', placePalette);
    document.addEventListener('selectionchange', () => { if (!target && !hasSelection()) hidePalette(); });
    refresh();
  }

  window.MarkieTools = {
    attach, button, setColour, labels: LABELS,
    apply: (tool) => apply(tool, false),
    pick: (name) => {
      if (name === 'none') return editor.exec('highlight', { colour: 'none' });
      setColour(name);
      return apply('highlight', true);
    },
    mode: () => mode
  };
})();
