'use strict';
// Actual Expo web UI through a host-loopback-only proxy to the isolated Unix gateway.
// No screenshots, captures, public ports, provider calls or finance actions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function start(command, args, env) {
  const proc = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  proc.stdout.on('data', (c) => { logs += c; });
  proc.stderr.on('data', (c) => { logs += c; });
  const exited = new Promise((resolve) => proc.once('exit', resolve));
  return { proc, exited, output: () => logs, waitFor: (marker, timeout) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('offline helper timeout')), timeout);
    function check() { if (logs.includes(marker)) { clearTimeout(timer); proc.stdout.off('data', check); resolve(); } }
    proc.stdout.on('data', check); proc.once('exit', () => { clearTimeout(timer); reject(new Error('offline helper exited')); }); check();
  }) };
}
async function stop(helper, marker) {
  if (!helper) return;
  const pid = Number(helper.output().match(new RegExp(`${marker}=(\\d+)`))?.[1]);
  if (pid > 1) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  else { try { helper.proc.kill('SIGTERM'); } catch {} }
  await helper.exited;
}

test('actual Customer App web login and home through gateway', { timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a20browser-'));
  fs.chmodSync(dir, 0o700);
  let sandbox, metro, browser, server;
  let instance;
  const seen = new Set();
  try {
    assert.ok(fs.existsSync('/tmp/chromium'), 'pre-existing local browser required');
    sandbox = start('sh', [path.join(root, 'scripts/arena20-phone-offline.sh')], { PATH: process.env.PATH, ARENA20_PHONE_CONFIRM: 'read-only-offline-test' });
    await sandbox.waitFor('PHONE_READY_READ_ONLY', 140000);
    const socket = sandbox.output().match(/PHONE_GATEWAY_SOCKET=(\/tmp\/a20phone-[A-Za-z0-9]+\/gateway\.sock)/)?.[1];
    assert.ok(socket); instance = path.dirname(socket);
    const fixture = JSON.parse(fs.readFileSync(path.join(instance, 'phone-fixture.json'), 'utf8'));
    server = http.createServer((req, res) => {
      const isApi = req.url.startsWith('/api/v1/');
      const upstream = http.request({ socketPath: isApi ? socket : path.join(dir, 'metro.sock'), method: req.method, path: req.url, headers: req.headers }, (reply) => {
        if (isApi) {
          const raw = req.url.split('?')[0];
          if (/^\/api\/v1\/customers\/(?:sessions|me|me\/profile|me\/limits|me\/dashboard|me\/kyc|me\/transactions)$/.test(raw)) seen.add(`${req.method} ${raw} ${reply.statusCode}`);
        }
        res.writeHead(reply.statusCode || 502, reply.headers); reply.pipe(res);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(503); res.end(); });
      req.pipe(upstream);
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const parentNetns = fs.readlinkSync('/proc/self/ns/net');
    const sh = 'set -eu; ip link set lo up; exec setpriv --no-new-privs --bounding-set=-all --inh-caps=-all --ambient-caps=-all /usr/bin/env -i PATH=/usr/bin:/bin ARENA20_PARENT_NETNS="$1" ARENA20_BROWSER_DIR="$2" ARENA20_BROWSER_ORIGIN="$3" "$4" "$5"';
    metro = start('unshare', ['-U', '-n', '-c', '--keep-caps', '--kill-child=SIGTERM', 'sh', '-c', sh, 'phone-browser', parentNetns, dir, origin, process.execPath, path.join(root, 'scripts/arena20-phone-metro-bridge.cjs')], { PATH: process.env.PATH });
    await metro.waitFor('METRO_READY', 110000);
    const { chromium } = require('playwright-core');
    const sparticuz = (await import(`file://${path.join(root, 'arena20-tools/node_modules/@sparticuz/chromium/build/index.js')}`)).default;
    browser = await chromium.launch({ executablePath: '/tmp/chromium', args: [...sparticuz.args, '--no-sandbox'], timeout: 60000,
      env: { PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir, LD_LIBRARY_PATH: '/tmp/al2023/lib' } });
    const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      return url.origin === origin ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.getByText('Create account', { exact: true }).first().waitFor({ timeout: 120000 });
    await page.getByText('Sign in', { exact: true }).first().click();
    await page.getByPlaceholder('e.g. 08012345678').fill(fixture.identifier);
    await page.getByPlaceholder('••••••').fill(fixture.password);
    await page.getByTestId('login-submit').click();
    await page.getByText('Add money', { exact: true }).first().waitFor({ timeout: 45000 });
    await page.getByText('Available balance', { exact: true }).first().waitFor({ timeout: 45000 });
    await page.getByText('No transactions yet', { exact: true }).first().waitFor({ timeout: 45000 });
    assert.match(await page.getByLabel('Balance', { exact: true }).first().innerText(), /0[.,]00/);
    await page.getByLabel('Open transaction history').click();
    await page.getByText('Your first transaction starts here', { exact: true }).first().waitFor({ timeout: 30000 });
    await page.getByRole('tab', { name: 'Profile' }).click();
    await page.getByText('Offline Test Customer', { exact: true }).last().waitFor({ timeout: 30000 });
    assert.ok(seen.has('GET /api/v1/customers/me/profile 200'));
    assert.ok(seen.has('POST /api/v1/customers/sessions 200'));
    assert.ok(seen.has('GET /api/v1/customers/me/dashboard 200'));
    assert.ok(seen.has('GET /api/v1/customers/me/transactions 200'));
    console.log(`BROWSER_STATUS ${[...seen].sort().join('; ')}`);
    await context.close();
  } finally {
    if (browser) await browser.close();
    if (metro) await stop(metro, 'METRO_HELPER_PID');
    if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
    if (sandbox) await stop(sandbox, 'PHONE_LAUNCHER_PID');
    if (instance) {
      assert.match(sandbox.output(), /PHONE_RUNTIME_SAFETY_OK/);
      assert.match(sandbox.output(), /PHONE_CLEANUP_COMPLETE/);
      assert.equal(fs.existsSync(instance), false);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
