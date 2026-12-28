// Reads the comments and highlights in a PDF or Word copy of a document, as a list for the
// editor to place by finding the text (renderer/pandoc-ext.js, importAnnotations):
//   { colour, text, before, after, comment, author, date, page, approx }
// colour is one of the five highlight colours or null; comment is '' for a bare highlight;
// text is '' for a comment on an empty span, which is then placed by its before / after.
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');
const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef } = require('pdf-lib');
const { FROM_WORD, nearest } = require('../shared/highlights');
const { readComments } = require('./pdf-annotate');
const { pageText } = require('./pdf-text');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const CONTEXT = 80;
const wattr = (el, name) => el.getAttributeNS(W, name) || el.getAttribute('w:' + name) || '';

function withContext(text, start, end, rest) {
  return {
    text: text.slice(start, end), before: text.slice(Math.max(0, start - CONTEXT), start),
    after: text.slice(end, end + CONTEXT), ...rest
  };
}

async function fromDocx(file) {
  const zip = await JSZip.loadAsync(fs.readFileSync(file));
  const comments = readComments(zip.file('word/comments.xml') && await zip.file('word/comments.xml').async('string'));
  let text = '';
  const marks = [];
  const spans = new Map();

  function walk(parent) {
    for (let c = parent.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      const name = c.localName;
      if (name === 'commentRangeStart') spans.set(wattr(c, 'id'), { start: text.length });
      else if (name === 'commentRangeEnd') (spans.get(wattr(c, 'id')) || {}).end = text.length;
      else if (name === 'commentReference') {
        if (!spans.has(wattr(c, 'id'))) spans.set(wattr(c, 'id'), { start: text.length, end: text.length });
      } else if (name === 't') {
        const rPr = Array.from(c.parentNode.childNodes).find((n) => n.localName === 'rPr');
        const mark = rPr && rPr.getElementsByTagNameNS(W, 'highlight')[0];
        const colour = mark && FROM_WORD[wattr(mark, 'val')];
        const prev = marks[marks.length - 1];
        if (colour && prev && prev.colour === colour && prev.end === text.length) prev.end += c.textContent.length;
        else if (colour) marks.push({ colour, start: text.length, end: text.length + c.textContent.length });
        text += c.textContent;
      } else if (name === 'tab') text += '\t';
      else if (name === 'br' || name === 'cr') text += '\n';
      else if (!/Pr$|^del$/.test(name)) {
        walk(c);
        if (name === 'p') text += '\n';
      }
    }
  }
  for (const part of ['document', 'footnotes', 'endnotes']) {
    const file = zip.file(`word/${part}.xml`);
    if (file) walk(new DOMParser().parseFromString(await file.async('string'), 'text/xml').documentElement);
  }

  const out = marks.map((m) => withContext(text, m.start, m.end, { colour: m.colour, comment: '' }));
  for (const [id, span] of spans) {
    const c = comments.get(id);
    if (!c) continue;
    let { start, end = span.start } = span;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    out.push(withContext(text, start, end, { colour: null, comment: c.text.replace(/\s*\n\s*/g, ' '), author: c.author, date: c.date }));
  }
  return out;
}

const SUBTYPES = new Set(['Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Text', 'FreeText']);

