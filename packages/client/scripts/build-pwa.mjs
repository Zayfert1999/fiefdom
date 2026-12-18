/** Собирает список ресурсов и версию service worker из готового клиента Vite. */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../dist/', import.meta.url);
const template = await readFile(new URL('./worker.txt', import.meta.url), 'utf8');
const files = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => relative(fileURLToPath(root), resolve(entry.parentPath, entry.name)).split(sep).join('/'))
  .filter(path => !path.split('/').some(part => part.startsWith('.')) && !path.endsWith('.map') && path !== 'sw.js')
  .sort();
if (!files.includes('index.html')) throw new Error('В dist отсутствует index.html');

const assets = {};
for (const file of files) {
  const url = file.split('/').map(encodeURIComponent).join('/');
  assets[url] = 'sha256-' + createHash('sha256').update(await readFile(new URL(url, root))).digest('base64');
}
const manifest = JSON.stringify(assets);
const version = createHash('sha256').update(template).update(manifest).digest('hex');
await writeFile(new URL('sw.js', root),
  `const version = "${version}";\nconst assets = ${manifest};\n${template}`);
