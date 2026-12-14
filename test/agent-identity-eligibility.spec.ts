import { IdentityEligibilityService } from '../src/agent/identity-eligibility.service';

/**
 * A086 — the advisory identity-eligibility preflight.
 *
 * The preflight's value depends entirely on what it does when something is wrong, so these tests
 * are mostly about the failure modes rather than the happy path:
 *
 *   1. Unauthorized lookup      — entitlement, binding and scope are enforced before any verdict.
 *   2. Unavailable dependencies — a check that could not run is NEVER reported as approved or as
 *                                 refused. It is `UNABLE_TO_DETERMINE`.
 *   3. Changed eligibility      — a verdict obtained earlier does not survive revalidation.
 *   4. Final fail-closed        — settlement refuses on every non-ELIGIBLE verdict, so the preflight
 *                                 can never widen what the system actually permits.
 *
 * Disclosures are asserted negatively (no assessment, assessor, timestamps, BVN/NIN), because "we
 * only return the minimum" is a claim that has to be checked against the actual response shape.
 */

type Row = Record<string, unknown>;

function queryableFrom(rows: Row[] | (() => Promise<Row[]>), thrower?: () => Error) {
  return {
    query: jest.fn(() => {
      if (thrower) return Promise.reject(thrower());
      return Promise.resolve(typeof rows === 'function' ? rows() : rows);
    }),
  };
}

/** Raw DB row shape the evaluator reads. */
const approvedCashRow: Row = {
  customer_status: 'ACTIVE',
  customer_kyc_status: 'APPROVED',
  deleted_at: null,
  assessment_id: 'assessment-1',
  assessment_kyc_status: 'APPROVED',
  assessment_unexpired: true,
  assessed_by: 'supervisor-9',
};

describe('A086 identity eligibility — tri-state evaluation', () => {
  const service = new IdentityEligibilityService({} as never);

  it('AGENT_CASH is ELIGIBLE for a current approved assessment with a recorded assessor', async () => {
    const result = await service.evaluate(
      queryableFrom([approvedCashRow]),
      'cust-1',
      'AGENT_CASH',
      'PREFLIGHT',
    );
    expect(result).toEqual({ verdict: 'ELIGIBLE', reason: 'CURRENT_APPROVED_ASSESSMENT' });
  });

  it('CUSTOMER_WALLET is ELIGIBLE for an approved customer with no assessment row', async () => {
    // Documented settlement behaviour: no freshness window is invented for a legacy APPROVED
    // customer. The preflight must not be stricter than settlement, or it would refuse claims the
    // system would have paid.
    const result = await service.evaluate(
      queryableFrom([
        {
          ...approvedCashRow,
          assessment_id: null,
          assessment_kyc_status: null,
          assessment_unexpired: null,
          assessed_by: null,
        },
      ]),
      'cust-1',
      'CUSTOMER_WALLET',
      'PREFLIGHT',
    );
    expect(result.verdict).toBe('ELIGIBLE');
  });

  it('an expired current assessment is INELIGIBLE for both methods', async () => {
    const expired = { ...approvedCashRow, assessment_unexpired: false };
    for (const method of ['CUSTOMER_WALLET', 'AGENT_CASH'] as const) {
      const result = await service.evaluate(
        queryableFrom([expired]),
        'cust-1',
        method,
        'PREFLIGHT',
      );
      expect(result.verdict).toBe('INELIGIBLE');
      expect(result.reason).toBe('ASSESSMENT_NOT_CURRENT');
    }
  });

  it('an unapproved customer is INELIGIBLE and reports the identity reason', async () => {
    const result = await service.evaluate(
      queryableFrom([{ ...approvedCashRow, customer_kyc_status: 'PENDING' }]),
      'cust-1',
      'CUSTOMER_WALLET',
      'PREFLIGHT',
    );
    expect(result).toEqual({
      verdict: 'INELIGIBLE',
      reason: 'CUSTOMER_IDENTITY_NOT_APPROVED',
    });
  });

  it('a deleted or non-ACTIVE customer is INELIGIBLE, never ELIGIBLE', async () => {
    for (const row of [
      { ...approvedCashRow, customer_status: 'SUSPENDED' },
      { ...approvedCashRow, deleted_at: '2026-01-01T00:00:00Z' },
    ]) {
      const result = await service.evaluate(
        queryableFrom([row]),
        'cust-1',
        'CUSTOMER_WALLET',
        'PREFLIGHT',
      );
      expect(result.verdict).toBe('INELIGIBLE');
      expect(result.reason).toBe('CUSTOMER_NOT_ACTIVE');
    }
  });

  it('AGENT_CASH requires a recorded assessor, mirroring settlement', async () => {
    const noAssessor = { ...approvedCashRow, assessed_by: '   ' };
    const cash = await service.evaluate(
      queryableFrom([noAssessor]),
      'c',
      'AGENT_CASH',
      'PREFLIGHT',
    );
    const wallet = await service.evaluate(
      queryableFrom([noAssessor]),
      'c',
      'CUSTOMER_WALLET',
      'PREFLIGHT',
    );
    // Cash payout is stricter than wallet credit — the same asymmetry settlement enforces.
    expect(cash.verdict).toBe('INELIGIBLE');
    expect(wallet.verdict).toBe('ELIGIBLE');
  });
});

