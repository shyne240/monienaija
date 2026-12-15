#!/usr/bin/env node
/**
 * arena20-s1-run-wrapper.cjs — Arena session 3be49e6b, S1 execution wrapper.
 *
 * Spawns the boot harness as a CHILD PROCESS with process-scoped configuration:
 * the four temporary S1 gates are set in the child environment ONLY. `dotenv/config`
 * never overrides pre-set process env, so the owner's `.env` file is NEVER modified —
 * the wrapper additionally hashes `.env` before and after and reports `env_unchanged`.
 *
 * Guarantees (try/finally + signal handling):
 *   - success      → child reaped, capture file + run directory verified gone, env hash equal
 *   - exception    → same cleanup, non-zero exit
 *   - SIGINT/SIGTERM → SIGTERM forwarded, 10 s grace, SIGKILL fallback, cleanup, exit 130/143
 *   - abrupt kill -9 of THIS wrapper → see runbook recovery (child pid is printed at spawn;
 *     the child's own SIGTERM/SIGINT handler cleans the cluster; `.env` was never touched)
 *
 * Child stdout/stderr pass through a redaction stream (authorization/AppId values, provider
 * key patterns, JWTs, phone numbers, e-mails, long opaque tokens) so diagnostics never carry
 * credentials, OTPs, tokens or identity data. The notification capture file is handled by the
 * harness (mode 600, tmp location) and verified removed at teardown — never read here.
 *
 * The child runs under `node -r arena20-s1-outbound-guard.cjs` so provider egress is capped
 * at ONE approved Dojah sandbox validation dispatch (refused before transmission otherwise).
 *
 * Usage:
 *   node scripts/arena20-s1-run-wrapper.cjs            # normal (boot harness child)
 * Test-only knobs (offline tests): S1_WRAPPER_TEST_CHILD=<script>, S1_WRAPPER_TEST_MODE=1.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { Writable } = require('node:stream');

const S1_GATES = {
  KYC_CUSTOMER_VERIFICATION_ENABLED: 'true',
  KYC_PROVIDER_CONTRACTS_REVIEWED: 'true',
  KYC_PROVIDER_LIVE_CALLS_ENABLED: 'true',
  DOJAH_VERIFICATION_ENABLED: 'true',
};
const READY_TIMEOUT_MS = Number(process.env.S1_WRAPPER_READY_TIMEOUT_MS || 180000);
const CHILD_STOP_GRACE_MS = 10000;

/* ------------------------------- redaction ------------------------------- */

