const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { HEADING_SCHEMES, PARA_SCHEMES } = require('../shared/schemes');
const { COLOURS } = require('../shared/highlights');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const PPR_ORDER = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr',
  'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct',
  'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind',
  'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment',
  'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'];
const STYLE_ORDER = ['name', 'aliases', 'basedOn', 'next', 'link', 'autoRedefine', 'uiPriority', 'semiHidden',
  'unhideWhenUsed', 'qFormat', 'locked', 'personal', 'personalCompose', 'personalReply', 'rsid', 'pPr', 'rPr',
  'tblPr', 'trPr', 'tcPr', 'tblStylePr'];
const TBLPR_ORDER = ['tblStyle', 'tblpPr', 'tblOverlap', 'bidiVisual', 'tblStyleRowBandSize', 'tblStyleColBandSize',
  'tblW', 'jc', 'tblCellSpacing', 'tblInd', 'tblBorders', 'shd', 'tblLayout', 'tblCellMar', 'tblLook', 'tblCaption',
  'tblDescription', 'tblPrChange'];
const BODY_STYLES = new Set(['', 'Normal', 'BodyText', 'FirstParagraph']);
const CODE_STYLE = /Code|Verbatim|Tok$/;

const parse = (xml) => new DOMParser().parseFromString(xml, 'text/xml');
const serialise = (doc) => new XMLSerializer().serializeToString(doc);

function kids(el, name) {
  const out = [];
  for (let c = el.firstChild; c; c = c.nextSibling) {
    if (c.nodeType === 1 && c.namespaceURI === W && (!name || c.localName === name)) out.push(c);
  }
  return out;
}
const kid = (el, name) => kids(el, name)[0] || null;
const wattr = (el, name) => (el ? el.getAttributeNS(W, name) || el.getAttribute('w:' + name) : '');

function mk(doc, name, attrs = {}) {
  const el = doc.createElementNS(W, 'w:' + name);
  for (const [k, v] of Object.entries(attrs)) el.setAttributeNS(W, 'w:' + k, String(v));
  return el;
}

function insertOrdered(parent, el, order) {
  const rank = order.indexOf(el.localName);
  const after = kids(parent).find((c) => order.indexOf(c.localName) > rank);
  parent.insertBefore(el, after || null);
  return el;
}

function ensure(doc, parent, name, order) {
  return kid(parent, name) || insertOrdered(parent, mk(doc, name), order);
}

function numPrEl(doc, ilvl, numId) {
  const n = mk(doc, 'numPr');
  n.appendChild(mk(doc, 'ilvl', { val: ilvl }));
  n.appendChild(mk(doc, 'numId', { val: numId }));
  return n;
}

