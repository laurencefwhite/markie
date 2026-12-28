// Highlights and comments in the PDF export, as PDF annotations that Edge, Acrobat and other
// readers can show, edit and remove.
//
// The PDF is made by Word (or LibreOffice) from the exported .docx, which gives no way to ask
// where a piece of text ended up on the page. So, in the copy of the .docx that is converted,
// markDocx wraps each highlighted or commented run in a hyperlink to a numbered marker address.
// The converter writes one link rectangle per marker, and annotatePdf swaps those links for
// highlight and note annotations.
const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { PDFDocument, PDFName, PDFString, PDFHexString, PDFDict, PDFArray } = require('pdf-lib');
const { COLOURS, NAMES, hexToRgb } = require('../shared/highlights');
const { pageText } = require('./pdf-text');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MARKER = 'https://markie.invalid/m/';
const PARTS = ['document', 'footnotes'];
const EMPTY_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
const BY_WORD = Object.fromEntries(NAMES.map((n) => [COLOURS[n].word, n]));

const wattr = (el, name) => el.getAttributeNS(W, name) || el.getAttribute('w:' + name) || '';
const elements = (el) => Array.from(el.childNodes).filter((c) => c.nodeType === 1);
const escXml = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function readComments(xml) {
  const out = new Map();
  if (!xml) return out;
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  for (const c of Array.from(doc.getElementsByTagNameNS(W, 'comment'))) {
    const paras = Array.from(c.getElementsByTagNameNS(W, 'p')).map((p) => Array.from(p.getElementsByTagNameNS(W, 't'))
      .map((t) => t.textContent).join(''));
    out.set(wattr(c, 'id'), { author: wattr(c, 'author'), date: wattr(c, 'date'), text: paras.join('\n').trim() });
  }
  return out;
}

