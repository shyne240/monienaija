import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * A086 — server-derived identity eligibility, as a TRI-STATE.
 *
 * ## What this is
 *
 * A single authoritative answer to "may this beneficiary receive this redemption right now?",
 * derived from the same predicates the settlement path already enforces. It exists because the
 * Agent App cannot read KYC (that needs the workforce function `kyc.view`) and must not be given it,
 * yet an Agent standing in front of a customer needs to know whether a claim is worth starting.
 *
 * ## What this is NOT
 *
 * - **Not a new policy.** Every branch below is the predicate already used at settlement, moved into
 *   one place so the preflight and the final gate cannot drift apart. If you change eligibility
 *   rules, you change them here and both paths follow.
 * - **Not an authorization.** `assertEligible` is a precondition; settlement still re-runs the same
 *   checks inside its own transaction under row locks. A preflight answer that is stale by the time
 *   the Agent submits is exactly what the final revalidation is for.
 * - **Not a KYC reader.** The result is a verdict plus a coarse reason code. No assessment row,
 *   assessor, status enum, timestamps, document, BVN or NIN ever appears in it.
 *
 * ## The third state is the point
 *
 * A boolean forces every unforeseen condition into "approve" or "deny", and both are wrong:
 *
 * - collapsing "the assessment table could not be read" into ELIGIBLE is an invented approval;
 * - collapsing it into INELIGIBLE states a fact about the customer that the system does not know,
 *   and an Agent may reasonably refuse a real customer on the strength of it.
 *
 * So `UNABLE_TO_DETERMINE` exists, and it is **never** treated as permitted. `assertEligible` fails
 * closed on it, which means the tri-state widens what the Agent is *told* without widening what the
 * system *allows*. That separation is the whole safeguard.
 */

export type IdentityEligibilityVerdict = 'ELIGIBLE' | 'INELIGIBLE' | 'UNABLE_TO_DETERMINE';

/**
 * Why the verdict came out as it did.
 *
 * Deliberately coarse and deliberately non-identifying: it names the *rule* that decided, never the
 * customer's data. `SYSTEM_UNAVAILABLE` is the reason attached to `UNABLE_TO_DETERMINE`.
 */
export type IdentityEligibilityReason =
  | 'CURRENT_APPROVED_ASSESSMENT'
  | 'ASSESSMENT_NOT_CURRENT'
  | 'CUSTOMER_IDENTITY_NOT_APPROVED'
  | 'CUSTOMER_NOT_ACTIVE'
  | 'SYSTEM_UNAVAILABLE';

export interface IdentityEligibility {
  verdict: IdentityEligibilityVerdict;
  reason: IdentityEligibilityReason;
}

export type AgentCashRedemption = 'CUSTOMER_WALLET' | 'AGENT_CASH';

/**
 * Where the question is being asked.
 *
 * - `PREFLIGHT` is advisory: an unreadable dependency yields `UNABLE_TO_DETERMINE`.
 * - `SETTLEMENT` is binding: the same condition propagates, so the surrounding transaction rolls
 *   back instead of proceeding on a partial read.
 */
export type EligibilityContext = 'PREFLIGHT' | 'SETTLEMENT';

/** A queryable narrow enough for both `DataSource` and an `EntityManager` inside a transaction. */
type Queryable = { query: (sql: string, params?: unknown[]) => Promise<unknown[]> };

/** Table/relation missing, or the connection is gone — i.e. we could not find out. */
export function isUnavailableDependencyError(error: unknown): boolean {
  const err = error as { code?: string; name?: string; message?: string } | undefined;
  if (!err) return false;
  // Postgres SQLSTATE classes: 42 undefined object, 08 connection exception, 57 operator intervention.
  const code = typeof err.code === 'string' ? err.code : '';
  if (/^(42|08|57)/.test(code)) return true;
  if (
    /ECONNREFUSED|ETIMEDOUT|ECONNRESET|EPIPE|Connection terminated|not connected/i.test(
      `${err.message ?? ''}`,
    )
  )
    return true;
  if (
    err.name === 'QueryFailedError' &&
    /does not exist|relation .* does not exist/i.test(`${err.message ?? ''}`)
  )
    return true;
  return false;
}

