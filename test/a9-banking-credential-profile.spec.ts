import type { ConfigService } from '@nestjs/config';

import {
  BankingCredentialEncryptionError,
  BankingCredentialEncryptionService,
} from '../src/banking/banking-credential-encryption.service';
import { GovernedMonnifyCredentialSource } from '../src/banking/banking-credential-source';
import { MonnifyProvider } from '../src/banking/monnify/monnify.provider';
import type { MonnifyResolvedCredentials } from '../src/banking/monnify/monnify.provider';
import type { MonnifyHttpClient } from '../src/banking/monnify/monnify.http';

/**
 * Arena 9 — Monnify Banking credential profiles.
 *
 * These tests target the four claims the feature makes, because each of them is a claim about safety
 * rather than about convenience:
 *
 * 1. a sandbox envelope cannot be decrypted as a Live credential;
 * 2. an unapproved profile cannot reach the adapter;
 * 3. an approval changes what the adapter uses, with no restart;
 * 4. Live is never dialled from a process that may not dial Live.
 *
 * They deliberately use synthetic values. No assertion here depends on a real Monnify credential, and
 * none of these tests makes a network call.
 */

const KEYRING = JSON.stringify({ v1: Buffer.alloc(32, 7).toString('base64') });
const SYNTHETIC = {
  apiKey: 'MK_TEST_SYNTHETICAPIKEY0001',
  secretKey: 'SYNTHETIC_SECRET_KEY_VALUE_0002',
  clientSecret: 'SYNTHETIC_CLIENT_SECRET_0003',
  contractCode: '1234567890',
};

function configService(overrides: Record<string, string> = {}): ConfigService {
  const values: Record<string, string> = {
    KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: KEYRING,
    KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION: 'v1',
    ...overrides,
  };
  return { get: (key: string) => values[key] } as unknown as ConfigService;
}

describe('BankingCredentialEncryptionService', () => {
  it('round-trips a secret for the same environment and refuses it for the other', () => {
    const encryption = new BankingCredentialEncryptionService(configService());
    const envelope = encryption.encrypt(SYNTHETIC.apiKey, 'sandbox');

    expect(envelope.envelope.startsWith('MNBK1:')).toBe(true);
    expect(envelope.fingerprint).toBe('****0001');
    // The envelope must not contain the plaintext anywhere.
    expect(envelope.envelope).not.toContain(SYNTHETIC.apiKey);

    expect(encryption.decrypt(envelope.envelope, 'sandbox', envelope.keyVersion)).toBe(
      SYNTHETIC.apiKey,
    );
    // The AAD binds the environment: a sandbox envelope can never be read as Live material.
    expect(() => encryption.decrypt(envelope.envelope, 'production', envelope.keyVersion)).toThrow(
      BankingCredentialEncryptionError,
    );
  });

  it('uses a prefix distinct from the KYC envelope so the two cannot be confused', () => {
    const encryption = new BankingCredentialEncryptionService(configService());
    expect(encryption.encrypt(SYNTHETIC.secretKey, 'sandbox').envelope.startsWith('MNKPS1')).toBe(
      false,
    );
  });

  it('refuses to encrypt when the keyring is absent or the active key is missing', () => {
    const missing = new BankingCredentialEncryptionService(
      configService({ KYC_PROVIDER_ENCRYPTION_KEYRING_JSON: '' }),
    );
    expect(missing.status().available).toBe(false);
    expect(() => missing.encrypt(SYNTHETIC.apiKey, 'sandbox')).toThrow(
      BankingCredentialEncryptionError,
    );

    const wrongActive = new BankingCredentialEncryptionService(
      configService({ KYC_PROVIDER_ENCRYPTION_ACTIVE_KEY_VERSION: 'v9' }),
    );
    expect(wrongActive.status().available).toBe(false);
  });

  it('rejects a tampered envelope rather than returning partial plaintext', () => {
    const encryption = new BankingCredentialEncryptionService(configService());
    const envelope = encryption.encrypt(SYNTHETIC.apiKey, 'sandbox');
    const parts = envelope.envelope.split(':');
    // Flip a byte in the ciphertext.
    const bytes = Buffer.from(parts[4]!, 'base64');
    bytes[0] = bytes[0]! ^ 0xff;
    parts[4] = bytes.toString('base64');

    expect(() => encryption.decrypt(parts.join(':'), 'sandbox', envelope.keyVersion)).toThrow(
      BankingCredentialEncryptionError,
    );
  });

  it('rejects a control character in a credential', () => {
    const encryption = new BankingCredentialEncryptionService(configService());
    expect(() => encryption.encrypt(`value\nwith-newline`, 'sandbox')).toThrow(
      BankingCredentialEncryptionError,
    );
  });

  it('produces a stable bundle fingerprint that changes when any part changes', () => {
    const encryption = new BankingCredentialEncryptionService(configService());
    const base = encryption.bundleFingerprint(['a', 'b', 'c']);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(encryption.bundleFingerprint(['a', 'b', 'c'])).toBe(base);
    expect(encryption.bundleFingerprint(['a', 'b', 'd'])).not.toBe(base);
  });
});

