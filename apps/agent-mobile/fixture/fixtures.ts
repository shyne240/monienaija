/**
 * Canned server responses for the fixture harness.
 *
 * Each fixture installs a `fetch` wrapper that answers a small set of paths and lets everything
 * else through unchanged. Because the real client still runs, the real `ApiError` /
 * `NetworkError` construction, the real classification helpers and the real screen state machines
 * all execute — only the wire is faked.
 *
 * Rules for adding a fixture here:
 *  - It must never POST to a real host. Anything not explicitly matched is answered with a
 *    synthetic failure, not forwarded, so a mistake cannot become a financial write.
 *  - The response must be one the server can actually produce. A fixture is evidence of UI
 *    behaviour, not of server behaviour.
 */
export type FixtureName =
  | 'claim-uncertain'
  | 'claim-redeemed'
  | 'claim-session-expired'
  // A088 — the post-sign-in recovery screen, in its three meaningful outcomes.
  | 'recovery-cashout-completed'
  | 'recovery-c2c-unknown'
  | 'recovery-cashin-unsupported';

const AGENT_ID = 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const apiError = (status: number, message: string, code?: string): Response =>
  json({ message, ...(code ? { code } : {}), statusCode: status }, status);

/** Endpoints every authenticated screen may touch; answered plausibly so the shell renders. */
function baseRoutes(url: string): Response | null {
  if (url.includes('/agents/me/profile')) {
    return json({
      id: AGENT_ID,
      reference: 'demo-agent-0001',
      status: 'ACTIVE',
      agentClassId: 'class-1',
      agentClass: { id: 'class-1', reference: 'ac-1', code: 'GOLD', name: 'Gold Agent', isActive: true },
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });
  }
  if (url.includes('/agents/me/receiving-number')) {
    return json({
      id: 'recv-1',
      agentId: AGENT_ID,
      receivingNumber: '8000000000',
      status: 'ACTIVE',
      assignedAt: '2025-01-01T00:00:00.000Z',
      revokedAt: null,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });
  }
  if (url.includes('/agents/me/transaction-pin')) {
    return json({ status: 'ACTIVE', exists: true, accountLocked: false, pinVersion: 1 });
  }
  if (url.includes('/financial-position')) {
    return json({ agentId: AGENT_ID, currency: 'NGN', availableMinor: '5000000', asOf: '2026-12-13T00:00:00.000Z' });
  }
  if (url.includes('/agents/me/limits')) {
    return json({ agentId: AGENT_ID, currency: 'NGN', asOf: '2026-12-13T00:00:00.000Z', products: [] });
  }
  if (url.includes('/agents/me/capabilities')) {
    return json({
      agentId: AGENT_ID,
      permittedServices: ['CASH_IN', 'CASH_OUT', 'CASH_TO_CASH'],
      evaluations: [
        { service: 'CASH_IN', canonicalService: 'CASH_IN', allowed: true, reason: null },
        { service: 'CASH_OUT', canonicalService: 'CASH_OUT', allowed: true, reason: null },
        { service: 'CASH_TO_CASH', canonicalService: 'CASH_TO_CASH', allowed: true, reason: null },
      ],
    });
  }
  if (url.includes('/agents/me/outlets')) return json([]);
  if (url.includes('/agents/me/terminals')) return json([]);
  if (url.includes('/agents/me/contact')) return json({ registeredPhone: null, verifiedAt: null, smsEnabled: false });
  if (url.includes('/agents/me/transfer-recipient')) {
    // Beneficiary lookup: an ACTIVE Customer, which is what the claim step requires before it will
    // offer Continue. The display name is synthetic.
    return json({
      ownerType: 'CUSTOMER',
      ownerId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      receivingNumber: '8012345678',
      display: 'Fixture Beneficiary',
      status: 'ACTIVE',
    });
  }
  return null;
}

/**
 * A088 — which interrupted operation each recovery fixture represents.
 *
 * The screen reads its operation from the durable record, not from a route parameter (that is the
 * point of it). So the fixture seeds the record exactly as `savePendingAgentOperation` would, and
 * `AppFixture` routes to the screen. Everything after that — the read, the ownership check, the
 * reconciliation call, the rendering — is the real code path.
 */
export const RECOVERY_FIXTURE_OPERATION: Partial<
  Record<FixtureName, { operationType: 'CASH_IN' | 'CASH_OUT' | 'CASH_TO_CASH_SEND'; amountMinor: string }>
> = {
  'recovery-cashout-completed': { operationType: 'CASH_OUT', amountMinor: '200000' },
  'recovery-c2c-unknown': { operationType: 'CASH_TO_CASH_SEND', amountMinor: '75000' },
  'recovery-cashin-unsupported': { operationType: 'CASH_IN', amountMinor: '150000' },
};

