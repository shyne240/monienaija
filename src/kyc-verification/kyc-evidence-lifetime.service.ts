import { UnprocessableEntityException } from '@nestjs/common';
import type { DataSource, EntityManager } from 'typeorm';

/**
 * Approved evidence-lifetime policy.
 *
 * The tier decision refuses evidence without an expiry, so a lifetime is a policy decision, not an
 * implementation detail: it says how long a verified address may keep supporting a Tier 3 approval.
 * Nothing in this service invents a default. If no policy is effective for the kind, the address
 * verification path refuses to run — a missing decision must not become a silent 90-day rule.
 *
 * Rows are append-only and maker/checker approved through the existing
 * `PrivilegedActionApproval` mechanism (`KYC_EVIDENCE_LIFETIME_CONFIGURE`). The database enforces
 * `approved_by <> proposed_by`, one effective row per kind, and an expiry that cannot be rewritten
 * on recorded evidence.
 */
export type KycEvidenceKind = 'BVN' | 'NIN' | 'ADDR';

export interface EvidenceLifetimePolicy {
  id: string;
  evidenceKind: KycEvidenceKind;
  lifetimeSeconds: number;
  effectiveFrom: Date;
  effectiveUntil: Date | null;
  approvedAt: Date;
  approvedBy: string;
  approvalId: string;
}

export class KycEvidenceLifetimePolicyService {
  constructor(private readonly db: DataSource) {}

  /**
   * The single effective policy for a kind, read in the caller's transaction so the lifetime used
   * to write an expiry and the lifetime a reader later reports cannot diverge.
   */
  async effectiveIn(
    manager: EntityManager,
    kind: KycEvidenceKind,
    now: Date,
  ): Promise<EvidenceLifetimePolicy | null> {
    const rows = await manager.query<Array<Record<string, unknown>>>(
      `SELECT id, evidence_kind, lifetime_seconds, effective_from, effective_until,
              approved_at, approved_by, approval_id
         FROM kyc_evidence_lifetime_policies
        WHERE evidence_kind = $1 AND is_effective
          AND effective_from <= $2
          AND (effective_until IS NULL OR effective_until > $2)
        LIMIT 1`,
      [kind, now],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      id: String(row.id),
      evidenceKind: row.evidence_kind as KycEvidenceKind,
      lifetimeSeconds: Number(row.lifetime_seconds),
      effectiveFrom: row.effective_from as Date,
      effectiveUntil: (row.effective_until as Date | null) ?? null,
      approvedAt: row.approved_at as Date,
      approvedBy: String(row.approved_by),
      approvalId: String(row.approval_id),
    };
  }

  /** Reporting view for staff: which lifetime is in force, and which kinds have no decision yet. */
  async report(now = new Date()): Promise<
    Array<{
      evidenceKind: KycEvidenceKind;
      configured: boolean;
      lifetimeSeconds: number | null;
      approvedAt: Date | null;
      approvedBy: string | null;
    }>
  > {
    const kinds: KycEvidenceKind[] = ['BVN', 'NIN', 'ADDR'];
    return Promise.all(
      kinds.map(async (kind) => {
        const policy = await this.effectiveIn(this.db.manager, kind, now);
        return {
          evidenceKind: kind,
          configured: policy !== null,
          lifetimeSeconds: policy?.lifetimeSeconds ?? null,
          approvedAt: policy?.approvedAt ?? null,
          approvedBy: policy?.approvedBy ?? null,
        };
      }),
    );
  }

  /**
   * Computes the expiry a verification result must be written with. Never returns a value for an
   * unconfigured kind: callers must fail closed rather than choose a lifetime themselves.
   */
  async expiryFor(
    manager: EntityManager,
    kind: KycEvidenceKind,
    verifiedAt: Date,
  ): Promise<{ expiresAt: Date; policy: EvidenceLifetimePolicy }> {
    const policy = await this.effectiveIn(manager, kind, verifiedAt);
    if (!policy) {
      // Fail closed *and* say what is missing: staff must be able to act on this without reading
      // code. There is no fallback lifetime anywhere in the system, by design.
      throw new UnprocessableEntityException({
        code: 'EVIDENCE_LIFETIME_POLICY_MISSING',
        message:
          `No approved evidence lifetime policy is in force for ${kind}. Tier 3 cannot be entered ` +
          'until one is approved.',
        missing: {
          evidenceKind: kind,
          requiresApprovalAction: 'KYC_EVIDENCE_LIFETIME_CONFIGURE',
          requiredFunctions: ['kyc.policy.approve'],
          mustDifferFromSubmitter: true,
        },
      });
    }
    return {
      expiresAt: new Date(verifiedAt.getTime() + policy.lifetimeSeconds * 1000),
      policy,
    };
  }
}
