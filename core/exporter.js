const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { postProcess } = require('./docx-post');
const { markDocx, annotatePdf } = require('./pdf-annotate');
const JSZip = require('jszip');
const { PDFDocument } = require('pdf-lib');

const DEFAULT_TEMPLATE = path.join(__dirname, '..', 'templates', 'reference.docx');
const PANDOC = process.env.MARKIE_PANDOC || 'pandoc';
const STRIP_STYLES = process.env.MARKIE_STRIP_STYLES ||
  path.join(os.homedir(), '.claude', 'tools', 'docx_strip_unused_styles.py');
const PYTHON = process.env.MARKIE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const READER = 'markdown+fancy_lists+footnotes+pipe_tables+task_lists+strikeout+mark';
const FILTER = path.join(__dirname, 'docx-export.lua');
const HEADING_WITH_ATTRS = /^(#{1,6}\s+.*?)\s*\{([^}]*)\}\s*$/;

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.message = `${path.basename(cmd)} failed: ${(stderr || err.message).toString().trim()}`;
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

// The WYSIWYG editor writes soft line breaks as <br>, which pandoc drops from docx output.
function normaliseMarkdown(md) {
  return md.split('\n').map((line) => (line.trimStart().startsWith('|')
    ? line.replace(/<br\s*\/?>/gi, ' ')
    : line.replace(/<br\s*\/?>/gi, '\\\n'))).join('\n');
}

// pandoc's docx writer ignores {-} / {.unnumbered}, so give those headings a known id
// (which pandoc writes as a bookmark) for docx-post to switch their numbering off.
function tagUnnumbered(md) {
  const ids = [];
  let fence = false;
  const out = md.split('\n').map((line) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && HEADING_WITH_ATTRS.exec(line);
    if (!m) return line;
    const tokens = m[2].trim().split(/\s+/);
    if (!tokens.some((t) => t === '-' || t === '.unnumbered')) return line;
    let id = tokens.find((t) => t.startsWith('#'));
    if (!id) {
      id = `#mm-unnumbered-${ids.length + 1}`;
      tokens.unshift(id);
    }
    ids.push(id.slice(1));
    return `${m[1]} {${tokens.join(' ')}}`;
  });
  return { markdown: out.join('\n'), unnumberedIds: ids };
}

// Word can hold the temporary .docx briefly after converting it; a failed clean-up must not fail the export.
function removeTemp(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (e) { /* left for the OS temp cleaner */ }
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'markie-'));
}

async function markdownToDocx(markdown, outPath, opts = {}) {
  const template = opts.templatePath && fs.existsSync(opts.templatePath) ? opts.templatePath : DEFAULT_TEMPLATE;
  const dir = tempDir();
  try {
    const inPath = path.join(dir, 'in.md');
    const rawPath = path.join(dir, 'raw.docx');
    const tagged = tagUnnumbered(normaliseMarkdown(markdown));
    fs.writeFileSync(inPath, tagged.markdown, 'utf8');
    const args = [inPath, `--from=${READER}`, '--to=docx', `--reference-doc=${template}`, '--wrap=none', `--lua-filter=${FILTER}`, '-o', rawPath];
    if (opts.baseDir) args.push(`--resource-path=${opts.baseDir}`);
    await run(PANDOC, args, { cwd: opts.baseDir || dir });
    const buffer = await postProcess(fs.readFileSync(rawPath), { ...opts, unnumberedIds: tagged.unnumberedIds });
    writeOut(outPath, () => fs.writeFileSync(outPath, buffer));
    if (opts.stripStyles !== false && fs.existsSync(STRIP_STYLES)) {
      await run(PYTHON, ['-I', STRIP_STYLES, outPath]).catch(() => {});
    }
    return outPath;
  } finally {
    removeTemp(dir);
  }
}

function findSoffice() {
  const candidates = process.platform === 'win32'
    ? ['C:\\Program Files\\LibreOffice\\program\\soffice.exe', 'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe']
    : ['/usr/bin/soffice', '/usr/local/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice'];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

async function docxToPdf(docxPath, pdfPath) {
  if (process.platform === 'win32' && process.env.MARKIE_PDF_ENGINE !== 'libreoffice') {
    try {
      await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        path.join(__dirname, 'word_to_pdf.ps1'), '-In', docxPath, '-Out', pdfPath], { timeout: 180000 });
      if (fs.existsSync(pdfPath)) return pdfPath;
    } catch (e) {
      if (!findSoffice()) throw e;
    }
  }
  const soffice = findSoffice();
  if (!soffice) throw new Error('PDF export needs Microsoft Word (Windows) or LibreOffice.');
  const outDir = path.dirname(docxPath);
  await run(soffice, ['--headless', '--convert-to', 'pdf', '--outdir', outDir, docxPath], { timeout: 180000 });
  fs.renameSync(path.join(outDir, path.basename(docxPath, '.docx') + '.pdf'), pdfPath);
  return pdfPath;
}

// Word leaves the PDF's title and author empty, so they are copied from the Word file.
async function copyProperties(docxPath, pdfPath) {
  const zip = await JSZip.loadAsync(fs.readFileSync(docxPath));
  const core = zip.file('docProps/core.xml') ? await zip.file('docProps/core.xml').async('string') : '';
  const value = (tag) => {
    const m = new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(core);
    return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim() : '';
  };
  const title = value('dc:title');
  const author = value('dc:creator');
  if (!title && !author) return;
  const pdf = await PDFDocument.load(fs.readFileSync(pdfPath), { updateMetadata: false });
  if (title) pdf.setTitle(title);
  if (author) pdf.setAuthor(author);
  fs.writeFileSync(pdfPath, await pdf.save());
}

function writeOut(target, write) {
  try {
    write();
  } catch (e) {
    if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) {
      throw new Error(`Cannot write ${path.basename(target)} – it may be open in another program. Close it or choose another name.`);
    }
    throw e;
  }
}

async function markdownToPdf(markdown, outPath, opts = {}) {
  const dir = tempDir();
  try {
    const docx = path.join(dir, path.basename(outPath, path.extname(outPath)) + '.docx');
    const pdf = path.join(dir, 'out.pdf');
    await markdownToDocx(markdown, docx, opts);
    // Highlights and comments go into the PDF as annotations (see pdf-annotate.js).
    const marked = await markDocx(fs.readFileSync(docx));
    if (marked.count) fs.writeFileSync(docx, marked.buffer);
    await docxToPdf(docx, pdf);
    if (marked.count) fs.writeFileSync(pdf, await annotatePdf(fs.readFileSync(pdf), marked));
    await copyProperties(docx, pdf);
    writeOut(outPath, () => fs.copyFileSync(pdf, outPath));
    return outPath;
  } finally {
    removeTemp(dir);
  }
}

function exportDocument(kind, markdown, outPath, opts) {
  return kind === 'pdf' ? markdownToPdf(markdown, outPath, opts) : markdownToDocx(markdown, outPath, opts);
}

function stampedName(docPath, ext) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const stem = docPath ? path.basename(docPath, path.extname(docPath)) : 'Untitled';
  return `${stem}_${stamp}.${ext}`;
}

module.exports = { removeTemp, exportDocument, markdownToDocx, markdownToPdf, stampedName, DEFAULT_TEMPLATE };
