#!/usr/bin/env node
/**
 * ARENA 20 — private credential installer for the isolated testbed.
 *
 * Presence-only installation: prints key NAMES and statuses only, never values.
 * - Source: a private file supplied by the owner (e.g. an attachment or a
 *   gitignored workspace file) in `KEY=VALUE` lines (optional `export `, `#` comments).
 * - Target: the testbed environment file (default `.env`, must be git-ignored).
 * - Whitelist only (credential-entry handoff §1 names). Unknown keys are skipped
 *   (names reported). Flag/pin names are REFUSED — flag changes are out of scope
 *   of this authorization and need their own authorization.
 * - Self-check: fails if any installed value would appear in this script's output.
 *
 * Usage:
 *   node scripts/arena20-install-private-credentials.cjs --source <file> [--target .env]
 *   node scripts/arena20-install-private-credentials.cjs --source .env   (validate-in-place mode)
 *   node scripts/arena20-install-private-credentials.cjs --from-env [--target .env]
 *     (session-environment mechanism: reads THIS process's environment for the
 *      whitelisted names and installs into the gitignored target; names/statuses only)
 *
 * Consent/policy names (KYC_CONSENT_NOTICE_VERSION / KYC_CONSENT_NOTICE_TEXT /
 * KYC_VERIFICATION_POLICY_JSON) are WITHHELD unless --include-policy is passed —
 * they require explicit owner approval first (KYC_CONSENT_VALIDITY_SECONDS is
 * treated as policy too for safety).
 *
 * Exit codes: 0 ok · 2 usage/scope error · 3 self-check failure.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ALLOWED = new Set([
  // Dojah (identity sandbox)
  'DOJAH_APP_ID',
  'DOJAH_SECRET_KEY',
  // Monnify KYC tier (registry construction names)
  'MONNIFY_API_KEY',
  'MONNIFY_SECRET_KEY',
  // KYC consent / policy / ownership (owner-approved copy only)
  'KYC_CONSENT_NOTICE_VERSION',
  'KYC_CONSENT_NOTICE_TEXT',
  'KYC_CONSENT_VALIDITY_SECONDS',
  'KYC_VERIFICATION_POLICY_JSON',
  'KYC_OWNERSHIP_KEY_BASE64',
  'KYC_OWNERSHIP_KEY_VERSION',
  // Encryption keyring for credential profiles at rest
  'KYC_PROVIDER_ENCRYPTION_KEYRING_JSON',
  'KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION',
  // Banking profile registry construction names
  'BANKING_MONNIFY_API_KEY',
  'BANKING_MONNIFY_SECRET_KEY',
  'BANKING_MONNIFY_CLIENT_SECRET',
  'BANKING_MONNIFY_CONTRACT_CODE',
  'BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER',
]);

// Out of scope for value installation: flags and environment pins.
// Their VALUES are not secrets, but CHANGES require separate authorization.
const REFUSED = new Set([
  'KYC_PROVIDER_CONTRACTS_REVIEWED',
  'KYC_PROVIDER_LIVE_CALLS_ENABLED',
  'DOJAH_VERIFICATION_ENABLED',
  'KYC_CUSTOMER_VERIFICATION_ENABLED',
  'BANKING_ENABLED',
  'BANKING_DISPATCH_WORKER_ENABLED',
  'BANK_TO_WALLET_PRODUCTION_ENABLED',
  'BANK_TO_WALLET_RETURN_EXECUTION_ENABLED',
  'DOJAH_VERIFICATION_ENV',
  'BANKING_ENVIRONMENT',
]);

const out = [];
const say = (line) => { out.push(line); process.stdout.write(line + '\n'); };

function git(args) {
  try {
    return execFileSync('git', args, { cwd: process.cwd(), encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

/** true when git says the path is ignored (exit 0), false otherwise. */
function isGitIgnored(relPath) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--', relPath], { cwd: process.cwd(), stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function parseEnvFile(text) {
  const map = new Map(); // key -> value (quotes stripped, raw otherwise)
  const badLines = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const m = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (!m) { badLines.push(i + 1); return; }
    let v = m[2];
    if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
      v = v.slice(1, -1);
    }
    map.set(m[1], v);
  });
  return { map, badLines };
}

