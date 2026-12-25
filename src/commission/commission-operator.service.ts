import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { governedAction } from '../authorization/governed-action.registry';
import { PrivilegedActionApprovalStatus } from '../authorization/privileged-action-approval.enums';
import { PrivilegedActionApprovalService } from '../authorization/privileged-action-approval.service';
import { A2WorkforceSessionService } from '../authorization/workforce-session.service';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { AuditService } from '../operations/audit.service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESULT = 'CREATE_PROPOSAL_APPLIED';
type Subject = Pick<AuthorizationPrincipal, 'principalId' | 'scopes'>;
interface Targets {
  productCode?: unknown;
  agentId?: unknown;
  agentClassId?: unknown;
  aggregatorId?: unknown;
}
export interface CommissionOperatorNames {
  product: string | null;
  agent: string | null;
  agentClass: string | null;
  aggregator: string | null;
}

// Same three reaches as institution servicing: explicit platform grant, active assignments, or
// direct-only (no active affiliation). Evaluate scope in the very statement that reads the name.
const ASSIGNED = `SELECT institution_id FROM workforce_institution_assignments WHERE principal_id=$3 AND status='ACTIVE'`;
const AFFILIATED = `SELECT 1 FROM institution_agent_affiliations f WHERE f.agent_id=a.id AND f.status='ACTIVE'`;
const IN_REACH = `($2::boolean OR EXISTS (${AFFILIATED} AND f.institution_id IN (${ASSIGNED}))
  OR (NOT EXISTS (${ASSIGNED}) AND NOT EXISTS (${AFFILIATED})))`;
const APPLICATION = `agent_applications app ON app.id=a.origin_application_id AND app.agent_id=a.id
 AND app.status='APPROVED' AND app.deleted_at IS NULL`;
const reach = (p: Subject) => [
  p.scopes.includes(InstitutionWorkforceScopeService.PLATFORM_FUNCTION),
  p.principalId,
];

@Injectable()
export class CommissionOperatorService {
  constructor(
    private readonly db: DataSource,
    private readonly auth: AuthorizationService,
    private readonly approvals: PrivilegedActionApprovalService,
    private readonly audit: AuditService,
    private readonly workforce: A2WorkforceSessionService,
  ) {}

  // A bounded maker-form lookup, not agent.view. Never expose the application, contacts or a phone-derived reference.
  async agentChoices(p: AuthorizationPrincipal, raw?: string) {
    const action = governedAction('COMMISSION_RULE_CREATE');
    if (!action || p.readOnlyPrincipal)
      throw new ForbiddenException('Commission proposal authority required');
    const decision = await this.auth.authorize(
      p,
      {
        resourceType: action.resourceType,
        action: 'commission-agent-options',
        allowedPrincipalTypes: ['OPERATOR', 'PRIVILEGED'],
        requiredAnyRole: [
          ...action.initiatingRoles,
          ...(await this.approvals.tickedMakerRoles(action.action, p.roles)),
        ],
        requiredFunctions: action.initiatingFunctionCodes,
        minimumAssurance: action.minimumAssurance,
        customerAccess: 'NONE',
      },
      { type: action.resourceType },
    );
    if (!decision.allowed) throw new ForbiddenException('Commission proposal authority required');
    const term = typeof raw === 'string' ? raw.trim() : '';
    if (term.length < 2 || term.length > 160)
      throw new BadRequestException('Enter 2 to 160 characters of a business name');
    const rows = await this.db.query<{ id: string; name: string }[]>(
      `SELECT a.id, app.business_name AS name FROM agents a JOIN ${APPLICATION}
      WHERE a.deleted_at IS NULL AND a.status='ACTIVE' AND ${IN_REACH} AND strpos(lower(app.business_name), lower($1))>0
      ORDER BY app.business_name, a.id LIMIT 21`,
      [term, ...reach(p)],
    );
    return { items: rows.slice(0, 20), hasMore: rows.length > 20 };
  }