async function markDocx(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const comments = readComments(zip.file('word/comments.xml') && await zip.file('word/comments.xml').async('string'));
  const segments = [];
  const active = [];
  const covered = {};
  let pending = [];
  let last = null;
  let doc;
  let links;

  const textOf = (run) => Array.from(run.getElementsByTagNameNS(W, 't')).map((t) => t.textContent).join('');

  function addSegment(run, colour, points, link) {
    const n = segments.push({ colour, comments: [...active], points, link });
    active.forEach((id) => { covered[id] += 1; });
    if (colour) {
      const mark = run.getElementsByTagNameNS(W, 'highlight')[0];
      mark.parentNode.removeChild(mark);
    }
    return n;
  }

  // Returns the run as [run, marker number] pieces. A marked run is cut into words, so that
  // each marker stays on one line and gives a tight rectangle; the first character is cut off
  // on its own where it carries a comment that sits on an empty span just before it.
  function segmentRun(run, link) {
    const text = textOf(run);
    if (!text) return [[run, 0]];
    const mark = run.getElementsByTagNameNS(W, 'highlight')[0];
    const colour = (mark && BY_WORD[wattr(mark, 'val')]) || null;
    const points = pending;
    pending = [];
    if (!colour && !active.length && !points.length) {
      last = [run, 0];
      return [last];
    }
    const ts = run.getElementsByTagNameNS(W, 't');
    let parts = [text];
    if (ts.length === 1) {
      parts = text.match(/\S+\s*|\s+/g);
      if (points.length && parts[0].length > 1) parts.splice(0, 1, parts[0][0], parts[0].slice(1));
    }
    const pieces = parts.map((part, i) => {
      let el = run;
      if (i < parts.length - 1) {
        el = run.parentNode.insertBefore(run.cloneNode(true), run);
        el.getElementsByTagNameNS(W, 't')[0].textContent = part;
        el.getElementsByTagNameNS(W, 't')[0].setAttribute('xml:space', 'preserve');
      } else if (parts.length > 1) {
        ts[0].textContent = part;
        ts[0].setAttribute('xml:space', 'preserve');
      }
      return [el, addSegment(el, colour, i ? [] : points, link)];
    });
    last = pieces[pieces.length - 1];
    return pieces;
  }

  function markerLink(n) {
    const h = doc.createElementNS(W, 'w:hyperlink');
    h.setAttributeNS(R, 'r:id', `rIdMm${n}`);
    return h;
  }

  function wrap(run, n) {
    const h = markerLink(n);
    run.parentNode.insertBefore(h, run);
    h.appendChild(run);
  }

  // A link cannot hold another link, so a real hyperlink is cut into pieces: marked runs get a
  // marker link that remembers the real address, and the rest keep a copy of the original link.
  function splitLink(h, target) {
    let plain = null;
    for (const c of elements(h)) {
      const pieces = c.localName === 'r' ? segmentRun(c, target) : [[c, 0]];
      for (const [el, n] of pieces) {
        if (n) {
          const m = markerLink(n);
          h.parentNode.insertBefore(m, h);
          m.appendChild(el);
          plain = null;
        } else {
          if (!plain) plain = h.parentNode.insertBefore(h.cloneNode(false), h);
          plain.appendChild(el);
        }
      }
    }
    h.parentNode.removeChild(h);
  }

  function walk(parent) {
    for (const c of elements(parent)) {
      const name = c.localName;
      if (name === 'commentRangeStart') {
        active.push(wattr(c, 'id'));
        covered[wattr(c, 'id')] = 0;
        parent.removeChild(c);
      } else if (name === 'commentRangeEnd') {
        const id = wattr(c, 'id');
        const i = active.indexOf(id);
        if (i >= 0) {
          active.splice(i, 1);
          if (!covered[id]) pending.push(id);
        }
        parent.removeChild(c);
      } else if (name === 'r') {
        if (c.getElementsByTagNameNS(W, 'commentReference').length) parent.removeChild(c);
        else for (const [run, n] of segmentRun(c, null)) if (n) wrap(run, n);
      } else if (name === 'hyperlink') {
        const target = links[c.getAttributeNS(R, 'id') || c.getAttribute('r:id')];
        if (target) splitLink(c, target);
      } else if (!/Pr$|^del$/.test(name)) {
        walk(c);
      }
    }
  }

  // The body and the footnotes are separate parts of the file, each with its own list of link targets.
  for (const part of PARTS) {
    const name = `word/${part}.xml`;
    const relsName = `word/_rels/${part}.xml.rels`;
    if (!zip.file(name)) continue;
    doc = new DOMParser().parseFromString(await zip.file(name).async('string'), 'text/xml');
    let rels = zip.file(relsName) ? await zip.file(relsName).async('string') : EMPTY_RELS;
    links = {};
    rels.replace(/<Relationship\b[^>]*>/g, (m) => {
      const id = /\bId="([^"]*)"/.exec(m);
      const target = /\bTarget="([^"]*)"/.exec(m);
      if (id && target && /relationships\/hyperlink"/.test(m)) links[id[1]] = target[1].replace(/&amp;/g, '&');
      return m;
    });
    const before = segments.length;
    last = null;
    walk(doc.documentElement);

    // A comment on an empty span at the very end of the text sits after the last run.
    if (pending.length && last) {
      if (!last[1]) {
        last[1] = segments.push({ colour: null, comments: [], points: [], link: null });
        wrap(last[0], last[1]);
      }
      const seg = segments[last[1] - 1];
      seg.points.push(...pending);
      seg.pointsAtEnd = true;
    }
    pending = [];
    if (segments.length === before) continue;
    const added = segments.slice(before).map((s, i) => `<Relationship Id="rIdMm${before + i + 1}" Type="${R}/hyperlink" `
      + `Target="${MARKER}${before + i + 1}" TargetMode="External"/>`).join('');
    zip.file(relsName, rels.replace(/<\/Relationships>|<Relationships([^>]*)\/>/, (m, attrs) => (attrs === undefined
      ? `${added}</Relationships>` : `<Relationships${attrs}>${added}</Relationships>`)));
    zip.file(name, new XMLSerializer().serializeToString(doc));
  }
  return {
    count: segments.length, segments, comments,
    buffer: segments.length ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : buffer
  };
}