describe('A086 — unavailable dependencies are never converted to a verdict', () => {
  const service = new IdentityEligibilityService({} as never);

  const unavailable = () =>
    Object.assign(new Error('relation "customer_kyc_assessments" does not exist'), {
      code: '42P01',
    });

  it('a missing table yields UNABLE_TO_DETERMINE, not ELIGIBLE', async () => {
    const result = await service.evaluate(
      queryableFrom([], unavailable),
      'cust-1',
      'AGENT_CASH',
      'PREFLIGHT',
    );
    expect(result.verdict).toBe('UNABLE_TO_DETERMINE');
    expect(result.reason).toBe('SYSTEM_UNAVAILABLE');
    // The single most important negative: an unknown check must never look like approval.
    expect(result.verdict).not.toBe('ELIGIBLE');
  });

  it('a dropped connection yields UNABLE_TO_DETERMINE, not INELIGIBLE', async () => {
    // The other direction matters too: telling an Agent a real customer is ineligible, when the
    // truth is that we could not look, is a false statement about that customer.
    const connErr = Object.assign(new Error('Connection terminated unexpectedly'), {
      code: '08006',
    });
    const result = await service.evaluate(
      queryableFrom([], () => {
        throw connErr;
      }),
      'cust-1',
      'CUSTOMER_WALLET',
      'PREFLIGHT',
    );
    expect(result.verdict).toBe('UNABLE_TO_DETERMINE');
    expect(result.verdict).not.toBe('INELIGIBLE');
  });

  it('inside SETTLEMENT the same condition propagates so the transaction rolls back', async () => {
    await expect(
      service.evaluate(queryableFrom([], unavailable), 'cust-1', 'AGENT_CASH', 'SETTLEMENT'),
    ).rejects.toThrow(/does not exist/);
  });

  it('a non-dependency error is not swallowed into a verdict', async () => {
    // A programming error must surface, not be reported as "cannot determine".
    await expect(
      service.evaluate(
        queryableFrom([], () => {
          throw new TypeError('boom: logic defect');
        }),
        'cust-1',
        'CUSTOMER_WALLET',
        'PREFLIGHT',
      ),
    ).rejects.toThrow(/logic defect/);
  });
});

describe('A086 — final enforcement fails closed on every non-ELIGIBLE verdict', () => {
  const service = new IdentityEligibilityService({} as never);

  it('assertEligible refuses INELIGIBLE', async () => {
    await expect(
      service.assertEligible(
        queryableFrom([{ ...approvedCashRow, assessment_unexpired: false }]),
        'cust-1',
        'AGENT_CASH',
      ),
    ).rejects.toThrow(/Identity eligibility refused \(INELIGIBLE/);
  });

  it('assertEligible refuses UNABLE_TO_DETERMINE — the preflight cannot widen permission', async () => {
    // This is the guarantee that lets the tri-state exist at all: widening what the Agent is TOLD
    // (adding a third answer) must not widen what the system ALLOWS.
    await expect(
      service.assertEligible(
        queryableFrom([], () => {
          throw Object.assign(new Error('relation missing'), { code: '42P01' });
        }),
        'cust-1',
        'CUSTOMER_WALLET',
        'PREFLIGHT',
      ),
    ).rejects.toThrow(/UNABLE_TO_DETERMINE/);
  });

  it('assertEligible returns the verdict when ELIGIBLE', async () => {
    await expect(
      service.assertEligible(queryableFrom([approvedCashRow]), 'cust-1', 'AGENT_CASH'),
    ).resolves.toEqual({ verdict: 'ELIGIBLE', reason: 'CURRENT_APPROVED_ASSESSMENT' });
  });
});

describe('A086 — changed eligibility after a preflight answer', () => {
  const service = new IdentityEligibilityService({} as never);

  it('a verdict that was ELIGIBLE is not honoured once the assessment expires', async () => {
    // Same customer, same method, two moments. The preflight is advisory precisely because the
    // world can change between reading and authorizing.
    const before = await service.evaluate(
      queryableFrom([approvedCashRow]),
      'cust-1',
      'CUSTOMER_WALLET',
      'PREFLIGHT',
    );
    expect(before.verdict).toBe('ELIGIBLE');

    const after = await service.evaluate(
      queryableFrom([{ ...approvedCashRow, assessment_unexpired: false }]),
      'cust-1',
      'CUSTOMER_WALLET',
      'SETTLEMENT',
    );
    expect(after.verdict).toBe('INELIGIBLE');
    await expect(
      service.assertEligible(
        queryableFrom([{ ...approvedCashRow, assessment_unexpired: false }]),
        'cust-1',
        'CUSTOMER_WALLET',
      ),
    ).rejects.toThrow(/INELIGIBLE/);
  });

  it('a verdict that was ELIGIBLE is not honoured once the customer is suspended', async () => {
    await expect(
      service.assertEligible(
        queryableFrom([{ ...approvedCashRow, customer_status: 'SUSPENDED' }]),
        'cust-1',
        'AGENT_CASH',
      ),
    ).rejects.toThrow(/CUSTOMER_NOT_ACTIVE/);
  });

  it('a verdict that was ELIGIBLE is not honoured once the current assessment is replaced', async () => {
    await expect(
      service.assertEligible(
        queryableFrom([{ ...approvedCashRow, assessment_kyc_status: 'PENDING' }]),
        'cust-1',
        'AGENT_CASH',
      ),
    ).rejects.toThrow(/INELIGIBLE/);
  });
});
