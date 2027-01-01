// Downloads pandoc into pandoc-bin/<os>-<arch>/ for electron-builder to bundle. pandoc has no
// Windows ARM build, so Windows ARM gets the x64 one, which runs under Windows' x64 emulation.
// Run: node build/fetch-pandoc.js win-x64 win-arm64 mac-x64 mac-arm64
const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

const VERSION = '3.15';
const ASSETS = {
  'win-x64': 'windows-x86_64.zip',
  'win-arm64': 'windows-x86_64.zip',
  'mac-x64': 'x86_64-macOS.zip',
  'mac-arm64': 'arm64-macOS.zip'
};
const KEEP = /(^|\/)(pandoc(\.exe)?|COPYING(\.\w+)?|COPYRIGHT(\.\w+)?)$/;

(async () => {
  const targets = process.argv.slice(2);
  for (const target of targets) {
    const asset = ASSETS[target];
    if (!asset) throw new Error(`Unknown target ${target}`);
    const out = path.join(__dirname, '..', 'pandoc-bin', target);
    const exe = path.join(out, target.startsWith('win') ? 'pandoc.exe' : 'pandoc');
    if (fs.existsSync(exe)) continue;
    const url = `https://github.com/jgm/pandoc/releases/download/${VERSION}/pandoc-${VERSION}-${asset}`;
    console.log(`${target}: ${url}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    fs.mkdirSync(out, { recursive: true });
    for (const entry of Object.values(zip.files)) {
      if (entry.dir || !KEEP.test(entry.name)) continue;
      const file = path.join(out, path.basename(entry.name));
      fs.writeFileSync(file, await entry.async('nodebuffer'));
      if (/pandoc$/.test(file)) fs.chmodSync(file, 0o755);
    }
    fs.writeFileSync(path.join(out, 'SOURCE.txt'),
      `pandoc ${VERSION} is free software under the GNU GPL, version 2 or later (see COPYING).\n` +
      `Its source code: https://github.com/jgm/pandoc/releases/tag/${VERSION}\n`);
    if (!fs.existsSync(exe)) throw new Error(`${target}: no pandoc binary in ${asset}`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
