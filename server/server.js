// Serves Markie as a web app: the same renderer, with exports done server-side.
// Run: npm run server   (PORT env var, default 3210)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportDocument, stampedName, removeTemp } = require('../core/exporter');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 3210;
const PUBLIC = ['renderer', 'shared', path.join('node_modules', '@toast-ui', 'editor', 'dist')].map((p) => path.join(ROOT, p));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const ALLOWED = {
  font: (v) => typeof v === 'string' && v.length < 64,
  headingScheme: (v) => typeof v === 'string',
  paraScheme: (v) => typeof v === 'string',
  paraNumbering: (v) => typeof v === 'boolean',
  author: (v) => typeof v === 'string' && v.length < 128,
  initials: (v) => typeof v === 'string' && v.length < 16
};

function readBody(req, limit = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('Document too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleExport(req, res) {
  const body = JSON.parse(await readBody(req));
  const kind = body.kind === 'pdf' ? 'pdf' : 'docx';
  const options = {};
  for (const [k, ok] of Object.entries(ALLOWED)) if (body.options && ok(body.options[k])) options[k] = body.options[k];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'markie-web-'));
  try {
    const name = stampedName(path.basename(String(body.docPath || 'Untitled.md')), kind);
    const out = path.join(dir, name);
    await exportDocument(kind, String(body.markdown || ''), out, options);
    res.writeHead(200, {
      'Content-Type': kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${name.replace(/"/g, '')}"`
    });
    res.end(fs.readFileSync(out));
  } finally {
    removeTemp(dir);
  }
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (urlPath === '/') {
    res.writeHead(302, { Location: '/renderer/index.html' });
    return res.end();
  }
  const file = path.normalize(path.join(ROOT, urlPath));
  if (!PUBLIC.some((p) => file.startsWith(p + path.sep)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

http.createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url.startsWith('/renderer/api/export')) return await handleExport(req, res);
    if (req.method === 'GET') return serveStatic(req, res);
    res.writeHead(405);
    res.end();
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(e.message);
  }
}).listen(PORT, () => console.log(`Markie web: http://localhost:${PORT}/`));
