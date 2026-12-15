#!/usr/bin/env node
/**
 * arena20-s1-flag-guard.cjs — Arena session 3be49e6b (S1 runbook helper, corrected revision).
 *
 * Value-blind FALLBACK helper for the four temporary S1 gate flags. The S1 wrapper's primary
 * path is process-scoped configuration (child-process environment; `dotenv/config` never
 * overrides pre-set process env), which never touches the file. This guard exists for the
 * documented fallback where a file edit is unavoidable.
 *
 * It can only ever print presence/class/boolean state of the four gate keys (booleans and
 * classifications, never any other value from the file). Commands:
 *
 *   backup  <envPath>  copy bytes -> <envPath>.s1-backup + write <envPath>.s1-backup.meta
 *                      (sha256 + length); refuses if a backup already exists or if any gate
 *                      is missing or duplicated in the working file
 *   apply   <envPath>  set the four gates to true (byte-preserving; requires an intact backup;
 *                      refuses missing/duplicate gates — never appends)
 *   restore <envPath>  verify backup integrity, restore ONLY the four gate values from the
 *                      backup (unrelated line changes in the working file are preserved and
 *                      reported by line number), verify, then delete backup + meta
 *   verify  <envPath>  print present/class for the four gates + backup presence/integrity
 *
 * Byte safety: values are read/replaced with CR/LF-excluding patterns, so CRLF files stay
 * CRLF and no unrelated byte is ever rewritten. Windows editors are therefore safe.
 *
 * Offline proof: scripts/arena20-s1-offline-tests.cjs.
 */
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');

const S1_GATES = [
  'KYC_CUSTOMER_VERIFICATION_ENABLED',
  'KYC_PROVIDER_CONTRACTS_REVIEWED',
  'KYC_PROVIDER_LIVE_CALLS_ENABLED',
  'DOJAH_VERIFICATION_ENABLED',
];

function fail(message) {
  process.stderr.write(`S1-GUARD: ${message}\n`);
  process.exit(2);
}

function backupPath(envPath) {
  return `${envPath}.s1-backup`;
}
function metaPath(envPath) {
  return `${envPath}.s1-backup.meta`;
}

function readRaw(filePath) {
  if (!fs.existsSync(filePath)) fail(`file not found: ${filePath}`);
  return fs.readFileSync(filePath, 'utf8');
}

function gateRegex(key) {
  // Matches `KEY=` at a line start; value excludes CR/LF so CRLF files read cleanly.
  return new RegExp(`(^|\\r?\\n)(${key}=)([^\\r\\n]*)`);
}
function gateCount(raw, key) {
  const matches = raw.match(new RegExp(`(^|\\r?\\n)${key}=`, 'g'));
  return matches ? matches.length : 0;
}
function readGate(raw, key, context) {
  const count = gateCount(raw, key);
  if (count > 1) fail(`duplicate gate in ${context}: ${key}`);
  if (count === 0) fail(`missing gate in ${context}: ${key}`);
  const match = raw.match(gateRegex(key));
  return match ? match[3] : fail(`unreadable gate in ${context}: ${key}`);
}
function setGate(raw, key, value) {
  // Replaces only the value bytes; CR/LF and every other byte are preserved.
  return raw.replace(gateRegex(key), (_m, lead, assign) => `${lead}${assign}${value}`);
}
function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function writePrivate(filePath, data) {
  fs.writeFileSync(filePath, data, { mode: 0o600 });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* best effort on platforms without POSIX modes */
  }
}

function cmdBackup(envPath) {
  const backup = backupPath(envPath);
  const meta = metaPath(envPath);
  if (fs.existsSync(backup) || fs.existsSync(meta)) fail('backup already exists — restore or remove it first');
  const raw = readRaw(envPath);
  for (const key of S1_GATES) readGate(raw, key, 'working file'); // rejects missing/duplicate
  writePrivate(backup, raw);
  writePrivate(meta, `${sha256(raw)} ${Buffer.byteLength(raw, 'utf8')}\n`);
  process.stdout.write('S1-GUARD: backup created + integrity meta written (contents never printed)\n');
}

/** Throws on any integrity problem; callers decide whether that is fatal or a classification. */
function verifyBackupIntact(envPath) {
  const backup = backupPath(envPath);
  const meta = metaPath(envPath);
  if (!fs.existsSync(backup) || !fs.existsSync(meta)) throw new Error('backup/meta missing');
  const raw = fs.readFileSync(backup, 'utf8');
  const [expectedHash, expectedLength] = readRaw(meta).trim().split(/\s+/);
  if (!expectedHash || !expectedLength) throw new Error('backup meta malformed');
  if (sha256(raw) !== expectedHash || String(Buffer.byteLength(raw, 'utf8')) !== expectedLength)
    throw new Error('integrity mismatch');
  return raw;
}

