'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createGateway, allowed, ROUTES } = require('./arena20-phone-gateway.cjs');
const { assertConfig, assertNetworkNamespace, REQUIRED } = require('./arena20-phone-sandbox.cjs');

function request(port, method, path, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject); req.end(body);
  });
}

test('fail closed if safeguards or isolated namespace missing', () => {
  assert.throws(() => assertConfig({}));
  assertConfig(REQUIRED);
  assert.throws(() => assertConfig({ ...REQUIRED, BANKING_ENABLED: 'true' }));
  assert.throws(() => assertConfig({ ...REQUIRED, MONNIFY_SECRET_KEY: 'test-only' }));
  assert.throws(() => assertNetworkNamespace()); // host network must not pass
});

test('reviewed routes and strict query grammar', () => {
  for (const key of Object.keys(ROUTES)) {
    const [method, path] = key.split(' '); assert.equal(allowed(method, path, {}), true);
  }
  assert.equal(allowed('GET', '/api/v1/customers/me/transactions?page=1&limit=10&q=coffee%20shop&status=SUCCESS', {}), true);
  for (const raw of [
    '/api/v1/customers/me/', '/api/v1/customers//me', '/api/v1/customers/%6de',
    '/api/v1/customers/me;v=1', '/api/v1/customers/x/../me', '/api/v1/customers/me#x',
    '/api/v1/customers/me?foo=bar', '/api/v1/customers/me/transactions?',
    '/api/v1/customers/me/transactions?page=1&page=2',
    '/api/v1/customers/me/transactions?admin=true', '/api/v1/customers/me/transactions?q=%00',
    '/api/v1/customers/me/transactions?q=%zz',
  ]) assert.equal(allowed('GET', raw, {}), false, raw);
  assert.equal(allowed('GET', '/api/v1/customers/me', { 'x-http-method-override': 'POST' }), false);
  assert.equal(allowed('GET', '/api/v1/customers/me', { 'x-original-url': '/other' }), false);
});

test('dummy upstream receives only reviewed operations; blocked responses do not echo input', async (t) => {
  let hits = 0;
  const upstream = http.createServer((req, res) => { hits++; res.writeHead(204); res.end(); });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const gateway = createGateway({ upstreamPort: upstream.address().port });
  await new Promise((r) => gateway.listen(0, '127.0.0.1', r));
  t.after(() => { gateway.close(); upstream.close(); });
  const port = gateway.address().port;
  for (const key of Object.keys(ROUTES)) {
    const [method, path] = key.split(' ');
    assert.equal((await request(port, method, path)).status, 204);
  }
  const before = hits;
  for (const [method, path, headers] of [
    ['POST', '/api/v1/customers/me/transfers', {}],
    ['POST', '/api/v1/customers/me/push-registrations', {}],
    ['POST', '/api/v1/customers/me/kyc', {}],
    ['POST', '/api/v1/customers/me/wallets', {}],
    ['PATCH', '/api/v1/customers/me/profile', {}],
    ['GET', '/api/v1/customers/%6de', {}],
    ['GET', '/api/v1/customers/me', { 'x-http-method-override': 'POST' }],
    ['GET', '/unknown?token=synthetic-secret-marker', {}],
  ]) {
    const res = await request(port, method, path, headers);
    assert.equal(res.status, 503);
    assert.ok(!res.body.includes('synthetic-secret-marker'));
  }
  assert.equal(hits, before);
});