const REDACTION_RULES = [
  // Header-style credentials: everything from the keyword to end of line is scrubbed.
  [/(^|[^A-Za-z0-9])(authorization|app-?id)(\s*["':=\s]+).*/gi, '$1$2$3[REDACTED]'],
  [/(^|[^A-Za-z0-9])(token|secret|api[_-]?key|password|passwd)(\s*["':=\s]+).*/gi, '$1$2$3[REDACTED]'],
  // Env-style assignments whose KEY name itself contains a credential word.
  [/\b[A-Za-z0-9_]*(?:SECRET|API_KEY|APIKEY|TOKEN|PASSWORD)[A-Za-z0-9_]*\s*=\s*[^\s"',;]+/gi, '[REDACTED-ENV]'],
  [/\bMK_TEST_[A-Za-z0-9_]+/g, '[REDACTED-KEY]'],
  [/\brobe_[A-Za-z0-9]+/g, '[REDACTED-KEY]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, '[REDACTED-JWT]'],
  [/\b[A-Za-z0-9+/]{40,}={0,2}\b/g, '[REDACTED-OPAQUE]'],
  [/\b0[789][01]\d{8}\b/g, '[REDACTED-PHONE]'],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED-EMAIL]'],
];

function redactLine(line) {
  let out = line;
  for (const [pattern, replacement] of REDACTION_RULES) out = out.replace(pattern, replacement);
  return out;
}

/** Line-buffered redacting stream: child chunk boundaries never leak a partial secret. */
function createRedactionStream(target) {
  let buffer = '';
  return new Writable({
    write(chunk, _encoding, callback) {
      buffer += chunk.toString('utf8');
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index + 1);
        buffer = buffer.slice(index + 1);
        target.write(redactLine(line));
      }
      callback();
    },
    final(callback) {
      if (buffer.length > 0) target.write(redactLine(buffer));
      buffer = '';
      callback();
    },
  });
}

/* -------------------------------- helpers ------------------------------- */

function hashFile(filePath) {
  if (!fs.existsSync(filePath)) return 'absent';
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function removeIfExists(targetPath, kind) {
  try {
    if (fs.existsSync(targetPath)) {
      fs.rmSync(targetPath, { recursive: kind === 'dir', force: true });
      return 'forced';
    }
    return 'already-clean';
  } catch (error) {
    return `failed:${String(error && error.message)}`;
  }
}

function parseReadyLine(line) {
  const match = line.match(
    /ARENA20_API_READY on (\d+) \(fund sidecar \d+ db (\S+) run=(.+?)\)\s*$/,
  );
  if (!match) return null;
  return { port: Number(match[1]), db: match[2], runDir: match[3] };
}

/** Structural isolation verification — provenance evidence only, no secrets involved. */
function verifyIsolation(runDir) {
  const result = { marker: false, manifest: false, socketOnly: false, socketDirName: false };
  try {
    if (fs.existsSync(path.join(runDir, '.kyc-isolated-disposable-cluster'))) result.marker = true;
    const manifest = JSON.parse(fs.readFileSync(path.join(runDir, 'cluster.json'), 'utf8'));
    result.manifest = true;
    result.socketOnly = manifest.listenAddresses === '';
    result.socketDirName = path.basename(String(manifest.socketDirectory || '')).startsWith('socket');
  } catch {
    /* leave flags false */
  }
  return result;
}

/* ------------------------------ core runner ------------------------------ */

async function runWrapper(options = {}) {
  const repoRoot = options.repoRoot || process.cwd();
  const envFile = path.join(repoRoot, '.env');
  const testChild = process.env.S1_WRAPPER_TEST_CHILD || null;
  const testMode = process.env.S1_WRAPPER_TEST_MODE === '1' || Boolean(testChild);
  const log = options.log || ((line) => process.stdout.write(`${line}\n`));
  const cleanupReport = {
    env: 'not-checked',
    runDir: 'not-applicable',
    notifications: 'not-applicable',
    child: 'not-started',
  };
  let child = null;
  let state = 'failed';
  let exitCode = 1;
  let ready = null;

  const beforeHash = hashFile(envFile);

  const cleanup = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGTERM');
      } catch {}
      const deadline = Date.now() + CHILD_STOP_GRACE_MS;
      while (child.exitCode === null && child.signalCode === null && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill('SIGKILL');
        } catch {}
        cleanupReport.child = 'killed';
      } else {
        cleanupReport.child = 'reaped-after-signal';
      }
    } else if (child) {
      cleanupReport.child = 'already-exited';
    }
    const afterHash = hashFile(envFile);
    cleanupReport.env = afterHash === beforeHash ? 'unchanged' : 'CHANGED-UNEXPECTED';
    if (ready && ready.runDir) {
      cleanupReport.runDir = removeIfExists(ready.runDir, 'dir');
    }
    if (ready && !testMode) {
      const notifications = path.join(os.tmpdir(), 'arena20-notifications.json');
      cleanupReport.notifications = removeIfExists(notifications, 'file');
    }
    return cleanupReport;
  };

  try {
    /* Process-scoped gates: set ONLY in the child environment. */
    const childEnv = { ...process.env, ...S1_GATES, S1_OUTBOUND_GUARD: '1' };
    const guardPath = path.join(repoRoot, 'scripts', 'arena20-s1-outbound-guard.cjs');
    const harnessPath = path.join(repoRoot, 'scripts', 'arena20-boot-api.cjs');
    const nodeArgs = testChild
      ? [testChild]
      : ['-r', guardPath, harnessPath];

    child = (options.spawn || spawn)(process.execPath, nodeArgs, {
      cwd: repoRoot,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    log(`ARENA20_S1_CHILD_PID=${child.pid}`);

    const stdout = createRedactionStream(process.stdout);
    const stderr = createRedactionStream(process.stderr);
    child.stdout.pipe(stdout);
    child.stderr.pipe(stderr);

    /* Controlled interruption registered BEFORE readiness so startup is covered too. */
    const forwardSignal = (signal) => {
      log(`S1-WRAPPER-SIGNAL ${signal}`);
      state = signal === 'SIGINT' ? 'interrupted-sigint' : 'interrupted-sigterm';
      exitCode = signal === 'SIGINT' ? 130 : 143;
      if (child && child.exitCode === null) {
        try {
          child.kill('SIGTERM');
        } catch {}
      }
    };
    const onSigint = () => forwardSignal('SIGINT');
    const onSigterm = () => forwardSignal('SIGTERM');
    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);

    /* Readiness: wait for the harness READY line (contains port, db, run dir). */
    ready = await new Promise((resolve, reject) => {
      let buffer = '';
      const timeout = setTimeout(
        () => reject(new Error('S1-WRAPPER: readiness timeout waiting for ARENA20_API_READY')),
        testMode ? Math.min(READY_TIMEOUT_MS, 5000) : READY_TIMEOUT_MS,
      );
      const onData = (chunk) => {
        buffer += chunk.toString('utf8');
        let index;
        while ((index = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          const parsed = parseReadyLine(line);
          if (parsed) {
            clearTimeout(timeout);
            child.stdout.off('data', onData);
            resolve(parsed);
            return;
          }
        }
      };
      child.stdout.on('data', onData);
      child.once('error', (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timeout);
        reject(new Error(`S1-WRAPPER: child exited before ready (code=${code} signal=${signal})`));
      });
    });

    /* Isolation verification (skipped only in wrapper test mode with a stub child). */
    if (!testMode) {
      const isolation = verifyIsolation(ready.runDir);
      if (!isolation.marker || !isolation.manifest || !isolation.socketOnly || !isolation.socketDirName)
        throw new Error(`S1-WRAPPER: isolation verification failed ${JSON.stringify(isolation)}`);
      // Loopback liveness probe against the test API.
      const response = await fetch(`http://127.0.0.1:${ready.port}/`, {
        signal: AbortSignal.timeout(3000),
      }).catch((error) => {
        throw new Error(`S1-WRAPPER: loopback probe failed (${String(error && error.message)})`);
      });
      if (!response) throw new Error('S1-WRAPPER: loopback probe returned nothing');
      log(
        `S1-WRAPPER-READY port=${ready.port} db=${ready.db} gates=process-scoped outbound-guard=active budget=0/1 loopback=ok isolation=${JSON.stringify(isolation)}`,
      );
    } else {
      log('S1-WRAPPER-READY test-mode=1 (probes skipped)');
    }

    const [code, signal] = await new Promise((resolve) => {
      child.once('exit', (c, s) => resolve([c, s]));
    });
    process.off('SIGINT', onSigint);
    process.off('SIGTERM', onSigterm);

    if (state.startsWith('interrupted')) {
      // exit code already set by the signal handler
    } else if (code === 0) {
      state = 'success';
      exitCode = 0;
    } else {
      state = `child-failed code=${code} signal=${signal ?? 'none'}`;
      exitCode = code === null ? 1 : code;
    }
  } catch (error) {
    if (!state.startsWith('interrupted')) state = `error: ${String(error && error.message)}`;
    exitCode = state.startsWith('interrupted') ? exitCode : 1;
    log(`S1-WRAPPER-ERROR ${state}`);
  } finally {
    const report = await cleanup();
    log(
      `S1-WRAPPER-DONE state=${state} exit=${exitCode} env_unchanged=${report.env === 'unchanged'} runDir=${report.runDir} notifications=${report.notifications} child=${report.child}`,
    );
  }
  return { state, exitCode, cleanup: cleanupReport, ready };
}

/* ---------------------------------- main --------------------------------- */

if (require.main === module) {
  runWrapper()
    .then((result) => {
      if (result.cleanup.env !== 'unchanged') {
        process.stderr.write(
          'S1-WRAPPER: FATAL — .env changed during the run; investigate before any further step\n',
        );
        process.exit(97);
      }
      process.exit(result.exitCode);
    })
    .catch((error) => {
      process.stderr.write(`S1-WRAPPER: fatal ${String(error && error.stack)}\n`);
      process.exit(1);
    });
}

module.exports = {
  runWrapper,
  redactLine,
  createRedactionStream,
  hashFile,
  parseReadyLine,
  verifyIsolation,
  S1_GATES,
};
