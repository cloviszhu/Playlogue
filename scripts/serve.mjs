import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'));
const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
};
http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let file;
    try {
      file = path.resolve(
        root,
        '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname),
      );
    } catch {
      res.writeHead(400).end();
      return;
    }
    const relative = path.relative(root, file);
    if (
      relative.startsWith('..') ||
      path.isAbsolute(relative) ||
      relative.split(path.sep).some((p) => p.startsWith('.')) ||
      !['index.html', 'toolkit.css', 'client', 'shared', 'fixtures'].includes(
        relative.split(path.sep)[0],
      )
    ) {
      res.writeHead(404).end();
      return;
    }
    fs.readFile(file, (e, b) => {
      if (e) {
        res.writeHead(404).end();
        return;
      }
      res
        .writeHead(200, {
          'Content-Type': types[path.extname(file)] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        })
        .end(b);
    });
  })
  .listen(4174, '127.0.0.1', () => console.log('Playlogue local fixture: http://127.0.0.1:4174'));
