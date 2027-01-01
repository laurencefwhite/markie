const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const JSZip = require('jszip');
const { DOMParser, XMLSerializer } = require('@xmldom/xmldom');
const { NAMES, FROM_WORD } = require('../shared/highlights');

const PANDOC = require('./pandoc-path').pandocPath();
const FILTER = path.join(__dirname, 'docx-import.lua');
// Markdown the editor can display: pipe tables, plain decimal lists, Unicode punctuation.
const WRITER = 'markdown+mark-grid_tables-multiline_tables-simple_tables-fancy_lists-smart-raw_attribute-link_attributes';

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const { dir, name, ext } = path.parse(p);
  for (let i = 1; ; i++) {
    const candidate = path.join(dir, `${name}_${i}${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

// pandoc reads every Word highlight as one colour. In a temporary copy of the .docx, each
// highlight is swapped for a character style named after its colour, which pandoc passes on
// as a custom-style span for docx-import.lua to turn into a highlight of that colour.
async function tagHighlights(docxPath, tempDir) {
  const zip = await JSZip.loadAsync(fs.readFileSync(docxPath));
  let found = false;
  for (const name of ['word/document.xml', 'word/footnotes.xml', 'word/endnotes.xml']) {
    if (!zip.file(name)) continue;
    const doc = new DOMParser().parseFromString(await zip.file(name).async('string'), 'text/xml');
    for (const mark of Array.from(doc.getElementsByTagNameNS(W, 'highlight'))) {
      const colour = FROM_WORD[mark.getAttributeNS(W, 'val') || mark.getAttribute('w:val')];
      const rPr = mark.parentNode;
      if (!colour || rPr.localName !== 'rPr' || !rPr.parentNode || rPr.parentNode.localName !== 'r') continue;
      rPr.removeChild(mark);
      for (const old of Array.from(rPr.getElementsByTagNameNS(W, 'rStyle'))) rPr.removeChild(old);
      const style = doc.createElementNS(W, 'w:rStyle');
      style.setAttributeNS(W, 'w:val', `MarkieHL${colour}`);
      rPr.insertBefore(style, rPr.firstChild);
      found = true;
    }
    if (found) zip.file(name, new XMLSerializer().serializeToString(doc));
  }
  if (!found) return docxPath;
  const styles = NAMES.map((c) => `<w:style w:type="character" w:customStyle="1" w:styleId="MarkieHL${c}">`
    + `<w:name w:val="MarkieHL ${c}"/></w:style>`).join('');
  zip.file('word/styles.xml', (await zip.file('word/styles.xml').async('string')).replace('</w:styles>', `${styles}</w:styles>`));
  const temp = path.join(tempDir, 'import.docx');
  fs.writeFileSync(temp, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  return temp;
}

// Converts a .docx to a new .md beside it (images in <name>_media). The .docx is not modified.
// Comments come in as pandoc comment spans; tracked changes are taken as accepted (docx-import.lua).
async function importDocx(docxPath, opts = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markie-import-'));
  try {
    return await convertDocx(await tagHighlights(docxPath, tempDir), docxPath, opts);
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (e) { /* left for the OS temp cleaner */ }
  }
}

function convertDocx(sourcePath, docxPath, opts) {
  const dir = path.dirname(docxPath);
  const mdPath = uniquePath(path.join(dir, path.basename(docxPath, path.extname(docxPath)) + '.md'));
  const mediaDir = path.basename(mdPath, '.md') + '_media';
  const args = [sourcePath, '--from=docx+styles', '--track-changes=all', `--to=${WRITER}`, '--standalone', '--wrap=none',
    `--lua-filter=${FILTER}`, `--extract-media=${mediaDir}`, '-o', mdPath];
  return new Promise((resolve, reject) => {
    execFile(PANDOC, args, {
      cwd: dir, windowsHide: true, env: { ...process.env, MM_UNLIST: opts.unlistNumbered ? '1' : '0' }
    }, (err, stdout, stderr) => {
      if (err) return reject(new Error(`Word import failed: ${(stderr || err.message).toString().trim()}`));
      resolve(mdPath);
    });
  });
}

module.exports = { importDocx };