function requireIntactBackup(envPath) {
  try {
    return verifyBackupIntact(envPath);
  } catch (error) {
    fail(`backup integrity check failed (${String(error.message)}) — refusing`);
  }
}

function cmdApply(envPath) {
  requireIntactBackup(envPath); // requires an intact backup first
  const raw = readRaw(envPath);
  for (const key of S1_GATES) readGate(raw, key, 'working file'); // rejects missing/duplicate
  let next = raw;
  for (const key of S1_GATES) next = setGate(next, key, 'true');
  writePrivate(envPath, next);
  const after = fs.readFileSync(envPath, 'utf8');
  for (const key of S1_GATES) if (readGate(after, key, 'post-apply') !== 'true') fail(`apply failed: ${key}`);
  process.stdout.write(`S1-GUARD: applied ${S1_GATES.length} gates (booleans only)\n`);
}

function cmdRestore(envPath) {
  const backupRaw = requireIntactBackup(envPath);
  const backupGates = {};
  for (const key of S1_GATES) backupGates[key] = readGate(backupRaw, key, 'backup');

  let working = readRaw(envPath);
  // A vanished/duplicated gate line in the working file is an unexpected structural change:
  // refuse rather than guess (recovery: the intact backup holds the full original — see the
  // runbook's abrupt-termination recovery section).
  for (const key of S1_GATES) readGate(working, key, 'working file');
  for (const key of S1_GATES) working = setGate(working, key, backupGates[key]);

  // Unrelated-change detection: with gate values restored, differences vs the backup are
  // non-gate edits. Those bytes are KEPT; only their line numbers are reported.
  const backupLines = backupRaw.split(/\r?\n/);
  const restoredLines = working.split(/\r?\n/);
  const changed = [];
  const max = Math.max(backupLines.length, restoredLines.length);
  for (let i = 0; i < max; i += 1) {
    if ((backupLines[i] ?? '') !== (restoredLines[i] ?? '')) changed.push(i + 1);
  }

  const before = fs.readFileSync(envPath, 'utf8');
  if (before !== working) writePrivate(envPath, working);
  const after = fs.readFileSync(envPath, 'utf8');
  for (const key of S1_GATES)
    if (readGate(after, key, 'post-restore') !== backupGates[key]) fail(`restore verification failed: ${key}`);

  fs.unlinkSync(backupPath(envPath));
  fs.unlinkSync(metaPath(envPath));
  process.stdout.write(
    changed.length === 0
      ? 'S1-GUARD: restored from backup (byte-identical), backup + meta removed\n'
      : `S1-GUARD: gates restored, unrelated changes kept at lines=${changed.join(',')}\n`,
  );
}

function classifyGate(value) {
  if (value === 'true') return 'true';
  if (value === 'false') return 'false';
  return 'non-boolean';
}

function cmdVerify(envPath) {
  const raw = readRaw(envPath);
  for (const key of S1_GATES) {
    const count = gateCount(raw, key);
    const state =
      count === 0 ? 'absent' : count > 1 ? 'duplicate' : classifyGate(readGate(raw, key, 'verify'));
    process.stdout.write(`${key}: ${state}\n`);
  }
  const hasBackup = fs.existsSync(backupPath(envPath)) || fs.existsSync(metaPath(envPath));
  let integrity = 'absent';
  if (fs.existsSync(backupPath(envPath)) && fs.existsSync(metaPath(envPath))) {
    try {
      verifyBackupIntact(envPath);
      integrity = 'intact';
    } catch {
      integrity = 'corrupt';
    }
  } else if (hasBackup) {
    integrity = 'incomplete';
  }
  process.stdout.write(`backup: ${integrity}\n`);
}

function main() {
  const [command, envPath] = process.argv.slice(2);
  if (!command || !envPath)
    fail('usage: arena20-s1-flag-guard.cjs <backup|apply|restore|verify> <envPath>');
  if (command === 'backup') return cmdBackup(envPath);
  if (command === 'apply') return cmdApply(envPath);
  if (command === 'restore') return cmdRestore(envPath);
  if (command === 'verify') return cmdVerify(envPath);
  fail(`unknown command: ${command}`);
}

if (require.main === module) main();
module.exports = { S1_GATES, gateCount, readGate, setGate, sha256, backupPath, metaPath };
