// The text of each page of a PDF with the position of every character, read with pdf.js.
// Each page is { text, chars }; a char is { i (index in text), x1, x2, xc, y (baseline), h (font height) }.
let lib;

// Rough relative widths of letters in a proportional font, for a font whose widths cannot be read.
function roughWidth(c) {
  if (/[ijl.,;:'|!‘’ ]/.test(c)) return 500;
  if (/[ftrI()[\]\-"“”]/.test(c)) return 650;
  if (/[mwMW—]/.test(c)) return 1600;
  if (/[A-Z@%&]/.test(c)) return 1300;
  return 1000;
}

// pdf.js gives the width of each piece of a line but not of each letter. The letters are laid
// out along the piece in proportion to their widths in the font; the width of a space, which
// Word sets by positioning rather than by the font, takes up whatever is left over.
function charWidths(str, font, width) {
  const map = font && font.toUnicode && font.toUnicode._map;
  let codes = font && font.mmCodes;
  if (map && !codes) {
    codes = new Map();
    map.forEach((u, code) => { if (!codes.has(u)) codes.set(u, code); });
    font.mmCodes = codes;
  }
  const ws = Array.from(str, (c) => {
    const w = codes && codes.has(c) && font.widths ? font.widths[codes.get(c)] : undefined;
    return typeof w === 'number' && w > 0 ? w : roughWidth(c);
  });
  const spaces = Array.from(str).filter((c) => c === ' ').length;
  let total = ws.reduce((a, b) => a + b, 0);
  if (spaces && spaces < ws.length) {
    const solid = ws.reduce((a, w, i) => a + (str[i] === ' ' ? 0 : w), 0);
    const perEm = solid / Math.max(1, ws.length - spaces);
    const scale = width > 0 ? width / total : 0;
    const space = scale ? Math.max(0.2 * perEm, (width / scale - solid) / spaces) : perEm * 0.3;
    for (let i = 0; i < ws.length; i++) if (str[i] === ' ') ws[i] = Math.min(space, perEm);
    total = ws.reduce((a, b) => a + b, 0);
  }
  return ws.map((w) => (w * width) / (total || 1));
}

async function pageText(bytes) {
  lib = lib || await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await lib.getDocument({
    data: new Uint8Array(bytes), verbosity: 0, useSystemFonts: false, isEvalSupported: false, fontExtraProperties: true
  }).promise;
  const pages = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      await page.getOperatorList().catch(() => {});
      const content = await page.getTextContent();
      let text = '';
      const chars = [];
      for (const it of content.items) {
        if (typeof it.str !== 'string') continue;
        const font = it.fontName && page.commonObjs.has(it.fontName) ? page.commonObjs.get(it.fontName) : null;
        const str = Array.from(it.str).length === it.str.length ? it.str : null;
        const widths = str ? charWidths(str, font, it.width) : [];
        let x = it.transform[4];
        const h = it.height || Math.abs(it.transform[3]);
        for (let i = 0; i < it.str.length; i++) {
          const w = str ? widths[i] : it.width / it.str.length;
          chars.push({ i: text.length, x1: x, x2: x + w, xc: x + w / 2, y: it.transform[5], h });
          x += w;
          text += it.str[i];
        }
        if (it.hasEOL) text += ' ';
      }
      pages.push({ text, chars });
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

module.exports = { pageText };
