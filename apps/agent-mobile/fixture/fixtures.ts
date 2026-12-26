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
  | 'recovery-cashin-unsupported'
  // Agent Support list/detail/form with synthetic cases; all writes refused below.
  | 'support-cases'
  // ACTUAL-APP cross-journey verification (2026-12-22). All data below is synthetic.
  // Every non-GET in these scenarios is refused (403) and logged to
  // `window.__fixtureWriteAttempts`, so a verification run can prove zero write attempts
  // were made and that none could have reached a real backend.
  // Unauthenticated sign-in entry (AppFixture does not seed a session for this one).
  | 'sign-in'
  // Authenticated, every capability allowed, populated Home/History/Funding/Send/Bank/
  // Account/PIN/Support reads. Journeys stop before any authorize/quote/MFA submit.
  | 'cross-journey'
  // Home with no wallet, no receiving number and no recent activity.
  | 'home-empty'
  // Home whose profile/float/activity reads fail (500) with Retry affordances.
  | 'home-error'
  // Every capability denied: Home offers no journey entry, and the in-screen gates on
  // Funding/Send/Bank refuse when those routes are entered directly (`?route=`).
  | 'gated';

/** Scenarios in which EVERY non-GET is refused outright, before any canned handler. */
const WRITE_REFUSED_SCENARIOS: ReadonlySet<FixtureName> = new Set([
  'sign-in',
  'cross-journey',
  'home-empty',
  'home-error',
  'gated',
  'support-cases',
]);

const AGENT_ID = 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const apiError = (status: number, message: string, code?: string): Response =>
  json({ message, ...(code ? { code } : {}), statusCode: status }, status);

const ALL_SERVICES = [
  'CASH_IN',
  'CASH_OUT',
  'CASH_TO_CASH',
  'WALLET_TRANSFER',
  'EXTERNAL_BANK_TRANSFER',
  'AGENT_FUNDING',
  'AGENT_DEFUNDING',
] as const;

function capabilitiesBody(allowed: boolean) {
  return {
    agentId: AGENT_ID,
    permittedServices: allowed ? [...ALL_SERVICES] : [],
    evaluations: ALL_SERVICES.map((service) => ({
      service,
      canonicalService: service,
      allowed,
      reason: allowed ? null : 'SYNTHETIC_FIXTURE_DENIED',
    })),
  };
}

/**
 * Synthetic unified-history rows for Home recent activity, History and the history-derived
 * receipt. References/names are invented; the counterparty phone is a synthetic example
 * number and the UI masks it. Dates are relative to "now" so Today/Yesterday grouping
 * renders the same whenever the harness runs.
 */
