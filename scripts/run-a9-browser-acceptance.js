#!/usr/bin/env node
'use strict';

/**
 * Runs the Arena 9 credential browser acceptance.
 *
 * Why this is a script and not three YAML steps
 * ---------------------------------------------
 * The acceptance suite owns the API process: it boots the real AppModule against a disposable
 * database and listens on an *ephemeral* port, precisely so two concurrent runs cannot collide.
 * The Admin Web has to proxy to that exact port. YAML cannot discover a port that does not exist
 * until the suite is already running, so the ordering lives here:
 *
 *   1. start the suite (it boots the API, publishes the port to a file, then waits);
 *   2. wait for that file, then start Vite with ADMIN_WEB_DEV_PROXY_TARGET pointing at it;
 *   3. wait until the suite reports itself ready, then let it drive the browser;
 *   4. when the suite exits, tear Vite down and propagate the suite's exit code.
 *
 * A failure to publish the port, to start Vite, or to reach the API through the proxy aborts the
 * whole thing. Nothing here is best-effort: this script exists to gate a release claim.
 *
 * Usage (CI sets every variable):
 *   node scripts/run-a9-browser-acceptance.js
 */

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const ADMIN_WEB = path.join(ROOT, 'apps', 'admin-web');
const PORT_FILE = process.env.A9_API_PORT_FILE || path.join(ROOT, '.a9-api-port');
const READY_FILE = process.env.A9_READY_FILE || path.join(ROOT, '.a9-browser-ready');
const VITE_LOG = process.env.A9_VITE_LOG || path.join(ROOT, '.a9-vite.log');
const SPEC = 'test/a9-banking-credential-browser.integration.spec.ts';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(message) {
  process.stderr.write(`\nerror: ${message}\n`);
  cleanup();
  process.exit(1);
}

const children = [];
function cleanup() {
  for (const child of children) {
    if (child && child.exitCode === null && !child.killed) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        try {
          child.kill('SIGTERM');
        } catch {
          /* already gone */
        }
      }
    }
  }
}

function removeQuietly(file) {
  try {
    fs.rmSync(file, { force: true });
  } catch {
    /* nothing to remove */
  }
}

let suiteExited = null;
async function waitForFile(file, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (suiteExited !== null) {
      // The suite died before it could publish anything. Waiting out the full timeout would turn a
      // clear startup failure into a five-minute hang, so abort with the real cause instead.
      fail(
        `the acceptance suite exited (code ${suiteExited}) before ${what}; see its output above`,
      );
    }
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    await sleep(500);
  }
  fail(`timed out after ${timeoutMs} ms waiting for ${what} (${file})`);
}

async function waitForHttp(url, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  fail(`timed out after ${timeoutMs} ms waiting for ${what} at ${url}`);
}

