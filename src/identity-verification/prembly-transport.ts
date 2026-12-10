import * as dns from 'node:dns';
import { readFileSync } from 'node:fs';
import * as https from 'node:https';

import { isForbiddenOutboundIp } from '../notification/provider-security';

export type PremblyVerificationPath = '/verification/bvn_validation' | '/verification/vnin-basic';

export type PremblyTransport = (
  path: PremblyVerificationPath,
  options: {
    apiKey: string;
    number: string;
    timeoutMs: number;
    signal: AbortSignal;
  },
) => Promise<{ status: number; body: unknown }>;

type Address = { address: string; family: number };

const PREMBLY_HOST = 'api.prembly.com';
const MAX_RESPONSE_BYTES = 512 * 1024;
const IDENTITY_NUMBER = /^\d{11}$/;
// eslint-disable-next-line no-control-regex -- Control bytes are forbidden in provider credentials.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Fixed-host Prembly BVN/NIN Basic transport. Requests use the documented x-api-key header only;
 * there is no redirect following, retry, arbitrary URL, response logging or error-body forwarding.
 */
export function createPremblyHttpsTransport(
  deps: {
    lookup?: (hostname: string) => Promise<Address[]>;
    request?: typeof https.request;
  } = {},
): PremblyTransport {
  const lookup =
    deps.lookup ??
    ((hostname: string) => dns.promises.lookup(hostname, { all: true, verbatim: true }));
  const request = deps.request ?? https.request;

  return async (path, options) => {
    if (
      !['/verification/bvn_validation', '/verification/vnin-basic'].includes(path) ||
      typeof options.apiKey !== 'string' ||
      options.apiKey.trim().length < 16 ||
      options.apiKey.length > 512 ||
      CONTROL_CHARACTERS.test(options.apiKey) ||
      !IDENTITY_NUMBER.test(options.number) ||
      !Number.isSafeInteger(options.timeoutMs) ||
      options.timeoutMs < 1000 ||
      options.timeoutMs > 30000 ||
      options.signal.aborted
    ) {
      throw new Error('Prembly transport blocked');
    }

    const addresses = await lookup(PREMBLY_HOST);
    if (
      options.signal.aborted ||
      !addresses.length ||
      addresses.some((address) => isForbiddenOutboundIp(address.address))
    ) {
      throw new Error('Prembly transport blocked');
    }
    const pinned = addresses[0]!;
    const body = JSON.stringify({ number: options.number });

    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Prembly transport failure'));
        }
      };
      const req = request(
        {
          protocol: 'https:',
          hostname: PREMBLY_HOST,
          port: 443,
          servername: PREMBLY_HOST,
          path,
          method: 'POST',
          agent: false,
          headers: {
            'x-api-key': options.apiKey,
            accept: 'application/json',
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          },
          lookup: (_hostname, lookupOptions, callback) => {
            if (lookupOptions.all) {
              callback(null, [{ address: pinned.address, family: pinned.family }]);
            } else {
              callback(null, pinned.address, pinned.family);
            }
          },
        },
        (response) => {
          const status = response.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            response.resume();
            if (!settled) {
              settled = true;
              resolve({ status, body: null });
            }
            return;
          }
          let size = 0;
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              req.destroy();
              fail();
              return;
            }
            chunks.push(chunk);
          });
          response.on('error', fail);
          response.on('aborted', fail);
          response.on('end', () => {
            if (settled) return;
            try {
              const responseBody: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              settled = true;
              resolve({ status, body: responseBody });
            } catch {
              fail();
            }
          });
        },
      );
      const abort = () => {
        req.destroy();
        fail();
      };
      req.setTimeout(options.timeoutMs, () => {
        req.destroy();
        fail();
      });
      options.signal.addEventListener('abort', abort, { once: true });
      req.on('error', fail);
      req.on('close', () => options.signal.removeEventListener('abort', abort));
      if (options.signal.aborted) {
        abort();
        return;
      }
      req.end(body);
    });
  };
}

export const premblyHttpsTransport = createPremblyHttpsTransport();