function syntheticHistory(url: string) {
  const now = Date.now();
  const at = (hoursAgo: number) => new Date(now - hoursAgo * 3_600_000).toISOString();
  const rows = [
    {
      id: 'synth-tx-1', type: 'CASH_IN', status: 'COMPLETED', amountMinor: '1000000',
      currency: 'NGN', direction: 'DEBIT', createdAt: at(2), completedAt: at(2),
      reference: 'SYNTH-CASHIN-001', narration: 'Synthetic cash-in for layout verification',
      feeMinor: '0', counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08012345678' },
      commission: null, failureCode: null, failureMessage: null,
    },
    {
      id: 'synth-tx-2', type: 'CASH_OUT', status: 'COMPLETED', amountMinor: '500000',
      currency: 'NGN', direction: 'CREDIT', createdAt: at(5), completedAt: at(5),
      reference: 'SYNTH-CASHOUT-002', narration: 'Synthetic cash-out for layout verification',
      feeMinor: '0', counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08012345678' },
      commission: null, failureCode: null, failureMessage: null,
    },
    {
      id: 'synth-tx-3', type: 'CASH_TO_CASH', status: 'PENDING', amountMinor: '1500000',
      currency: 'NGN', direction: 'DEBIT', createdAt: at(26), completedAt: null,
      reference: 'SYNTH-SENDCASH-003', narration: 'Synthetic send-cash awaiting claim',
      feeMinor: '10000', counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08012345678' },
      commission: null, failureCode: null, failureMessage: null,
    },
    {
      id: 'synth-tx-4', type: 'AGENT_FUNDING', status: 'COMPLETED', amountMinor: '5000000',
      currency: 'NGN', direction: 'CREDIT', createdAt: at(30), completedAt: at(30),
      reference: 'SYNTH-FUNDING-004', narration: 'Synthetic float funding',
      feeMinor: '0', counterparty: null, commission: null, failureCode: null, failureMessage: null,
    },
    {
      id: 'synth-tx-5', type: 'EXTERNAL_BANK_TRANSFER', status: 'COMPLETED', amountMinor: '2000000',
      currency: 'NGN', direction: 'DEBIT', createdAt: at(50), completedAt: at(50),
      reference: 'SYNTH-BANK-005', narration: 'Synthetic bank transfer',
      feeMinor: '5000', counterparty: null, commission: null, failureCode: null, failureMessage: null,
    },
  ];
  const type = new URL(url, 'http://fixture.invalid').searchParams.get('type');
  const items = type ? rows.filter((r) => r.type === type) : rows;
  return {
    items,
    pagination: { page: 1, limit: 20, total: items.length, totalPages: 1, hasNextPage: false },
  };
}

