// Light support for pandoc Markdown in the Toast UI editor: highlight (==text==, and
// [==text==]{.green} for the other colours) as a real mark, Word-style comments (pandoc's
// comment-start / comment-end spans) as anchors with a side store, visual styling of footnotes,
// super/subscript, attributes and fenced divs, and undoing the serialiser's escapes so that
// this syntax survives a save.
(function () {
  const { COLOURS, NAMES } = window.MarkieHighlights;
  const OTHER_COLOURS = NAMES.filter((c) => c !== 'yellow').join('|');

  // Comments. In the file: [text]{.comment-start id="1" author="A" date="D"}span[]{.comment-end id="1"}.
  // In the editor: a pair of anchor tokens (shown as widgets), with the text, author and date held here.
  const TOKEN = /⟦\/?c[^⟧\s]+⟧/;
  const TOKENS = /⟦(\/?)c([^⟧\s]+)⟧/g;
  const TOKEN_SRC = '⟦\\/?c[^⟧\\s]+⟧';
  const WIDGET = 'widget0';
  const WIDGET_WRAP = /\$\$widget\d+\s(⟦\/?c[^⟧\s]+⟧)\$\$/g;
  const COMMENT_START = /\\?\[((?:\\.|[^[\]\\]|\[(?:\\.|[^[\]\\])*\])*?)\\?\]\{\.comment-start\s+([^}]*)\}/g;
  const COMMENT_END = /\\?\[\\?\]\{\.comment-end\s+id="([^"]*)"\s*\}/g;
  let store = new Map();
  let ranges = [];
  let activeId = null;
  let lastAdded = null;
  let lastColour = 'yellow';
  let wwView = null;
  let pm = null;
  const listeners = { change: [], select: [] };
  const emit = (name, arg) => listeners[name].forEach((fn) => fn(arg));

  const unescapeComment = (raw) => raw.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  const escapeComment = (text) => text.replace(/\s*\n\s*/g, ' ').replace(/`/g, "'").replace(/[\\*_[\]<>^~$]/g, '\\$&');
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  function nextId() {
    let max = 0;
    for (const id of store.keys()) if (/^\d+$/.test(id)) max = Math.max(max, Number(id));
    return String(max + 1);
  }

  function commentsToEditor(s) {
    return s.replace(COMMENT_START, (m, raw, attrs) => {
      const a = {};
      attrs.replace(/([\w-]+)="([^"]*)"/g, (x, k, v) => { a[k] = v; });
      if (!a.id || store.has(a.id)) return m;
      store.set(a.id, { raw, author: a.author || '', date: a.date || '' });
      return `⟦c${a.id}⟧`;
    }).replace(COMMENT_END, (m, id) => (store.has(id) ? `⟦/c${id}⟧` : m));
  }

  // A start anchor whose end anchor has gone becomes a comment on an empty span;
  // an end anchor without its start, or a second copy of an anchor, is dropped.
  function commentsToFile(md) {
    const tokens = [...md.matchAll(TOKENS)];
    const open = new Set();
    const done = new Set();
    let i = -1;
    return md.replace(TOKENS, (m, slash, id) => {
      i += 1;
      const c = store.get(id);
      if (slash) {
        if (!open.has(id)) return '';
        open.delete(id);
        return `[]{.comment-end id="${id}"}`;
      }
      if (!c || done.has(id)) return '';
      done.add(id);
      const attrs = `id="${id}" author="${c.author.replace(/"/g, "'")}"` + (c.date ? ` date="${c.date}"` : '');
      const start = `[${c.raw}]{.comment-start ${attrs}}`;
      if (tokens.slice(i + 1).some((t) => t[1] && t[2] === id)) {
        open.add(id);
        return start;
      }
      return `${start}[]{.comment-end id="${id}"}`;
    });
  }

  function mapOutsideCode(md, fn) {
    let fence = false;
    return md.split('\n').map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fence = !fence;
        return line;
      }
      if (fence) return line;
      return line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : fn(part))).join('');
    }).join('\n');
  }

  const DELIMS = '(?:\\*+|~~|\\[(?!\\^)|\\]\\([^)]*\\))';
  const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
  // Title and subtitle are edited in place as paragraphs wrapped in these tags.
  // (The editor's sanitiser only lets standard tags through, hence a marked span.)
  const DOC_FIELDS = { title: 'title', subtitle: 'subtitle' };
  const openTag = (field) => `<span data-doc="${field}">`;
  let originalLines = {};

  function yamlScalar(raw) {
    if (/^'.*'$/.test(raw)) return raw.slice(1, -1).replace(/''/g, "'");
    if (/^".*"$/.test(raw)) {
      try { return JSON.parse(raw); } catch (e) { return raw.slice(1, -1); }
    }
    return raw;
  }

  function yamlValue(v) {
    return (!v || /^[\s\-?:,[\]{}#&*!|>'"%@`]|: | #|\s$/.test(v)) ? JSON.stringify(v) : v;
  }

  // Moves simple one-line title/subtitle values out of the YAML into the document body.
  function liftTitle(md) {
    const m = FRONT_MATTER.exec(md);
    if (!m) return md;
    const lines = m[1].split(/\r?\n/);
    const lifted = {};
    originalLines = {};
    const rest = lines.filter((line, i) => {
      const f = /^(title|subtitle):[ \t]*(.*?)[ \t]*$/.exec(line);
      const next = lines[i + 1] || '';
      if (!f || !f[2] || /^[|>]/.test(f[2]) || /^\s/.test(next)) return true;
      lifted[f[1]] = yamlScalar(f[2]);
      originalLines[f[1]] = { value: lifted[f[1]], line };
      return false;
    });
    if (!Object.keys(lifted).length) return md;
    let out = rest.some((l) => l.trim()) ? `---\n${rest.join('\n')}\n---\n\n` : '';
    // Consecutive lines become adjacent paragraphs in the editor; a blank line would add an empty one.
    const fields = Object.keys(DOC_FIELDS).filter((key) => lifted[key]);
    out += fields.map((key) => `${openTag(key)}${lifted[key]}</span>`).join('\n') + '\n\n';
    return out + md.slice(m[0].length).replace(/^\n+/, '');
  }

  // Puts title/subtitle paragraphs back into the YAML front matter.
  function lowerTitle(md) {
    const found = {};
    let lines = md.split('\n');
    for (const key of Object.keys(DOC_FIELDS)) {
      const i = lines.findIndex((l) => l.includes(openTag(key)));
      if (i < 0) continue;
      const value = lines[i].split(openTag(key)).join('').replace(/<\/span>/g, '').trim();
      if (value) found[key] = value;
      lines.splice(i, 1);
      // Drop the blank line that followed it, unless it now separates two blocks.
      if (lines[i] === '' && (i === 0 || lines[i - 1] === '' || /^---\s*$/.test(lines[i - 1]))) lines.splice(i, 1);
    }
    if (!Object.keys(found).length) return md;
    const entries = Object.entries(found).map(([key, value]) => (originalLines[key] && originalLines[key].value === value
      ? originalLines[key].line : `${key}: ${yamlValue(value)}`));
    md = lines.join('\n');
    const m = FRONT_MATTER.exec(md);
    if (m) return `---\n${entries.join('\n')}\n${m[1]}\n---\n` + md.slice(m[0].length);
    return `---\n${entries.join('\n')}\n---\n\n` + md.replace(/^\n+/, '');
  }

  // File syntax -> editor syntax. Also repairs highlights saved in pieces around other
  // formatting by earlier versions (==The ==*==first==*== words==).
  function toEditor(md) {
    store = new Map();
    return mapOutsideCode(liftTitle(md), (s) => commentsToEditor(repairNoteMarks(s))
      .replace(new RegExp(`\\\\?\\[==(?=\\S)([^=\\n]*?\\S)==\\\\?\\]\\{\\.(${OTHER_COLOURS})\\}`, 'g'), '<mark data-hl="$2">$1</mark>')
      // [text]{.pink} and [text]{.mark .pink}: a colour class on its own is that highlight too.
      .replace(new RegExp(`\\[((?:[^[\\]\\n]|\\[[^[\\]\\n]*\\])+?)\\]\\{(?:\\.mark\\s+)?\\.(${NAMES.join('|')})\\}`, 'g'),
        (m, inner, c) => (c === 'yellow' ? `<mark>${inner}</mark>` : `<mark data-hl="${c}">${inner}</mark>`))
      .replace(new RegExp(`==(${DELIMS}+)==`, 'g'), '$1')
      .replace(/==(?=\S)([^=\n]*?\S)==/g, '<mark>$1</mark>')
      // Underline, [text]{.underline}, is an underline mark in the editor.
      .replace(/\\?\[((?:[^[\]\n]|\[[^[\]\n]*\])+?)\\?\]\{\.underline\}/g, '<u>$1</u>'))
      .split('\n').map(padCells).join('\n');
  }

  // Earlier versions took the [ of a footnote marker inside a highlight for the start of a link
  // and split the highlight around it, which broke the marker: ==text==[==^b11]== and, for the
  // other colours, [==text==]{.pink}[[==^r1]==]{.pink}. These are put back as one highlight
  // containing the marker: ==text[^b11]== and [==text[^r1]==]{.pink}.
  function repairNoteMarks(s) {
    return s.replace(/==\]\{\.(\w+)\}\[\[==\^([^\]\s=]+)\]==\]\{\.\1\}/g, '[^$2]==]{.$1}')
      .replace(/==\[==\^([^\]\s=]+)\]/g, '[^$1]');
  }

  // The editor cannot load a table cell that starts or ends with a comment anchor, so the
  // anchor gets a zero-width space beside it, which is taken out again on the way to the file.
  const ZWSP = '\u200b';
  function padCells(line) {
    if (!/^\s*\|/.test(line)) return line;
    return line.replace(new RegExp(`(\\|\\s*)(?=${TOKEN_SRC})`, 'g'), `$1${ZWSP}`)
      .replace(new RegExp(`(${TOKEN_SRC})(?=\\s*\\|)`, 'g'), `$1${ZWSP}`);
  }

  function unpadCells(md) {
    return md.replace(/\u200b(?=⟦)|(?<=⟧)\u200b/g, '').split('\n')
      .map((line) => (/^\s*\|/.test(line) ? line.replace(/(\|\s*)\u200b|\u200b(?=\s*\|)/g, '$1') : line)).join('\n');
  }

  const DELIM = /\*+|~~|\[(?!\^)|\]\([^)]*\)/g;

  // What a piece of Markdown would need around it for its bold, italic, strikethrough and
  // link delimiters to pair up: the openers missing before it (nearest first) and the closers
  // missing after it (nearest first). A run of asterisks closes if it follows text and opens
  // if it precedes text; one inside a word closes when its opener is waiting.
  function imbalance(c) {
    const open = [];
    const before = [];
    let m;
    DELIM.lastIndex = 0;
    while ((m = DELIM.exec(c))) {
      const d = m[0];
      if (c[m.index - 1] === '\\') continue;
      if (d === '[') open.push(d);
      else if (d[0] === ']') {
        if (open.lastIndexOf('[') >= 0) open.splice(open.lastIndexOf('['), 1);
        else before.push('[');
      } else {
        const left = c[m.index - 1];
        const right = c[m.index + d.length];
        const canClose = left !== undefined && !/\s/.test(left);
        const canOpen = right !== undefined && !/\s/.test(right);
        const waiting = open.lastIndexOf(d);
        if (canClose && waiting >= 0) open.splice(waiting, 1);
        else if (canOpen) open.push(d);
        else if (canClose) before.push(d);
      }
    }
    return { before, after: open.reverse() };
  }

  // The editor splits a highlight around bold, italic, strikethrough and links
  // (<mark>The </mark>*<mark>first</mark>*<mark> words</mark>). Join the pieces into one
  // highlight, then move it outward over the delimiters that pair with ones inside it, so that
  // the highlight wraps whole pieces of formatting. Where that cannot be done, the highlight
  // is left in pieces between the delimiters, each of which is still a valid highlight.
  function joinMarks(s, tag) {
    s = s.replace(new RegExp(`</${tag}>((?:${DELIMS}| |${TOKEN_SRC})*)<${tag}>`, 'g'), '$1');
    return s.replace(new RegExp(`(${DELIMS}*)<${tag}>(.*?)</${tag}>(${DELIMS}*)`, 'g'), (m, pre, content, post) => {
      const before = pre.match(DELIM) || [];
      const after = post.match(DELIM) || [];
      const need = imbalance(content);
      const closes = (d, opener) => (opener === '[' ? d.startsWith('](') : d === opener);
      while (need.before.length && before.length && before[before.length - 1] === need.before[0]) {
        content = before.pop() + content;
        need.before.shift();
      }
      while (need.after.length && after.length && closes(after[0], need.after[0])) {
        content += after.shift();
        need.after.shift();
      }
      if (need.before.length || need.after.length) {
        content = content.replace(new RegExp(`(?:${DELIMS}| )*${DELIMS}(?:${DELIMS}| )*`, 'g'), `</${tag}>$&<${tag}>`);
        return `${before.join('')}<${tag}>${content}</${tag}>${after.join('')}`.split(`<${tag}></${tag}>`).join('');
      }
      return `${before.join('')}<${tag}>${content}</${tag}>${after.join('')}`;
    });
  }

  // <mark data-hl="green">x</mark> -> [==x==]{.green}; a plain <mark> is yellow, ==x==.
  function marksToFile(s) {
    let current = 'yellow';
    s = s.replace(/<mark(\s[^>]*)?>|<\/mark>/g, (m, attrs) => {
      if (m[1] === '/') return `</mk-${current}>`;
      const c = /data-hl="(\w+)"/.exec(attrs || '');
      current = c && COLOURS[c[1]] ? c[1] : 'yellow';
      return `<mk-${current}>`;
    });
    for (const c of NAMES) {
      if (!s.includes(`<mk-${c}>`)) continue;
      s = joinMarks(s, `mk-${c}`);
      s = s.split(`<mk-${c}>`).join(c === 'yellow' ? '==' : '[==').split(`</mk-${c}>`).join(c === 'yellow' ? '==' : `==]{.${c}}`);
    }
    // <u>x</u> -> [x]{.underline}, joined around other formatting in the same way.
    if (s.includes('<u>')) s = joinMarks(s, 'u').split('<u>').join('[').split('</u>').join(']{.underline}');
    return s;
  }

  // Editor output -> file syntax
  function fromEditor(md, opts) {
    let fence = false;
    const lines = unpadCells(md.replace(WIDGET_WRAP, '$1')).split('\n').map((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      if (fence) return line;
      // The editor escapes footnote markers it does not recognise: \[^n\-camapp\] -> [^n-camapp].
      line = line
        .replace(/\\\[\^((?:\\.|[^\]\\\s])+?)\\\]/g, (m, label) => `[^${label.replace(/\\(.)/g, '$1')}]`)
        .replace(/\\([.,;:!?])(?=\[\^)/g, '$1')
        .replace(/\\~/g, '~')
        .replace(/^(\s*)\* /, '$1- ');
      if (/^\[\^[^\]]+\]:/.test(line)) line = line.replace(/\\([.,;:!?()-])/g, '$1');
      return line;
    });
    const out = commentsToFile(lowerTitle(mapOutsideCode(lines.join('\n'), marksToFile)));
    return (opts && opts.raw ? out : separateParagraphs(out)).replace(/\n*$/, '\n');
  }

  // The editor shows each line as a paragraph of its own, and Enter puts the new paragraph on
  // the next line; pandoc reads lines with no blank line between them as one paragraph. So two
  // lines of running text that follow each other get a blank line between them (in a block
  // quote, a '>' line). Lists, tables, headings, footnote definitions, code, HTML and the YAML
  // front matter are left as they are.
  const NOT_TEXT = /^(?:\s|#{1,6}(?:\s|$)|[-*+](?:\s|$)|\d+[.)](?:\s|$)|\||:::|```|~~~|<|\$\$|\{|[:~](?:\s|$)|[-=*_]{3,}\s*$|=+\s*$|\[\^[^\]\s]+\]:)/;
  const HARD_BREAK = /(?:\\|\s{2}|<br\s*\/?>)$/;

  function splitQuote(line) {
    const prefix = /^(?:>\s?)*/.exec(line)[0];
    return [prefix.replace(/\s+$/, ''), line.slice(prefix.length)];
  }

  function separateParagraphs(md) {
    const lines = md.split('\n');
    const skip = lines.map(() => false);
    const fm = FRONT_MATTER.exec(md);
    let i = fm ? fm[0].replace(/\n$/, '').split('\n').length : 0;
    for (let k = 0; k < i; k++) skip[k] = true;
    let fence = null;
    for (; i < lines.length; i++) {
      const m = /^\s*(`{3,}|~{3,})/.exec(lines[i]);
      if (fence || m) skip[i] = true;
      if (fence) { if (m && m[1][0] === fence) fence = null; } else if (m) fence = m[1][0];
    }
    const isText = (rest) => rest.trim() !== '' && !NOT_TEXT.test(rest);
    const out = [];
    lines.forEach((line, k) => {
      if (k > 0 && !skip[k] && !skip[k - 1]) {
        const [qa, a] = splitQuote(lines[k - 1]);
        const [qb, b] = splitQuote(line);
        if (qa === qb && isText(a) && isText(b) && !HARD_BREAK.test(a)) out.push(qa);
      }
      out.push(line);
    });
    return out.join('\n');
  }

  const INLINE_RULES = [
    [/\[\^[^\]\s]+\](?!:)/g, 'mm-fnref'],
    [/\^\[[^\]]*\]/g, 'mm-fnref'],
    [/\^[^\s^[\]]+\^/g, 'mm-sup'],
    [/(?<!~)~[^\s~]+~(?!~)/g, 'mm-sub'],
    // A URL or other long unbroken string may break anywhere, so that it cannot force a table wide.
    [/[^\s￼]{20,}/g, 'mm-long']
  ];
  const HEADING_ATTR = /\s*\{[^}]*\}\s*$/;
  // pandoc attributes are applied and hidden, not shown: {width="3cm" .portrait} after an image
  // (￼ stands for the image in a block's text), and [text]{#id .class key="val"}.
  const IMAGE_ATTR = /￼\{([^}\n]*)\}/g;
  const SPAN_ATTR = /\[((?:[^[\]]|\[[^[\]]*\])*)\]\{([^}\n]*)\}/g;

  function parseAttrs(s) {
    const out = { classes: [], keys: {} };
    s.replace(/\.([\w-]+)|#([\w-]+)|([\w-]+)=(?:"([^"]*)"|'([^']*)'|(\S+))/g, (m, cls, id, key, a, b, c) => {
      if (cls) out.classes.push(cls);
      else if (id) out.keys.id = id;
      else out.keys[key] = a !== undefined ? a : b !== undefined ? b : c;
    });
    return out;
  }

  // A width or height with a unit (3cm, 50%) is used as it is; a bare number is in pixels.
  function cssSize(v) {
    if (/^\d+(\.\d+)?$/.test(v)) return `${v}px`;
    return /^\d+(\.\d+)?(px|cm|mm|in|pt|pc|em|rem|%)$/.test(v) ? (v.endsWith('in') ? `${parseFloat(v) * 96}px` : v) : null;
  }

  function textOf(node) {
    let text = '';
    node.forEach((child) => {
      text += child.isText ? child.text : '￼'.repeat(child.nodeSize);
    });
    return text;
  }

  function docField(node) {
    let field = null;
    node.forEach((child) => {
      for (const mark of child.marks) {
        const doc = mark.type.name === 'span' && mark.attrs.htmlAttrs && mark.attrs.htmlAttrs['data-doc'];
        if (doc && DOC_FIELDS[doc]) field = field || doc;
      }
    });
    return field;
  }

  function decorate(doc, Decoration, DecorationSet) {
    const decos = [];
    const divs = [];
    const anchors = new Map();
    doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const text = textOf(node);
      const start = pos + 1;
      const name = node.type.name;
      node.forEach((child, offset) => {
        const m = child.type.name === 'widget' && /⟦(\/?)c([^⟧\s]+)⟧/.exec(child.textContent);
        if (!m || !store.has(m[2])) return;
        const at = start + offset;
        const a = anchors.get(m[2]) || anchors.set(m[2], {}).get(m[2]);
        if (m[1]) a.to = a.to === undefined && a.from !== undefined ? at : a.to;
        else if (a.from === undefined) {
          a.icon = [at, at + child.nodeSize];
          a.from = at + child.nodeSize;
        }
      });
      if (name === 'paragraph') {
        const field = docField(node);
        if (field) {
          decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `mm-doc-${field}` }));
          return false;
        }
        if (/^:::/.test(text)) {
          decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-div' }));
          if (/^:::+\s*$/.test(text)) divs.pop();
          else divs.push(/custom-style=/.test(text));
          return false;
        }
        // Image-only paragraphs carry no text, so the export does not number them.
        if (text && /^[￼\s]*$/.test(text.replace(IMAGE_ATTR, '￼'))) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-image' }));
        // Word gives these paragraphs the div's custom style, so they are not numbered.
        if (divs.includes(true)) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-styled' }));
        const def = /^\[\^[^\]\s]+\]:/.exec(text);
        if (def) {
          decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-fndef' }));
          decos.push(Decoration.inline(start, start + def[0].length, { class: 'mm-fnlabel' }));
        }
      }
      if (name === 'heading') {
        const m = HEADING_ATTR.exec(text);
        if (m) {
          decos.push(Decoration.inline(start + m.index, start + text.length, { class: 'mm-attr' }));
          if (/(^|[\s{])(-|\.unnumbered)(?=[\s}])/.test(m[0])) {
            decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'mm-unnumbered' }));
          }
        }
      }
      if (name !== 'codeBlock') {
        let m;
        IMAGE_ATTR.lastIndex = 0;
        while ((m = IMAGE_ATTR.exec(text))) {
          const at = start + m.index;
          const attrs = parseAttrs(m[1]);
          const size = ['width', 'height'].map((k) => (attrs.keys[k] && cssSize(attrs.keys[k]) ? `${k}:${cssSize(attrs.keys[k])}` : '')).filter(Boolean);
          const spec = {};
          if (size.length) spec.style = size.join(';');
          if (attrs.classes.length) spec.class = attrs.classes.map((c) => `mm-img-${c}`).join(' ');
          if (doc.nodeAt(at) && doc.nodeAt(at).type.name === 'image') decos.push(Decoration.node(at, at + 1, spec));
          decos.push(Decoration.inline(at + 1, at + m[0].length, { class: 'mm-hidden' }));
        }
        SPAN_ATTR.lastIndex = 0;
        while ((m = SPAN_ATTR.exec(text))) {
          const at = start + m.index;
          const inner = at + 1 + m[1].length;
          const classes = parseAttrs(m[2]).classes.map((c) => `mm-sp-${c}`).join(' ');
          decos.push(Decoration.inline(at, at + 1, { class: 'mm-hidden' }));
          if (m[1]) decos.push(Decoration.inline(at + 1, inner, { class: `mm-sp ${classes}`.trim() }));
          decos.push(Decoration.inline(inner, at + m[0].length, { class: 'mm-hidden' }));
        }
        for (const [re, cls] of INLINE_RULES) {
          re.lastIndex = 0;
          while ((m = re.exec(text))) decos.push(Decoration.inline(start + m.index, start + m.index + m[0].length, { class: cls }));
        }
      }
      return false;
    });
    ranges = [];
    for (const [id, a] of anchors) {
      if (a.from === undefined) continue;
      const to = a.to === undefined ? a.from : a.to;
      const active = id === activeId;
      if (to > a.from) decos.push(Decoration.inline(a.from, to, { class: active ? 'mm-comment mm-comment-active' : 'mm-comment' }));
      if (active) decos.push(Decoration.node(a.icon[0], a.icon[1], { class: 'mm-cm-active' }));
      const anchored = doc.textBetween(a.from, to, ' ').replace(/\$\$widget\d+\s[^$]*\$\$|\u200b/g, '');
      ranges.push({ id, from: a.from, to, anchored });
    }
    ranges.sort((x, y) => x.from - y.from);
    return DecorationSet.create(doc, decos);
  }

  // An anchor takes the formatting that runs through its position (so it does not split bold
  // text or a highlight in two), but not formatting that only starts or ends there.
  function widgetNode(schema, token, $pos) {
    const { nodeBefore, nodeAfter } = $pos;
    const marks = nodeBefore && nodeAfter ? nodeBefore.marks.filter((m) => m.isInSet(nodeAfter.marks)) : [];
    return schema.nodes.widget.create({ info: WIDGET }, schema.text(`$$${WIDGET} ${token}$$`), marks);
  }

  function inCode(state) {
    const { $from, $to } = state.selection;
    return [$from, $to].some(($p) => $p.parent.type.name !== 'paragraph' && $p.parent.type.name !== 'heading'
      && $p.parent.type.spec.code);
  }

  // Anchors a new comment on the selection; with no selection, on the empty span at the cursor.
  function addCommentCommand(payload, state, dispatch) {
    const { from, to } = state.selection;
    if (!state.schema.nodes.widget || inCode(state)) return false;
    const id = nextId();
    store.set(id, { raw: '', author: (payload && payload.author) || comments.author, date: nowIso() });
    const end = widgetNode(state.schema, `⟦/c${id}⟧`, state.doc.resolve(to));
    const start = widgetNode(state.schema, `⟦c${id}⟧`, state.doc.resolve(from));
    lastAdded = id;
    activeId = id;
    dispatch(state.tr.insert(to, end).insert(from, start));
    return true;
  }

  function addMarkdownComment(payload, state, dispatch) {
    const { from, to } = state.selection;
    let max = 0;
    state.doc.textBetween(0, state.doc.content.size, '\n').replace(/\{\.comment-start\s+id="(\d+)"/g, (m, n) => { max = Math.max(max, Number(n)); });
    const id = max + 1;
    const author = ((payload && payload.author) || comments.author).replace(/"/g, "'");
    const start = `[]{.comment-start id="${id}" author="${author}" date="${nowIso()}"}`;
    const tr = state.tr.insertText(`[]{.comment-end id="${id}"}`, to).insertText(start, from);
    dispatch(tr.setSelection(pm.TextSelection.create(tr.doc, from + 1)));
    return true;
  }

  function removeComment(id) {
    if (!wwView) return;
    const found = [];
    wwView.state.doc.descendants((node, pos) => {
      if (node.type.name !== 'widget') return true;
      const m = /⟦\/?c([^⟧\s]+)⟧/.exec(node.textContent);
      if (m && m[1] === id) found.push([pos, pos + node.nodeSize]);
      return false;
    });
    let tr = wwView.state.tr;
    for (const [a, b] of found.reverse()) tr = tr.delete(a, b);
    wwView.dispatch(tr);
  }

  // With reveal, the anchor is brought to the middle of the view (as far as the document's
  // start and end allow).
  function selectComment(id, moveCursor, reveal) {
    activeId = id;
    if (!wwView) return;
    const r = ranges.find((x) => x.id === id);
    let tr = wwView.state.tr.setMeta('mm-comments', true);
    if (r && moveCursor) tr = tr.setSelection(pm.TextSelection.near(tr.doc.resolve(r.from)));
    if (r && moveCursor && !reveal) tr = tr.scrollIntoView();
    wwView.dispatch(tr);
    if (!reveal) return;
    if (moveCursor) wwView.focus();
    const el = wwView.dom.querySelector('.mm-cm-active') || wwView.dom.querySelector('.mm-comment-active');
    if (el) el.scrollIntoView({ block: 'center' });
  }

  function highlightAttrs(colour) {
    return { htmlAttrs: colour === 'yellow' ? {} : { 'data-hl': colour } };
  }

  // Import of comments and highlights read from a PDF or Word copy of the document
  // (core/annotations.js): each is placed by finding its text in the editor.
  const SKIP_BLOCKS = new Set(['codeBlock', 'frontMatter', 'customBlock']);

  function docIndex(doc) {
    let text = '';
    const pos = [];
    let first = null;
    doc.descendants((node, p) => {
      if (!node.isTextblock) return true;
      if (SKIP_BLOCKS.has(node.type.name)) return false;
      if (first === null && !docField(node)) first = p + 1;
      node.forEach((child, offset) => {
        if (!child.isText) return;
        for (let i = 0; i < child.text.length; i++) {
          text += child.text[i];
          pos.push(p + 1 + offset + i);
        }
      });
      text += '\n';
      pos.push(-1);
      return false;
    });
    return { text, pos, first };
  }

  // Compares text without white space or case (a heading style may be in capitals), and with
  // quotes, dashes and ellipses folded, since the export typesets them. map[i] is the index
  // in s of normalised character i.
  function normalise(s) {
    let str = '';
    const map = [];
    for (let i = 0; i < s.length; i++) {
      let c = s[i];
      if (/[\s\u00ad\ufffc\u200b]/.test(c)) continue;
      if ('‘’‚′'.includes(c)) c = "'";
      else if ('“”„″'.includes(c)) c = '"';
      else if ('‐‑‒–—−'.includes(c)) c = '-';
      else if (c === '…') c = '...';
      if (c === '-' && str.endsWith('-')) continue;
      for (const ch of c.toLowerCase()) {
        str += ch;
        map.push(i);
      }
    }
    return { str, map };
  }

  function locate(nd, ann) {
    const t = normalise(ann.text || '').str;
    const b = normalise(ann.before || '').str;
    const a = normalise(ann.after || '').str;
    const cands = [];
    const each = (needle, from, fn) => {
      for (let i = nd.str.indexOf(needle, from); i >= 0; i = nd.str.indexOf(needle, i + 1)) fn(i);
    };
    if (t) {
      each(t, 0, (i) => cands.push([i, i + t.length]));
      // Failing that, by its first and last few characters: the middle may differ, for
      // example where the export put a paragraph number or a footnote number inside the span.
      const max = Math.round(t.length * 1.4) + 40;
      for (const k of [20, 12, 8, 5]) {
        if (cands.length || k > t.length >> 1) continue;
        each(t.slice(0, k), 0, (i) => {
          const j = nd.str.indexOf(t.slice(-k), i + k);
          if (j >= 0 && j + k - i <= max) cands.push([i, j + k]);
        });
      }
    } else {
      // An empty span is found by the text just before it or, failing that, just after it.
      for (const k of [24, 16, 10, 6]) {
        if (cands.length) break;
        if (b.length >= k) each(b.slice(-k), 0, (i) => cands.push([i + k, i + k]));
        if (!cands.length && a.length >= k) each(a.slice(0, k), 0, (i) => cands.push([i, i]));
      }
    }
    let best = null;
    let bestScore = -1;
    for (const [s, e] of cands) {
      let n = 0;
      while (n < b.length && s - 1 - n >= 0 && nd.str[s - 1 - n] === b[b.length - 1 - n]) n++;
      let m = 0;
      while (m < a.length && e + m < nd.str.length && nd.str[e + m] === a[m]) m++;
      if (n + m > bestScore) {
        best = [s, e];
        bestScore = n + m;
      }
    }
    return best;
  }

  const isWord = (c) => !!c && /[\p{L}\p{N}]/u.test(c);

  // Positions read from a PDF are estimated from the width of each line of text, so an end that
  // falls a character or two inside a word is moved to the word's edge.
  function snapStart(text, i) {
    if (!(isWord(text[i - 1]) && isWord(text[i]))) return i;
    for (let d = 1; d <= 2; d++) if (!isWord(text[i - d - 1])) return i - d;
    for (let d = 1; d <= 2; d++) {
      if (isWord(text[i + d])) continue;
      let j = i + d;
      while (j < text.length && !isWord(text[j])) j++;
      return j;
    }
    return i;
  }

  function snapEnd(text, e) {
    if (!(isWord(text[e - 1]) && isWord(text[e]))) return e;
    for (let d = 1; d <= 2; d++) if (!isWord(text[e + d])) return e + d;
    for (let d = 1; d <= 2; d++) {
      if (isWord(text[e - d - 1])) continue;
      let j = e - d;
      while (j > 0 && !isWord(text[j - 1])) j--;
      return j;
    }
    return e;
  }

  function importAnnotations(anns) {
    const result = { highlights: 0, comments: 0, skipped: 0, unplaced: [] };
    if (!wwView) return result;
    const { state } = wwView;
    const idx = docIndex(state.doc);
    const nd = normalise(idx.text);
    const key = (author, text, anchored) => [author, normalise(text).str, normalise(anchored).str].join('|');
    const existing = new Set(ranges.map((r) => {
      const c = store.get(r.id);
      return key(c.author, unescapeComment(c.raw), r.anchored);
    }));
    let tr = state.tr;
    const inserts = [];
    const addComment = (ann, from, to, text) => {
      const id = nextId();
      store.set(id, { raw: escapeComment(text), author: ann.author || '', date: ann.date || nowIso() });
      inserts.push({ pos: to, token: `⟦/c${id}⟧` }, { pos: from, token: `⟦c${id}⟧` });
      result.comments += 1;
    };
    for (const ann of anns) {
      const hit = locate(nd, ann);
      if (!hit) {
        if (ann.comment && idx.first !== null) {
          const where = ann.text ? ` on “${ann.text.slice(0, 80)}”` : '';
          addComment(ann, idx.first, idx.first, `[Not placed${ann.page ? ` – p. ${ann.page}` : ''}${where}] ${ann.comment}`);
        }
        result.unplaced.push(ann);
        continue;
      }
      let cs = nd.map[hit[0]];
      let ce = hit[1] > hit[0] ? nd.map[hit[1] - 1] + 1 : cs;
      if (hit[1] === hit[0]) {
        // An empty span: straight after the text before it, unless a space came between.
        cs = ce = hit[0] < nd.map.length ? nd.map[hit[0]] : idx.text.length - 1;
        if (hit[0] > 0 && (idx.pos[cs] < 0 || !/\s$/.test(ann.before || ''))) cs = ce = nd.map[hit[0] - 1] + 1;
      } else if (ann.approx) {
        const s2 = snapStart(idx.text, cs);
        const e2 = snapEnd(idx.text, ce);
        if (s2 < e2 && idx.pos[s2] >= 0 && idx.pos[e2 - 1] >= 0) {
          cs = s2;
          ce = e2;
        }
      }
      const from = ce > cs || idx.pos[cs] >= 0 ? idx.pos[cs] : idx.pos[cs - 1] + 1;
      const to = ce > cs ? idx.pos[ce - 1] + 1 : from;
      if (ann.colour && to > from) {
        tr = tr.addMark(from, to, state.schema.marks.mark.create(highlightAttrs(ann.colour)));
        result.highlights += 1;
      }
      if (ann.comment) {
        if (existing.has(key(ann.author || '', ann.comment, idx.text.slice(cs, ce)))) result.skipped += 1;
        else addComment(ann, from, to, ann.comment);
      }
    }
    // Later positions first, so that the earlier ones still hold; an end anchor is listed
    // before its start, which puts the start in front of it on an empty span.
    inserts.map((x, i) => ({ ...x, i })).sort((x, y) => y.pos - x.pos || x.i - y.i).forEach(({ pos, token }) => {
      tr = tr.insert(pos, widgetNode(state.schema, token, tr.doc.resolve(pos)));
    });
    if (tr.docChanged) wwView.dispatch(tr);
    return result;
  }

  // The whole of the highlight at a point on the screen, as positions in the document, or null.
  // (The point, not the cursor: the editor has not always moved the cursor by the time a click is handled.)
  function highlightAt(x, y) {
    if (!wwView) return null;
    const hit = wwView.posAtCoords({ left: x, top: y });
    const type = wwView.state.schema.marks.mark;
    if (!hit || !type) return null;
    const $from = wwView.state.doc.resolve(hit.pos);
    if (!$from.parent.isTextblock) return null;
    const parent = $from.parent;
    const start = $from.start();
    const colourOf = (node) => {
      const mark = node && node.isText && type.isInSet(node.marks);
      return mark ? mark.attrs.htmlAttrs['data-hl'] || 'yellow' : null;
    };
    const pieces = [];
    parent.forEach((child, offset) => pieces.push({ from: start + offset, to: start + offset + child.nodeSize, colour: colourOf(child) }));
    const at = pieces.findIndex((p) => p.colour && $from.pos >= p.from && $from.pos <= p.to);
    if (at < 0) return null;
    let a = at;
    let b = at;
    while (a > 0 && pieces[a - 1].colour === pieces[at].colour) a--;
    while (b < pieces.length - 1 && pieces[b + 1].colour === pieces[at].colour) b++;
    return [pieces[a].from, pieces[b].to];
  }

  // For the document map: the top-level headings, in document order.
  function outline() {
    if (!wwView) return [];
    const out = [];
    wwView.state.doc.forEach((node, offset) => {
      if (node.type.name !== 'heading') return;
      const text = node.textContent.replace(/\$\$widget\d+\s[^$]*\$\$|\u200b/g, '');
      const attr = HEADING_ATTR.exec(text);
      out.push({
        level: node.attrs.level,
        text: (attr ? text.slice(0, attr.index) : text).trim(),
        pos: offset + 1,
        unnumbered: !!attr && /(^|[\s{])(-|\.unnumbered)(?=[\s}])/.test(attr[0])
      });
    });
    return out;
  }

  // For the document map: each highlighted phrase (a run of one colour within a paragraph;
  // comment anchors inside it do not break it) and each comment, in document order.
  function annotations() {
    if (!wwView) return [];
    const type = wwView.state.schema.marks.mark;
    const out = [];
    wwView.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      if (SKIP_BLOCKS.has(node.type.name) || !type) return false;
      let run = null;
      node.forEach((child, offset) => {
        if (child.type.name === 'widget') return;
        const at = pos + 1 + offset;
        const mark = child.isText && type.isInSet(child.marks);
        const colour = mark ? mark.attrs.htmlAttrs['data-hl'] || 'yellow' : null;
        if (run && colour === run.colour) {
          run.text += child.text;
          run.to = at + child.nodeSize;
          return;
        }
        if (run) out.push(run);
        run = colour ? { kind: 'highlight', colour, text: child.text, from: at, to: at + child.nodeSize } : null;
      });
      if (run) out.push(run);
      return false;
    });
    for (const r of ranges) {
      const c = store.get(r.id);
      out.push({ kind: 'comment', id: r.id, from: r.from, to: r.to, text: r.anchored, comment: c ? unescapeComment(c.raw) : '', author: c ? c.author : '' });
    }
    return out.sort((a, b) => a.from - b.from);
  }

  // Puts the cursor at a position and scrolls it into view.
  function reveal(pos, block) {
    if (!wwView) return;
    const doc = wwView.state.doc;
    wwView.dispatch(wwView.state.tr.setSelection(pm.TextSelection.near(doc.resolve(Math.min(pos, doc.content.size)))));
    wwView.focus();
    const { node } = wwView.domAtPos(pos);
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (el) el.scrollIntoView({ block: block || 'center' });
  }

  const comments = {
    author: '',
    list: () => ranges.map((r) => {
      const c = store.get(r.id);
      return { id: r.id, text: unescapeComment(c.raw), author: c.author, date: c.date, anchored: r.anchored };
    }),
    setText: (id, text) => { if (store.has(id)) store.get(id).raw = escapeComment(text); },
    remove: removeComment,
    select: selectComment,
    active: () => activeId,
    takeAdded: () => { const id = lastAdded; lastAdded = null; return id; },
    onChange: (fn) => listeners.change.push(fn),
    onSelect: (fn) => listeners.select.push(fn),
    importAnnotations
  };

  const widgetRules = [{
    rule: TOKEN,
    toDOM(text) {
      const m = /⟦(\/?)c([^⟧\s]+)⟧/.exec(text);
      const el = document.createElement('span');
      el.className = m[1] ? 'mm-cm-end' : 'mm-cm-icon';
      el.dataset.cm = m[2];
      if (!m[1]) {
        el.title = 'Comment';
        el.addEventListener('mousedown', (e) => {
          e.preventDefault();
          selectComment(m[2], false);
          emit('select', m[2]);
        });
      }
      return el;
    }
  }];

  function pickColour(payload) {
    const colour = (payload && payload.colour) || lastColour;
    if (COLOURS[colour]) lastColour = colour;
    return colour;
  }

  // Applies the colour to the selection; removes the highlight if the whole selection
  // already has that colour, or if the colour is 'none'.
  function toggleMarkCommand(payload, state, dispatch) {
    const type = state.schema.marks.mark;
    const { from, to, empty } = state.selection;
    if (!type || empty) return false;
    const colour = pickColour(payload);
    let same = true;
    state.doc.nodesBetween(from, to, (node) => {
      if (!node.isText) return;
      const mark = type.isInSet(node.marks);
      if (!mark || (mark.attrs.htmlAttrs['data-hl'] || 'yellow') !== colour) same = false;
    });
    if (same && payload && payload.apply) return true;
    let tr = state.tr.removeMark(from, to, type);
    if (COLOURS[colour] && !same) tr = tr.addMark(from, to, type.create(highlightAttrs(colour)));
    dispatch(tr);
    return true;
  }

  // Underlines the selection, or removes the underline if all of it is underlined already.
  function toggleUnderlineCommand(payload, state, dispatch) {
    const type = state.schema.marks.u;
    const { from, to, empty } = state.selection;
    if (!type || empty) return false;
    const tr = allMarked(state.doc, from, to, type)
      ? state.tr.removeMark(from, to, type)
      : state.tr.addMark(from, to, type.create({ htmlAttrs: {} }));
    dispatch(tr);
    return true;
  }

  function allMarked(doc, from, to, type) {
    let all = true;
    doc.nodesBetween(from, to, (node) => {
      if (node.isText && !type.isInSet(node.marks)) all = false;
    });
    return all;
  }

  function toggleMarkdownUnderline(payload, state, dispatch) {
    const { from, to, empty } = state.selection;
    if (empty) return false;
    const text = state.doc.textBetween(from, to, '\n');
    const m = /^\[([\s\S]*)\]\{\.underline\}$/.exec(text);
    dispatch(state.tr.insertText(m ? m[1] : `[${text}]{.underline}`, from, to));
    return true;
  }

  function toggleMarkdownHighlight(payload, state, dispatch) {
    const { from, to, empty } = state.selection;
    if (empty) return false;
    const colour = pickColour(payload);
    const text = state.doc.textBetween(from, to, '\n');
    const m = /^(?:\[==([\s\S]*)==\]\{\.\w+\}|(?:==|<mark>)([\s\S]*)(?:==|<\/mark>))$/.exec(text);
    const inner = m ? m[1] || m[2] : text;
    const wrapped = colour === 'yellow' ? `==${inner}==` : `[==${inner}==]{.${colour}}`;
    dispatch(state.tr.insertText(!COLOURS[colour] || wrapped === text ? inner : wrapped, from, to));
    return true;
  }

  // Cycles the paragraph at the cursor: normal -> title -> subtitle -> normal.
  function cycleTitleCommand(payload, state, dispatch) {
    const { $from } = state.selection;
    const para = $from.parent;
    if (para.type.name !== 'paragraph' || !para.content.size) return false;
    const span = state.schema.marks.span;
    const from = $from.start();
    const to = $from.end();
    const field = docField(para);
    let tr = state.tr.removeMark(from, to, span);
    if (!field) tr = tr.addMark(from, to, span.create({ htmlAttrs: { 'data-doc': 'title' } }));
    if (field === 'title') tr = tr.addMark(from, to, span.create({ htmlAttrs: { 'data-doc': 'subtitle' } }));
    dispatch(tr);
    return true;
  }

  const tagRenderer = (tag) => (node, { entering }) => (entering
    ? { type: 'openTag', tagName: tag, attributes: node.attrs }
    : { type: 'closeTag', tagName: tag });

  function plugin(context) {
    const { Plugin } = context.pmState;
    const { Decoration, DecorationSet } = context.pmView;
    pm = context.pmState;
    const decorations = () => new Plugin({
      state: {
        init: (config, state) => decorate(state.doc, Decoration, DecorationSet),
        apply: (tr, old) => (tr.docChanged || tr.getMeta('mm-comments') ? decorate(tr.doc, Decoration, DecorationSet) : old)
      },
      view(view) {
        wwView = view;
        return { update: (v, prev) => { if (v.state.doc !== prev.doc || activeId !== view.mmActive) { view.mmActive = activeId; emit('change'); } } };
      },
      props: {
        decorations(state) {
          return this.getState(state);
        }
      }
    });
    return {
      toHTMLRenderers: {
        htmlInline: { mark: tagRenderer('mark'), span: tagRenderer('span'), u: tagRenderer('u') }
      },
      wysiwygPlugins: [decorations],
      wysiwygCommands: { highlight: toggleMarkCommand, underline: toggleUnderlineCommand, cycleTitle: cycleTitleCommand, addComment: addCommentCommand },
      markdownCommands: { highlight: toggleMarkdownHighlight, underline: toggleMarkdownUnderline, addComment: addMarkdownComment },
      toolbarItems: [{
        groupIndex: 0,
        itemIndex: 0,
        item: { name: 'cycleTitle', tooltip: 'Title / subtitle', command: 'cycleTitle', text: 'T', className: 'mm-title-btn' }
      }, {
        groupIndex: 0,
        itemIndex: 4,
        item: { name: 'underline', tooltip: 'Underline (Ctrl+U)', command: 'underline', text: 'U', className: 'mm-u-btn' }
      }, {
        groupIndex: 0,
        itemIndex: 6,
        item: { name: 'highlight', tooltip: MarkieTools.labels.highlight, el: MarkieTools.button('highlight') }
      }, {
        groupIndex: 0,
        itemIndex: 7,
        item: { name: 'comment', tooltip: MarkieTools.labels.comment, el: MarkieTools.button('comment') }
      }]
    };
  }

  window.MarkiePandoc = { plugin, toEditor, fromEditor, comments, widgetRules, highlightAt, outline, annotations, reveal };
})();