/**
 * Deterministic in-process identity-provider adapter for governed staging/test acceptance runs.
 *
 * The BVN/NIN registry is a caller-supplied map of synthetic identifiers to either:
 *   - exact identity attributes (`firstName`, `lastName`, `dateOfBirth`), or
 *   - an explicit staging outcome (`match`, `mismatch`, `invalid-input`, `provider-unavailable`)
 *     for governed self-registration and failure-mode verification.
 *
 * It performs the same input validation as the HTTPS transport, accepts no network dependency,
 * and fails closed for any identifier that is not in the registry.
 *
 * Selection is strictly isolated to non-production: if `PREMBLY_DETERMINISTIC_FIXTURES` is set
 * when `NODE_ENV=production`, both environment validation and `deterministicPremblyTransportFromEnvironment`
 * throw immediately.
 */
export type PremblyDeterministicOutcome =
  | 'match'
  | 'mismatch'
  | 'invalid-input'
  | 'provider-unavailable';

export type PremblyDeterministicRecord =
  | {
      outcome?: 'match';
      firstName: string;
      lastName: string;
      dateOfBirth: string;
      kind?: 'BVN' | 'NIN';
    }
  | {
      outcome: 'match';
      matchSubmittedProfile: true;
      kind?: 'BVN' | 'NIN';
    }
  | {
      outcome: 'mismatch' | 'invalid-input' | 'provider-unavailable';
      firstName?: string;
      lastName?: string;
      dateOfBirth?: string;
      kind?: 'BVN' | 'NIN';
    };

export function createDeterministicPremblyTransport(
  registry: ReadonlyMap<string, PremblyDeterministicRecord>,
): PremblyTransport {
  return (path, options) =>
    Promise.resolve().then(() => {
      if (process.env.NODE_ENV === 'production') {
        throw new Error('PREMBLY_DETERMINISTIC_FIXTURES is refused when NODE_ENV=production');
      }
      if (
        !['/verification/bvn_validation', '/verification/vnin-basic'].includes(path) ||
        typeof options.apiKey !== 'string' ||
        options.apiKey.trim().length < 16 ||
        options.apiKey.length > 512 ||
        CONTROL_CHARACTERS.test(options.apiKey) ||
        !IDENTITY_NUMBER.test(options.number) ||
        !Number.isSafeInteger(options.timeoutMs) ||
        options.timeoutMs < 1000 ||
        options.timeoutMs > 30000 ||
        options.signal.aborted
      ) {
        throw new Error('Prembly transport blocked');
      }
      const record = registry.get(options.number);
      const requestedKind = path === '/verification/vnin-basic' ? 'NIN' : 'BVN';
      // Unknown identifier or wrong document kind: report the provider's own "no record" envelope
      // so the governed flow fails closed instead of inventing evidence.
      if (!record || (record.kind && record.kind !== requestedKind)) {
        return { status: 200, body: { status: true, response_code: '00', data: null } };
      }
      if (record.outcome === 'provider-unavailable') {
        return { status: 503, body: { status: false, response_code: '99' } };
      }
      if (record.outcome === 'invalid-input') {
        return { status: 400, body: { status: false, response_code: 'INVALID_INPUT' } };
      }
      if (record.outcome === 'mismatch') {
        return {
          status: 200,
          body: {
            status: true,
            response_code: '00',
            data: {
              [requestedKind === 'NIN' ? 'nin' : 'bvn']: options.number,
              firstName: record.firstName?.trim() || 'MismatchedFixture',
              lastName: record.lastName?.trim() || 'SyntheticRecord',
              dateOfBirth:
                record.dateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(record.dateOfBirth)
                  ? record.dateOfBirth
                  : '1901-01-01',
            },
          },
        };
      }
      if ('matchSubmittedProfile' in record) {
        return {
          status: 200,
          body: {
            status: true,
            response_code: '00',
            data: {
              [requestedKind === 'NIN' ? 'nin' : 'bvn']: options.number,
              firstName: '__DETERMINISTIC_SUBMITTED_PROFILE__',
              lastName: '__DETERMINISTIC_SUBMITTED_PROFILE__',
              dateOfBirth: '1970-01-01',
            },
          },
        };
      }
      return {
        status: 200,
        body: {
          status: true,
          response_code: '00',
          data: {
            [requestedKind === 'NIN' ? 'nin' : 'bvn']: options.number,
            firstName: record.firstName,
            lastName: record.lastName,
            dateOfBirth: record.dateOfBirth,
          },
        },
      };
    });
}

