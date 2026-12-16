'use strict';

// Test-only HTTP gateway. The caller provides an owned Unix socket and loopback upstream;
// this module never opens a public listener and never logs request/response content.
const http = require('node:http');

const ROUTES = Object.freeze({
  'POST /api/v1/customers/sessions': true,
  'POST /api/v1/customers/sessions/logout': true,
  'GET /api/v1/customers/me': true,
  'GET /api/v1/customers/me/profile': true,
  'GET /api/v1/customers/me/status': true,
  'GET /api/v1/customers/me/limits': true,
  'GET /api/v1/customers/me/wallets': true,
  'GET /api/v1/customers/me/dashboard': true,
  'GET /api/v1/customers/me/transactions': true,
});
const QUERY_KEYS = new Set(['page', 'limit', 'type', 'q', 'amount', 'status', 'from', 'to']);
const FORBIDDEN_HEADERS = [
  'x-http-method-override', 'x-method-override', 'x-http-method', 'x-original-url',
  'x-rewrite-url', 'x-forwarded-prefix', 'forwarded', 'upgrade', 'transfer-encoding',
];
const MAX_BODY = 4096;
const UNAVAILABLE = JSON.stringify({
  code: 'PHONE_TEST_UNAVAILABLE',
  message: 'Unavailable in this read-only phone test. Transfers, verification and notifications are disabled.',
});

function allowed(method, rawUrl, headers) {
  if (typeof rawUrl !== 'string' || rawUrl.length > 2048 || !/^\/[\x21-\x7e]*$/.test(rawUrl)) return false;
  if (FORBIDDEN_HEADERS.some((key) => headers[key] !== undefined)) return false;
  const i = rawUrl.indexOf('?');
  const pathname = i === -1 ? rawUrl : rawUrl.slice(0, i);
  const query = i === -1 ? '' : rawUrl.slice(i + 1);
  // Match raw path exactly, never decode/normalize potentially ambiguous path forms.
  if (!ROUTES[`${method} ${pathname}`] || /[%\\;#]/.test(pathname)) return false;
  if (!query) return i === -1;
  if (method !== 'GET' || pathname !== '/api/v1/customers/me/transactions' || /[\x00-\x20#]/.test(query)) return false;
  // Refuse invalid percent escapes, duplicate keys and unreviewed query parameters.
  if (/%(?![a-f\d]{2})/i.test(query)) return false;
  const seen = new Set();
  for (const [key, value] of new URLSearchParams(query)) {
    if (!QUERY_KEYS.has(key) || seen.has(key) || value.length > 200 || /[\x00-\x1f\x7f]/.test(value)) return false;
    seen.add(key);
  }
  return seen.size > 0;
}

function deny(res) {
  res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store', connection: 'close' });
  res.end(UNAVAILABLE);
}

function createGateway({ upstreamPort }) {
  if (!Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535) throw new Error('invalid upstream port');
  const server = http.createServer((req, res) => {
    if (!allowed(req.method, req.url, req.headers)) { deny(res); req.resume(); return; }
    const length = Number(req.headers['content-length'] || 0);
    if (!Number.isSafeInteger(length) || length < 0 || length > MAX_BODY || (req.method === 'GET' && length !== 0)) {
      deny(res); req.resume(); return;
    }
    const chunks = [];
    let size = 0;
    let refused = false;
    req.on('data', (part) => {
      size += part.length;
      if (size > MAX_BODY) { refused = true; deny(res); req.destroy(); }
      else chunks.push(part);
    });
    req.on('error', () => { if (!res.headersSent) deny(res); });
    req.on('end', () => {
      if (refused) return;
      const body = Buffer.concat(chunks);
      const headers = { accept: 'application/json', 'content-length': String(body.length) };
      if (req.headers.authorization) headers.authorization = req.headers.authorization;
      if (req.headers['content-type']) headers['content-type'] = req.headers['content-type'];
      const upstream = http.request({ hostname: '127.0.0.1', port: upstreamPort, method: req.method, path: req.url, headers, timeout: 10000 }, (response) => {
        const out = { 'cache-control': 'no-store' };
        if (response.headers['content-type']) out['content-type'] = response.headers['content-type'];
        res.writeHead(response.statusCode || 502, out);
        response.pipe(res);
        response.on('error', () => res.destroy());
      });
      upstream.on('timeout', () => upstream.destroy());
      upstream.on('error', () => {
        if (!res.headersSent) {
          res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ code: 'PHONE_TEST_BACKEND_UNAVAILABLE', message: 'Test service is unavailable.' }));
        } else res.destroy();
      });
      upstream.end(body);
    });
  });
  server.on('upgrade', (req, socket) => socket.destroy());
  server.on('connect', (req, socket) => socket.destroy());
  return server;
}

module.exports = { ROUTES, allowed, createGateway };
