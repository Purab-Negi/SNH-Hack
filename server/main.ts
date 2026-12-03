/**
 * Production server: serves the built SPA from dist/, the REST API and the sync WebSocket.
 *   npm run build && npm start
 *
 * Environment:
 *   PORT                        port to listen on (default 8787)
 *   CONTINUUM_DATA              directory for workspace event logs (default ./data)
 *   CONTINUUM_ALLOW_RESET=1     enable POST /api/reset (off in production by default)
 *   CONTINUUM_ALLOWED_ORIGINS   extra origins allowed to open the sync WebSocket (comma-separated)
 *   CONTINUUM_NO_FETCH=1        don't poll real data sources
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { attachSync, flushAll, handleApi, serverConfig } from './sync.ts';

const PORT = Number(process.env.PORT ?? 8787);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}
const DIST = path.resolve(process.cwd(), 'dist');
serverConfig.allowReset = process.env.CONTINUUM_ALLOW_RESET === '1';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

/** Defence-in-depth headers for every static response. */
const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
};

function resolveFile(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null; // malformed escape sequence
  }
  const file = path.join(DIST, decoded);
  if (!file.startsWith(DIST + path.sep) && file !== DIST) return null; // path traversal
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  return path.join(DIST, 'index.html'); // SPA fallback
}

const server = http.createServer((req, res) => {
  if (handleApi(req, res)) return;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  const file = resolveFile(new URL(req.url ?? '/', 'http://local').pathname);
  if (!file) {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('Bad request');
    return;
  }
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain' }).end('dist/ not found — run `npm run build` first.');
    return;
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    // Served over HTTPS (directly or behind the host's proxy): tell browsers to never use plain HTTP.
    ...(req.headers['x-forwarded-proto'] === 'https' || (req.socket as { encrypted?: boolean }).encrypted
      ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' }
      : {}),
    'content-type': TYPES[ext] ?? 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(file)
    .on('error', () => res.destroy())
    .pipe(res);
});

server.on('clientError', (_err, socket) => socket.destroy());
attachSync(server);
server.listen(PORT, () => {
  console.info(`Continuum running on http://localhost:${PORT}`);
});

// Graceful shutdown: stop accepting connections, let in-flight requests finish.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    console.info(`${signal} received, shutting down`);
    flushAll(); // buffered log lines reach disk before exit
    server.close(() => process.exit(0));
    server.closeAllConnections?.();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
