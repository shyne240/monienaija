import type { ForbiddenException } from '@nestjs/common';

import { AgentCashToCashClaimService } from '../src/agent/agent-cash-to-cash-claim.service';
import { IdentityEligibilityService } from '../src/agent/identity-eligibility.service';

/**
 * Cash-to-Cash precondition machine codes.
 *
 * These paths used to fail with a bare `ForbiddenException`, so a mobile client saw the same shape for
 * every one of them. "The agent is suspended", "this agent class may not perform Cash-to-Cash" and "the
 * customer's KYC has expired" are three different situations with three different remedies; the client
 * needs to tell them apart, and a test asserting only the status code cannot notice if it stops being
 * able to.
 *
 * The assertion below is deliberately about the *code*, and separately about the codes being distinct
 * from one another — a single generic code would satisfy a naive test while recreating the ambiguity.
 */
describe('Cash-to-Cash precondition machine codes', () => {
  /** Minimal queryable that answers the two lookups the assertion makes. */
  function manager(agent: unknown, agentClass: unknown) {
    return {
      query: (sql: string) => {
        if (sql.includes('FROM agents')) return Promise.resolve(agent ? [agent] : []);
        if (sql.includes('FROM agent_classes'))
          return Promise.resolve(agentClass ? [agentClass] : []);
        return Promise.resolve([]);
      },
    };
  }

  const service = Object.create(
    AgentCashToCashClaimService.prototype,
  ) as AgentCashToCashClaimService;
  const assert = (
    managerLike: unknown,
    agentId = '00000000-0000-0000-0000-000000000001',
  ): Promise<string> =>
    (
      service as unknown as {
        assertAgentCashCapabilityWithManager: (m: unknown, id: string) => Promise<string>;
      }
    ).assertAgentCashCapabilityWithManager(managerLike, agentId);

  async function codeOf(promise: Promise<unknown>): Promise<{ status: number; code: string }> {
    try {
      await promise;
      throw new Error('expected a refusal, but the assertion resolved');
    } catch (error) {
      const exception = error as ForbiddenException & {
        code?: string;
        getResponse?: () => unknown;
      };
      const response = exception.getResponse?.() as { error?: string; code?: string } | undefined;
      return {
        status: (exception as unknown as { getStatus?: () => number }).getStatus?.() ?? 0,
        code: exception.code ?? response?.code ?? response?.error ?? '',
      };
    }
  }

  const activeAgent = {
    status: 'ACTIVE',
    deleted_at: null,
    agent_class_id: 'class-1',
  };
  const activeClass = {
    id: 'class-1',
    is_active: true,
    deleted_at: null,
    applicable_services: ['CASH_TO_CASH'],
  };

  it('permits an active agent whose class allows Cash-to-Cash', async () => {
    await expect(assert(manager(activeAgent, activeClass))).resolves.toBe('class-1');
  });

  it('reports a missing agent distinctly from a suspended one', async () => {
    const missing = await codeOf(assert(manager(null, activeClass)));
    const suspended = await codeOf(
      assert(manager({ ...activeAgent, status: 'SUSPENDED' }, activeClass)),
    );
    const deleted = await codeOf(
      assert(manager({ ...activeAgent, deleted_at: '2026-01-01T00:00:00Z' }, activeClass)),
    );
    expect(missing.code).toBe('AGENT_NOT_ACTIVE');
    expect(deleted.code).toBe('AGENT_NOT_ACTIVE');
    expect(suspended.code).toBe('AGENT_SUSPENDED');
    // Both are 403, but the client can tell them apart.
    expect(missing.status).toBe(403);
    expect(suspended.status).toBe(403);
    expect(suspended.code).not.toBe(missing.code);
  });

  it('reports an unconfigured class distinctly from an inactive one', async () => {
    const unconfigured = await codeOf(
      assert(manager({ ...activeAgent, agent_class_id: null }, null)),
    );
    const inactive = await codeOf(
      assert(manager(activeAgent, { ...activeClass, is_active: false })),
    );
    expect(unconfigured.code).toBe('AGENT_CLASS_NOT_CONFIGURED');
    expect(inactive.code).toBe('AGENT_CLASS_INACTIVE');
    expect(unconfigured.code).not.toBe(inactive.code);
  });

  it('reports a disallowed service distinctly from a malformed class configuration', async () => {
    const notPermitted = await codeOf(
      assert(manager(activeAgent, { ...activeClass, applicable_services: ['CASH_IN'] })),
    );
    const malformed = await codeOf(
      assert(manager(activeAgent, { ...activeClass, applicable_services: [42] })),
    );
    expect(notPermitted.code).toBe('AGENT_CLASS_SERVICE_NOT_PERMITTED');
    expect(malformed.code).toBe('AGENT_CLASS_CONFIGURATION_INVALID');
    expect(notPermitted.code).not.toBe(malformed.code);
  });

  /**
   * A086: the CUSTOMER-side identity refusals used to throw bare prose.
   *
   * The Agent App can then only pattern-match the message text, which is exactly the coupling the
   * Agent-side codes above exist to avoid. These four gates are now coded too, so an Agent can be
   * told "the customer's identity is not approved" specifically instead of a generic refusal.
   *
   * Each code states only a BOOLEAN eligibility fact. None of them exposes the customer's
   * assessment record, assessor, or expiry timestamp — the Agent needs to know whether the payout
   * may proceed, not what the customer's identity file contains. That distinction is what keeps
   * A086 fail-closed rather than becoming a KYC read channel for Agents.
   */
  describe('A086 customer-identity refusals carry stable codes', () => {
    // Reach the private gates through a narrow structural view. The methods exist and are exercised
    // here directly so the codes cannot silently regress to bare prose.
    type KycGates = {
      assertCurrentApprovedKyc: (q: unknown, id: string) => Promise<unknown>;
      assertWalletAssessmentUnexpired: (q: unknown, id: string) => Promise<unknown>;
    };
    // The gates now delegate to the shared IdentityEligibilityService, so the object under test
    // must carry that collaborator too — otherwise these would pass by exercising nothing.
    const claimService = Object.create(
      AgentCashToCashClaimService.prototype,
    ) as unknown as KycGates & {
      identityEligibility: unknown;
      preconditionFailure: (code: string, message: string) => Error;
    };
    claimService.identityEligibility = new IdentityEligibilityService(
      {} as never,
    );
    // bind the private code helper so the refusals carry machine codes as in production
    (claimService as unknown as { preconditionFailure: unknown }).preconditionFailure = (
      AgentCashToCashClaimService.prototype as unknown as {
        preconditionFailure: (code: string, message: string) => Error;
      }
    ).preconditionFailure;
    const identityService = claimService;

    const rowQueryable = (rows: unknown[]) => ({
      query: () => Promise.resolve(rows),
    });

    const assessmentRow = (kycStatus: string) => ({
      customer_status: 'ACTIVE',
      customer_kyc_status: kycStatus,
      deleted_at: null,
      assessment_id: null,
      assessment_kyc_status: null,
      assessment_expires_at: null,
      assessment_unexpired: null,
      assessed_by: null,
    });

    it('cash payout: not-current KYC reports CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT', async () => {
      const result = await codeOf(
        identityService.assertCurrentApprovedKyc(
          rowQueryable([assessmentRow('APPROVED')]),
          'cust-1',
        ),
      );
      expect(result.status).toBe(403);
      expect(result.code).toBe('CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT');
    });

    it('wallet: expired assessment reports CUSTOMER_KYC_ASSESSMENT_NOT_VALID', async () => {
      const result = await codeOf(
        identityService.assertWalletAssessmentUnexpired(
          rowQueryable([{ eligible: false }]),
          'cust-1',
        ),
      );
      expect(result.status).toBe(403);
      expect(result.code).toBe('CUSTOMER_KYC_ASSESSMENT_NOT_VALID');
    });

    it('the two customer-identity codes are distinct', async () => {
      // A single generic "identity refused" code would satisfy a naive test while recreating the
      // ambiguity one level lower: the remedies differ (re-assess vs current assessment).
      const payout = await codeOf(
        identityService.assertCurrentApprovedKyc(
          rowQueryable([assessmentRow('PENDING')]),
          'cust-1',
        ),
      );
      const wallet = await codeOf(
        identityService.assertWalletAssessmentUnexpired(
          rowQueryable([{ eligible: false }]),
          'cust-1',
        ),
      );
      expect(payout.code).not.toBe(wallet.code);
    });

    it('a not-approved customer row is refused, never reported as approved', async () => {
      // Fail-closed check: with a PENDING customer the gate must reject rather than pass through.
      await expect(
        identityService.assertCurrentApprovedKyc(
          rowQueryable([assessmentRow('PENDING')]),
          'cust-1',
        ),
      ).rejects.toBeDefined();
    });
  });

  it('exposes every precondition code as both .code and body.error', async () => {
    const exception = await assert(manager(null, activeClass)).catch((error) => error as never);
    const typed = exception as unknown as { code?: string; getResponse: () => { error?: string } };
    // Both shapes, because clients in this codebase read either one.
    expect(typed.code).toBe('AGENT_NOT_ACTIVE');
    expect(typed.getResponse().error).toBe('AGENT_NOT_ACTIVE');
  });
});
