import { AgentAppController } from '../src/agent/agent-app.controller';

/**
 * A086 — the preflight ENDPOINT, not just the evaluator.
 *
 * The evaluator tests prove the predicate is right. These prove the *route* cannot be abused:
 *
 *   - no Agent principal            → 401 before any lookup happens
 *   - an identifier that is not a registered recipient, or is another Agent's identity, or is
 *     ambiguous → refused by the SAME authorized resolver the transfer path uses
 *   - a non-Customer beneficiary    → refused (eligibility is a Customer concept here)
 *   - a malformed redemption method → 400, because silently defaulting would pick a payout method
 *     on the Agent's behalf
 *
 * and that the response carries only the minimum: a verdict, a coarse reason and advisory flags.
 * The negative assertions on the body are the point — "no KYC details" is a property of the actual
 * response shape, so it is checked against the real returned object.
 */

type Principal = { type: string; agentId?: string; customerId?: string };

function controllerWith(
  overrides: {
    resolve?: jest.Mock;
    evaluate?: jest.Mock;
  } = {},
) {
  const resolve =
    overrides.resolve ??
    jest.fn().mockResolvedValue({
      ownerType: 'CUSTOMER',
      ownerId: 'cust-1',
      receivingNumber: '8012345678',
      status: 'ACTIVE',
      display: 'Emeka Obi',
      walletId: 'wallet-1',
      currency: 'NGN',
    });
  const evaluate =
    overrides.evaluate ??
    jest.fn().mockResolvedValue({
      verdict: 'ELIGIBLE',
      reason: 'CURRENT_APPROVED_ASSESSMENT',
    });

  // Construct with only the collaborators this route touches; the rest are inert.
  const controller = Object.create(AgentAppController.prototype) as AgentAppController &
    Record<string, unknown>;
  (controller as unknown as { recipientResolution: unknown }).recipientResolution = {
    resolveForWalletTransfer: resolve,
  };
  (controller as unknown as { identityEligibility: unknown }).identityEligibility = { evaluate };
  (controller as unknown as { dataSource: unknown }).dataSource = { manager: { query: jest.fn() } };
  (controller as unknown as { requireAgentPrincipal: unknown }).requireAgentPrincipal = (
    AgentAppController.prototype as unknown as {
      requireAgentPrincipal: (req: unknown) => Principal;
    }
  ).requireAgentPrincipal;
  return { controller, resolve, evaluate };
}

const agentReq = (principal?: Principal) => ({ headers: {}, authorizationPrincipal: principal });
const agentPrincipal: Principal = { type: 'AGENT', agentId: 'agent-1' };

