#!/usr/bin/env node
/**
 * arena20-s1-offline-tests.cjs — Arena session 3be49e6b.
 *
 * Offline proof for the S1 run tools. ZERO network: provider-facing behavior is exercised
 * through mocked http/https/net/tls/dns modules; wrapper behavior through local stub child
 * processes; flag-guard behavior through throwaway fixture files in os.tmpdir().
 *
 * Covers: outbound budget (single approved Dojah sandbox dispatch, pre-transmission refusal,
 * identical TLS options, loopback allowance, DNS/socket grants), configuration safety
 * (CRLF bytes, duplicate/missing rejection, backup integrity, unrelated-change-preserving
 * restore, value-blind output), and wrapper guarantees (try/finally cleanup on success,
 * exception and controlled interruption; process-scoped gates; env-change detection;
 * diagnostic redaction; abrupt-termination inputs).
 *
 * Run: node scripts/arena20-s1-offline-tests.cjs   (exit 0 = all passed)
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');

process.env.S1_OUTBOUND_GUARD_NO_INSTALL = '1'; // require the guard factory without patching globals

const guardModule = require('./arena20-s1-outbound-guard.cjs');
const flagGuard = require('./arena20-s1-flag-guard.cjs');
const wrapper = require('./arena20-s1-run-wrapper.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
const results = [];

function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    results.push({ name, ok: false, error: String(error && error.message) });
    process.stdout.write(`FAIL ${name} :: ${String(error && error.message)}\n`);
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    process.stdout.write(`PASS ${name}\n`);
  } catch (error) {
    results.push({ name, ok: false, error: String(error && error.message) });
    process.stdout.write(`FAIL ${name} :: ${String(error && error.message)}\n`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/* ------------------------------ mocks ------------------------------ */

function makeMocks() {
  const calls = { httpsRequest: [], httpRequest: [], netConnect: [], tlsConnect: [], dns: [] };
  const https = {
    request: (...args) => {
      calls.httpsRequest.push(args);
      return { mock: 'https-request' };
    },
    get: (...args) => {
      calls.httpsRequest.push(args);
      return { mock: 'https-get' };
    },
  };
  const http = {
    request: (...args) => {
      calls.httpRequest.push(args);
      return { mock: 'http-request' };
    },
    get: (...args) => {
      calls.httpRequest.push(args);
      return { mock: 'http-get' };
    },
  };
  const net = {
    connect: (...args) => {
      calls.netConnect.push(args);
      return { mock: 'net-connect' };
    },
    createConnection: (...args) => {
      calls.netConnect.push(args);
      return { mock: 'net-create' };
    },
  };
  const tls = {
    connect: (...args) => {
      calls.tlsConnect.push(args);
      return { mock: 'tls-connect' };
    },
  };
  const dns = {
    lookup: (hostname, ...rest) => {
      calls.dns.push(hostname);
      const cb = rest[rest.length - 1];
      if (typeof cb === 'function') cb(null, [{ address: '93.184.216.34', family: 4 }]);
      return undefined;
    },
    promises: {
      lookup: (hostname) => {
        calls.dns.push(hostname);
        return Promise.resolve([{ address: '93.184.216.34', family: 4 }]);
      },
    },
  };
  return { mocks: { http, https, net, tls, dns }, calls };
}

const APPROVED_OPTIONS = () => ({
  hostname: 'sandbox.dojah.io',
  port: 443,
  servername: 'sandbox.dojah.io',
  path: '/api/v1/kyc/bvn?bvn=22222222222&first_name=Nkiru&last_name=Fictitious&dob=1991-02-01',
  method: 'GET',
  headers: { authorization: 'synthetic-not-a-real-secret', AppId: 'synthetic-app' },
  rejectUnauthorized: true, // must arrive at the original untouched
});

function expectThrow(fn, codeSuffix) {
  let error = null;
  try {
    fn();
  } catch (caught) {
    error = caught;
  }
  assert(error, `expected synchronous throw (${codeSuffix})`);
  assert(
    String(error.code || '').endsWith(codeSuffix),
    `expected code ending ${codeSuffix}, got ${String(error.code)}`,
  );
}

/* ---------------------- A. outbound guard tests ---------------------- */

