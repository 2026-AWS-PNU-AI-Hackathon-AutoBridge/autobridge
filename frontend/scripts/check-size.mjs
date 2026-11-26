import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
const html = fs.readFileSync('dist/index.html', 'utf8');
const visited = new Set();
let bytes = 0;
function add(file) {
  if (visited.has(file)) return;
  visited.add(file);
  const text = fs.readFileSync(file, 'utf8');
  bytes += gzipSync(text).length;
  for (const m of text.matchAll(/from\s*["']\.\/([^"']+\.js)["']/g))
    add(path.join(path.dirname(file), m[1]));
}
for (const m of html.matchAll(/src="\/([^" ]+\.js)"/g)) add('dist/' + m[1]);
console.log(`Initial JS gzip: ${(bytes / 1024).toFixed(1)} KiB / 300 KiB`);
if (bytes > 300 * 1024) process.exit(1);