function escAttr(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function abstractXml(id, levels, indentFor, pStyleFor) {
  const nsid = (0x4D4B0000 + id).toString(16).toUpperCase().padStart(8, '0');
  const lvls = levels.map(([fmt, text, hanging], i) => {
    const { left, hang } = indentFor(i, hanging);
    const pStyle = pStyleFor ? `<w:pStyle w:val="${pStyleFor(i)}"/>` : '';
    return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/>${pStyle}` +
      `<w:lvlText w:val="${escAttr(text)}"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${left}" w:hanging="${hang}"/></w:pPr></w:lvl>`;
  }).join('');
  return `<w:abstractNum xmlns:w="${W}" w:abstractNumId="${id}"><w:nsid w:val="${nsid}"/>` +
    `<w:multiLevelType w:val="multilevel"/>${lvls}</w:abstractNum>`;
}

function addNumbering(numDoc, abstractXmlStr, abstractId, numId) {
  const root = numDoc.documentElement;
  const abs = numDoc.importNode(parse(abstractXmlStr).documentElement, true);
  const firstNum = kid(root, 'num');
  const firstAfterAbs = firstNum || kid(root, 'numIdMacAtCleanup');
  root.insertBefore(abs, firstAfterAbs || null);
  const num = mk(numDoc, 'num', { numId });
  num.appendChild(mk(numDoc, 'abstractNumId', { val: abstractId }));
  root.insertBefore(num, kid(root, 'numIdMacAtCleanup') || null);
}

function numberingInfo(numDoc) {
  const root = numDoc.documentElement;
  const absFmt = {};
  let maxAbs = 0;
  for (const a of kids(root, 'abstractNum')) {
    const id = Number(wattr(a, 'abstractNumId'));
    maxAbs = Math.max(maxAbs, id);
    absFmt[id] = {};
    for (const l of kids(a, 'lvl')) absFmt[id][wattr(l, 'ilvl')] = wattr(kid(l, 'numFmt'), 'val');
  }
  const numToAbs = {};
  let maxNum = 0;
  for (const n of kids(root, 'num')) {
    const id = Number(wattr(n, 'numId'));
    maxNum = Math.max(maxNum, id);
    numToAbs[id] = Number(wattr(kid(n, 'abstractNumId'), 'val'));
  }
  return {
    maxAbs, maxNum,
    fmt: (numId, ilvl) => (absFmt[numToAbs[numId]] || {})[ilvl] || ''
  };
}

function applyHeadingScheme(stylesDoc, numId) {
  for (const st of kids(stylesDoc.documentElement, 'style')) {
    const m = /^Heading([1-9])$/.exec(wattr(st, 'styleId'));
    if (!m) continue;
    const level = Number(m[1]) - 1;
    const pPr = ensure(stylesDoc, st, 'pPr', STYLE_ORDER);
    for (const name of ['numPr', 'ind']) {
      const old = kid(pPr, name);
      if (old) pPr.removeChild(old);
    }
    if (numId && level < 6) insertOrdered(pPr, numPrEl(stylesDoc, level, numId), PPR_ORDER);
  }
}

function setFonts(rPr, font) {
  const f = kid(rPr, 'rFonts');
  if (!f) return false;
  for (const a of ['asciiTheme', 'hAnsiTheme', 'cstheme']) {
    f.removeAttributeNS(W, a);
    f.removeAttribute('w:' + a);
  }
  for (const a of ['ascii', 'hAnsi', 'cs']) f.setAttributeNS(W, 'w:' + a, font);
  return true;
}

function applyFont(stylesDoc, font) {
  const root = stylesDoc.documentElement;
  const defaults = ensure(stylesDoc, root, 'docDefaults', ['docDefaults', 'latentStyles', 'style']);
  const rPrDefault = ensure(stylesDoc, defaults, 'rPrDefault', ['rPrDefault', 'pPrDefault']);
  const defRPr = ensure(stylesDoc, rPrDefault, 'rPr', ['rPr']);
  if (!kid(defRPr, 'rFonts')) defRPr.insertBefore(mk(stylesDoc, 'rFonts'), defRPr.firstChild);
  setFonts(defRPr, font);
  for (const st of kids(root, 'style')) {
    if (CODE_STYLE.test(wattr(st, 'styleId'))) continue;
    const rPr = kid(st, 'rPr');
    if (rPr) setFonts(rPr, font);
  }
}

function hasText(p) {
  const ts = p.getElementsByTagNameNS(W, 't');
  for (let i = 0; i < ts.length; i++) if (ts[i].textContent.trim()) return true;
  return false;
}

function applyParaNumbering(docDoc, info, numId) {
  const body = docDoc.getElementsByTagNameNS(W, 'body')[0];
  for (const p of kids(body, 'p')) {
    const pPr = kid(p, 'pPr');
    const style = pPr ? wattr(kid(pPr, 'pStyle'), 'val') : '';
    const numPr = pPr && kid(pPr, 'numPr');
    if (numPr) {
      const ilvlEl = kid(numPr, 'ilvl');
      const numIdEl = kid(numPr, 'numId');
      const ilvl = Number(wattr(ilvlEl, 'val') || 0);
      const fmt = info.fmt(Number(wattr(numIdEl, 'val')), String(ilvl));
      if (!fmt || fmt === 'bullet' || fmt === 'none') continue;
      ilvlEl.setAttributeNS(W, 'w:val', String(Math.min(ilvl + 1, 3)));
      numIdEl.setAttributeNS(W, 'w:val', String(numId));
      continue;
    }
    if (!BODY_STYLES.has(style) || !hasText(p)) continue;
    const target = pPr || p.insertBefore(mk(docDoc, 'pPr'), p.firstChild);
    insertOrdered(target, numPrEl(docDoc, 0, numId), PPR_ORDER);
  }
}

// numId 0 on the paragraph overrides the numbering its Heading style carries.
function unnumberHeadings(docDoc, ids) {
  const wanted = new Set(ids);
  const body = docDoc.getElementsByTagNameNS(W, 'body')[0];
  let pending = false;
  for (const el of kids(body)) {
    if (el.localName === 'bookmarkStart' && wanted.has(wattr(el, 'name'))) pending = true;
    if (el.localName !== 'p' || !pending) continue;
    pending = false;
    const pPr = kid(el, 'pPr') || el.insertBefore(mk(docDoc, 'pPr'), el.firstChild);
    const old = kid(pPr, 'numPr');
    if (old) pPr.removeChild(old);
    insertOrdered(pPr, numPrEl(docDoc, 0, 0), PPR_ORDER);
  }
}

// pandoc writes block quotes as BlockText; prefer the template's own Quote style where it has one.
function useTemplateQuoteStyle(stylesDoc, docDoc) {
  if (!kids(stylesDoc.documentElement, 'style').some((s) => wattr(s, 'styleId') === 'Quote')) return;
  const styles = docDoc.getElementsByTagNameNS(W, 'pStyle');
  for (let i = 0; i < styles.length; i++) {
    if (wattr(styles[i], 'val') === 'BlockText') styles[i].setAttributeNS(W, 'w:val', 'Quote');
  }
}

// docx-export.lua brackets each coloured highlight with bookmarks named mmhl_<colour>_<n>.
function colourHighlights(xmlDoc) {
  const starts = Array.from(xmlDoc.getElementsByTagNameNS(W, 'bookmarkStart'));
  for (const start of starts) {
    const m = /^mmhl_([a-z]+)_\d+$/.exec(wattr(start, 'name'));
    if (!m) continue;
    const id = wattr(start, 'id');
    const colour = (COLOURS[m[1]] || COLOURS.yellow).word;
    let el = start.nextSibling;
    while (el && !(el.localName === 'bookmarkEnd' && wattr(el, 'id') === id)) {
      if (el.nodeType === 1) {
        const marks = el.getElementsByTagNameNS(W, 'highlight');
        for (let i = 0; i < marks.length; i++) marks[i].setAttributeNS(W, 'w:val', colour);
      }
      el = el.nextSibling;
    }
    if (el) el.parentNode.removeChild(el);
    start.parentNode.removeChild(start);
  }
}

function initialsOf(author) {
  return (author.match(/[\p{L}\p{N}]+/gu) || []).map((w) => w[0].toUpperCase()).join('');
}

// Word needs whole-number comment ids, and shows the initials in the comment margin.
function tidyComments(commentsDoc, docs, opts) {
  const ids = new Map();
  for (const c of kids(commentsDoc.documentElement, 'comment')) {
    const id = wattr(c, 'id');
    ids.set(id, String(ids.size));
    c.setAttributeNS(W, 'w:id', ids.get(id));
    const author = wattr(c, 'author');
    const initials = opts.initials && author === opts.author ? opts.initials : initialsOf(author);
    if (initials) c.setAttributeNS(W, 'w:initials', initials);
  }
  for (const d of docs) {
    for (const name of ['commentRangeStart', 'commentRangeEnd', 'commentReference']) {
      const els = d.getElementsByTagNameNS(W, name);
      for (let i = 0; i < els.length; i++) {
        const id = wattr(els[i], 'id');
        if (ids.has(id)) els[i].setAttributeNS(W, 'w:id', ids.get(id));
      }
    }
  }
}

// Word will not break a URL or other long unbroken string, and gives its column the whole
// width at the cost of the others. Zero-width spaces let it break (with no hyphen): after
// the punctuation in it, and every 15 characters where there is none.
function breakable(text) {
  return text.replace(/\S{20,}/g, (word) => word.replace(/[/._\-?&=#%:,;]+(?=[^/._\-?&=#%:,;])/g, '$&\u200b')
    .split('\u200b').map((part) => part.replace(/(.{15})(?=.{4})/g, '$1\u200b')).join('\u200b'));
}

// Every table is set to Word's "AutoFit to contents": no fixed table or cell widths, so
// columns are as wide as their contents need and the table is as short as it can be.
function autofitTables(docDoc) {
  const auto = (el) => {
    el.setAttributeNS(W, 'w:type', 'auto');
    el.setAttributeNS(W, 'w:w', '0');
  };
  for (const tbl of Array.from(docDoc.getElementsByTagNameNS(W, 'tbl'))) {
    const tblPr = kid(tbl, 'tblPr') || tbl.insertBefore(mk(docDoc, 'tblPr'), tbl.firstChild);
    auto(ensure(docDoc, tblPr, 'tblW', TBLPR_ORDER));
    ensure(docDoc, tblPr, 'tblLayout', TBLPR_ORDER).setAttributeNS(W, 'w:type', 'autofit');
    for (const tcW of Array.from(tbl.getElementsByTagNameNS(W, 'tcW'))) auto(tcW);
    for (const t of Array.from(tbl.getElementsByTagNameNS(W, 't'))) {
      const text = breakable(t.textContent);
      if (text !== t.textContent) t.textContent = text;
    }
  }
}

// The author named in the settings is recorded as the document's author, unless the document
// names its own (YAML "author:"), and as the person who last saved it.
function setAuthor(coreDoc, author) {
  const CP = 'http://schemas.openxmlformats.org/package/2006/metadata/core-properties';
  const DC = 'http://purl.org/dc/elements/1.1/';
  const root = coreDoc.documentElement;
  const element = (ns, name) => {
    let el = root.getElementsByTagNameNS(ns, name.split(':')[1])[0];
    if (!el) el = root.appendChild(coreDoc.createElementNS(ns, name));
    return el;
  };
  const creator = element(DC, 'dc:creator');
  if (!(creator.textContent || '').trim()) creator.textContent = author;
  element(CP, 'cp:lastModifiedBy').textContent = author;
}

async function postProcess(buffer, opts) {
  const zip = await JSZip.loadAsync(buffer);
  const read = async (name) => parse(await zip.file(name).async('string'));
  const stylesDoc = await read('word/styles.xml');
  const docDoc = await read('word/document.xml');
  const numDoc = await read('word/numbering.xml');
  const info = numberingInfo(numDoc);
  let nextAbs = info.maxAbs + 1;
  let nextNum = info.maxNum + 1;

  const hs = HEADING_SCHEMES[opts.headingScheme] || HEADING_SCHEMES.template;
  if (hs.levels) {
    let numId = 0;
    if (hs.levels.length) {
      numId = nextNum++;
      const absId = nextAbs++;
      addNumbering(numDoc, abstractXml(absId, hs.levels,
        (i, h) => ({ left: h || 851, hang: h || 851 }), (i) => `Heading${i + 1}`), absId, numId);
    }
    applyHeadingScheme(stylesDoc, numId);
  }

  if (opts.paraNumbering) {
    const ps = PARA_SCHEMES[opts.paraScheme] || PARA_SCHEMES.plain;
    const numId = nextNum++;
    const absId = nextAbs++;
    addNumbering(numDoc, abstractXml(absId, ps.levels,
      (i) => ({ left: 720 * (i + 1), hang: 720 }), null), absId, numId);
    applyParaNumbering(docDoc, info, numId);
  }

  if (opts.font && opts.font !== 'Template default') applyFont(stylesDoc, opts.font);
  useTemplateQuoteStyle(stylesDoc, docDoc);
  autofitTables(docDoc);
  if (opts.unnumberedIds && opts.unnumberedIds.length) unnumberHeadings(docDoc, opts.unnumberedIds);

  const notesDoc = zip.file('word/footnotes.xml') ? await read('word/footnotes.xml') : null;
  colourHighlights(docDoc);
  if (notesDoc) colourHighlights(notesDoc);
  if (zip.file('word/comments.xml')) {
    const commentsDoc = await read('word/comments.xml');
    tidyComments(commentsDoc, notesDoc ? [docDoc, notesDoc] : [docDoc], opts);
    zip.file('word/comments.xml', serialise(commentsDoc));
  }
  if (notesDoc) zip.file('word/footnotes.xml', serialise(notesDoc));
  if (opts.author && zip.file('docProps/core.xml')) {
    const coreDoc = await read('docProps/core.xml');
    setAuthor(coreDoc, opts.author);
    zip.file('docProps/core.xml', serialise(coreDoc));
  }

  zip.file('word/styles.xml', serialise(stylesDoc));
  zip.file('word/document.xml', serialise(docDoc));
  zip.file('word/numbering.xml', serialise(numDoc));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { postProcess };
