'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const ROOT_DIR = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function getSafeStaticPath(urlPath) {
  const cleanPath = urlPath === '/' ? '/index.html' : urlPath;
  const decoded = decodeURIComponent(cleanPath);
  const resolved = path.resolve(ROOT_DIR, `.${decoded}`);
  const allowedFiles = new Set([
    path.join(ROOT_DIR, 'index.html'),
    path.join(ROOT_DIR, 'production.html'),
    path.join(ROOT_DIR, 'styles.css'),
    path.join(ROOT_DIR, 'charges-config.js'),
    path.join(ROOT_DIR, 'calculator.js'),
    path.join(ROOT_DIR, 'firebase-db.js'),
    path.join(ROOT_DIR, 'app.js'),
  ]);
  if (!allowedFiles.has(resolved)) {
    return null;
  }
  return resolved;
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const filePath = getSafeStaticPath(parsedUrl.pathname);
      if (!filePath) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const data = await fsp.readFile(filePath);
      const ext = path.extname(filePath);
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(data);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.message || 'Internal Server Error');
    }
  });
}

if (require.main === module) {
  const server = createServer();
  server.listen(PORT, HOST, () => {
    console.log(`Dhan Option Calculator & Record running at http://${HOST}:${PORT}`);
  });
}

module.exports = {
  createServer,
};
