#!/usr/bin/env node
'use strict';

// Runs only inside the isolated Linux network namespace created by the companion script.
// Child stdout/stderr are deliberately suppressed: no request, session, OTP or secret logging.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { REQUIRED, assertConfig, assertNetworkNamespace } = require('./arena20-phone-sandbox.cjs');
const { createGateway } = require('./arena20-phone-gateway.cjs');

const root = path.resolve(__dirname, '..');
let instance = null;
let child = null;
let gateway = null;
let stopping = false;
let childExited = false;
let safetyOk = false;
let safetyFailed = false;

function waitExit(proc, timeout) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { proc.off('exit', onExit); resolve(false); }, timeout);
    function onExit() { clearTimeout(timer); resolve(true); }
    proc.once('exit', onExit);
  });
}

function cleanupOwnedCluster() {
  if (!instance || !fs.existsSync(instance)) return true;
  const dirs = fs.readdirSync(instance).filter((entry) => /^arena20-kyc-[A-Za-z0-9]+$/.test(entry));
  for (const entry of dirs) {
    const cluster = path.join(instance, entry);
    const pgdata = path.join(cluster, 'pgdata');
    if (!fs.existsSync(path.join(cluster, '.kyc-isolated-disposable-cluster'))) return false;
    const pidFile = path.join(pgdata, 'postmaster.pid');
    if (fs.existsSync(pidFile)) {
      const ctl = path.join(root, 'node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl');
      const result = spawnSync(ctl, ['-D', pgdata, '-m', 'fast', '-w', 'stop'], {
        stdio: 'ignore', timeout: 15000, env: { PATH: '/usr/bin:/bin' },
      });
      if (result.status !== 0 && fs.existsSync(pidFile)) return false;
    }
  }
  fs.rmSync(instance, { recursive: true, force: true });
  return !fs.existsSync(instance);
}

async function cleanup(code) {
  if (stopping) return;
  stopping = true;
  if (gateway) {
    gateway.closeAllConnections?.();
    await new Promise((resolve) => gateway.close(() => resolve()));
  }
  if (child && !childExited) {
    child.kill('SIGTERM');
    if (!(await waitExit(child, 12000))) { child.kill('SIGKILL'); await waitExit(child, 5000); }
  }
  const safe = !gateway || (safetyOk && !safetyFailed);
  if (gateway) process.stdout.write(safe ? 'PHONE_RUNTIME_SAFETY_OK\n' : 'PHONE_RUNTIME_SAFETY_UNVERIFIED\n');
  const clean = cleanupOwnedCluster();
  process.stdout.write(clean ? 'PHONE_CLEANUP_COMPLETE\n' : 'PHONE_CLEANUP_INCOMPLETE: inspect owned instance before removal\n');
  process.exit(clean && safe ? code : 1);
}

