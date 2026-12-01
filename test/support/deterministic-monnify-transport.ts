import { createHash } from 'node:crypto';

import type {
  MonnifyHttpClient,
  MonnifyHttpRequest,
  MonnifyHttpResponse,
} from '../../src/banking/monnify/monnify.http';
import {
  DETERMINISTIC_TRANSPORT_FLAG,
  DETERMINISTIC_TRANSPORT_VALUE,
} from '../../src/banking/monnify/monnify.http';

/**
 * A deterministic stand-in for the Monnify HTTP leg, for acceptance runs only.
 *
 * What this does NOT replace, and why that matters: everything above the transport is real. The
 * browser makes real HTTP to the application, the API runs its real authorization guards against a
 * real PostgreSQL catalogue, the approval workflow really writes and really applies, and the adapter
 * really decrypts each envelope and really maps these responses. The only synthetic part is the
 * answer the remote provider gives.
 *
 * That is a real limitation and it is stated as one rather than papered over: this proves the
 * platform's half of the conversation, not Monnify's. Proving Monnify's half needs a reachable
 * sandbox deployment, which is recorded as remaining staging work.
 *
 * Two properties are asserted by the tests that use it, because they are what make it trustworthy:
 *
 *  1. every request is recorded, so a test can prove *which* credential reached the wire and that a
 *     pending profile never did;
 *  2. the login response echoes a digest of the Basic credential it was presented, so a test can
 *     prove the bearer token corresponds to the *approved* profile and not to anything else.
 */

export interface RecordedMonnifyRequest {
  readonly method: MonnifyHttpRequest['method'];
  readonly path: string;
  /** Only ever the scheme and a digest — never a credential. */
  readonly authorizationScheme: 'Basic' | 'Bearer' | 'other';
  readonly credentialDigest: string | null;
  readonly body: string | null;
}

export const CANNED_BANKS = [
  { code: '044', name: 'Access Bank' },
  { code: '058', name: 'Guaranty Trust Bank' },
] as const;

/** The token the canned login returns for a given credential digest. */
export const cannedAccessToken = (credentialDigest: string): string =>
  `canned-access-token-${credentialDigest.slice(0, 12)}`;

export class RecordingDeterministicMonnifyTransport implements MonnifyHttpClient {
  readonly requests: RecordedMonnifyRequest[] = [];
  /** Set to make the next login fail with this HTTP status, to prove error mapping end to end. */
  failNextLoginWith: number | null = null;

  // Deliberately synchronous inside: a deterministic answer needs no I/O, and returning an already
  // settled promise makes call ordering observable without introducing timing flakiness.
  send(request: MonnifyHttpRequest): Promise<MonnifyHttpResponse> {
    return Promise.resolve(this.respond(request));
  }

  private respond(request: MonnifyHttpRequest): MonnifyHttpResponse {
    const [scheme, encoded] = request.authorization.split(' ');
    const authorizationScheme =
      scheme === 'Basic' || scheme === 'Bearer' ? scheme : ('other' as const);
    const credentialDigest =
      scheme === 'Basic' && encoded
        ? digest(Buffer.from(encoded, 'base64').toString('utf8'))
        : scheme === 'Bearer' && encoded
          ? encoded
          : null;

    this.requests.push({
      method: request.method,
      path: request.path,
      authorizationScheme,
      credentialDigest,
      body: request.body ?? null,
    });

    if (request.path === '/api/v1/auth/login') {
      if (this.failNextLoginWith !== null) {
        const status = this.failNextLoginWith;
        this.failNextLoginWith = null;
        return { status, body: { requestSuccessful: false, responseMessage: 'canned failure' } };
      }
      return {
        status: 200,
        body: {
          requestSuccessful: true,
          responseMessage: 'success',
          responseBody: {
            // Derived from the presented credential so a test can tie the bearer to the profile.
            accessToken: cannedAccessToken(credentialDigest ?? 'anonymous'),
            expiresIn: 3600,
          },
        },
      };
    }

    if (request.path === '/api/v1/sdk/transactions/banks' || request.path === '/api/v1/banks') {
      return {
        status: 200,
        body: {
          requestSuccessful: true,
          responseMessage: 'success',
          responseBody: CANNED_BANKS,
        },
      };
    }

    // Anything else: a deterministic, recognisable refusal. A test that reaches an unexpected path
    // should fail loudly rather than receive a plausible-looking success.
    return {
      status: 404,
      body: { requestSuccessful: false, responseMessage: `no canned response for ${request.path}` },
    };
  }

  /** Paths requested, in order. Convenient for asserting "the provider was never called". */
  get paths(): string[] {
    return this.requests.map((entry) => entry.path);
  }

  get loginCount(): number {
    return this.requests.filter((entry) => entry.path === '/api/v1/auth/login').length;
  }
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * Refuses to construct anything unless the process is explicitly a deterministic-transport run.
 * A support module that can be instantiated in the wrong process is a hazard, not a convenience.
 */
export function assertDeterministicTransportPermitted(): void {
  const nodeEnv = process.env.NODE_ENV;
  if (
    process.env[DETERMINISTIC_TRANSPORT_FLAG] !== DETERMINISTIC_TRANSPORT_VALUE ||
    (nodeEnv !== 'test' && nodeEnv !== 'development')
  ) {
    throw new Error(
      `Deterministic Monnify transport requires ${DETERMINISTIC_TRANSPORT_FLAG}=` +
        `${DETERMINISTIC_TRANSPORT_VALUE} and NODE_ENV=test|development ` +
        `(got NODE_ENV=${nodeEnv ?? '(unset)'}).`,
    );
  }
}

export function createDeterministicTransport(): RecordingDeterministicMonnifyTransport {
  assertDeterministicTransportPermitted();
  return new RecordingDeterministicMonnifyTransport();
}