function outboundGuardTests() {
  check('OG-01 approved dispatch passes through with IDENTICAL options (TLS untouched)', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    const options = APPROVED_OPTIONS();
    const cb = () => {};
    const ret = mocks.https.request(options, cb);
    assert(ret && ret.mock === 'https-request', 'original not invoked');
    assert(calls.httpsRequest.length === 1, 'exactly one underlying call');
    assert(calls.httpsRequest[0][0] === options, 'options object passed by reference (unmodified)');
    assert(options.rejectUnauthorized === true, 'TLS verification flag preserved');
    guard.uninstall();
  });

  check('OG-02 second approved dispatch refused BEFORE transmission (budget = 1)', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    mocks.https.request(APPROVED_OPTIONS(), () => {});
    expectThrow(() => mocks.https.request(APPROVED_OPTIONS(), () => {}), 'OUTBOUND_BUDGET');
    assert(calls.httpsRequest.length === 1, 'underlying request not called a second time');
    guard.uninstall();
  });

  check('OG-03 non-approved path refused (NIN advance)', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    const options = { ...APPROVED_OPTIONS(), path: '/api/v1/kyc/nin/advance?nin=70123456789' };
    expectThrow(() => mocks.https.request(options, () => {}), 'OUTBOUND_REFUSED');
    assert(calls.httpsRequest.length === 0, 'no transmission attempted');
    guard.uninstall();
  });

  check('OG-04 non-GET method to approved path refused', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    const options = { ...APPROVED_OPTIONS(), method: 'POST' };
    expectThrow(() => mocks.https.request(options, () => {}), 'OUTBOUND_REFUSED');
    assert(calls.httpsRequest.length === 0, 'no transmission attempted');
    guard.uninstall();
  });

  check('OG-05 other provider host refused (api.dojah.io) before transmission', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    const options = { ...APPROVED_OPTIONS(), hostname: 'api.dojah.io', servername: 'api.dojah.io' };
    expectThrow(() => mocks.https.request(options, () => {}), 'OUTBOUND_REFUSED');
    assert(calls.httpsRequest.length === 0, 'no transmission attempted');
    guard.uninstall();
  });

  check('OG-06 plain HTTP to non-loopback refused; loopback HTTP allowed', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    expectThrow(() => mocks.http.request({ hostname: 'example.com', path: '/' }, () => {}), 'OUTBOUND_REFUSED');
    assert(calls.httpRequest.length === 0, 'external http not transmitted');
    mocks.http.request({ hostname: '127.0.0.1', port: 3000, path: '/' }, () => {});
    mocks.https.request({ hostname: 'localhost', port: 3000, path: '/', method: 'GET' }, () => {});
    assert(calls.httpRequest.length === 1, 'loopback http allowed');
    assert(calls.httpsRequest.length === 1, 'loopback https allowed');
    guard.uninstall();
  });

  check('OG-07 approved URL-string form allowed; other URL refused', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    mocks.https.request('https://sandbox.dojah.io/api/v1/kyc/bvn?bvn=22222222222&first_name=A&last_name=B&dob=1991-02-01', () => {});
    assert(calls.httpsRequest.length === 1, 'approved URL string passed');
    // /bvn/full is a different operation entirely: refused outright (not merely over-budget).
    expectThrow(() => mocks.https.request('https://sandbox.dojah.io/api/v1/kyc/bvn/full?bvn=22222222222', () => {}), 'OUTBOUND_REFUSED');
    guard.uninstall();
  });

  check('OG-08 DNS: one provider lookup allowed, second refused; external refused; loopback/IP allowed', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    mocks.dns.lookup('sandbox.dojah.io', () => {});
    expectThrow(() => mocks.dns.lookup('sandbox.dojah.io', () => {}), 'OUTBOUND_BUDGET');
    expectThrow(() => mocks.dns.lookup('example.com', () => {}), 'OUTBOUND_REFUSED');
    mocks.dns.lookup('localhost', () => {});
    mocks.dns.lookup('127.0.0.1', () => {});
    assert(calls.dns.filter((h) => h === 'sandbox.dojah.io').length === 1, 'single provider DNS');
    guard.uninstall();
  });

  check('OG-09 direct net/tls connect: external refused without grant; grant is one-shot', () => {
    const { mocks, calls } = makeMocks();
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    expectThrow(() => mocks.net.connect({ host: 'example.com', port: 443 }), 'OUTBOUND_REFUSED');
    expectThrow(() => mocks.tls.connect({ host: 'api.dojah.io', port: 443 }), 'OUTBOUND_REFUSED');
    assert(calls.netConnect.length === 0 && calls.tlsConnect.length === 0, 'nothing transmitted');
    mocks.net.connect({ host: '127.0.0.1', port: 55445 });
    assert(calls.netConnect.length === 1, 'loopback connect allowed');
    // approved https.request issues a one-shot socket grant for sandbox.dojah.io:443
    mocks.https.request(APPROVED_OPTIONS(), () => {});
    mocks.tls.connect({ host: 'sandbox.dojah.io', port: 443 });
    expectThrow(() => mocks.tls.connect({ host: 'sandbox.dojah.io', port: 443 }), 'OUTBOUND_REFUSED');
    assert(calls.tlsConnect.length === 1, 'grant consumed after single use');
    guard.uninstall();
  });

  check('OG-10 guard stats count refusals; uninstall restores originals', () => {
    const { mocks } = makeMocks();
    const originalRequest = mocks.https.request;
    const guard = guardModule.createS1OutboundGuard(mocks);
    guard.install();
    expectThrow(() => mocks.https.request({ hostname: 'evil.example', path: '/' }, () => {}), 'OUTBOUND_REFUSED');
    assert(guard.state.refused === 1, 'refusal counted');
    guard.uninstall();
    assert(mocks.https.request === originalRequest, 'original restored');
  });
}