async function main() {
  assertNetworkNamespace();
  if (process.env.ARENA20_PHONE_CONFIRM !== 'read-only-offline-test') throw new Error('explicit test confirmation missing');
  process.stdout.write(`PHONE_LAUNCHER_PID=${process.pid}\n`);
  instance = fs.mkdtempSync(path.join(os.tmpdir(), 'a20phone-'));
  fs.chmodSync(instance, 0o700);
  const socket = path.join(instance, 'gateway.sock');
  const randomKey = () => crypto.randomBytes(32).toString('base64');
  const env = {
    PATH: '/usr/bin:/bin', HOME: instance, TMPDIR: instance,
    NODE_ENV: 'test', LOG_LEVEL: 'silent', ARENA20_API_PORT: '3000',
    ARENA20_PARENT_NETNS: process.env.ARENA20_PARENT_NETNS,
    TS_NODE_PROJECT: path.join(root, 'tsconfig.json'),
    KYC_OWNERSHIP_KEY_BASE64: randomKey(), KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: JSON.stringify({ v1: randomKey() }),
    ...REQUIRED,
  };
  assertConfig(env);
  const guard = path.join(root, 'test/support/mission-25c-network-guard.cjs');
  child = spawn(process.execPath, ['-r', guard, path.join(root, 'scripts/arena20-boot-api.cjs')], {
    cwd: instance, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.once('exit', () => { childExited = true; if (gateway && !stopping) void cleanup(1); });
  // Classify a few known startup failures, never print raw backend text.
  const classifications = new Set();
  let diagnosticTail = '';
  function classify(chunk) {
    const text = chunk.toString('utf8');
    diagnosticTail = (diagnosticTail + text).slice(-1024);
    if (diagnosticTail.includes('ARENA20_PHONE_SAFETY_OK')) safetyOk = true;
    if (diagnosticTail.includes('ARENA20_PHONE_SAFETY_FAILED')) safetyFailed = true;
    for (const [pattern, label] of [
      [/M25C_TEST_(?:OUTBOUND_NETWORK|DNS|FETCH)_BLOCKED/, 'node-network-guard'],
      [/Cannot find module/, 'missing-module'],
      [/ZodError|Invalid environment|environment validation/i, 'environment-validation'],
      [/EACCES|permission denied/i, 'filesystem-permission'],
      [/EADDRINUSE/, 'port-in-use'],
      [/initdb|pg_ctl|postgresql/i, 'postgres-startup'],
      [/Migration.*failed|migration.*error/i, 'migration-failure'],
      [/Postgres init script failed/, 'initdb-failed'],
      [/Postgres start script failed|Postgres process failed/i, 'postgres-process-failed'],
      [/shared libraries|cannot open shared object/i, 'missing-shared-library'],
      [/getpwuid|user does not exist|effective user/i, 'namespace-user'],
      [/unsupported configuration parameter|invalid configuration/i, 'config-invalid'],
      [/TSError|Unable to compile TypeScript/, 'typescript-compile'],
      [/^Error:.*$/m, 'generic-error'],
      [/\[ExceptionHandler\]/, 'nest-exception'],
      [/ARENA20_API_FAILED/, 'harness-caught-error'],
      [/TS5109/, 'tsconfig-module-resolution'],
      [/TS\d{4}/, 'typescript-diagnostic'],
      [/SQLSTATE|QueryFailedError/, 'database-query'],
      [/Nest can't resolve dependencies/, 'dependency-injection'],
      [/Invalid input|invalid_enum_value|ZodError/, 'schema-validation'],
      [/password authentication failed/, 'database-authentication'],
      [/ECONNREFUSED/, 'connection-refused'],
    ]) if (pattern.test(text)) classifications.add(label);
  }
  child.stderr.on('data', classify);
  child.stdout.on('data', classify);
  child.once('exit', () => {
    if (!stopping) process.stderr.write(`PHONE_BACKEND_EXIT categories=${[...classifications].join(',') || 'unclassified'}\n`);
  });
  await new Promise((resolve, reject) => {
    let pending = '';
    const timeout = setTimeout(() => reject(new Error('backend startup timeout')), 120000);
    function onData(chunk) {
      pending = (pending + chunk.toString('utf8')).slice(-8192);
      if (pending.includes('ARENA20_PHONE_API_READY')) {
        clearTimeout(timeout); child.stdout.off('data', onData); child.stdout.resume(); resolve();
      }
    }
    child.stdout.on('data', onData);
    child.once('error', () => { clearTimeout(timeout); reject(new Error('backend spawn failed')); });
    child.once('exit', () => { clearTimeout(timeout); reject(new Error('backend exited before ready')); });
  });
  if (stopping) return;
  gateway = createGateway({ upstreamPort: 3000 });
  await new Promise((resolve, reject) => { gateway.once('error', reject); gateway.listen(socket, resolve); });
  fs.chmodSync(socket, 0o600);
  process.stdout.write(`PHONE_GATEWAY_SOCKET=${socket}\nPHONE_READY_READ_ONLY\n`);
}

process.on('SIGINT', () => void cleanup(130));
process.on('SIGTERM', () => void cleanup(143));
main().catch(() => { process.stderr.write('PHONE_STARTUP_FAILED (details suppressed)\n'); void cleanup(1); });
