import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
const root = process.cwd();
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
};
http
  .createServer(async (req, res) => {
    try {
      const url = decodeURIComponent(req.url.split('?')[0]);
      const p = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
      const relative = path.relative(root, p);
      if (
        !p.startsWith(root + path.sep) ||
        relative.split(/[\\/]/).some((part) => part.startsWith('.') || part === 'node_modules')
      )
        throw Error();
      const data = await fs.readFile(p);
      res.setHeader('Content-Type', types[path.extname(p)] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store');
      res.end(data);
    } catch {
      res.statusCode = 404;
      res.end('Not found');
    }
  })
  .listen(4173, '127.0.0.1', () => console.log('OFMP http://127.0.0.1:4173'));