export function isPremblyInvalidInputIdentifier(identifier: string): boolean {
  const registryPath = process.env.PREMBLY_DETERMINISTIC_FIXTURES?.trim();
  if (!registryPath || process.env.NODE_ENV === 'production' || !IDENTITY_NUMBER.test(identifier)) {
    return false;
  }
  try {
    const parsed = JSON.parse(readFileSync(registryPath, 'utf8')) as Record<string, unknown>;
    const record = parsed[identifier];
    return (
      !!record &&
      typeof record === 'object' &&
      (record as Record<string, unknown>).outcome === 'invalid-input'
    );
  } catch {
    return false;
  }
}

export function isPremblySubmittedProfileMatchIdentifier(
  identifier: string,
  kind: 'BVN' | 'NIN',
): boolean {
  const registryPath = process.env.PREMBLY_DETERMINISTIC_FIXTURES?.trim();
  if (!registryPath || process.env.NODE_ENV === 'production' || !IDENTITY_NUMBER.test(identifier)) {
    return false;
  }
  try {
    const parsed = JSON.parse(readFileSync(registryPath, 'utf8')) as Record<string, unknown>;
    const raw = parsed[identifier];
    if (!raw || typeof raw !== 'object') return false;
    const record = raw as Record<string, unknown>;
    if (record.kind && record.kind !== kind) return false;
    return record.outcome === 'match' && record.matchSubmittedProfile === true;
  } catch {
    return false;
  }
}

export function deterministicPremblyTransportFromEnvironment(): PremblyTransport | undefined {
  const registryPath = process.env.PREMBLY_DETERMINISTIC_FIXTURES?.trim();
  if (!registryPath) return undefined;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('PREMBLY_DETERMINISTIC_FIXTURES is refused when NODE_ENV=production');
  }
  const parsed = JSON.parse(readFileSync(registryPath, 'utf8')) as Record<string, unknown>;
  const registry = new Map<string, PremblyDeterministicRecord>();
  for (const [identifier, value] of Object.entries(parsed)) {
    if (!IDENTITY_NUMBER.test(identifier) || !value || typeof value !== 'object') continue;
    const record = value as Record<string, unknown>;
    const kind = record.kind === 'BVN' || record.kind === 'NIN' ? record.kind : undefined;
    const outcome = record.outcome;
    if (
      outcome === 'mismatch' ||
      outcome === 'invalid-input' ||
      outcome === 'provider-unavailable'
    ) {
      registry.set(identifier, {
        outcome,
        ...(typeof record.firstName === 'string' ? { firstName: record.firstName.trim() } : {}),
        ...(typeof record.lastName === 'string' ? { lastName: record.lastName.trim() } : {}),
        ...(typeof record.dateOfBirth === 'string'
          ? { dateOfBirth: record.dateOfBirth.trim() }
          : {}),
        ...(kind ? { kind } : {}),
      });
      continue;
    }
    if (outcome !== undefined && outcome !== 'match') continue;
    if (outcome === 'match' && record.matchSubmittedProfile === true) {
      registry.set(identifier, {
        outcome: 'match',
        matchSubmittedProfile: true,
        ...(kind ? { kind } : {}),
      });
      continue;
    }
    const firstName = typeof record.firstName === 'string' ? record.firstName.trim() : '';
    const lastName = typeof record.lastName === 'string' ? record.lastName.trim() : '';
    const dateOfBirth = typeof record.dateOfBirth === 'string' ? record.dateOfBirth.trim() : '';
    if (!firstName || !lastName || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) continue;
    registry.set(identifier, {
      ...(outcome === 'match' ? { outcome } : {}),
      firstName,
      lastName,
      dateOfBirth,
      ...(kind ? { kind } : {}),
    });
  }
  return createDeterministicPremblyTransport(registry);
}