/** Endpoints every authenticated screen may touch; answered plausibly so the shell renders. */
function baseRoutes(url: string, name: FixtureName): Response | null {
  // ---- Scenario overrides for the cross-journey verification set -------------------------
  if (name === 'home-error') {
    if (url.includes('/agents/me/profile') || url.includes('/financial-position') || url.includes('/agents/me/transactions')) {
      return apiError(500, 'Synthetic fixture read failure');
    }
  }
  if (name === 'home-empty') {
    if (url.includes('/financial-position')) {
      return json({
        agentId: AGENT_ID, currency: 'NGN', balanceMinor: '0', availableBalanceMinor: '0',
        walletExists: false,
      });
    }
    if (url.includes('/agents/me/receiving-number')) {
      return json({ agentId: AGENT_ID, receivingNumber: null, status: 'NONE' });
    }
    if (url.includes('/agents/me/transactions')) {
      return json({
        items: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 1, hasNextPage: false },
      });
    }
  }
  if (name === 'gated' && url.includes('/agents/me/capabilities')) {
    return json(capabilitiesBody(false));
  }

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
    // Exact AgentFinancialPosition shape; the previous canned body omitted balanceMinor /
    // walletExists, so Home rendered a placeholder instead of the board float.
    return json({
      agentId: AGENT_ID, currency: 'NGN', balanceMinor: '18500000',
      availableBalanceMinor: '18500000', walletExists: true, walletId: 'synth-wallet-1',
      status: 'ACTIVE',
    });
  }
  if (url.includes('/agents/me/limits')) {
    return json({ agentId: AGENT_ID, currency: 'NGN', asOf: '2026-12-13T00:00:00.000Z', products: [] });
  }
  if (url.includes('/agents/me/capabilities')) {
    return json(capabilitiesBody(true));
  }
  if (url.includes('/agents/me/outlets')) return json([]);
  if (url.includes('/agents/me/terminals')) return json([]);
  if (url.includes('/agents/me/contact')) return json({ registeredPhone: null, verifiedAt: null, smsEnabled: false });
  if (url.includes('/agents/me/transactions')) return json(syntheticHistory(url));
  if (url.includes('/transfer-recipient/identity-eligibility')) {
    return json({
      receivingNumber: '8012345678',
      display: 'Synthetic Customer',
      redemptionMethod: 'AGENT_CASH',
      eligibility: { verdict: 'ELIGIBLE', reason: 'SYNTHETIC_FIXTURE', checkedAt: new Date().toISOString(), advisory: true },
    });
  }
  if (url.includes('/agents/me/transfer-recipient')) {
    // Beneficiary lookup: an ACTIVE Customer, which is what the claim step requires before it will
    // offer Continue. The display name and numbers are synthetic examples.
    return json({
      ownerType: 'CUSTOMER',
      ownerId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      walletId: 'synth-customer-wallet-1',
      receivingNumber: '8012345678',
      display: 'Synthetic Customer',
      status: 'ACTIVE',
    });
  }
  // ---- Funding (read-only; requesting an account is a POST and is refused) ---------------
  if (/\/agents\/me\/banking\/funding-account\/[^/]+\/deposits/.test(url)) {
    return json([
      {
        id: 'synth-deposit-1', reference: 'SYNTH-DEP-001', amountMinor: '5000000',
        currency: 'NGN', receivedAt: new Date(Date.now() - 86_400_000).toISOString(),
        state: 'FLOAT_CREDITED',
      },
    ]);
  }
  if (url.includes('/agents/me/banking/funding-account')) {
    return json({
      state: 'PROVISIONED', agentId: AGENT_ID, institutionId: 'synth-institution-1',
      walletId: 'synth-wallet-1', providerKey: 'synthetic', currency: 'NGN',
      purpose: 'AGENT_FLOAT_FUNDING',
      // Masked on purpose: evidence screenshots must never carry a full account number.
      accountNumber: '0123 •••• 89', bankName: 'Synthetic Bank',
      accountName: 'MONIENAIJA SYNTHETIC AGENT',
    });
  }
  // ---- Send-to-wallet saved beneficiaries (read-only list) --------------------------------
  if (/\/agents\/me\/beneficiaries(\?|$)/.test(url)) {
    return json({
      items: [
        {
          id: 'synth-saved-1', nickname: 'Synthetic Saved', receivingNumber: '8012345678',
          isActive: true, recipientType: 'CUSTOMER',
          recipientId: 'customer-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
        },
      ],
    });
  }
  // ---- Bank transfer reads (destinations, directory, pricing preview) ---------------------
  if (url.includes('/agents/me/banking/beneficiaries')) {
    return json({
      items: [
        {
          id: 'synth-bank-dest-1', nickname: 'Synthetic Destination',
          displayName: 'Synthetic Destination', bankCode: 'SYN', destinationName: 'Synthetic Destination',
          receivingNumber: '0123456789', isVerified: true, isActive: true,
          status: 'ACTIVE', beneficiaryType: 'BANK_ACCOUNT',
        },
      ],
    });
  }
  if (url.includes('/agents/me/banking/banks')) {
    return json({
      items: [
        { bankCode: 'SYN', bankName: 'Synthetic Bank', shortName: 'Synthetic', nipSupported: true, status: 'ACTIVE' },
      ],
    });
  }
  if (url.includes('/agents/me/banking/bank-transfer-preview')) {
    const params = new URL(url, 'http://fixture.invalid').searchParams;
    const principal = BigInt(params.get('amountMinor') ?? '0');
    const fee = 5000n; // ₦50.00 synthetic preview fee, matching the board illustration.
    return json({
      principalMinor: principal.toString(), currency: 'NGN', feeMinor: fee.toString(),
      vatMinor: '0', totalDebitMinor: (principal + fee).toString(),
      pricingSource: 'APPROVED_RULE', beneficiaryId: params.get('beneficiaryId') ?? '',
      bankCode: 'SYN',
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

/** Synthetic Support cases for the `support-cases` fixture. No real ticket, name or account data. */
const SUPPORT_FIXTURE_TICKETS = [
  {
    id: 'synth-case-1',
    reference: 'SUP-SYNTH-001',
    subject: 'Cash-out not received',
    category: 'CASH_OUT',
    description: 'Synthetic case for layout verification. No customer or account data.',
    status: 'OPEN',
    priority: 'HIGH',
    fundingRequestId: null,
    relatedTransferId: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    resolvedAt: null,
    closedAt: null,
    version: 1,
  },
  {
    id: 'synth-case-2',
    reference: 'SUP-SYNTH-002',
    subject: 'Wrong amount debited',
    category: 'CASH_TO_CASH',
    description: 'Synthetic case for layout verification.',
    status: 'IN_PROGRESS',
    priority: 'MEDIUM',
    fundingRequestId: null,
    relatedTransferId: null,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    resolvedAt: null,
    closedAt: null,
    version: 1,
  },
  {
    id: 'synth-case-3',
    reference: 'SUP-SYNTH-003',
    subject: 'Customer did not get cash',
    category: 'TERMINAL',
    description: 'Synthetic case for layout verification.',
    status: 'RESOLVED',
    priority: 'LOW',
    fundingRequestId: null,
    relatedTransferId: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    updatedAt: '2026-12-18T10:00:00.000Z',
    resolvedAt: null,
    closedAt: null,
    version: 1,
  },
];

const SUPPORT_FIXTURE_MESSAGES = [
  {
    id: 'synth-msg-1',
    ticketId: 'synth-case-1',
    authorType: 'AGENT',
    authorId: 'synthetic-agent',
    body: 'Synthetic update for layout verification.',
    isInternal: false,
    createdAt: '2026-12-20T10:05:00.000Z',
    updatedAt: '2026-12-20T10:05:00.000Z',
  },
  {
    id: 'synth-msg-2',
    ticketId: 'synth-case-1',
    authorType: 'SUPPORT',
    authorId: 'synthetic-support',
    body: 'Synthetic reply for layout verification. We are checking this case.',
    isInternal: false,
    createdAt: '2026-12-20T10:30:00.000Z',
    updatedAt: '2026-12-20T10:30:00.000Z',
  },
];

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

    // Every non-GET is logged (method + path only, never a body, so no PIN/OTP/credential
    // can leak into evidence) and, in the verification scenarios, refused outright. A run
    // that reports zero logged attempts therefore made no financial/PIN/ticket/reply/
    // credential write attempt at all; a non-zero log still could not have reached a
    // real backend, because the refusal happens here, in the page.
    if (method !== 'GET') {
      const log = ((globalThis as unknown as { __fixtureWriteAttempts?: unknown[] })
        .__fixtureWriteAttempts ??= []);
      log.push({ method, path: url.split('?')[0].slice(-120) });
      if (WRITE_REFUSED_SCENARIOS.has(name)) {
        return respond(apiError(403, 'Fixture harness: all writes are blocked in this scenario'));
      }
    }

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

    // ---- Agent Support: synthetic cases, writes blocked -----------------------------------
    // Ticket creation, replies and PIN writes are refused outright in this fixture, so a
    // capture run can exercise list/detail/form navigation and validation with no write path.
    if ((name === 'support-cases' || name === 'cross-journey') && method === 'GET') {
      if (/\/agents\/me\/support\/tickets\/[^/]+\/messages/.test(url)) {
        const ticketId = decodeURIComponent(url.split('/support/tickets/')[1].split('/')[0]);
        return respond(json(SUPPORT_FIXTURE_MESSAGES.filter((m) => m.ticketId === ticketId)));
      }
      if (/\/agents\/me\/support\/tickets\/[^/?]+/.test(url)) {
        const ticketId = decodeURIComponent(url.split('/support/tickets/')[1].split(/[/?]/)[0]);
        const ticket = SUPPORT_FIXTURE_TICKETS.find((item) => item.id === ticketId);
        return respond(ticket ? json(ticket) : apiError(404, 'Synthetic case not found'));
      }
      if (url.includes('/agents/me/support/tickets')) {
        return respond(
          json({
            items: SUPPORT_FIXTURE_TICKETS,
            pagination: {
              page: 1,
              limit: 20,
              total: SUPPORT_FIXTURE_TICKETS.length,
              totalPages: 1,
              hasNextPage: false,
            },
          }),
        );
      }
    }

    const base = baseRoutes(url, name);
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
