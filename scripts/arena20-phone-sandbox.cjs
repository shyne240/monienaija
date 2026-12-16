'use strict';

// Test-only startup policy. This is NOT imported by production app modules.
const fs = require('node:fs');

const REQUIRED = Object.freeze({
  ARENA20_PHONE_TEST: '1',
  BANKING_ENABLED: 'false',
  BANK_TO_WALLET_ENABLED: 'false',
  BANK_TO_WALLET_PRODUCTION_ENABLED: 'false',
  BANK_TO_WALLET_RETURN_EXECUTION_ENABLED: 'false',
  BANKING_DISPATCH_WORKER_ENABLED: 'false',
  KYC_CUSTOMER_VERIFICATION_ENABLED: 'false',
  KYC_PROVIDER_CONTRACTS_REVIEWED: 'false',
  KYC_PROVIDER_LIVE_CALLS_ENABLED: 'false',
  MONNIFY_VERIFICATION_ENABLED: 'false',
  DOJAH_VERIFICATION_ENABLED: 'false',
  PREMBLY_SANDBOX_CALLS_ENABLED: 'false',
  PREMBLY_PRODUCTION_RELEASE_ENABLED: 'false',
  NOTIFICATION_SMS_PROVIDER: 'console',
  NOTIFICATION_EMAIL_PROVIDER: 'none',
  NOTIFICATION_PUSH_PROVIDER: 'none',
  NOTIFICATION_WORKER_ENABLED: 'false',
  CASH_TO_CASH_EXPIRY_WORKER_ENABLED: 'false',
  KYC_TIER_WORKER_ENABLED: 'false',
});

function assertConfig(env = process.env) {
  for (const [key, expected] of Object.entries(REQUIRED)) {
    if (env[key] !== expected) throw new Error(`missing or unsafe safeguard: ${key}`);
  }
  // No provider credentials may be inherited, even if a switch is off.
  for (const key of Object.keys(env)) {
    if (/^(BANKING_MONNIFY_|MONNIFY_API_KEY$|MONNIFY_SECRET_KEY$|DOJAH_APP_ID$|DOJAH_SECRET_KEY$|ROBASE_API_KEY$|PREMBLY_.*(?:KEY|SECRET|TOKEN))/.test(key) && env[key]) {
      throw new Error('provider credential present in child environment');
    }
  }
}

function assertNetworkNamespace() {
  if (process.platform !== 'linux' || process.getuid() === 0) throw new Error('requires non-root Linux namespace');
  const parent = process.env.ARENA20_PARENT_NETNS || '';
  if (!/^net:\[\d+\]$/.test(parent) || fs.readlinkSync('/proc/self/ns/net') === parent) {
    throw new Error('separate network namespace required');
  }
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .map((line) => line.trim().split(':')[0]).filter(Boolean);
  if (interfaces.length !== 1 || interfaces[0] !== 'lo') throw new Error('network namespace is not loopback-only');
  const status = fs.readFileSync('/proc/self/status', 'utf8');
  const caps = status.match(/^CapEff:\s*([0-9a-f]+)$/mi);
  const nnp = status.match(/^NoNewPrivs:\s*(\d+)$/m);
  if (!caps || BigInt(`0x${caps[1]}`) !== 0n || !nnp || nnp[1] !== '1') {
    throw new Error('capabilities or no-new-privileges safeguard missing');
  }
  // An isolated network namespace with only loopback has no outside network interface.
  // Unix-domain sockets are still local IPC and must be protected separately by permissions.
}

module.exports = { REQUIRED, assertConfig, assertNetworkNamespace };
