// A static server for the UI tests (playwright.config.mjs starts it): the project folder as it is, no caching. A
// folder without an index.html is answered with a list of its files, as Live Server and http-server do (catalog.js
// listFolder reads art/ that way).
//   node tests/ui/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.argv[2]) || 8150;
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2',
};
createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = normalize(join(root, path));
  if (!file.startsWith(normalize(root))) { res.writeHead(403).end(); return; }
  try {
    if (path.endsWith('/')) {
      try { await stat(join(file, 'index.html')); file = join(file, 'index.html'); } catch {
        const names = await readdir(file);
        res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
        res.end(names.map(n => `<a href="${encodeURIComponent(n)}">${n}</a>`).join('\n'));
        return;
      }
    }
    if (!(await stat(file)).isFile()) throw new Error();
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
}).listen(port, () => console.log(`serving on http://localhost:${port}`));
