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
    async function request(method, requestPath) {
      return new Promise((resolve, reject) => {
        const req = http.request({ socketPath: socket, method, path: requestPath }, (res) => {
          res.resume(); res.once('end', () => resolve(res.statusCode));
        });
        req.once('error', reject); req.end();
      });
    }
    assert.equal(await request('GET', '/api/v1/customers/me'), 401);
    assert.equal(await request('GET', '/api/v1/customers/me/transactions?page=1&limit=10'), 401);
    assert.equal(await request('POST', '/api/v1/customers/me/transfers'), 503);
    assert.equal(await request('GET', '/api/v1/customers/%6de'), 503);
  } finally {
    pid ||= Number(output.match(/PHONE_LAUNCHER_PID=(\d+)/)?.[1]);
    if (pid) { try { process.kill(pid, 'SIGTERM'); } catch {} }
    else proc.kill('SIGTERM');
    await exited;
  }
  assert.match(output, /PHONE_CLEANUP_COMPLETE/);
  assert.equal(fs.existsSync(instance), false);
  assert.ok(!output.includes('must-not-appear-in-logs'));
  assert.ok(!/accessToken|sessionId|authorization/i.test(output));
});