function pdfDate(s) {
  const m = /^D:(\d{4})(\d\d)?(\d\d)?(\d\d)?(\d\d)?(\d\d)?([Z+-])?(\d\d)?'?(\d\d)?/.exec(s || '');
  if (!m) return '';
  const [y, mo = '01', d = '01', h = '00', mi = '00', sec = '00', sign, oh = '00', om = '00'] = m.slice(1);
  const zone = !sign || sign === 'Z' ? 'Z' : `${sign}${oh}:${om}`;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${sec}${zone}`);
  return isNaN(date) ? '' : date.toISOString().replace(/\.\d+Z$/, 'Z');
}

async function fromPdf(file) {
  const bytes = fs.readFileSync(file);
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = await pageText(bytes);
  const str = (dict, key) => {
    const v = dict.lookup(PDFName.of(key));
    return v && v.decodeText ? v.decodeText() : '';
  };
  const found = [];
  const byRef = new Map();

  pdf.getPages().forEach((page, pi) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const dict = annots.lookupMaybe(i, PDFDict);
      const subtype = dict && dict.lookupMaybe(PDFName.of('Subtype'), PDFName);
      if (!subtype || !SUBTYPES.has(subtype.decodeText())) continue;
      const nums = (key) => {
        const a = dict.lookupMaybe(PDFName.of(key), PDFArray);
        return a ? a.asArray().map((x) => x.asNumber()) : [];
      };
      const q = nums('QuadPoints');
      const boxes = [];
      for (let k = 0; k + 8 <= q.length; k += 8) {
        const xs = [q[k], q[k + 2], q[k + 4], q[k + 6]];
        const ys = [q[k + 1], q[k + 3], q[k + 5], q[k + 7]];
        boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      }
      const c = nums('C');
      const irt = dict.get(PDFName.of('IRT'));
      const a = {
        page: pi, type: subtype.decodeText(), boxes, rect: nums('Rect'), markie: str(dict, 'Markie'),
        colour: c.length === 3 ? nearest(c.map((v) => v * 255)) : 'yellow',
        comment: str(dict, 'Contents').replace(/\s*[\r\n]+\s*/g, ' ').trim(), author: str(dict, 'T'),
        date: pdfDate(str(dict, 'M') || str(dict, 'CreationDate')), parent: irt instanceof PDFRef ? irt.toString() : null
      };
      found.push(a);
      const ref = annots.get(i);
      if (ref instanceof PDFRef) byRef.set(ref.toString(), a);
    }
  });

  const out = [];
  for (const a of found) {
    // A reply is a comment on the same text as the note it answers.
    const at = (a.parent && byRef.get(a.parent)) || a;
    const { text, chars } = pages[at.page] || { text: '', chars: [] };
    const rest = { comment: a.comment, author: a.author, date: a.date, page: at.page + 1, approx: true };
    if (at.boxes.length) {
      const colour = a === at && a.type === 'Highlight' && a.markie !== 'comment' ? a.colour : null;
      if (!colour && !a.comment) continue;
      const hit = chars.filter((ch) => at.boxes.some(([x1, y1, x2, y2]) => ch.xc >= x1 && ch.xc <= x2 && ch.y + 0.3 * ch.h >= y1 && ch.y + 0.3 * ch.h <= y2));
      if (!hit.length) {
        out.push({ text: '', before: '', after: '', colour: null, ...rest });
        continue;
      }
      let start = Math.min(...hit.map((ch) => ch.i));
      let end = Math.max(...hit.map((ch) => ch.i)) + 1;
      while (start < end && /\s/.test(text[start])) start++;
      while (end > start && /\s/.test(text[end - 1])) end--;
      out.push(withContext(text, start, end, { colour, ...rest }));
    } else if (a.comment && at.rect.length === 4 && chars.length) {
      // A note: anchored on the empty span at the nearest character to its top left corner.
      // (Markie's own note mark sits just above the text, 5 points left of the anchor.)
      const x = Math.min(at.rect[0], at.rect[2]) + (at.markie === 'note' ? 5 : 0);
      const y = Math.max(at.rect[1], at.rect[3]) - (at.markie === 'note' ? 12 : 0);
      const dist = (ch) => Math.hypot(ch.xc - x, (ch.y + 0.3 * ch.h - y) * 3);
      const best = chars.reduce((m, ch) => (dist(ch) < dist(m) ? ch : m));
      const i = best.xc < x ? best.i + 1 : best.i;
      out.push(withContext(text, i, i, { colour: null, ...rest }));
    }
  }
  return out;
}

function readAnnotations(file) {
  return path.extname(file).toLowerCase() === '.pdf' ? fromPdf(file) : fromDocx(file);
}

module.exports = { readAnnotations, fromDocx, fromPdf };