function formatLine(key, value) {
  // dotenv-safe writing (verified against dotenv v16 parse):
  // - no whitespace/'#'  -> write RAW (JSON with quotes round-trips; escaping would NOT)
  // - whitespace/'#'     -> wrap in double quotes ONLY if the value has no '"' or backslash
  //   (dotenv strips outer quotes but does not unescape, so escaped quotes cannot round-trip)
  const needsQuote = /\s|#/.test(value) || value !== value.trim();
  if (!needsQuote) return `${key}=${value}`;
  if (/["\\]/.test(value)) {
    fail(2, `REFUSED: value for ${key} contains quotes/backslashes AND whitespace - cannot be written dotenv-safe`);
  }
  return `${key}="${value}"`;
}

function fail(code, msg) {
  say(msg);
  say(`ABORTED (exit ${code}) — nothing further performed.`);
  process.exit(code);
}

function main() {
  const argv = process.argv.slice(2);
  const get = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const fromEnv = argv.includes('--from-env');
  const includePolicy = argv.includes('--include-policy');
  const sourceRaw = get('--source');
  const targetRaw = get('--target') || '.env';
  if (!sourceRaw && !fromEnv) fail(2, 'USAGE: --source <private-file> | --from-env  [--target <env-file>] [--include-policy]');
  if (sourceRaw && fromEnv) fail(2, 'USAGE: pass either --source or --from-env, not both');

  // Consent/policy copy requires explicit owner approval before installation.
  const POLICY = new Set([
    'KYC_CONSENT_NOTICE_VERSION',
    'KYC_CONSENT_NOTICE_TEXT',
    'KYC_CONSENT_VALIDITY_SECONDS',
    'KYC_VERIFICATION_POLICY_JSON',
  ]);

  const target = path.resolve(process.cwd(), targetRaw);
  // Target must be git-ignored (values never enter git).
  const tgtIgnored = isGitIgnored(path.relative(process.cwd(), target));
  if (!tgtIgnored) fail(2, `REFUSED: target not git-ignored: ${path.relative(process.cwd(), target)}`);

  let source = null;
  let src;
  let badLines = [];
  if (fromEnv) {
    src = new Map();
    for (const k of [...ALLOWED, ...REFUSED]) {
      const v = process.env[k];
      if (v !== undefined) src.set(k, v);
    }
    say(`source: session environment (relevant names present: ${src.size})`);
  } else {
    source = path.resolve(process.cwd(), sourceRaw);
    if (source.includes(`${path.sep}.git${path.sep}`)) fail(2, 'REFUSED: source inside .git');
    if (!fs.existsSync(source)) fail(2, `SOURCE MISSING: ${path.relative(process.cwd(), source)}`);

    // Source must never be a git-tracked file (values must not live in git).
    const tracked = git(['ls-files', '--', path.relative(process.cwd(), source)]);
    if (tracked !== null && tracked.length > 0) fail(2, 'REFUSED: source file is git-tracked');
    const srcIgnored = isGitIgnored(path.relative(process.cwd(), source));

    const parsed = parseEnvFile(fs.readFileSync(source, 'utf8'));
    src = parsed.map;
    badLines = parsed.badLines;
    say(`source: ${path.relative(process.cwd(), source)} (${srcIgnored ? 'git-ignored' : 'untracked'}, ${src.size} keys parsed)`);
    if (badLines.length) say(`note: ${badLines.length} unparsable line(s) skipped (line numbers: ${badLines.join(',')})`);
  }

  // Scope enforcement: refused (flag/pin) names abort only in install-from-file mode —
  // in report or session-env mode they are never written, so they are surfaced instead.
  const refused = [...src.keys()].filter((k) => REFUSED.has(k));
  const refusedNote = refused.join(', ');
  const validateMode = source !== null && source === target;
  if (refused.length) {
    if (!fromEnv && !validateMode) {
      fail(2, `REFUSED out-of-scope name(s): ${refusedNote} (flag/pin changes need separate authorization)`);
    }
    if (fromEnv) say(`out-of-scope names in session env (NOT installed; flag changes need separate authorization): ${refusedNote}`);
    if (validateMode) say(`flag/pin names present in file (report-only; unchanged): ${refusedNote}`);
  }
  const skipped = [...src.keys()].filter((k) => !ALLOWED.has(k));
  if (skipped.length && !validateMode) say(`skipped (not whitelisted): ${skipped.join(', ')}`);
  if (skipped.length && validateMode) say(`note: ${skipped.length} non-whitelisted key(s) present (ignored)`);

  const allowedPresent = [...src.keys()].filter((k) => ALLOWED.has(k));
  // Consent/policy copy is withheld until the owner approves it explicitly.
  const withheld = includePolicy ? [] : allowedPresent.filter((k) => POLICY.has(k));
  if (withheld.length) {
    say(`withheld (consent/policy awaiting owner approval; re-run with --include-policy after approval): ${withheld.join(', ')}`);
  }
  const installable = allowedPresent.filter((k) => !POLICY.has(k) || includePolicy);
  const empty = installable.filter((k) => src.get(k).length === 0);
  const nonEmpty = installable.filter((k) => src.get(k).length > 0);

  // Validate-in-place mode (source === target): report only.
  if (validateMode) {
    say('mode: validate-in-place (source == target)');
    for (const k of [...ALLOWED].sort()) {
      const v = src.get(k);
      const state = v === undefined ? 'absent' : v.length === 0 ? 'EMPTY' : POLICY.has(k) && !includePolicy ? 'non-empty (withheld — policy approval pending)' : 'non-empty';
      say(`  ${k}: ${state}`);
    }
    say(`summary: non-empty=${nonEmpty.length} empty=${empty.length} absent=${[...ALLOWED].filter((k) => !src.has(k)).length}`);
    checkOutputLeak(nonEmpty.map((k) => src.get(k)));
    return;
  }

  const targetLines = fs.existsSync(target) ? fs.readFileSync(target, 'utf8').split(/\r?\n/) : [];
  const targetMap = new Map(); // key -> index in targetLines
  targetLines.forEach((line, i) => {
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m) targetMap.set(m[1], i);
  });

  let installed = 0, replaced = 0, unchanged = 0;
  const usedValues = [];
  for (const k of nonEmpty) {
    const v = src.get(k);
    usedValues.push(v);
    const idx = targetMap.get(k);
    if (idx === undefined) {
      targetLines.push(formatLine(k, v));
      targetMap.set(k, targetLines.length - 1);
      installed += 1;
      say(`  ${k}: installed (non-empty)`);
    } else {
      const cur = parseEnvFile(targetLines[idx] + '\n').map.get(k) ?? '';
      if (cur === v) { unchanged += 1; say(`  ${k}: already-set (unchanged)`); }
      else {
        targetLines[idx] = formatLine(k, v);
        replaced += 1;
        say(`  ${k}: ${cur.length === 0 ? 'filled (was empty)' : 'replaced'} (non-empty)`);
      }
    }
  }
  for (const k of empty) say(`  ${k}: EMPTY in source (left untouched)`);

  fs.writeFileSync(target, targetLines.join('\n'), { mode: 0o600 });
  fs.chmodSync(target, 0o600);

  // Post-write verification (in memory): every installed key matches source.
  const verify = parseEnvFile(fs.readFileSync(target, 'utf8')).map;
  let ok = 0;
  for (const k of nonEmpty) if (verify.get(k) === src.get(k)) ok += 1;
  say(`verify: ${ok}/${nonEmpty.length} installed value(s) match source (read back in memory only)`);
  if (ok !== nonEmpty.length) fail(3, 'VERIFY FAILED');

  say(`target: ${path.relative(process.cwd(), target)} (git-ignored, mode 600)`);
  say(`summary: installed=${installed} replaced=${replaced} unchanged=${unchanged} empty=${empty.length} skipped=${skipped.length}`);
  checkOutputLeak(usedValues);
  say('DONE — no values were printed.');
}

/** Fail if any installed value appears in this script's own output. */
function checkOutputLeak(values) {
  const joined = out.join('\n');
  for (const v of values) {
    if (v.length >= 8 && joined.includes(v)) {
      say('SELF-CHECK-FAIL: an output line contains a value — output must be discarded');
      process.exit(3);
    }
  }
}

main();
