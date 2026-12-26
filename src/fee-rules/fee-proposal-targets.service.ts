import { PrivilegedActionApprovalService } from '../authorization/privileged-action-approval.service';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { governedAction } from '../authorization/governed-action.registry';
import type { PrivilegedActionApprovalView } from '../authorization/privileged-action-approval.types';
import { A2WorkforceSessionService } from '../authorization/workforce-session.service';
import { CUSTOMER_CLASS_CODE_PATTERN } from '../customer-class/customer-class.enums';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';

// Mirrors isUsableCustomerClass, which the registry checks again under lock at apply. The same
// predicate gates BOTH option discovery and admission to the proposal queue, including typed codes.
const USABLE = `enabled IS TRUE AND status = 'ACTIVE' AND configuration_status = 'CONFIGURED' AND deleted_at IS NULL`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 30;
interface Target {
  institutionId?: unknown;
  customerClassCode?: unknown;
}
export interface FeeClassChoice {
  name: string;
  reference: string;
  code: string;
  /** KYC levels whose customers get this class by themselves; left out when there are none. */
  kycLevels?: string[];
}

/** Only fee identities; no customer records, assignments, class settings, audit fields or catalogue grant. */
@Injectable()
export class FeeProposalTargetsService {
  constructor(
    private readonly db: DataSource,
    private readonly auth: AuthorizationService,
    private readonly scope: InstitutionWorkforceScopeService,
    private readonly workforce: A2WorkforceSessionService,
    private readonly approvals: PrivilegedActionApprovalService,
  ) {}