describe('A086 preflight endpoint — authorization boundaries', () => {
  it('refuses when there is no Agent principal, before any lookup', async () => {
    const { controller, resolve, evaluate } = controllerWith();
    await expect(
      (
        controller as unknown as {
          resolveIdentityEligibility: (
            req: unknown,
            identifier: string,
            method: string,
          ) => Promise<unknown>;
        }
      ).resolveIdentityEligibility(agentReq(undefined), '8012345678', 'AGENT_CASH'),
    ).rejects.toThrow(/Agent authentication required/);

    // The important part: entitlement is checked FIRST, so an unauthenticated caller cannot use
    // this route as an oracle to learn whether an identifier exists.
    expect(resolve).not.toHaveBeenCalled();
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('refuses a CUSTOMER principal — Agent entitlement is required', async () => {
    const { controller, evaluate } = controllerWith();
    await expect(
      (
        controller as unknown as {
          resolveIdentityEligibility: (
            req: unknown,
            identifier: string,
            method: string,
          ) => Promise<unknown>;
        }
      ).resolveIdentityEligibility(
        agentReq({ type: 'CUSTOMER', customerId: 'c-1' }),
        '8012345678',
        'AGENT_CASH',
      ),
    ).rejects.toThrow(/Agent authentication required/);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('refuses a malformed redemption method instead of defaulting to one', async () => {
    const { controller, evaluate } = controllerWith();
    await expect(
      (
        controller as unknown as {
          resolveIdentityEligibility: (
            req: unknown,
            identifier: string,
            method: string,
          ) => Promise<unknown>;
        }
      ).resolveIdentityEligibility(agentReq(agentPrincipal), '8012345678', 'WALLET'),
    ).rejects.toThrow(/redemptionMethod must be/);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('propagates the resolver refusal for an unregistered identifier', async () => {
    // Binding lives in the shared resolver: an Agent cannot ask about an arbitrary customer id.
    const { controller, evaluate } = controllerWith({
      resolve: jest.fn().mockRejectedValue(new Error('Recipient 8099999999 not found')),
    });
    await expect(
      (
        controller as unknown as {
          resolveIdentityEligibility: (
            req: unknown,
            identifier: string,
            method: string,
          ) => Promise<unknown>;
        }
      ).resolveIdentityEligibility(agentReq(agentPrincipal), '8099999999', 'AGENT_CASH'),
    ).rejects.toThrow(/not found/);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('refuses an ambiguous identifier', async () => {
    const { controller, evaluate } = controllerWith({
      resolve: jest.fn().mockRejectedValue(new Error('Recipient identifier is ambiguous')),
    });
    await expect(
      (
        controller as unknown as {
          resolveIdentityEligibility: (
            req: unknown,
            identifier: string,
            method: string,
          ) => Promise<unknown>;
        }
      ).resolveIdentityEligibility(agentReq(agentPrincipal), '8012345678', 'AGENT_CASH'),
    ).rejects.toThrow(/ambiguous/);
    expect(evaluate).not.toHaveBeenCalled();
  });

  it('refuses a non-Customer beneficiary', async () => {
    const { controller, evaluate } = controllerWith({
      resolve: jest.fn().mockResolvedValue({
        ownerType: 'AGENT',
        ownerId: 'agent-2',
        receivingNumber: '8012345678',
        status: 'ACTIVE',
        display: 'Other Agent',
        walletId: 'w-2',
        currency: 'NGN',
      }),
    });
    await expect(
      (
        controller as unknown as {
          resolveIdentityEligibility: (
            req: unknown,
            identifier: string,
            method: string,
          ) => Promise<unknown>;
        }
      ).resolveIdentityEligibility(agentReq(agentPrincipal), '8012345678', 'AGENT_CASH'),
    ).rejects.toThrow(/Customer beneficiaries only/);
    expect(evaluate).not.toHaveBeenCalled();
  });
});

describe('A086 preflight endpoint — minimum disclosure', () => {
  const call = async (
    overrides: Parameters<typeof controllerWith>[0] = {},
  ): Promise<Record<string, unknown>> => {
    const { controller } = controllerWith(overrides);
    return (
      controller as unknown as {
        resolveIdentityEligibility: (
          req: unknown,
          identifier: string,
          method: string,
        ) => Promise<Record<string, unknown>>;
      }
    ).resolveIdentityEligibility(agentReq(agentPrincipal), '8012345678', 'AGENT_CASH');
  };

  it('returns a verdict, a coarse reason and advisory flags — nothing more', async () => {
    const body = await call();
    expect(body.eligibility).toMatchObject({
      verdict: 'ELIGIBLE',
      reason: 'CURRENT_APPROVED_ASSESSMENT',
      advisory: true,
    });
    expect(typeof (body.eligibility as { checkedAt: unknown }).checkedAt).toBe('string');
    // The recipient the caller already resolved is echoed; no internal id beyond what the transfer
    // path already returns.
    expect(body).toMatchObject({
      ownerType: 'CUSTOMER',
      receivingNumber: '8012345678',
      display: 'Emeka Obi',
      redemptionMethod: 'AGENT_CASH',
    });
  });

  it('never discloses assessment, assessor, status enum, timestamps, BVN or NIN', async () => {
    // Force the evaluator to hand back junk-adjacent extras. The route must not forward them: the
    // response shape is built explicitly, not spread from the collaborator.
    const body = await call({
      evaluate: jest.fn().mockResolvedValue({
        verdict: 'INELIGIBLE',
        reason: 'ASSESSMENT_NOT_CURRENT',
        assessmentId: 'assessment-secret-1',
        assessedBy: 'supervisor-9',
        kycStatus: 'APPROVED',
        bvn: '22222222222',
        nin: '33333333333',
        expiresAt: '2027-01-01T00:00:00Z',
        documents: ['passport.png'],
      }),
    });
    const flat = JSON.stringify(body);
    for (const leak of [
      'assessment-secret-1',
      'supervisor-9',
      'kycStatus',
      '"APPROVED"',
      '22222222222',
      '33333333333',
      '2027-01-01',
      'passport.png',
      'bvn',
      'nin',
    ]) {
      expect(flat).not.toContain(leak);
    }
    expect((body.eligibility as { verdict: string }).verdict).toBe('INELIGIBLE');
  });

  it('reports UNABLE_TO_DETERMINE through the route unchanged, and never as approval', async () => {
    const body = await call({
      evaluate: jest
        .fn()
        .mockResolvedValue({ verdict: 'UNABLE_TO_DETERMINE', reason: 'SYSTEM_UNAVAILABLE' }),
    });
    expect(body.eligibility).toMatchObject({
      verdict: 'UNABLE_TO_DETERMINE',
      reason: 'SYSTEM_UNAVAILABLE',
      advisory: true,
    });
  });

  it('marks every answer advisory, so no caller can read it as authorization', async () => {
    for (const verdict of ['ELIGIBLE', 'INELIGIBLE', 'UNABLE_TO_DETERMINE']) {
      const body = await call({
        evaluate: jest.fn().mockResolvedValue({ verdict, reason: 'SYSTEM_UNAVAILABLE' }),
      });
      expect((body.eligibility as { advisory: boolean }).advisory).toBe(true);
    }
  });
});
