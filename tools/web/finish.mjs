// After `expo export -p web`: fits the web build to where it is hosted.
// With WEB_BASE_URL=/unidesc (GitHub Pages) it prefixes the manifest, icons and service worker
// paths, and copies index.html to 404.html so that any address inside the app opens it.
// .nojekyll stops GitHub Pages from hiding the _expo folder.
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';

const base = (process.env.WEB_BASE_URL ?? '').replace(/\/$/, '');
const dist = 'dist';

let html = readFileSync(`${dist}/index.html`, 'utf8');
html = html
  .replaceAll('href="/manifest.json"', `href="${base}/manifest.json"`)
  .replaceAll('href="/icons/', `href="${base}/icons/`)
  .replace("register('/sw.js')", `register('${base}/sw.js', { scope: '${base}/' })`);
writeFileSync(`${dist}/index.html`, html);
copyFileSync(`${dist}/index.html`, `${dist}/404.html`);
writeFileSync(`${dist}/.nojekyll`, '');

const manifest = JSON.parse(readFileSync(`${dist}/manifest.json`, 'utf8'));
manifest.id = manifest.start_url = manifest.scope = `${base}/`;
for (const icon of manifest.icons) icon.src = `${base}${icon.src}`;
writeFileSync(`${dist}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');

console.log(`Web build fitted for ${base || '/'}`);
