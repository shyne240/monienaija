'use strict';
// Offline test helper: Metro TCP is inside a loopback-only network namespace.
// Only a private Unix socket bridges the test runner to Metro. No public listener.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { assertNetworkNamespace } = require('./arena20-phone-sandbox.cjs');
const root = path.resolve(__dirname, '..');
let metro;
let server;
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  if (server) { server.closeAllConnections?.(); server.close(); }
  if (metro && metro.exitCode === null) {
    try { process.kill(-metro.pid, 'SIGTERM'); } catch {}
    await Promise.race([new Promise((r) => metro.once('exit', r)), new Promise((r) => setTimeout(r, 5000))]);
    try { process.kill(-metro.pid, 'SIGKILL'); } catch {}
  }
  process.exit(code);
}
process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));
async function main() {
  assertNetworkNamespace();
  const directory = fs.realpathSync(process.env.ARENA20_BROWSER_DIR || '');
  if (!/^a20browser-[A-Za-z0-9]+$/.test(path.basename(directory)) || path.dirname(directory) !== '/tmp') throw Error('invalid temp directory');
  const origin = process.env.ARENA20_BROWSER_ORIGIN || '';
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw Error('invalid loopback test origin');
  process.stdout.write(`METRO_HELPER_PID=${process.pid}\n`);
  const app = path.join(root, 'apps/customer-mobile');
  const cli = require.resolve('@expo/cli/build/bin/cli', { paths: [app] });
  metro = spawn(process.execPath, [cli, 'start', '--web', '--offline', '--port', '8081'], {
    cwd: app, detached: true, stdio: 'ignore',
    env: { PATH: '/usr/bin:/bin', HOME: directory, TMPDIR: directory, CI: '1', EXPO_OFFLINE: '1',
      EXPO_NO_DOTENV: '1', EXPO_PUBLIC_API_URL: origin, EXPO_PUBLIC_PUSH_DISABLED: '1',
      EXPO_PUBLIC_PHONE_READ_ONLY: '1', EXPO_PUSH_TEST_DISABLED: '1' },
  });
  metro.once('exit', () => { if (!stopping) void stop(1); });
  server = http.createServer((req, res) => {
    const upstream = http.request({ hostname: '127.0.0.1', port: 8081, method: req.method, path: req.url, headers: req.headers }, (out) => {
      res.writeHead(out.statusCode || 502, out.headers); out.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(503); res.end(); });
    req.pipe(upstream);
  });
  const socket = path.join(directory, 'metro.sock');
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socket, resolve); });
  fs.chmodSync(socket, 0o600);
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline && !stopping) {
    const ok = await new Promise((resolve) => {
      const req = http.get({ host: '127.0.0.1', port: 8081, path: '/status', timeout: 1000 }, (res) => { res.resume(); resolve(res.statusCode === 200); });
      req.on('timeout', () => req.destroy()); req.on('error', () => resolve(false));
    });
    if (ok) { process.stdout.write('METRO_READY\n'); return; }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error('Metro startup timeout');
}
main().catch(() => { process.stderr.write('METRO_FAILED (details suppressed)\n'); void stop(1); });
