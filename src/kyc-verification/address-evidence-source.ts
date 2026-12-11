import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { DojahAddressAssuranceSource } from './dojah-assurance-kyc.provider';

/**
 * Deterministic address-verification seam.
 *
 * The production path is a reviewed Dojah connector over the documented `POST /api/v1/kyc/address`
 * and `GET /api/v1/kyc/address?reference_id=…` surface, which this batch does not enable: no live
 * provider is configured and no billable call is made. Acceptance runs instead name a synthetic
 * registry (`KYC_ADDRESS_DETERMINISTIC_FIXTURES`) exactly the way the Prembly deterministic
 * transport is named, so Admin Web acceptance exercises the real service, the real reader and the
 * real decision chain against a fixed provider answer.
 *
 * The registry maps a submitted residential address (the address the customer's record already
 * holds) to the answer the provider would give. Anything absent from the registry is reported as
 * PENDING, never as VERIFIED: an unknown address is not a verified address.
 */
interface DeterministicAddressRecord {
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  verified: boolean;
  collected: { address?: string; lga?: string; state?: string } | null;
}

const ADDRESS_KEY = /^[a-z0-9 ,.'-]{3,200}$/i;

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * The Dojah contract only ever receives an opaque, UUID-shaped submission reference (the adapter
 * rejects anything else), so the deterministic provider mints one from the submitted address. The
 * real connector derives its reference from the provider's own `reference_id`.
 */
function referenceFor(key: string): string {
  const hex = createHash('sha256').update(key).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

class DeterministicDojahAddressSource implements DojahAddressAssuranceSource {
  private readonly submissions = new Map<string, { key: string; referenceId: string }>();

  constructor(private readonly records: ReadonlyMap<string, DeterministicAddressRecord>) {}

  submitAddressVerification(input: {
    firstName: string;
    lastName: string;
    mobile: string;
    street: string;
    lga: string;
    state: string;
  }): Promise<{ referenceId: string }> {
    const key = normalize(`${input.street} ${input.lga} ${input.state}`);
    const referenceId = referenceFor(key);
    this.submissions.set(referenceId, { key, referenceId });
    return Promise.resolve({ referenceId });
  }

  getAddressVerificationStatus(referenceId: string) {
    const submission = this.submissions.get(referenceId);
    const record = submission ? this.records.get(submission.key) : undefined;
    if (!record) {
      return Promise.resolve({
        referenceId,
        status: 'PENDING' as const,
        verified: false,
        collected: null,
      });
    }
    return Promise.resolve({
      referenceId,
      status: record.status,
      verified: record.verified,
      collected: record.collected,
    });
  }
}

/**
 * Returns the deterministic source only when a registry is named in a non-production environment.
 * Setting `KYC_ADDRESS_DETERMINISTIC_FIXTURES` in production throws immediately so production
 * refuses synthetic address fixtures at both validation and runtime boundaries.
 */
export function deterministicAddressSourceFromEnvironment():
  | DojahAddressAssuranceSource
  | undefined {
  const registryPath = process.env.KYC_ADDRESS_DETERMINISTIC_FIXTURES?.trim();
  if (!registryPath) return undefined;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('KYC_ADDRESS_DETERMINISTIC_FIXTURES is refused when NODE_ENV=production');
  }
  const parsed = JSON.parse(readFileSync(registryPath, 'utf8')) as Record<string, unknown>;
  const records = new Map<string, DeterministicAddressRecord>();
  for (const [address, value] of Object.entries(parsed)) {
    if (!ADDRESS_KEY.test(address) || !value || typeof value !== 'object') continue;
    const record = value as Record<string, unknown>;
    const status = record.status;
    if (status !== 'PENDING' && status !== 'COMPLETED' && status !== 'FAILED') continue;
    const collected = record.collected;
    records.set(normalize(address), {
      status,
      verified: record.verified === true,
      collected:
        collected && typeof collected === 'object'
          ? {
              ...(typeof (collected as Record<string, unknown>).address === 'string'
                ? { address: (collected as Record<string, string>).address }
                : {}),
              ...(typeof (collected as Record<string, unknown>).lga === 'string'
                ? { lga: (collected as Record<string, string>).lga }
                : {}),
              ...(typeof (collected as Record<string, unknown>).state === 'string'
                ? { state: (collected as Record<string, string>).state }
                : {}),
            }
          : null,
    });
  }
  return new DeterministicDojahAddressSource(records);
}
