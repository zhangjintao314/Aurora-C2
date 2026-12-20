// Minimal static server + API/WebSocket reverse proxy for previewing the built
// panel without nginx. Production deployments should use deploy/nginx.
//
// Usage: node scripts/serve-frontend.mjs [port] [apiPort]
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'frontend', 'dist');
const port = Number(process.argv[2] || process.env.PORT || 4173);
const apiPort = Number(process.argv[3] || process.env.AURORA_API_PORT || 18080);
const apiHost = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('frontend/dist/index.html not found. Run `npm run build` in frontend first.');
  process.exit(1);
}

function proxyHttp(req, res) {
  const headers = { ...req.headers, host: req.headers.host || `127.0.0.1:${port}` };
  const upstream = http.request(
    { host: apiHost, port: apiPort, method: req.method, path: req.url, headers },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
      upstreamRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('upstream unavailable: ' + err.message);
  });
  req.pipe(upstream);
}

function serveStatic(req, res, urlPath) {
  let relative;
  try {
    relative = decodeURIComponent(urlPath);
  } catch {
    res.writeHead(400);
    res.end('bad request');
    return;
  }
  const candidate = path.resolve(distDir, '.' + relative);
  if (!candidate.startsWith(distDir + path.sep) && candidate !== distDir) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  let filePath = candidate;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    // SPA fallback for client-side routes.
    if (!path.extname(relative)) {
      filePath = path.join(distDir, 'index.html');
    } else {
      res.writeHead(404);
      res.end('not found');
      return;
    }
  }
  const ext = path.extname(filePath).toLowerCase();
  const isHtml = ext === '.html';
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': isHtml ? 'no-store' : 'public, max-age=3600',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url || '/', 'http://localhost').pathname;
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    proxyHttp(req, res);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end('method not allowed');
    return;
  }
  serveStatic(req, res, pathname);
});

server.on('upgrade', (req, socket, head) => {
  const upstream = net.connect(apiPort, apiHost, () => {
    let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    raw += '\r\n';
    upstream.write(raw);
    if (head && head.length) upstream.write(head);
    socket.pipe(upstream);
    upstream.pipe(socket);
  });
  upstream.on('error', () => socket.destroy());
  socket.on('error', () => upstream.destroy());
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Aurora panel preview: http://127.0.0.1:${port} (API -> ${apiHost}:${apiPort})`);
});