/* ---------------------- B. flag-guard tests ---------------------- */

const CRLF_FIXTURE = [
  '# owner file with Windows line endings',
  'DOJAH_SECRET_KEY=SuperSecretCrlfFixture123',
  'KYC_CUSTOMER_VERIFICATION_ENABLED=false',
  'KYC_PROVIDER_CONTRACTS_REVIEWED=false',
  'KYC_PROVIDER_LIVE_CALLS_ENABLED=false',
  'DOJAH_VERIFICATION_ENABLED=false',
  'UNRELATED_SETTING=keep-me-exactly',
  '',
].join('\r\n');

function makeFixtureDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's1-flagguard-'));
  const envPath = path.join(dir, '.env');
  fs.writeFileSync(envPath, CRLF_FIXTURE, { mode: 0o600 });
  return { dir, envPath };
}
function runGuard(command, envPath) {
  const result = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'arena20-s1-flag-guard.cjs'), command, envPath],
    { encoding: 'utf8' },
  );
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}
function cleanupDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function flagGuardTests() {
  check('FG-01 backup + verify: intact, value-blind (secret never printed)', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      const backup = runGuard('backup', envPath);
      assert(backup.status === 0, `backup failed: ${backup.stderr}`);
      const verify = runGuard('verify', envPath);
      assert(verify.status === 0, 'verify failed');
      assert(verify.stdout.includes('backup: intact'), `integrity missing: ${verify.stdout}`);
      assert(!verify.stdout.includes('SuperSecretCrlfFixture123'), 'secret leaked to stdout');
      assert(!verify.stderr.includes('SuperSecretCrlfFixture123'), 'secret leaked to stderr');
      for (const key of flagGuard.S1_GATES)
        assert(verify.stdout.includes(`${key}: false`), `gate state missing for ${key}`);
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-02 apply: gates true, CRLF bytes preserved, unrelated line untouched', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      runGuard('backup', envPath);
      const apply = runGuard('apply', envPath);
      assert(apply.status === 0, `apply failed: ${apply.stderr}`);
      const raw = fs.readFileSync(envPath, 'utf8');
      const lines = raw.split('\r\n');
      assert(lines.length === CRLF_FIXTURE.split('\r\n').length, 'line count changed');
      assert(raw.includes('UNRELATED_SETTING=keep-me-exactly'), 'unrelated line changed');
      assert(raw.includes('KYC_CUSTOMER_VERIFICATION_ENABLED=true'), 'gate not applied');
      assert(!/(^|[^\r])\n/.test(raw.replace(/\r\n/g, '')), 'no bare LF introduced outside CRLF');
      assert(!raw.split('\r\n').some((l, i) => l !== CRLF_FIXTURE.split('\r\n')[i] && !l.includes('=true') && l !== '' && !l.startsWith('#') && !l.startsWith('DOJAH_SECRET') && !l.startsWith('UNRELATED')), 'unexpected line edits');
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-03 duplicate gate rejected by backup and apply', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      const dup = CRLF_FIXTURE + 'KYC_CUSTOMER_VERIFICATION_ENABLED=false\r\n';
      fs.writeFileSync(envPath, dup, { mode: 0o600 });
      const backup = runGuard('backup', envPath);
      assert(backup.status === 2 && backup.stderr.includes('duplicate'), `backup should reject duplicate: ${backup.stderr}`);
      const verify = runGuard('verify', envPath);
      assert(verify.status === 0 && verify.stdout.includes('duplicate'), 'verify reports duplicate');
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-04 missing gate rejected (never appended)', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      const missing = CRLF_FIXTURE.replace('DOJAH_VERIFICATION_ENABLED=false\r\n', '');
      fs.writeFileSync(envPath, missing, { mode: 0o600 });
      const backup = runGuard('backup', envPath);
      assert(backup.status === 2 && backup.stderr.includes('missing'), `backup should reject missing: ${backup.stderr}`);
      const verify = runGuard('verify', envPath);
      assert(verify.stdout.includes('DOJAH_VERIFICATION_ENABLED: absent'), 'verify reports absent');
      assert(!fs.readFileSync(envPath, 'utf8').includes('DOJAH_VERIFICATION_ENABLED=true'), 'gate not appended');
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-05 corrupted backup refused (integrity meta), verify classifies corrupt', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      runGuard('backup', envPath);
      const backupPath = `${envPath}.s1-backup`;
      const tampered = fs.readFileSync(backupPath, 'utf8').replace('keep-me-exactly', 'keep-me-TAMPERED');
      fs.writeFileSync(backupPath, tampered, { mode: 0o600 });
      const apply = runGuard('apply', envPath);
      assert(apply.status === 2 && apply.stderr.includes('integrity'), `apply must refuse: ${apply.stderr}`);
      const restore = runGuard('restore', envPath);
      assert(restore.status === 2 && restore.stderr.includes('integrity'), `restore must refuse: ${restore.stderr}`);
      const verify = runGuard('verify', envPath);
      assert(verify.status === 0 && verify.stdout.includes('backup: corrupt'), 'verify classifies corrupt');
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-06 restore keeps unrelated modifications, restores gate bytes, removes backup+meta', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      runGuard('backup', envPath);
      runGuard('apply', envPath);
      // owner (or another process) edits an unrelated line while gates are applied
      const edited = fs.readFileSync(envPath, 'utf8').replace('UNRELATED_SETTING=keep-me-exactly', 'UNRELATED_SETTING=owner-edit-kept');
      fs.writeFileSync(envPath, edited, { mode: 0o600 });
      const restore = runGuard('restore', envPath);
      assert(restore.status === 0, `restore failed: ${restore.stderr}`);
      assert(restore.stdout.includes('unrelated changes kept'), `unrelated-change report missing: ${restore.stdout}`);
      assert(restore.stdout.includes('lines=7'), `expected line 7 reported: ${restore.stdout}`);
      const raw = fs.readFileSync(envPath, 'utf8');
      assert(raw.includes('UNRELATED_SETTING=owner-edit-kept'), 'unrelated edit overwritten');
      assert(raw.includes('KYC_CUSTOMER_VERIFICATION_ENABLED=false'), 'gate not restored');
      assert(raw.includes('\r\n'), 'CRLF preserved through restore');
      assert(!fs.existsSync(`${envPath}.s1-backup`), 'backup removed');
      assert(!fs.existsSync(`${envPath}.s1-backup.meta`), 'meta removed');
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-07 no-unrelated-edit cycle is byte-identical after restore', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      runGuard('backup', envPath);
      runGuard('apply', envPath);
      const restore = runGuard('restore', envPath);
      assert(restore.status === 0, 'restore failed');
      assert(restore.stdout.includes('byte-identical'), `expected byte-identical: ${restore.stdout}`);
      assert(fs.readFileSync(envPath, 'utf8') === CRLF_FIXTURE, 'bytes differ from original');
    } finally {
      cleanupDir(dir);
    }
  });

  check('FG-08 vanished gate line in working file: restore refuses structurally', () => {
    const { dir, envPath } = makeFixtureDir();
    try {
      runGuard('backup', envPath);
      runGuard('apply', envPath);
      const broken = fs.readFileSync(envPath, 'utf8').replace('KYC_PROVIDER_LIVE_CALLS_ENABLED=true\r\n', '');
      fs.writeFileSync(envPath, broken, { mode: 0o600 });
      const restore = runGuard('restore', envPath);
      assert(restore.status === 2 && restore.stderr.includes('missing'), `restore must refuse: ${restore.stderr}`);
      assert(fs.existsSync(`${envPath}.s1-backup`), 'backup retained for manual recovery');
    } finally {
      cleanupDir(dir);
    }
  });
}

