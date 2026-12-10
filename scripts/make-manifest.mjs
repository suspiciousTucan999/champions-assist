// Writes docs/update.json: every file the Android app may download, with its SHA-1 and size.
// The app compares these with its own copies and downloads only what changed.
// usage: node scripts/make-manifest.mjs <docs dir> <lowest app versionCode these files need>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const dir = process.argv[2] || 'docs';
const minApk = parseInt(process.argv[3] || '1', 10) || 1;
// must match Updater.SAFE in the app
const SAFE = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\.(html|js|json|css|png|txt|webmanifest)$/;

function walk(d, pre) {
  const out = [];
  for (const e of fs.readdirSync(d, {withFileTypes: true})) {
    if (e.name.startsWith('.')) continue;
    const rel = pre ? pre + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(d, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

const files = {};
for (const rel of walk(dir, '').sort()) {
  if (rel === 'update.json' || !SAFE.test(rel)) continue;
  const buf = fs.readFileSync(path.join(dir, rel));
  files[rel] = {sha1: crypto.createHash('sha1').update(buf).digest('hex'), size: buf.length};
}
const v = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
const out = {kind: 'champions-assist-update', schema: 1, version: v.version, reg: v.reg, built: v.built, minApk, files};
fs.writeFileSync(path.join(dir, 'update.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`update.json: ${Object.keys(files).length} files, minApk ${minApk}, data ${v.version}`);