@Injectable()
export class IdentityEligibilityService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Evaluate eligibility for a beneficiary under a specific redemption method.
   *
   * `CUSTOMER_WALLET` and `AGENT_CASH` deliberately differ, because settlement treats them
   * differently: wallet redemption requires an APPROVED customer KYC status and its current
   * assessment unexpired; cash payout requires a *current approved assessment* including a recorded
   * assessor. Mirroring that difference here is what stops the preflight from promising a cash
   * payout that the settlement path will refuse.
   */
  async evaluate(
    queryable: Queryable,
    customerId: string,
    redemptionMethod: AgentCashRedemption,
    context: EligibilityContext = 'PREFLIGHT',
  ): Promise<IdentityEligibility> {
    try {
      return await this.evaluateUnsafe(queryable, customerId, redemptionMethod);
    } catch (error) {
      if (!isUnavailableDependencyError(error)) throw error;
      // Inside a settlement transaction a failed statement has already aborted it; the caller must
      // see the error so it can roll back rather than continue from a half-read snapshot. Outside
      // one — the advisory preflight — the honest answer is "we could not determine this", which is
      // never an approval.
      if (context === 'SETTLEMENT') throw error;
      return { verdict: 'UNABLE_TO_DETERMINE', reason: 'SYSTEM_UNAVAILABLE' };
    }
  }

  /**
   * The single predicate both the preflight and the settlement gate use.
   *
   * Named `assertEligible` rather than "check" because every caller treats a non-ELIGIBLE verdict as
   * a refusal: `UNABLE_TO_DETERMINE` fails closed exactly like `INELIGIBLE`.
   */
  async assertEligible(
    queryable: Queryable,
    customerId: string,
    redemptionMethod: AgentCashRedemption,
    context: EligibilityContext = 'SETTLEMENT',
  ): Promise<IdentityEligibility> {
    const result = await this.evaluate(queryable, customerId, redemptionMethod, context);
    if (result.verdict !== 'ELIGIBLE') {
      throw new Error(
        `Identity eligibility refused (${result.verdict}/${result.reason}) for ${customerId}`,
      );
    }
    return result;
  }

  private async evaluateUnsafe(
    queryable: Queryable,
    customerId: string,
    redemptionMethod: AgentCashRedemption,
  ): Promise<IdentityEligibility> {
    const rows = (await queryable.query(
      `SELECT c.status AS customer_status,
              c.kyc_status AS customer_kyc_status,
              c.deleted_at,
              a.id::text AS assessment_id,
              a.kyc_status AS assessment_kyc_status,
              (a.expires_at IS NULL OR a.expires_at > clock_timestamp()) AS assessment_unexpired,
              a.assessed_by
       FROM customers c
       LEFT JOIN customer_kyc_assessments a
         ON a.customer_id=c.id AND a.is_current=TRUE
       WHERE c.id=$1
       LIMIT 1`,
      [customerId],
    )) as Array<{
      customer_status: string;
      customer_kyc_status: string;
      deleted_at: string | null;
      assessment_id: string | null;
      assessment_kyc_status: string | null;
      assessment_unexpired: boolean | null;
      assessed_by: string | null;
    }>;

    const row = rows[0];
    if (!row || row.deleted_at !== null || row.customer_status !== 'ACTIVE') {
      return { verdict: 'INELIGIBLE', reason: 'CUSTOMER_NOT_ACTIVE' };
    }

    if (redemptionMethod === 'CUSTOMER_WALLET') {
      // Settlement requires APPROVED customer KYC and an unexpired current assessment. A legacy
      // APPROVED customer with no assessment row is NOT failed here, matching the documented
      // settlement behaviour that no freshness window is invented for it.
      if (row.customer_kyc_status !== 'APPROVED') {
        return { verdict: 'INELIGIBLE', reason: 'CUSTOMER_IDENTITY_NOT_APPROVED' };
      }
      if (row.assessment_id && row.assessment_unexpired !== true) {
        return { verdict: 'INELIGIBLE', reason: 'ASSESSMENT_NOT_CURRENT' };
      }
      if (row.assessment_id && row.assessment_kyc_status !== 'APPROVED') {
        return { verdict: 'INELIGIBLE', reason: 'ASSESSMENT_NOT_CURRENT' };
      }
      return { verdict: 'ELIGIBLE', reason: 'CURRENT_APPROVED_ASSESSMENT' };
    }

    // AGENT_CASH — mirrors assertCurrentApprovedKyc exactly: approved customer KYC, a current
    // APPROVED assessment, an unexpired one, and a recorded assessor.
    if (
      row.customer_kyc_status !== 'APPROVED' ||
      row.assessment_kyc_status !== 'APPROVED' ||
      !row.assessment_id ||
      row.assessment_unexpired !== true ||
      !row.assessed_by?.trim()
    ) {
      return { verdict: 'INELIGIBLE', reason: 'ASSESSMENT_NOT_CURRENT' };
    }
    return { verdict: 'ELIGIBLE', reason: 'CURRENT_APPROVED_ASSESSMENT' };
  }
}