export function installFixtures(name: FixtureName): void {
  const originalFetch = globalThis.fetch.bind(globalThis);

  const claimConfirmBody = {
    senderPhone: '08031234567',
    transferNumber: '000042',
    beneficiaryPhone: '08012345678',
    customerId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    redemptionMethod: 'AGENT_CASH' as const,
  };

  // Not `async`: every branch returns a Response synchronously; the two throw branches simulate a
  // transport failure, which the client must see as a rejected fetch. Keeping it non-async makes
  // the throw-vs-return distinction explicit rather than hidden behind an await-less async body.
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const respond = (r: Response): Promise<Response> => Promise.resolve(r);
    const fail = (message: string): Promise<Response> => Promise.reject(new TypeError(message));
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();

    // ---- Cash→Cash claim submission: the three states this harness exists to capture --------
    if (method === 'POST' && /\/agents\/cash-to-cash\/claim-by-number$/.test(url)) {
      if (name === 'claim-uncertain') {
        // A lost response AFTER the server may have committed. The client must treat this as
        // uncertain and keep the original idempotency key — never as a failure.
        return fail('Failed to fetch');
      }
      if (name === 'claim-redeemed') {
        return respond(apiError(409, 'Transfer already claimed; use receipt recovery'));
      }
      if (name === 'claim-session-expired') {
        return respond(apiError(401, 'Invalid or expired session'));
      }
    }

    if (method === 'POST' && /\/agents\/me\/cash-to-cash\/claims\/[^/]+$/.test(url)) {
      if (name === 'claim-uncertain') return fail('Failed to fetch');
      return respond(apiError(404, 'Claim not found', 'C2C_CLAIM_NOT_AVAILABLE'));
    }

    // Mount-time reconciliation lookups must not resolve, or the screen leaves the uncertain state.
    if (method === 'GET' && /\/agents\/cash-to-cash\/claims\//.test(url)) {
      if (name === 'claim-redeemed') {
        return respond(json({
          status: 'COMPLETED',
          transferId: 'transfer-fixture-1',
          receiptReference: 'CASH_TO_CASH-FIXTURE-1',
          redemptionMethod: 'AGENT_CASH',
          claimedAt: '2026-12-13T00:00:00.000Z',
        }));
      }
      return respond(apiError(404, 'Claim not found', 'C2C_CLAIM_NOT_AVAILABLE'));
    }

    // ---- A088 recovery: the two read-only reconciliation endpoints ----------------------------
    if (method === 'POST' && /\/agents\/cash-out\/recover$/.test(url)) {
      // The production `AgentCashOutResult` shape for an already-settled operation. `REPLAYED`
      // means the server found the receipt for this exact key and is returning it unchanged.
      return respond(
        json({
          status: 'REPLAYED',
          journalId: 'journal-fixture-a088',
          agentId: AGENT_ID,
          customerId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
          amountMinor: '200000',
          currency: 'NGN',
          idempotencyKey: 'a088-original-key-1',
          requestHash: 'fixture-request-hash',
          replayed: true,
          correlationId: 'fixture-corr-a088',
          reference: 'MN-A088-FIXTURE-1',
        }),
      );
    }
    if (method === 'POST' && /\/agents\/cash-to-cash\/recover-funding$/.test(url)) {
      // `UNKNOWN` is the server declining to say. It must render as pending, never as failure.
      return respond(json({ status: 'UNKNOWN' }));
    }

    if (method === 'POST' && /\/mfa-challenges$/.test(url)) {
      return respond(json({
        challengeId: 'fixture-challenge-1',
        customerId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        purpose: 'CASH_TO_CASH_CLAIM',
        deliveryChannel: 'SMS',
        destinationMasked: '+234 803 *** 5678',
        delivered: true,
        issuedAt: new Date().toISOString(),
        ttlSeconds: 600,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        destination: 'phone ending 5678',
        attemptsRemaining: 3,
      }));
    }

    const base = baseRoutes(url);
    if (base) return respond(base);

    // Fail closed: anything unmatched is a synthetic failure, never a forwarded request. The
    // harness must not be able to reach a real backend by omission.
    return respond(apiError(400, `Fixture harness: no canned response for ${method} ${url}`));
  };

  // Keep the original reachable for the harness's own teardown/debugging.
  (globalThis as unknown as { __fixtureOriginalFetch?: typeof originalFetch }).__fixtureOriginalFetch =
    originalFetch;

  // Surface the claim parameters the confirmation screen would have submitted, so a reviewer can
  // see which fixture is in play without reading the address bar.
  (globalThis as unknown as { __fixtureClaim?: unknown }).__fixtureClaim = claimConfirmBody;
}