async function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function main() {
  // Refuse to run at all if the pieces this gate depends on are absent.
  const chromiumPath = process.env.A9_CHROMIUM_PATH;
  if (!chromiumPath) fail('A9_CHROMIUM_PATH is not set; a real browser binary is required.');
  if (!fs.existsSync(chromiumPath)) fail(`A9_CHROMIUM_PATH does not exist: ${chromiumPath}`);
  if (!fs.existsSync(path.join(ADMIN_WEB, 'node_modules'))) {
    fail('apps/admin-web/node_modules is missing; run `npm ci --prefix apps/admin-web` first.');
  }

  const adminPort = process.env.A9_ADMIN_PORT || String(await findFreePort());
  const adminOrigin = `http://127.0.0.1:${adminPort}`;

  removeQuietly(PORT_FILE);
  removeQuietly(READY_FILE);

  // The governed profile encrypts each secret with `KYC_PROVIDER_ENCRYPTION_KEYRING_JSON`, and the
  // service refuses to store anything without it (503, by design). CI's `.env` leaves it empty, so
  // a throwaway key is generated per run. It encrypts synthetic credentials that are discarded with
  // the disposable database; it is never a deployment key and never persists.
  const keyring =
    process.env.KYC_PROVIDER_ENCRYPTION_KEYRING_JSON &&
    process.env.KYC_PROVIDER_ENCRYPTION_KEYRING_JSON.trim()
      ? process.env.KYC_PROVIDER_ENCRYPTION_KEYRING_JSON
      : JSON.stringify({ v1: crypto.randomBytes(32).toString('base64') });

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: keyring,
    KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION:
      process.env.KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION || 'v1',
    // Sandbox execution is gated on this flag; `decryptForAdapter` refuses a Sandbox profile without
    // it, and the adapter then reports MONNIFY_CREDENTIAL_UNAVAILABLE. There is no Live widening here:
    // LIVE still needs NODE_ENV=production plus BANK_TO_WALLET_PRODUCTION_ENABLED, neither of which
    // this runner sets.
    BANKING_ENABLED: 'true',
    A9_BROWSER_ACCEPTANCE: 'yes',
    A9_CHROMIUM_PATH: chromiumPath,
    A9_ADMIN_ORIGIN: adminOrigin,
    A9_API_PORT_FILE: PORT_FILE,
    A9_READY_FILE: READY_FILE,
    BANKING_DETERMINISTIC_PROVIDER_TRANSPORT: 'deterministic-canned-responses',
  };

  process.stdout.write('→ starting the acceptance suite (it owns the API process)\n');
  const suite = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules', 'jest', 'bin', 'jest.js'),
      '--config',
      'jest.integration.config.js',
      '--runInBand',
      SPEC,
    ],
    { cwd: ROOT, env, stdio: ['ignore', 'inherit', 'inherit'], detached: true },
  );
  children.push(suite);
  suite.on('exit', (exitCode, signal) => {
    suiteExited = exitCode === null ? (signal ? 1 : 0) : exitCode;
  });
  suite.on('error', () => {
    suiteExited = 1;
  });

  const apiPort = await waitForFile(PORT_FILE, 300_000, 'the suite to publish its API port');
  const proxyTarget = `http://127.0.0.1:${apiPort}`;
  process.stdout.write(`→ API is on ${proxyTarget}; starting Admin Web on ${adminOrigin}\n`);

  const viteLog = fs.openSync(VITE_LOG, 'w');
  const vite = spawn(
    process.execPath,
    [
      path.join(ADMIN_WEB, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      adminPort,
      '--strictPort',
    ],
    {
      cwd: ADMIN_WEB,
      env: {
        ...process.env,
        // This is the whole point: the browser must reach the suite's API, not another one.
        ADMIN_WEB_DEV_PROXY_TARGET: proxyTarget,
        ADMIN_WEB_DEV_AUTH_MOCK: 'true',
      },
      stdio: ['ignore', viteLog, viteLog],
      detached: true,
    },
  );
  children.push(vite);

  await waitForHttp(`${adminOrigin}/`, 180_000, 'the Admin Web dev server');
  await waitForHttp(`${adminOrigin}/api/v1/health`, 120_000, 'the Admin Web → API proxy');
  process.stdout.write('→ Admin Web is serving and proxying to the acceptance API\n');

  fs.writeFileSync(READY_FILE, new Date().toISOString());

  const code = await new Promise((resolve) => {
    if (suite.exitCode !== null) return resolve(suite.exitCode);
    suite.on('exit', (exitCode, signal) => resolve(exitCode === null ? 1 : exitCode));
    suite.on('error', () => resolve(1));
    void signal;
  });

  if (code !== 0) {
    // Surface the dev-server log: a proxy failure is the most likely cause and the least obvious.
    try {
      process.stderr.write('\n--- Admin Web dev server log ---\n');
      process.stderr.write(fs.readFileSync(VITE_LOG, 'utf8').split('\n').slice(-40).join('\n'));
    } catch {
      /* no log */
    }
  }
  cleanup();
  removeQuietly(PORT_FILE);
  removeQuietly(READY_FILE);
  process.exit(code);
}

process.on('SIGINT', () => {
  cleanup();
  process.exit(130);
});
process.on('SIGTERM', () => {
  cleanup();
  process.exit(143);
});

main().catch((error) => fail(error && error.message ? error.message : String(error)));
