// Serves dist/pages under /Playlogue/, the path a GitHub Pages project site uses,
// so a local check catches any absolute URL the static demo would break on.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'pages');
const base = '/Playlogue/';
const port = Number(process.env.PORT || 4176);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
};

if (!fs.existsSync(path.join(root, 'index.html'))) {
  console.error('Run `npm run build:pages` first.');
  process.exit(1);
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/' || url.pathname === base.slice(0, -1)) {
      res.writeHead(302, { Location: base }).end();
      return;
    }
    if (!url.pathname.startsWith(base)) {
      res.writeHead(404).end('Not found: the static demo lives under ' + base);
      return;
    }
    const relative = decodeURIComponent(url.pathname.slice(base.length)) || 'index.html';
    const file = path.resolve(root, relative);
    if (path.relative(root, file).startsWith('..')) {
      res.writeHead(404).end();
      return;
    }
    fs.readFile(file, (error, body) => {
      if (error) {
        res.writeHead(404).end();
        return;
      }
      res
        .writeHead(200, {
          'Content-Type': types[path.extname(file)] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        })
        .end(body);
    });
  })
  .listen(port, '127.0.0.1', () =>
    console.log(`Playlogue static demo: http://127.0.0.1:${port}${base}`),
  );
