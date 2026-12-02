import { Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { PrivilegedActionApprovalStatus } from '../authorization/privileged-action-approval.enums';
import { PrivilegedActionApprovalService } from '../authorization/privileged-action-approval.service';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { AuditService } from '../operations/audit.service';
import { FeeRuleRegistryService, type FeeRuleSafeProjection } from './fee-rule-registry.service';

// This fee-domain result is mandatory, not a best-effort audit trail. Both pivots are indexed.
// Only the successful, transactional CREATE writer emits it. An unrelated request correlation,
// similar rule, CONSUMED status or browser-supplied id is never evidence of an application.
const RESULT = 'CREATE_PROPOSAL_APPLIED';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
interface Targets {
  productCode?: unknown;
  customerClassCode?: unknown;
  agentClassId?: unknown;
  institutionId?: unknown;
}
export interface FeeNames {
  product: string | null;
  customerClass: string | null;
  agentClass: string | null;
  institution: string | null;
}
export interface FeeProposalPresentation {
  approvalId: string;
  version: number;
  names: FeeNames;
  result: 'NOT_APPLIED' | 'AVAILABLE' | 'NOT_RECORDED' | 'RESTRICTED';
  ruleId?: string;
}

@Injectable()
export class FeeWorkflowReadbackService {
  constructor(
    private readonly db: DataSource,
    private readonly audit: AuditService,
    private readonly approvals: PrivilegedActionApprovalService,
    private readonly scope: InstitutionWorkforceScopeService,
    private readonly rules: FeeRuleRegistryService,
  ) {}

  async recordCreation(
    manager: EntityManager,
    actor: string,
    approvalId: string,
    row: FeeRuleSafeProjection,
  ) {
    // Failure must roll back the fee INSERT AND consumption. Do not catch or run after commit.
    const canonicalId = approvalId.trim().toLowerCase();
    await this.audit.record(manager, {
      entityType: 'FEE_RULE',
      entityId: row.id,
      action: RESULT,
      actor,
      correlationId: canonicalId,
      newValues: {
        approvalId: canonicalId,
        ruleVersion: row.version,
        institutionId: row.institutionId,
      },
    });
  }

  assignmentPrincipalId(p: AuthorizationPrincipal): string | undefined {
    return this.scope.hasPlatformAuthority(p) ? undefined : p.principalId;
  }

  // No public free-form name lookup. Inputs come only from authorized fee rows or the approved
  // requestDetails projection. Return just the names of those targets, never catalogue rows.
  async names(
    p: AuthorizationPrincipal,
    targets: Targets[],
    manager = this.db.manager,
  ): Promise<FeeNames[]> {
    if (!targets.length) return [];
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const uuid = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);
    const refs = targets.map((t) => ({
      product: text(t.productCode)?.toUpperCase(),
      cls: text(t.customerClassCode)?.toUpperCase(),
      agent: uuid(t.agentClassId),
      institution: uuid(t.institutionId),
    }));
    return manager.query<FeeNames[]>(
      `SELECT p.name AS product, c.name AS "customerClass", a.name AS "agentClass",
      COALESCE(NULLIF(i.display_name,''),i.legal_name) AS institution
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(ref, ord)
      LEFT JOIN products p ON $2 AND p.code=t.ref->>'product' AND p.deleted_at IS NULL
      LEFT JOIN customer_classes c ON c.code=t.ref->>'cls' AND c.deleted_at IS NULL
        AND ($3 OR (c.enabled AND c.status='ACTIVE' AND c.configuration_status='CONFIGURED'))
      LEFT JOIN agent_classes a ON $4 AND a.id=(t.ref->>'agent')::uuid AND a.deleted_at IS NULL
      LEFT JOIN financial_institutions i ON $5 AND i.id=(t.ref->>'institution')::uuid AND i.deleted_at IS NULL
        AND ($6 OR EXISTS (SELECT 1 FROM workforce_institution_assignments s WHERE s.principal_id=$7 AND s.institution_id=i.id AND s.status='ACTIVE'))
      ORDER BY t.ord`,
      [
        JSON.stringify(refs),
        p.scopes.includes('product.view'),
        p.scopes.includes('customer.view'),
        p.scopes.includes('agent.view'),
        p.scopes.includes('institution.view'),
        this.scope.hasPlatformAuthority(p),
        p.principalId,
      ],
    );
  }

  /** Read-only card projection. The server chooses the action/status; names come only from
   * the redacted, checker-visible page. The list never returns saved-rule IDs or payloads. */
  async appliedPage(
    p: AuthorizationPrincipal,
    { offset, limit, institutionId }: { offset?: number; limit?: number; institutionId?: string },
  ) {
    const { items, total } = await this.approvals.listApprovals({
      principal: p,
      status: PrivilegedActionApprovalStatus.CONSUMED,
      actionType: 'FEE_RULE_CREATE',
      resourceType: 'FEE_RULE',
      offset,
      limit,
      institutionId,
    });
    const details = items.map(
      (a) => a.policy.requestDetails as (Targets & { effectiveFrom?: string }) | undefined,
    );
    const names = await this.names(
      p,
      details.map((d) => d ?? {}),
    );
    const defaults = await this.appliedStartDates(
      p,
      items
        .filter((_, i) => details[i]?.productCode && !details[i]?.effectiveFrom)
        .map((a) => a.id),
    );
    return {
      total,
      items: items.map(({ id, version, reason, consumedAt }, i) => {
        const d = details[i];
        return {
          id,
          version,
          reason,
          consumedAt,
          terms: d?.productCode
            ? {
                product: names[i]?.product ?? null,
                customerClass: names[i]?.customerClass ?? null,
                allCustomerClasses: d.customerClassCode == null,
                institution: names[i]?.institution ?? null,
                allInstitutions: d.institutionId == null,
                effectiveFrom: d.effectiveFrom ?? defaults.get(id) ?? null,
              }
            : null,
        };
      }),
    };
  }

  // API-created proposals may leave the start to the registry clock. Submitted/applied times
  // aren't that clock. Only a unique creation result and a currently readable rule can supply it.
  private async appliedStartDates(p: AuthorizationPrincipal, ids: string[]) {
    const dates = new Map<string, Date>();
    if (!ids.length || !p.scopes.includes('fee_rule.view')) return dates;
    const rows = await this.db.query<{ proposal: string; start: Date }[]>(
      `SELECT m.proposal, r.effective_from AS start FROM (
         SELECT correlation_id AS proposal, entity_id, count(*) OVER (PARTITION BY correlation_id) AS matches
         FROM audit_events WHERE entity_type='FEE_RULE' AND action=$1 AND correlation_id=ANY($2::text[])
           AND new_values->>'approvalId'=correlation_id
       ) m JOIN fee_rules r ON r.id=m.entity_id
       WHERE m.matches=1 AND r.deleted_at IS NULL AND ($3 OR r.institution_id IS NULL OR EXISTS (
         SELECT 1 FROM workforce_institution_assignments s WHERE s.principal_id=$4
           AND s.institution_id=r.institution_id AND s.status='ACTIVE'))`,
      [RESULT, ids, this.scope.hasPlatformAuthority(p), p.principalId],
    );
    for (const { proposal, start } of rows) dates.set(proposal, start);
    return dates;
  }

  async proposal(p: AuthorizationPrincipal, approvalId: string): Promise<FeeProposalPresentation> {
    const approval = await this.approvals.getVisibleApproval(approvalId, p);
    const details = approval?.policy.requestDetails as Targets | undefined;
    if (
      !approval ||
      approval.actionType !== 'FEE_RULE_CREATE' ||
      approval.resourceType !== 'FEE_RULE' ||
      !details
    )
      throw new NotFoundException('Fee proposal not available');
    if (typeof details.institutionId === 'string' && details.institutionId)
      await this.scope.assertCanAccessInstitution(p, details.institutionId);
    const [names] = await this.names(p, [details]);
    const base = { approvalId: approval.id, version: approval.version, names: names! };
    if (approval.status !== PrivilegedActionApprovalStatus.CONSUMED)
      return { ...base, result: 'NOT_APPLIED' };
    if (!p.scopes.includes('fee_rule.view')) return { ...base, result: 'RESTRICTED' };
    const records = await this.db.query<{ id: string }[]>(
      `SELECT entity_id AS id FROM audit_events
      WHERE entity_type='FEE_RULE' AND action=$1 AND correlation_id=$2 AND new_values->>'approvalId'=$2 LIMIT 2`,
      [RESULT, approval.id],
    );
    // Legacy/ambiguous evidence: never synthesize a mapping by comparing terms or timestamps.
    if (records.length !== 1) return { ...base, result: 'NOT_RECORDED' };
    try {
      const row = await this.rules.getRule(records[0]!.id, this.assignmentPrincipalId(p));
      return { ...base, result: 'AVAILABLE', ruleId: row.id };
    } catch (e) {
      // Never leak an inaccessible mapped id in a 'rule X not found' response.
      if (e instanceof NotFoundException) return { ...base, result: 'RESTRICTED' };
      throw e;
    }
  }

  async rule(p: AuthorizationPrincipal, id: string) {
    const row = await this.rules.getRule(id, this.assignmentPrincipalId(p));
    const [names] = await this.names(p, [row]);
    const recorded = await this.db.query<{ id: string }[]>(
      `SELECT correlation_id AS id FROM audit_events
      WHERE entity_type='FEE_RULE' AND entity_id=$1 AND action=$2 AND new_values->>'approvalId'=correlation_id LIMIT 2`,
      [row.id, RESULT],
    );
    const origin =
      recorded.length === 1 ? await this.approvals.getVisibleApproval(recorded[0]!.id, p) : null;
    return {
      ...row,
      names,
      createdByProposal: recorded.length === 1,
      creationProposalId:
        origin?.actionType === 'FEE_RULE_CREATE' &&
        origin.status === PrivilegedActionApprovalStatus.CONSUMED
          ? origin.id
          : null,
    };
  }
}