// Rectangles on one line that touch become one, so each line of a highlight is a single quad.
function mergeRects(rects) {
  const mid = (r) => (r.y1 + r.y2) / 2;
  const lines = [];
  for (const r of [...rects].sort((a, b) => mid(b) - mid(a))) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(mid(line[0]) - mid(r)) < 3) line.push(r);
    else lines.push([r]);
  }
  const out = [];
  for (const line of lines) {
    let prev = null;
    for (const r of line.sort((a, b) => a.x1 - b.x1)) {
      if (prev && r.x1 <= prev.x2 + 1) {
        prev.x2 = Math.max(prev.x2, r.x2);
        prev.y1 = Math.min(prev.y1, r.y1);
        prev.y2 = Math.max(prev.y2, r.y2);
      } else {
        prev = { ...r };
        out.push(prev);
      }
    }
  }
  return out;
}

const num = (n) => Number(n.toFixed(2));

// Word's rectangle for a link is about 2 points wider than its text at each end, and takes in
// the paragraph spacing above or below the line. This trims it to the characters it covers:
// from just under the baseline to the top of the letters. A rectangle over no character (a
// space left at the end of a line) is dropped.
function fitToText(r, chars) {
  if (!chars.length) return r;
  const pad = Math.min(1.9, (r.x2 - r.x1) * 0.3);
  const hit = chars.filter((c) => c.xc >= r.x1 + pad && c.xc <= r.x2 - pad && c.y >= r.y1 - 1 && c.y <= r.y2);
  if (!hit.length) return null;
  const tall = hit.reduce((a, c) => (c.h > a.h ? c : a));
  return {
    ...r, x1: Math.min(...hit.map((c) => c.x1)), x2: Math.max(...hit.map((c) => c.x2)),
    y1: Math.max(r.y1, tall.y - 0.25 * tall.h), y2: Math.min(r.y2, tall.y + 0.85 * tall.h)
  };
}