  async checkTarget(p: Subject | undefined, id: unknown, manager: EntityManager) {
    if (id == null || id === '') return;
    if (!p || typeof id !== 'string' || !UUID.test(id))
      throw new NotFoundException('Commission agent unavailable');
    const matches = await manager.query<unknown[]>(
      `SELECT 1 FROM agents a WHERE a.id=$1 AND a.deleted_at IS NULL AND ${IN_REACH}`,
      [id, ...reach(p)],
    );
    if (!matches.length) throw new NotFoundException('Commission agent unavailable');
  }
  async recheck(p: Subject, requester: string, id: unknown, manager: EntityManager) {
    if (!id) return;
    await this.checkTarget(p, id, manager);
    await this.checkTarget(await this.workforce.currentScopeSubject(requester), id, manager);
  }

  // Only called on a page of readable rules, a returned write or an authorized, non-redacted proposal.
  async names(
    p: Subject,
    targets: Targets[],
    manager = this.db.manager,
  ): Promise<CommissionOperatorNames[]> {
    if (!targets.length) return [];
    const ids = targets.map((t) =>
      [t.productCode, t.agentId, t.agentClassId, t.aggregatorId].map((v, i) =>
        typeof v === 'string' && (!i || UUID.test(v)) ? v : null,
      ),
    );
    return manager.query<CommissionOperatorNames[]>(
      `SELECT prod.name AS product, app.business_name AS agent, c.name AS "agentClass",
      COALESCE(NULLIF(g.display_name,''),g.corporate_name) AS aggregator FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(ref,ord)
      LEFT JOIN products prod ON $4 AND prod.code=upper(t.ref->>0) AND prod.deleted_at IS NULL
      LEFT JOIN agents a ON a.id=(t.ref->>1)::uuid AND a.deleted_at IS NULL AND ${IN_REACH}
      LEFT JOIN ${APPLICATION}
      LEFT JOIN agent_classes c ON $5 AND c.id=(t.ref->>2)::uuid AND c.deleted_at IS NULL
      LEFT JOIN aggregators g ON $6 AND g.id=(t.ref->>3)::uuid AND g.deleted_at IS NULL ORDER BY ord`,
      [
        JSON.stringify(ids),
        ...reach(p),
        p.scopes.includes('product.view'),
        p.scopes.includes('agent.view'),
        p.scopes.includes('aggregator.view'),
      ],
    );
  }

  async record(
    manager: EntityManager,
    actor: string,
    approvalId: string,
    row: { id: string; version: number },
  ) {
    await this.audit.record(manager, {
      entityType: 'COMMISSION_RULE',
      entityId: row.id,
      action: RESULT,
      actor,
      correlationId: approvalId.toLowerCase(),
      newValues: { approvalId: approvalId.toLowerCase(), ruleVersion: row.version },
    });
  }
  async proposal(p: AuthorizationPrincipal, id: string) {
    const approval = await this.approvals.getVisibleApproval(id, p);
    const details = approval?.policy.requestDetails as Targets | undefined;
    if (
      !details ||
      !approval ||
      approval.resourceType !== 'COMMISSION_RULE' ||
      approval.actionType !== 'COMMISSION_RULE_CREATE'
    )
      throw new NotFoundException('Commission proposal unavailable');
    await this.checkTarget(p, details.agentId, this.db.manager);
    const [names] = await this.names(p, [details]);
    const base = { approvalId: approval.id, version: approval.version, names };
    if (approval.status !== PrivilegedActionApprovalStatus.CONSUMED)
      return { ...base, result: 'NOT_APPLIED' };
    if (!p.scopes.includes('commission_rule.view')) return { ...base, result: 'RESTRICTED' };
    const rows = await this.db.query<{ id: string }[]>(
      `SELECT r.id FROM (
         SELECT entity_id, count(*) OVER () AS matches FROM audit_events
         WHERE entity_type='COMMISSION_RULE' AND action=$1 AND correlation_id=$2 AND new_values->>'approvalId'=$2
       ) e JOIN commission_rules r ON r.id=e.entity_id WHERE e.matches=1 AND r.deleted_at IS NULL`,
      [RESULT, approval.id],
    );
    return rows.length === 1
      ? { ...base, result: 'AVAILABLE', ruleId: rows[0]!.id }
      : { ...base, result: 'NOT_RECORDED' };
  }
}
