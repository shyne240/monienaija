'use strict';
// Scoped integration: no financial operations, no provider requests, no fixture sidecar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');

test('isolated real backend, gateway and exact owned cleanup', { timeout: 180000 }, async () => {
  const proc = spawn('sh', [path.join(root, 'scripts/arena20-phone-offline.sh')], {
    cwd: root, env: { PATH: process.env.PATH, ARENA20_PHONE_CONFIRM: 'read-only-offline-test', MONNIFY_SECRET_KEY: 'must-not-appear-in-logs' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let pid;
  let socket;
  let instance;
  let fixture;
  let sessionToken;
  proc.stdout.on('data', (data) => { output += data; });
  proc.stderr.on('data', (data) => { output += data; });
  const exited = new Promise((resolve) => proc.once('exit', (code) => resolve(code)));
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('startup timed out')), 140000);
    function onData() {
      if (!output.includes('PHONE_READY_READ_ONLY')) return;
      clearTimeout(timer); proc.stdout.off('data', onData); resolve();
    }
    proc.stdout.on('data', onData);
    proc.once('exit', () => { clearTimeout(timer); reject(new Error('startup failed')); });
  });
  try {
    await ready;
    pid = Number(output.match(/PHONE_LAUNCHER_PID=(\d+)/)?.[1]);
    socket = output.match(/PHONE_GATEWAY_SOCKET=(\/tmp\/a20phone-[A-Za-z0-9]+\/gateway\.sock)/)?.[1];
    assert.ok(pid > 1 && socket);
    instance = path.dirname(socket);
    const fixtureFile = path.join(instance, 'phone-fixture.json');
    assert.equal(fs.statSync(fixtureFile).mode & 0o777, 0o600);
    fixture = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
    async function request(method, requestPath, { token, body, headers = {} } = {}) {
      return new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : JSON.stringify(body);
        const req = http.request({ socketPath: socket, method, path: requestPath, headers: {
          ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        } }, (res) => {
          const chunks = []; res.on('data', (chunk) => chunks.push(chunk));
          res.once('end', () => { const text = Buffer.concat(chunks).toString(); resolve({ status: res.statusCode, json: text ? JSON.parse(text) : null }); });
        });
        req.once('error', reject); req.end(payload);
      });
    }
    assert.equal((await request('GET', '/api/v1/customers/me')).status, 401);
    const login = await request('POST', '/api/v1/customers/sessions', { body: fixture });
    assert.equal(login.status, 200, 'normal customer sign-in');
    const token = login.json.accessToken;
    sessionToken = token;
    assert.ok(typeof token === 'string' && token.length > 0);
    const paths = [
      '/api/v1/customers/me', '/api/v1/customers/me/profile', '/api/v1/customers/me/status',
      '/api/v1/customers/me/limits', '/api/v1/customers/me/wallets', '/api/v1/customers/me/dashboard',
      '/api/v1/customers/me/transactions?page=1&limit=10',
      '/api/v1/customers/me/transactions?page=1&limit=10&q=coffee',
    ];
    const results = {};
    for (const p of paths) {
      results[p] = await request('GET', p, { token });
      console.log(`READ ${p} ${results[p].status}`);
      assert.equal(results[p].status, 200, p);
    }
    assert.equal(results['/api/v1/customers/me/profile'].json.profile.displayName, 'Offline Test Customer');
    const wallets = results['/api/v1/customers/me/wallets'].json;
    assert.equal(wallets.length, 1); assert.equal(wallets[0].currency, 'NGN'); assert.equal(String(wallets[0].balanceMinor), '0');
    const dashboard = results['/api/v1/customers/me/dashboard'].json;
    assert.equal(String(dashboard.balance.primary.balanceMinor), '0');
    const history = results['/api/v1/customers/me/transactions?page=1&limit=10'].json;
    assert.ok(Array.isArray(history.items)); assert.equal(history.items.length, 0);
    for (const [method, p, headers] of [
      ['POST', '/api/v1/customers/me/transfers', {}], ['POST', '/api/v1/customers/me/banking/account-enquiry', {}],
      ['POST', '/api/v1/customers/me/push-tokens', {}], ['POST', '/api/v1/customers/me/kyc/verify', {}],
      ['POST', '/api/v1/customers/registration/otp', {}], ['POST', '/api/v1/customers/me/activation', {}],
      ['POST', '/api/v1/customers/me/banking/transfers', {}], ['POST', '/api/v1/notifications/send', {}],
      ['POST', '/api/v1/internal/institutions', {}], ['POST', '/api/v1/customers/me/wallets', {}],
      ['PATCH', '/api/v1/customers/me/profile', {}], ['PUT', '/api/v1/customers/me/profile', {}],
      ['GET', '/api/v1/customers/%6de', {}], ['GET', '/api/v1/customers//me', {}],
      ['GET', '/api/v1/customers/me/', {}], ['GET', '/api/v1/customers/me', { 'x-http-method-override': 'POST' }],
      ['GET', '/api/v1/customers/me/transactions?page=1&page=2', {}],
    ]) assert.equal((await request(method, p, { token, headers })).status, 503, `${method} ${p}`);
    assert.equal((await request('POST', '/api/v1/customers/sessions/logout', { token })).status, 200);
    assert.equal((await request('GET', '/api/v1/customers/me', { token })).status, 401);
  } finally {
    pid ||= Number(output.match(/PHONE_LAUNCHER_PID=(\d+)/)?.[1]);
    if (pid) { try { process.kill(pid, 'SIGTERM'); } catch {} }
    else proc.kill('SIGTERM');
    await exited;
  }
  assert.match(output, /PHONE_RUNTIME_SAFETY_OK/);
  assert.match(output, /PHONE_CLEANUP_COMPLETE/);
  assert.equal(fs.existsSync(instance), false);
  assert.ok(!output.includes('must-not-appear-in-logs'));
  assert.ok(!output.includes(fixture.password) && !output.includes(fixture.identifier) && !output.includes(sessionToken));
  assert.ok(!/accessToken|sessionId|authorization/i.test(output));
});
