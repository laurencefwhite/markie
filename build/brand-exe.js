// Makes node_modules/electron/dist/Markie.exe: a copy of electron.exe carrying Markie's icon and
// name, so Windows shows them in the taskbar, Explorer and "Open with". Run by npm postinstall.
const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.platform !== 'win32') process.exit(0);

const rcedit = require('rcedit');
const root = path.join(__dirname, '..');
const dist = path.join(root, 'node_modules', 'electron', 'dist');
const target = path.join(dist, 'Markie.exe');
const { version } = require('../package.json');

(async () => {
  // The copy is branded in the temp folder and then moved into place: in a folder that a
  // sync client or virus scanner is watching, rcedit cannot write to the file it has just made.
  const work = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'markie-brand-')), 'Markie.exe');
  fs.copyFileSync(path.join(dist, 'electron.exe'), work);
  await rcedit(work, {
    icon: path.join(__dirname, 'icon.ico'),
    'file-version': version,
    'product-version': version,
    'version-string': {
      FileDescription: 'Markie',
      ProductName: 'Markie',
      InternalName: 'Markie',
      OriginalFilename: 'Markie.exe',
      CompanyName: 'Markie'
    }
  });
  fs.copyFileSync(work, target);
  console.log(`Branded ${target}`);
})().catch((e) => {
  console.error(`Could not brand Markie.exe: ${e.message}`);
  process.exit(1);
});