/* ---------------------- C. wrapper tests ---------------------- */

function writeStub(name, body) {
  const stubPath = path.join(os.tmpdir(), `s1-stub-${name}-${process.pid}.cjs`);
  fs.writeFileSync(stubPath, body, { mode: 0o700 });
  return stubPath;
}

function makeWrapperEnv(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's1-wrapper-'));
  const envPath = path.join(dir, '.env');
  fs.writeFileSync(
    envPath,
    [
      'DOJAH_SECRET_KEY=WrapperFixtureSecret999',
      'KYC_CUSTOMER_VERIFICATION_ENABLED=false',
      'KYC_PROVIDER_CONTRACTS_REVIEWED=false',
      'KYC_PROVIDER_LIVE_CALLS_ENABLED=false',
      'DOJAH_VERIFICATION_ENABLED=false',
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  const runDir = path.join(dir, 'run-dir');
  fs.mkdirSync(runDir);
  fs.writeFileSync(path.join(runDir, '.kyc-isolated-disposable-cluster'), 'pid=test');
  fs.writeFileSync(
    path.join(runDir, 'cluster.json'),
    JSON.stringify({ socketDirectory: path.join(runDir, 'socket'), listenAddresses: '' }),
  );
  return { dir, envPath, runDir, ...extra };
}

function spawnWrapper(wrapperEnv, stubPath, extraEnv = {}) {
  return spawn(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'arena20-s1-run-wrapper.cjs')],
    {
      cwd: wrapperEnv.dir,
      env: {
        ...process.env,
        S1_WRAPPER_TEST_CHILD: stubPath,
        S1_WRAPPER_TEST_MODE: '1',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

function collect(child) {
  const state = { stdout: '', stderr: '', exit: null, signal: null };
  child.stdout.on('data', (c) => (state.stdout += c.toString()));
  child.stderr.on('data', (c) => (state.stderr += c.toString()));
  state.exited = new Promise((resolve) =>
    child.once('exit', (code, signal) => {
      state.exit = code;
      state.signal = signal;
      resolve(state);
    }),
  );
  return state;
}

function waitForOutput(state, needle, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const timer = setInterval(() => {
      if (state.stdout.includes(needle)) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`timeout waiting for ${needle}; saw: ${state.stdout.slice(-500)}`));
      }
    }, 50);
  });
}