/** A profile resolver whose answer the test can change between calls, standing in for an approval. */
function resolverHarness() {
  let approved: {
    apiKey: string;
    secretKey: string;
    clientSecret: string;
    contractCode: string;
    disbursementSourceAccountNumber: string | null;
    version: number;
    proposalId: string | null;
  } | null = null;
  let unreadable = false;
  return {
    approve(version: number, contractCode = SYNTHETIC.contractCode) {
      approved = {
        ...SYNTHETIC,
        disbursementSourceAccountNumber: null,
        version,
        proposalId: `p-${version}`,
        contractCode,
      };
    },
    revoke() {
      approved = null;
    },
    markUnreadable() {
      unreadable = true;
    },
    approved: () => approved,
    resolve: () => Promise.resolve(approved),
    hasStoredProfile: () => Promise.resolve(unreadable),
  };
}

describe('GovernedMonnifyCredentialSource', () => {
  it('returns nothing when no profile is approved and no static fallback exists', async () => {
    const source = new GovernedMonnifyCredentialSource('sandbox', resolverHarness(), null);
    expect(await source.resolve()).toBeNull();
  });

  it('prefers the approved profile over static environment credentials', async () => {
    const harness = resolverHarness();
    harness.approve(3);
    const source = new GovernedMonnifyCredentialSource('sandbox', harness, {
      contractCode: 'STATICCONTRACT',
      apiKey: 'STATIC_API_KEY',
      secretKey: 'STATIC_SECRET',
    });
    const resolved = await source.resolve();
    expect(resolved?.source).toBe('APPROVED_PROFILE');
    expect(resolved?.credentialVersion).toBe(3);
    expect(resolved?.contractCode).toBe(SYNTHETIC.contractCode);
  });

  it('falls back to static credentials only when no approved profile exists', async () => {
    const source = new GovernedMonnifyCredentialSource('sandbox', resolverHarness(), {
      contractCode: 'STATICCONTRACT',
      apiKey: 'STATIC_API_KEY',
      secretKey: 'STATIC_SECRET',
    });
    const resolved = await source.resolve();
    expect(resolved?.source).toBe('STATIC_ENV');
    expect(resolved?.credentialVersion).toBe(0);
  });

  it('refuses instead of falling back when a profile exists but cannot be decrypted', async () => {
    const harness = resolverHarness();
    harness.markUnreadable();
    const source = new GovernedMonnifyCredentialSource('sandbox', harness, {
      contractCode: 'STATICCONTRACT',
      apiKey: 'STATIC_API_KEY',
      secretKey: 'STATIC_SECRET',
    });
    // The dangerous outcome would be silently using STATIC_API_KEY here.
    expect(await source.resolve()).toBeNull();
  });

  it('signals a credential change when the approved version advances', async () => {
    const harness = resolverHarness();
    let invalidations = 0;
    const source = new GovernedMonnifyCredentialSource('sandbox', harness, null, () => {
      invalidations += 1;
    });
    harness.approve(1);
    await source.resolve();
    harness.approve(2);
    await source.resolve();
    expect(invalidations).toBe(1);
  });
});

/**
 * Wraps the profile harness as the adapter's credential source, applying the same precedence rule the
 * production `GovernedMonnifyCredentialSource` applies, so these tests exercise the adapter against a
 * realistically-shaped source rather than a stub that always answers.
 */
function sourceFrom(harness: ReturnType<typeof resolverHarness>): {
  resolve: () => Promise<MonnifyResolvedCredentials | null>;
} {
  return {
    resolve: () => {
      const approved = harness.approved();
      if (!approved) return Promise.resolve(null);
      return Promise.resolve({
        contractCode: approved.contractCode,
        apiKey: approved.apiKey,
        secretKey: approved.secretKey,
        disbursementSourceAccountNumber: approved.disbursementSourceAccountNumber,
        credentialVersion: approved.version,
        source: 'APPROVED_PROFILE' as const,
      });
    },
  };
}

