#!/usr/bin/env node
/**
 * arena20-s1-flag-guard.cjs — Arena session 3be49e6b (Arena 20, S1 runbook helper).
 *
 * Value-blind guard for the FOUR temporary S1 gate flags. It can only ever print the
 * presence + boolean state of those four keys (which are booleans, not secrets); it never
 * prints any other value from the environment file. Subcommands:
 *
 *   backup  <envPath>   copy envPath -> <envPath>.s1-backup (fails if backup exists)
 *   apply   <envPath>   set the four S1 gates to true (requires backup first)
 *   restore <envPath>   copy backup -> envPath, verify the four keys match the backup,
 *                       then delete the backup (automatic restoration)
 *   verify  <envPath>   print present/boolean for the four keys + backup presence only
 *
 * Execution of S1 (and therefore any real use of apply/restore against a live .env) is NOT
 * authorized yet: this script is prepared and offline-tested against a throwaway fixture.
 */
'use strict';

const fs = require('node:fs');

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

function readLines(envPath) {
  if (!fs.existsSync(envPath)) fail(`env file not found: ${envPath}`);
  return fs.readFileSync(envPath, 'utf8').split('\n');
}

function valueOf(lines, key) {
  const hits = lines.filter((line) => line.startsWith(`${key}=`));
  if (hits.length > 1) fail(`duplicate key: ${key}`);
  return hits.length === 1 ? hits[0].slice(key.length + 1) : undefined;
}

function writeLines(envPath, lines) {
  fs.writeFileSync(envPath, lines.join('\n'), { mode: 0o600 });
}

function backupPath(envPath) {
  return `${envPath}.s1-backup`;
}

function cmdBackup(envPath) {
  const backup = backupPath(envPath);
  if (fs.existsSync(backup)) fail('backup already exists — restore or remove it first');
  fs.copyFileSync(envPath, backup);
  fs.chmodSync(backup, 0o600);
  process.stdout.write('S1-GUARD: backup created (contents never printed)\n');
}

function cmdApply(envPath) {
  const backup = backupPath(envPath);
  if (!fs.existsSync(backup)) fail('refuse to apply without a backup — run backup first');
  const lines = readLines(envPath);
  const original = readLines(backup);
  for (const key of S1_GATES) {
    if (valueOf(original, key) === undefined) fail(`gate missing from backup: ${key}`);
  }
  const seen = new Set();
  const next = lines.map((line) => {
    for (const key of S1_GATES) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        return `${key}=true`;
      }
    }
    return line;
  });
  for (const key of S1_GATES) {
    if (!seen.has(key)) next.push(`${key}=true`);
  }
  writeLines(envPath, next);
  const after = readLines(envPath);
  for (const key of S1_GATES) if (valueOf(after, key) !== 'true') fail(`apply failed: ${key}`);
  process.stdout.write(`S1-GUARD: applied ${S1_GATES.length} gates (values are booleans)\n`);
}

function cmdRestore(envPath) {
  const backup = backupPath(envPath);
  if (!fs.existsSync(backup)) fail('no backup to restore');
  const backupLines = readLines(backup);
  fs.copyFileSync(backup, envPath);
  fs.chmodSync(envPath, 0o600);
  const restored = readLines(envPath);
  if (restored.join('\n') !== backupLines.join('\n')) fail('restore verification failed');
  for (const key of S1_GATES) {
    const before = valueOf(backupLines, key);
    const now = valueOf(restored, key);
    if (before !== now) fail(`restore verification failed for ${key}`);
  }
  fs.unlinkSync(backup);
  process.stdout.write('S1-GUARD: env restored from backup, backup removed\n');
}

function cmdVerify(envPath) {
  const lines = readLines(envPath);
  for (const key of S1_GATES) {
    const raw = valueOf(lines, key);
    const state = raw === undefined ? 'absent' : raw === 'true' ? 'true' : raw === 'false' ? 'false' : 'non-boolean';
    process.stdout.write(`${key}: ${state}\n`);
  }
  process.stdout.write(`backup: ${fs.existsSync(backupPath(envPath)) ? 'present' : 'absent'}\n`);
}

function main() {
  const [command, envPath] = process.argv.slice(2);
  if (!command || !envPath) fail('usage: arena20-s1-flag-guard.cjs <backup|apply|restore|verify> <envPath>');
  if (command === 'backup') return cmdBackup(envPath);
  if (command === 'apply') return cmdApply(envPath);
  if (command === 'restore') return cmdRestore(envPath);
  if (command === 'verify') return cmdVerify(envPath);
  fail(`unknown command: ${command}`);
}

main();