async function wrapperTests() {
  await checkAsync('WR-01 redaction: keys, JWT, phones, emails, opaque tokens scrubbed', async () => {
    const line1 = wrapper.redactLine('authorization: Bearer SuperSecretValue123');
    const line2 = wrapper.redactLine('POST /x with MK_TEST_ABCDEFGHIJKLMNOP to 08031234567');
    const line3 = wrapper.redactLine('user mail john.doe@example.invalid token=abc.def.ghi');
    const line4 = wrapper.redactLine('jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl');
    const line5 = wrapper.redactLine('ARENA20_API_READY on 3000 (fund sidecar 55445 db kyc_batch2_x run=/tmp/x)');
    assert(!line1.includes('SuperSecretValue123'), 'bearer not redacted');
    assert(line1.includes('[REDACTED]'), 'bearer marker missing');
    assert(!line2.includes('MK_TEST_ABCDEFGHIJKLMNOP') && !line2.includes('08031234567'), 'key/phone not redacted');
    assert(!line3.includes('john.doe@example.invalid'), 'email not redacted');
    assert(!line4.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), 'jwt not redacted');
    assert(line5.includes('ARENA20_API_READY'), 'normal readiness line must pass through');
  });

  await checkAsync('WR-02 success path: cleanup verified, env unchanged, runDir removed, exit 0', async () => {
    const env = makeWrapperEnv();
    const stub = writeStub(
      'ok',
      `console.log('ARENA20_API_READY on 3999 (fund sidecar 55445 db kyc_batch2_stub run=${env.runDir})');setTimeout(()=>process.exit(0),300);`,
    );
    try {
      const child = spawnWrapper(env, stub);
      const state = collect(child);
      const result = await state.exited;
      assert(result.exit === 0, `exit ${result.exit} stderr=${result.stderr}`);
      assert(result.stdout.includes('S1-WRAPPER-READY'), 'ready line missing');
      assert(result.stdout.includes('env_unchanged=true'), `env report: ${result.stdout}`);
      assert(result.stdout.includes('state=success'), `state: ${result.stdout}`);
      assert(!fs.existsSync(env.runDir), 'runDir not removed');
      assert(fs.readFileSync(env.envPath, 'utf8').includes('KYC_CUSTOMER_VERIFICATION_ENABLED=false'), 'file gate mutated');
      assert(!result.stdout.includes('WrapperFixtureSecret999'), 'env secret leaked to wrapper output');
    } finally {
      cleanupDir(env.dir);
      fs.rmSync(stub, { force: true });
    }
  });

  await checkAsync('WR-03 exception path: child failure still cleans up, non-zero exit preserved', async () => {
    const env = makeWrapperEnv();
    const stub = writeStub(
      'fail',
      `console.log('ARENA20_API_READY on 3999 (fund sidecar 55445 db kyc_batch2_stub run=${env.runDir})');setTimeout(()=>process.exit(3),300);`,
    );
    try {
      const child = spawnWrapper(env, stub);
      const result = await collect(child).exited;
      assert(result.exit === 3, `expected exit 3, got ${result.exit}`);
      assert(result.stdout.includes('state=child-failed code=3'), `state: ${result.stdout}`);
      assert(result.stdout.includes('env_unchanged=true'), 'env unchanged expected');
      assert(!fs.existsSync(env.runDir), 'runDir not removed on failure path');
    } finally {
      cleanupDir(env.dir);
      fs.rmSync(stub, { force: true });
    }
  });

  await checkAsync('WR-04 controlled interruption: SIGTERM → child reaped, cleanup ran, exit 143', async () => {
    const env = makeWrapperEnv();
    const stub = writeStub(
      'long',
      `console.log('ARENA20_API_READY on 3999 (fund sidecar 55445 db kyc_batch2_stub run=${env.runDir})');setInterval(()=>{},1000);`,
    );
    let child;
    try {
      child = spawnWrapper(env, stub);
      const state = collect(child);
      await waitForOutput(state, 'S1-WRAPPER-READY');
      child.kill('SIGTERM');
      const result = await state.exited;
      assert(result.exit === 143, `expected exit 143, got ${result.exit} signal=${result.signal}`);
      assert(result.stdout.includes('S1-WRAPPER-SIGNAL SIGTERM'), 'signal logged');
      assert(result.stdout.includes('env_unchanged=true'), 'env unchanged after interruption');
      assert(!fs.existsSync(env.runDir), 'runDir removed after interruption');
      const pidLine = result.stdout.match(/ARENA20_S1_CHILD_PID=(\d+)/);
      assert(pidLine, 'child pid logged');
      let alive = true;
      try {
        process.kill(Number(pidLine[1]), 0);
      } catch {
        alive = false;
      }
      assert(!alive, 'stub child still alive after wrapper exit');
    } finally {
      if (child && child.exitCode === null) child.kill('SIGKILL');
      cleanupDir(env.dir);
      fs.rmSync(stub, { force: true });
    }
  });

  await checkAsync('WR-05 unexpected .env change by child detected → exit 97 + FATAL', async () => {
    const env = makeWrapperEnv();
    const stub = writeStub(
      'mutate',
      `const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(env.envPath)}, 'UNEXPECTED_LINE=1\\n');console.log('ARENA20_API_READY on 3999 (fund sidecar 55445 db kyc_batch2_stub run=${env.runDir})');setTimeout(()=>process.exit(0),300);`,
    );
    try {
      const child = spawnWrapper(env, stub);
      const result = await collect(child).exited;
      assert(result.exit === 97, `expected exit 97, got ${result.exit}`);
      assert(result.stdout.includes('env_unchanged=false'), `env detection: ${result.stdout}`);
      assert(result.stderr.includes('FATAL'), 'fatal report missing');
    } finally {
      cleanupDir(env.dir);
      fs.rmSync(stub, { force: true });
    }
  });

  await checkAsync('WR-06 process-scoped gates: child sees four gates=true while file stays false', async () => {
    const env = makeWrapperEnv();
    const stub = writeStub(
      'gates',
      `console.log('GATES ' + ['KYC_CUSTOMER_VERIFICATION_ENABLED','KYC_PROVIDER_CONTRACTS_REVIEWED','KYC_PROVIDER_LIVE_CALLS_ENABLED','DOJAH_VERIFICATION_ENABLED'].map(k=>k+'='+process.env[k]).join(' '));
console.log('ARENA20_API_READY on 3999 (fund sidecar 55445 db kyc_batch2_stub run=${env.runDir})');setTimeout(()=>process.exit(0),300);`,
    );
    try {
      const child = spawnWrapper(env, stub);
      const result = await collect(child).exited;
      assert(result.exit === 0, `exit ${result.exit}`);
      const gatesLine = result.stdout.split('\n').find((l) => l.startsWith('GATES ')) || '';
      for (const key of flagGuard.S1_GATES)
        assert(gatesLine.includes(`${key}=true`), `child env missing ${key}=true`);
      const fileRaw = fs.readFileSync(env.envPath, 'utf8');
      for (const key of flagGuard.S1_GATES)
        assert(fileRaw.includes(`${key}=false`), `file gate mutated: ${key}`);
      assert(result.stdout.includes('env_unchanged=true'), 'env hash unchanged');
    } finally {
      cleanupDir(env.dir);
      fs.rmSync(stub, { force: true });
    }
  });

  await checkAsync('WR-07 dotenv precedence: pre-set process env wins over .env file (mechanism proof)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's1-dotenv-'));
    // Probe lives inside the repo so require('dotenv/config') resolves to root node_modules.
    const probe = path.join(REPO_ROOT, 'scripts', `.s1-dotenv-probe-${process.pid}.cjs`);
    try {
      fs.writeFileSync(path.join(dir, '.env'), 'S1_DOTENV_PROBE=file-value\n');
      fs.writeFileSync(
        probe,
        `require('dotenv/config');console.log('PROBE=' + process.env.S1_DOTENV_PROBE);`,
      );
      const child = spawn(process.execPath, [probe], {
        cwd: dir,
        env: { ...process.env, S1_DOTENV_PROBE: 'process-value' },
      });
      const state = collect(child);
      const result = await state.exited;
      assert(
        result.stdout.includes('PROBE=process-value'),
        `dotenv override behavior: stdout=${result.stdout} stderr=${result.stderr}`,
      );
    } finally {
      cleanupDir(dir);
      fs.rmSync(probe, { force: true });
    }
  });

  await checkAsync('WR-08 isolation verifier: accepts provenance evidence, rejects weakened shapes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's1-isolation-'));
    try {
      fs.writeFileSync(path.join(dir, '.kyc-isolated-disposable-cluster'), 'pid=1');
      fs.writeFileSync(
        path.join(dir, 'cluster.json'),
        JSON.stringify({ socketDirectory: path.join(dir, 'socket'), listenAddresses: '' }),
      );
      const ok = wrapper.verifyIsolation(dir);
      assert(ok.marker && ok.manifest && ok.socketOnly && ok.socketDirName, `should accept: ${JSON.stringify(ok)}`);
      fs.writeFileSync(
        path.join(dir, 'cluster.json'),
        JSON.stringify({ socketDirectory: path.join(dir, 'socket'), listenAddresses: '127.0.0.1' }),
      );
      const weakened = wrapper.verifyIsolation(dir);
      assert(!weakened.socketOnly, 'TCP-listening manifest must be rejected');
      const missing = wrapper.verifyIsolation(path.join(dir, 'nope'));
      assert(!missing.marker && !missing.manifest, 'missing provenance must be rejected');
    } finally {
      cleanupDir(dir);
    }
  });
}

/* -------------------------------- main -------------------------------- */

(async () => {
  outboundGuardTests();
  flagGuardTests();
  await wrapperTests();
  const failed = results.filter((r) => !r.ok);
  process.stdout.write(
    `\nS1-OFFLINE-TESTS: total=${results.length} passed=${results.length - failed.length} failed=${failed.length}\n`,
  );
  process.exit(failed.length === 0 ? 0 : 1);
})().catch((error) => {
  process.stderr.write(`S1-OFFLINE-TESTS: fatal ${String(error && error.stack)}\n`);
  process.exit(1);
});