  private async requireMaker(p: AuthorizationPrincipal | undefined): Promise<void> {
    if (!p) throw new UnauthorizedException();
    const action = governedAction('FEE_RULE_CREATE');
    if (!action || p.readOnlyPrincipal)
      throw new ForbiddenException('Fee proposal authority required');
    const decision = await this.auth.authorize(
      p,
      {
        resourceType: action.resourceType,
        action: 'fee-proposal-class-options',
        allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'],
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
    if (!decision.allowed)
      throw new ForbiddenException(
        `Fee proposal authorization denied: ${decision.reason ?? 'UNAUTHORIZED'}`,
      );
  }

  private async requireInstitution(
    p: AuthorizationPrincipal | undefined,
    raw: unknown,
    manager?: EntityManager,
  ): Promise<string | undefined> {
    // A null fee target is the EXISTING wildcard in the fee contract, not a request to enumerate
    // institutions. Class definitions are global; no institution owns a customer_classes row.
    if (raw == null || raw === '') return undefined;
    if (typeof raw !== 'string' || !UUID.test(raw.trim()))
      throw new BadRequestException('Invalid institution reference');
    const id = raw.trim().toLowerCase();
    await this.scope.assertCanAccessInstitution(p, id, manager);
    const found = await (manager ?? this.db).query<unknown[]>(
      `SELECT 1 FROM financial_institutions WHERE id=$1 AND deleted_at IS NULL ${manager ? 'FOR SHARE' : ''}`,
      [id],
    );
    if (!found.length) throw new NotFoundException('Institution not found');
    return id;
  }

  /** Agent classes by name only, so limits, fees and commissions can be set for one. */
  async agentClasses(p: AuthorizationPrincipal | undefined) {
    await this.requireMaker(p);
    const rows = await this.db.query<Array<{ id: string; name: string; code: string | null }>>(
      `SELECT c.id, c.name, (SELECT a.limit_profile_code FROM limit_assignments a
          WHERE a.subject_type='AGENT_CLASS' AND a.subject_id=c.id AND a.deleted_at IS NULL
            AND a.limit_profile_code LIKE 'AGENTS\\_%' ORDER BY a.created_at LIMIT 1) AS code
       FROM agent_classes c WHERE c.is_active IS TRUE AND c.deleted_at IS NULL
       ORDER BY c.name, c.id LIMIT 200`,
    );
    const taken = new Set(rows.map((row) => row.code));
    // A class keeps its limits in one set, named after the class the first time limits are given.
    const items = rows.map((row) => {
      const word = row.name
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_|_$/g, '');
      let code = row.code ?? `AGENTS_${word.slice(0, 60)}_LIMITS`;
      for (let next = 2; !row.code && taken.has(code); next += 1)
        code = `AGENTS_${word.slice(0, 60)}_${next}_LIMITS`;
      taken.add(code);
      return { id: row.id, name: row.name, limitsCode: code };
    });
    return { items };
  }

  async list(p: AuthorizationPrincipal | undefined, institutionId: unknown, search: unknown) {
    await this.requireMaker(p);
    await this.requireInstitution(p, institutionId);
    if (search !== undefined && (typeof search !== 'string' || search.length > 160))
      throw new BadRequestException('Class search must be at most 160 characters');
    const rows = await this.db.query<FeeClassChoice[]>(
      `SELECT name, reference, code FROM customer_classes WHERE ${USABLE}
      AND (strpos(lower(name),lower($1))>0 OR strpos(lower(reference),lower($1))>0 OR strpos(lower(code),lower($1))>0)
      ORDER BY (lower(code)=lower($1) OR lower(reference)=lower($1)) DESC, (lower(name)=lower($1)) DESC, name, code LIMIT $2`,
      [search?.trim() ?? '', PAGE_SIZE + 1],
    );
    const starting = await this.db.query<Array<{ tier: string; code: string }>>(
      `SELECT m.tier, c.code FROM customer_tier_default_classes m
         JOIN customer_classes c ON c.id=m.class_id WHERE m.status='APPROVED' ORDER BY m.tier`,
    );
    const items = rows.slice(0, PAGE_SIZE).map((row) => {
      const kycLevels = starting.filter((item) => item.code === row.code).map((item) => item.tier);
      return kycLevels.length ? { ...row, kycLevels } : row;
    });
    return { items, hasMore: rows.length > PAGE_SIZE };
  }

  async admit(
    p: AuthorizationPrincipal | undefined,
    body: Target,
    manager: EntityManager,
  ): Promise<void> {
    // requestInTransaction has checked the registered maker role/function/MFA. Hold target locks
    // until the approval exists; neither a stale form nor a direct POST can skip this check.
    await this.requireInstitution(p, body.institutionId, manager);
    const raw = body.customerClassCode;
    if (raw != null && raw !== '') {
      if (typeof raw !== 'string' || !CUSTOMER_CLASS_CODE_PATTERN.test(raw.trim().toUpperCase()))
        throw new BadRequestException('Invalid fee class reference');
      const found = await manager.query<unknown[]>(
        `SELECT 1 FROM customer_classes WHERE code=$1 AND ${USABLE} FOR SHARE`,
        [raw.trim().toUpperCase()],
      );
      // Do not distinguish withheld from unknown codes, or enqueue a request for a checker to discover later.
      if (!found.length) throw new NotFoundException('Fee class target not available');
    }
  }

  /** A saved-rule read refusal must not be bypassable by submitting a PATCH for that same ID. */
  async guardSavedTarget(
    p: AuthorizationPrincipal | undefined,
    id: string | null,
    manager: EntityManager,
    requester?: string,
  ) {
    if (!id || !UUID.test(id)) throw new BadRequestException('Invalid fee rule reference');
    const [row] = await manager.query<{ institution_id: string | null }[]>(
      `SELECT institution_id FROM fee_rules WHERE id=$1 AND deleted_at IS NULL`,
      [id],
    );
    if (!row) throw new NotFoundException('Fee rule not found');
    if (!row.institution_id) return;
    try {
      await this.scope.assertCanAccessInstitution(p, row.institution_id, manager);
      if (requester) {
        const maker = await this.workforce.currentScopeSubject(requester);
        if (!maker) throw new NotFoundException('Fee rule not found');
        await this.scope.assertCanAccessInstitution(maker, row.institution_id, manager);
      }
    } catch (err) {
      if (err instanceof NotFoundException) throw new NotFoundException('Fee rule not found');
      throw err;
    }
  }

  async recheck(
    executor: AuthorizationPrincipal | undefined,
    body: Target,
    approval: PrivilegedActionApprovalView,
    manager: EntityManager,
  ): Promise<void> {
    if (!body.institutionId && !body.customerClassCode) return;
    // Digest-only approvals carry no fee targets to review. A platform checker cannot supply
    // them at apply. Older *typed* proposals still work if the original maker is in scope.
    const details = approval.policy.requestDetails as Target | undefined;
    if (
      !details ||
      (body.institutionId && details.institutionId !== body.institutionId) ||
      (body.customerClassCode && details.customerClassCode !== body.customerClassCode)
    )
      throw new ForbiddenException('Submit targeted fees through the fee proposal form.');
    const id = await this.requireInstitution(executor, body.institutionId, manager);
    if (id) {
      const maker = await this.workforce.currentScopeSubject(approval.requesterPrincipalId);
      if (!maker) throw new NotFoundException('Institution not found');
      await this.scope.assertCanAccessInstitution(maker, id, manager);
    }
    // FeeRuleRegistryService now checks class usability under FOR SHARE in this same transaction.
  }
}