async function annotatePdf(bytes, marked) {
  const pdf = await PDFDocument.load(bytes);
  const { context } = pdf;
  const pages = pdf.getPages();
  const hits = new Map();
  const text = await pageText(bytes).catch(() => []);

  pages.forEach((page, pi) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const dict = annots.lookupMaybe(i, PDFDict);
      const action = dict && dict.lookupMaybe(PDFName.of('A'), PDFDict);
      const uri = action && action.lookup(PDFName.of('URI'));
      const address = uri && (uri.decodeText ? uri.decodeText() : String(uri));
      if (!address || !address.startsWith(MARKER)) continue;
      const n = parseInt(address.slice(MARKER.length), 10);
      const seg = marked.segments[n - 1];
      if (!seg) continue;
      // A link that runs over a line break has one quadrilateral per line; otherwise only a rectangle.
      const quads = dict.lookupMaybe(PDFName.of('QuadPoints'), PDFArray);
      const v = (quads || dict.lookup(PDFName.of('Rect'), PDFArray)).asArray().map((x) => x.asNumber());
      const boxes = [];
      for (let q = 0; q + (quads ? 8 : 4) <= v.length; q += quads ? 8 : 4) {
        const xs = quads ? [v[q], v[q + 2], v[q + 4], v[q + 6]] : [v[q], v[q + 2]];
        const ys = quads ? [v[q + 1], v[q + 3], v[q + 5], v[q + 7]] : [v[q + 1], v[q + 3]];
        boxes.push({ page: pi, x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) });
      }
      if (!hits.has(n)) hits.set(n, []);
      hits.get(n).unshift(...boxes.filter((b) => b.x2 - b.x1 > 0.5 && b.y2 - b.y1 > 0.5).map((b) => fitToText(b, text[pi] ? text[pi].chars : [])).filter(Boolean));
      if (seg.link) action.set(PDFName.of('URI'), PDFString.of(seg.link));
      else annots.remove(i);
    }
  });

  const rectsOf = (ns) => ns.flatMap((n) => hits.get(n) || []);
  const meta = (c) => {
    const out = {};
    if (!c) return out;
    if (c.text) out.Contents = PDFHexString.fromText(c.text);
    if (c.author) out.T = PDFHexString.fromText(c.author);
    const d = new Date(c.date);
    if (c.date && !isNaN(d)) {
      out.M = PDFString.fromDate(d);
      out.CreationDate = PDFString.fromDate(d);
    }
    return out;
  };
  let serial = 0;
  const add = (pi, dict) => {
    serial += 1;
    pages[pi].node.addAnnot(context.register(context.obj({
      Type: 'Annot', F: 4, NM: PDFString.of(`markie-${serial}`), ...dict
    })));
  };

  // kind is 'comment' for a comment whose text has no highlight of its own, so that
  // an import of this PDF does not turn the comment's span into a highlight.
  // hidden is for a second comment on text that already has its highlight drawn.
  function addHighlight(ns, colour, comment, kind, hidden) {
    const rgb = hexToRgb(COLOURS[colour].rgb).map((v) => num(v / 255));
    const byPage = new Map();
    for (const r of rectsOf(ns)) byPage.set(r.page, [...(byPage.get(r.page) || []), r]);
    let first = true;
    for (const [pi, rects] of byPage) {
      const lines = mergeRects(rects);
      const box = [Math.min(...lines.map((r) => r.x1)), Math.min(...lines.map((r) => r.y1)),
        Math.max(...lines.map((r) => r.x2)), Math.max(...lines.map((r) => r.y2))].map(num);
      const ops = hidden ? '' : `/GS gs ${rgb.join(' ')} rg ` + lines.map((r) => [r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1].map(num).join(' ') + ' re').join(' ') + ' f';
      const ap = context.register(context.stream(ops, {
        Type: 'XObject', Subtype: 'Form', BBox: box,
        Resources: { ExtGState: { GS: { Type: 'ExtGState', BM: 'Multiply' } } }
      }));
      add(pi, {
        Subtype: 'Highlight', Rect: box, C: rgb, AP: { N: ap },
        QuadPoints: lines.flatMap((r) => [r.x1, r.y2, r.x2, r.y2, r.x1, r.y1, r.x2, r.y1]).map(num),
        Markie: PDFString.of(kind), ...(hidden ? { CA: 0 } : {}), ...meta(first ? comment : null)
      });
      first = false;
    }
    return byPage.size > 0;
  }

  function addNote(n, atEnd, comment) {
    const r = (hits.get(n) || [])[atEnd ? (hits.get(n) || []).length - 1 : 0];
    if (!r) return;
    // A small note mark just above the text, at the point the comment is anchored to.
    const x = num((atEnd ? r.x2 : r.x1) - 5);
    const y = num(r.y2 - 2);
    const ops = `1 0.82 0 rg 0.35 0.3 0 RG 0.6 w ${x + 0.5} ${y + 3} 9 6.5 re B `
      + `${x + 2} ${y + 3} m ${x + 2} ${y + 0.5} l ${x + 5} ${y + 3} l B`;
    const box = [x, y, x + 10, y + 10].map(num);
    const ap = context.register(context.stream(ops, { Type: 'XObject', Subtype: 'Form', BBox: box }));
    add(r.page, {
      Subtype: 'Text', Name: 'Comment', C: [1, 0.82, 0], Markie: PDFString.of('note'),
      Rect: box, AP: { N: ap }, ...meta(comment)
    });
  }

  const used = new Set();
  const all = marked.segments.map((s, i) => i + 1);
  for (const [id, comment] of marked.comments) {
    const point = all.find((n) => marked.segments[n - 1].points.includes(id));
    if (point) {
      addNote(point, marked.segments[point - 1].pointsAtEnd, comment);
      continue;
    }
    const segs = all.filter((n) => marked.segments[n - 1].comments.includes(id) && hits.has(n));
    const free = segs.filter((n) => !used.has(n));
    if (!free.length) {
      if (segs.length) addHighlight(segs, 'yellow', comment, 'comment', true);
      continue;
    }
    const colourOf = (n) => marked.segments[n - 1].colour;
    const pick = free.some((n) => !colourOf(n)) ? null : colourOf(free[0]);
    const chosen = free.filter((n) => colourOf(n) === pick);
    chosen.forEach((n) => used.add(n));
    addHighlight(chosen, pick || 'yellow', comment, pick ? 'highlight' : 'comment');
  }

  let run = [];
  const flush = () => {
    if (run.length) addHighlight(run, marked.segments[run[0] - 1].colour, null, 'highlight');
    run = [];
  };
  for (const n of all) {
    const colour = marked.segments[n - 1].colour;
    if (!colour || used.has(n)) {
      flush();
      continue;
    }
    if (run.length && marked.segments[run[0] - 1].colour !== colour) flush();
    run.push(n);
  }
  flush();

  return Buffer.from(await pdf.save());
}

module.exports = { markDocx, annotatePdf, readComments };