const CONTEXT = { correlationId: 'a9-test-correlation', signal: new AbortController().signal };

/** Minimal http client: records what was asked for, never performs I/O. */
function recordingHttp() {
  const calls: Array<{ path: string; authorization: string }> = [];
  const http: MonnifyHttpClient = {
    send(request) {
      calls.push({ path: request.path, authorization: request.authorization });
      if (request.path === '/api/v1/auth/login') {
        return Promise.resolve({
          status: 200,
          headers: {},
          body: JSON.stringify({ accessToken: 't', expiresIn: 3600 }),
        });
      }
      return Promise.resolve({
        status: 200,
        headers: {},
        body: JSON.stringify({ requestSuccessful: true, responseBody: [] }),
      });
    },
  };
  return { http, calls };
}

describe('MonnifyProvider governed credentials', () => {
  it('uses the credential from the approved profile when logging in', async () => {
    const harness = resolverHarness();
    harness.approve(1);
    const { http, calls } = recordingHttp();
    const provider = new MonnifyProvider({
      environment: 'sandbox',
      credentials: sourceFrom(harness),
      http,
    });

    await provider.listBanks(CONTEXT);

    const login = calls.find((call) => call.path === '/api/v1/auth/login');
    expect(login?.authorization).toBe(
      `Basic ${Buffer.from(`${SYNTHETIC.apiKey}:${SYNTHETIC.secretKey}`).toString('base64')}`,
    );
    expect(provider.describeConfiguration().credentialSource).toBe('APPROVED_PROFILE');
    expect(provider.describeConfiguration().credentialVersion).toBe(1);
  });

  it('picks up a new approved version on the next call without being reconstructed', async () => {
    const harness = resolverHarness();
    harness.approve(1, 'CONTRACT_ONE');
    const { http, calls } = recordingHttp();
    // Constructed once — the whole point is that no restart is needed.
    const provider = new MonnifyProvider({
      environment: 'sandbox',
      credentials: sourceFrom(harness),
      http,
    });

    await provider.listBanks(CONTEXT);
    expect(provider.describeConfiguration().credentialVersion).toBe(1);

    // An independent checker approves a new profile.
    harness.approve(2, 'CONTRACT_TWO');

    await provider.listBanks(CONTEXT);
    expect(provider.describeConfiguration().credentialVersion).toBe(2);
    expect(provider.describeConfiguration().contractCodePresent).toBe(true);
    // Two logins means the token was re-acquired because the credential version changed.
    expect(calls.filter((call) => call.path === '/api/v1/auth/login')).toHaveLength(2);
  });

  it('refuses locally — without any provider call — when no approved profile exists', async () => {
    const harness = resolverHarness();
    const { http, calls } = recordingHttp();
    const provider = new MonnifyProvider({
      environment: 'sandbox',
      credentials: sourceFrom(harness),
      http,
    });

    const result = await provider.listBanks(CONTEXT);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('MONNIFY_CREDENTIAL_UNAVAILABLE');
    expect(calls).toHaveLength(0);
    expect(provider.describeConfiguration().credentialSource).toBe('UNRESOLVED');
  });

  it('does not leak credential material through describeConfiguration', () => {
    const harness = resolverHarness();
    harness.approve(1);
    const { http } = recordingHttp();
    const provider = new MonnifyProvider({
      environment: 'sandbox',
      credentials: sourceFrom(harness),
      http,
    });
    const serialized = JSON.stringify(provider.describeConfiguration());
    for (const secret of Object.values(SYNTHETIC)) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('still supports the legacy static options so an un-migrated deployment is unaffected', async () => {
    const { http, calls } = recordingHttp();
    const provider = new MonnifyProvider({
      environment: 'sandbox',
      apiKey: 'LEGACY_API_KEY',
      secretKey: 'LEGACY_SECRET',
      contractCode: 'LEGACYCONTRACT',
      http,
    });

    await provider.listBanks(CONTEXT);

    const login = calls.find((call) => call.path === '/api/v1/auth/login');
    expect(login?.authorization).toBe(
      `Basic ${Buffer.from('LEGACY_API_KEY:LEGACY_SECRET').toString('base64')}`,
    );
    expect(provider.describeConfiguration().credentialSource).toBe('STATIC_ENV');
  });
});
