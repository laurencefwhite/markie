const fs = require('fs');
const path = require('path');

// MARKIE_PANDOC, then the copy bundled with an installed Markie, then pandoc on PATH.
function pandocPath() {
  if (process.env.MARKIE_PANDOC) return process.env.MARKIE_PANDOC;
  const exe = process.platform === 'win32' ? 'pandoc.exe' : 'pandoc';
  if (process.resourcesPath) {
    const bundled = path.join(process.resourcesPath, 'pandoc', exe);
    if (fs.existsSync(bundled)) return bundled;
  }
  return 'pandoc';
}

module.exports = { pandocPath };
