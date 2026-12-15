#!/usr/bin/env node
/**
 * ARENA 20 — TEST-ONLY key generation for the isolated testbed.
 *
 * Generates and installs directly into the gitignored `.env` (mode 600):
 *   - KYC_PROVIDER_ENCRYPTION_KEYRING_JSON
 *       {"<active-version>": "<base64 of 32 random bytes>"}  (AES-256 keyring entry)
 *     Active version label is read from the existing non-secret
 *     KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION (default v1).
 *   - KYC_OWNERSHIP_KEY_BASE64
 *       base64 of 32 random bytes (>= 32 bytes required by config validation)
 *
 * Guarantees:
 *   - Values are generated with crypto.randomBytes and NEVER printed or logged.
 *   - Output contains names/statuses only; a self-check fails if any generated
 *     value would appear in the output.
 *   - Refuses to run if non-empty values already exist (no silent key rotation);
 *     pass --rotate only when rotation is explicitly intended.
 *   - Test-only: these protect testbed data at rest and are not provider material.
 *
 * Exit codes: 0 ok · 2 usage/scope · 3 validation/self-check failure.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');

const out = [];
const say = (line) => { out.push(line); process.stdout.write(line + '\n'); };
const fail = (code, msg) => { say(msg); say(`ABORTED (exit ${code})`); process.exit(code); };

function main() {
  const argv = process.argv.slice(2);
  const rotate = argv.includes('--rotate');
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) fail(2, 'ABORT: .env not found');

  const original = fs.readFileSync(envPath, 'utf8');
  const lines = original.split(/\r?\n/);

  const readValue = (name) => {
    const line = lines.find((l) => l.startsWith(`${name}=`));
    if (line === undefined) return null;
    return line.slice(name.length + 1);
  };

  // Refuse silent rotation: existing non-empty keys stay untouched.
  for (const name of ['KYC_PROVIDER_ENCRYPTION_KEYRING_JSON', 'KYC_OWNERSHIP_KEY_BASE64']) {
    const current = readValue(name);
    if (current !== null && current.length > 0 && !rotate) {
      fail(2, `${name} already set — refusing to rotate (pass --rotate only when intended)`);
    }
  }

  const activeRaw = readValue('KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION');
  const active = (activeRaw !== null && activeRaw.trim()) || 'v1';
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(active)) fail(2, 'ABORT: invalid active key version label');

  const keyringValue = JSON.stringify({ [active]: randomBytes(32).toString('base64') });
  const ownershipValue = randomBytes(32).toString('base64');

  // Validate against the services' own rules, in memory only.
  let keyOk = false;
  try {
    const parsed = JSON.parse(keyringValue);
    const entries = Object.entries(parsed);
    if (entries.length === 1 && entries[0][0] === active && /^[A-Za-z0-9._-]{1,64}$/.test(entries[0][0])) {
      const key = Buffer.from(entries[0][1], 'base64');
      keyOk = key.length === 32 && key.toString('base64') === entries[0][1];
    }
  } catch { keyOk = false; }
  const ownershipBytes = Buffer.from(ownershipValue, 'base64');
  const ownershipOk = ownershipBytes.length >= 32 && ownershipValue.indexOf(' ') === -1;
  if (!keyOk) fail(3, 'ABORT: generated keyring failed AES-256 32-byte canonical-base64 validation');
  if (!ownershipOk) fail(3, 'ABORT: generated ownership key failed >=32-byte validation');

  const setLine = (name, value) => {
    const idx = lines.findIndex((l) => l.startsWith(`${name}=`));
    const line = `${name}=${value}`; // raw write: no whitespace/# -> dotenv-safe (verified)
    if (idx >= 0) lines[idx] = line;
    else lines.push(line);
  };
  setLine('KYC_PROVIDER_ENCRYPTION_KEYRING_JSON', keyringValue);
  setLine('KYC_OWNERSHIP_KEY_BASE64', ownershipValue);

  fs.writeFileSync(envPath, lines.join('\n'), { mode: 0o600 });
  fs.chmodSync(envPath, 0o600);

  say(`KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: generated (non-empty; 32-byte AES-256 key; version ${active}; written raw dotenv-safe)`);
  say(`KYC_OWNERSHIP_KEY_BASE64: generated (non-empty; 32 random bytes; version label unchanged)`);
  say(`target: .env (git-ignored, mode 600)`);

  // Self-check: no generated value may appear in this output.
  const joined = out.join('\n');
  if (joined.includes(keyringValue) || joined.includes(ownershipValue)) {
    say('SELF-CHECK-FAIL: output contains a generated value');
    process.exit(3);
  }
  say('DONE — no values were printed.');
}

main();
