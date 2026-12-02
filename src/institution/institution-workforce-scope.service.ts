import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { AuditService } from '../operations/audit.service';
import { FinancialInstitutionStatus } from './institution.enums';
import type { WorkforceInstitutionAssignmentView } from './institution.types';

export interface CustomerRecordScopeResolution {
  mode: 'PLATFORM' | 'EXPLICIT_INSTITUTION' | 'ASSIGNED_INSTITUTIONS' | 'UNASSIGNED_DIRECT_ONLY';
  institutionIds: string[];
  enrolmentsTablePresent: boolean;
  agentAffiliationsTablePresent: boolean;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Institution-scoped workforce authority.
 *
 * Assignments are authoritative rows, read on every request — never cached in the bearer token or
 * in the login-time session snapshot — so a revocation takes effect immediately for an existing
 * session. No workforce principal is granted institution scope implicitly: a principal with no
 * ACTIVE assignment (and no explicit platform-level function) sees nothing.
 */
@Injectable()
export class InstitutionWorkforceScopeService {
  /** Function code that distinguishes explicitly authorized platform-level staff. */
  static readonly PLATFORM_FUNCTION = 'institution.attribution.view';

  constructor(
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  async grant(input: {
    institutionId: string;
    principalId: string;
    principal: AuthorizationPrincipal;
  }): Promise<WorkforceInstitutionAssignmentView> {
    const institutionId = this.uuid(input.institutionId, 'institutionId');
    const principalId = this.requiredText(input.principalId, 'principalId', 160);
    const actor = input.principal.principalId;
    return this.dataSource.transaction(async (manager) => {
      const institutions: Array<{ status: FinancialInstitutionStatus }> = await manager.query(
        `SELECT status FROM financial_institutions WHERE id=$1 AND deleted_at IS NULL`,
        [institutionId],
      );
      if (institutions.length === 0) throw new NotFoundException('Institution not found');
      if (institutions[0]!.status === FinancialInstitutionStatus.CLOSED) {
        throw new ConflictException('A closed institution cannot gain workforce assignments');
      }
      const existing: Array<{ id: string }> = await manager.query(
        `SELECT id FROM workforce_institution_assignments
          WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE' LIMIT 1`,
        [principalId, institutionId],
      );
      if (existing.length > 0) {
        throw new ConflictException(
          'Principal already has an ACTIVE assignment to this institution',
        );
      }
      const rows: Array<{
        id: string;
        principal_id: string;
        institution_id: string;
        status: string;
        granted_by: string;
        granted_at: Date;
        revoked_by: string | null;
        revoked_at: Date | null;
      }> = await manager.query(
        `INSERT INTO workforce_institution_assignments (principal_id, institution_id, status, granted_by)
         VALUES ($1,$2,'ACTIVE',$3)
         RETURNING id, principal_id, institution_id, status, granted_by, granted_at, revoked_by, revoked_at`,
        [principalId, institutionId, actor],
      );
      const row = rows[0]!;
      await this.auditService.record(manager, {
        entityType: 'WORKFORCE_INSTITUTION_ASSIGNMENT',
        entityId: row.id,
        action: 'WORKFORCE_INSTITUTION_ASSIGNED',
        actor,
        newValues: { principalId, institutionId, status: 'ACTIVE' },
      });
      return this.toView(row);
    });
  }

  async revoke(input: {
    institutionId: string;
    principalId: string;
    principal: AuthorizationPrincipal;
  }): Promise<WorkforceInstitutionAssignmentView> {
    const institutionId = this.uuid(input.institutionId, 'institutionId');
    const principalId = this.requiredText(input.principalId, 'principalId', 160);
    const actor = input.principal.principalId;
    return this.dataSource.transaction(async (manager) => {
      const rows: Array<{
        id: string;
        principal_id: string;
        institution_id: string;
        status: string;
        granted_by: string;
        granted_at: Date;
        revoked_by: string | null;
        revoked_at: Date;
      }> = await manager.query(
        `WITH changed AS (
           UPDATE workforce_institution_assignments
              SET status='REVOKED', revoked_by=$3, revoked_at=clock_timestamp(),
                  updated_at=clock_timestamp(), version=version+1
            WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE'
            RETURNING id, principal_id, institution_id, status, granted_by, granted_at, revoked_by, revoked_at
         ) SELECT * FROM changed`,
        [principalId, institutionId, actor],
      );
      if (rows.length !== 1) {
        throw new ConflictException('No ACTIVE assignment to revoke');
      }
      const row = rows[0]!;
      await this.auditService.record(manager, {
        entityType: 'WORKFORCE_INSTITUTION_ASSIGNMENT',
        entityId: row.id,
        action: 'WORKFORCE_INSTITUTION_REVOKED',
        actor,
        previousValues: { status: 'ACTIVE' },
        newValues: { principalId, institutionId, status: 'REVOKED' },
      });
      return this.toView(row);
    });
  }

  async listForInstitution(institutionId: string): Promise<WorkforceInstitutionAssignmentView[]> {
    const rows: Array<{
      id: string;
      principal_id: string;
      institution_id: string;
      status: string;
      granted_by: string;
      granted_at: Date;
      revoked_by: string | null;
      revoked_at: Date | null;
    }> = await this.dataSource.query(
      `SELECT id, principal_id, institution_id, status, granted_by, granted_at, revoked_by, revoked_at
         FROM workforce_institution_assignments
        WHERE institution_id = $1
        ORDER BY granted_at ASC`,
      [this.uuid(institutionId, 'institutionId')],
    );
    return rows.map((row) => this.toView(row));
  }

  /**
   * Request-time authority check. Platform-level staff are recognized only by the explicit
   * `institution.attribution.view` catalogue function; everyone else needs an ACTIVE assignment to
   * the exact institution. Denial is a 404 so an unauthorized principal cannot probe which
   * institutions exist.
   */
  async assertCanAccessInstitution(
    principal: Pick<AuthorizationPrincipal, 'principalId' | 'scopes'> | undefined,
    institutionId: string,
    manager?: EntityManager,
  ): Promise<void> {
    if (!principal) throw new ForbiddenException('Authentication required');
    if (principal.scopes.includes(InstitutionWorkforceScopeService.PLATFORM_FUNCTION)) return;
    const normalized = this.uuid(institutionId, 'institutionId');
    // A caller making a governed write can hold the assignment against concurrent revocation until commit.
    const rows = await (manager ?? this.dataSource).query<unknown[]>(
      `SELECT 1 FROM workforce_institution_assignments
        WHERE principal_id=$1 AND institution_id=$2 AND status='ACTIVE' LIMIT 1 ${manager ? 'FOR SHARE' : ''}`,
      [principal.principalId, normalized],
    );
    if (!rows.length) {
      throw new NotFoundException('Institution not found');
    }
  }

  /** Platform-level authority, by explicit catalogue function only. */
  hasPlatformAuthority(principal: AuthorizationPrincipal | undefined): boolean {
    return Boolean(principal?.scopes.includes(InstitutionWorkforceScopeService.PLATFORM_FUNCTION));
  }

  async institutionIdsForPrincipal(principalId: string): Promise<string[]> {
    const rows: Array<{ institution_id: string }> = await this.dataSource.query(
      `SELECT institution_id FROM workforce_institution_assignments
        WHERE principal_id=$1 AND status='ACTIVE'`,
      [principalId],
    );
    return rows.map((row) => row.institution_id);
  }

  /**
   * Resolves request-time institution reach for customer/agent servicing, compliance, fraud, and
   * support queries.
   *
   * - `PLATFORM`: caller holds `institution.attribution.view` and requested no explicit filter.
   * - `EXPLICIT_INSTITUTION`: caller passed `institutionId` and passed `assertCanAccessInstitution`.
   * - `ASSIGNED_INSTITUTIONS`: caller lacks `institution.attribution.view` and holds >= 1 ACTIVE
   *   `workforce_institution_assignments` row; restricted strictly to those institutions.
   * - `UNASSIGNED_DIRECT_ONLY`: caller lacks both `institution.attribution.view` and any ACTIVE
   *   `workforce_institution_assignments` row; may reach direct (unenrolled) platform records only
   *   and is denied any record enrolled/affiliated with a financial institution.
   */
  async resolveCustomerRecordScope(
    principal: AuthorizationPrincipal | undefined,
    explicitInstitutionId?: string,
  ): Promise<CustomerRecordScopeResolution> {
    if (!principal) throw new ForbiddenException('Authentication required');
    const [enrolmentsTablePresent, agentAffiliationsTablePresent, assignmentsTablePresent] =
      await Promise.all([
        this.tableExists('customer_institution_enrolments'),
        this.tableExists('institution_agent_affiliations'),
        this.tableExists('workforce_institution_assignments'),
      ]);

    if (explicitInstitutionId !== undefined && explicitInstitutionId.trim().length > 0) {
      const normalized = this.uuid(explicitInstitutionId, 'institutionId');
      await this.assertCanAccessInstitution(principal, normalized);
      return {
        mode: 'EXPLICIT_INSTITUTION',
        institutionIds: [normalized],
        enrolmentsTablePresent,
        agentAffiliationsTablePresent,
      };
    }

    if (this.hasPlatformAuthority(principal) || !assignmentsTablePresent) {
      return {
        mode: 'PLATFORM',
        institutionIds: [],
        enrolmentsTablePresent,
        agentAffiliationsTablePresent,
      };
    }

    const assigned = await this.institutionIdsForPrincipal(principal.principalId);
    if (assigned.length > 0) {
      return {
        mode: 'ASSIGNED_INSTITUTIONS',
        institutionIds: assigned,
        enrolmentsTablePresent,
        agentAffiliationsTablePresent,
      };
    }

    return {
      mode: 'UNASSIGNED_DIRECT_ONLY',
      institutionIds: [],
      enrolmentsTablePresent,
      agentAffiliationsTablePresent,
    };
  }

  /**
   * Enforces server-side institution scope for a customer-linked record.
   * Throws NotFoundException when out of scope so cross-institution records cannot be enumerated.
   */
  async assertCanAccessCustomerRecord(
    principal: AuthorizationPrincipal | undefined,
    customerId: string,
  ): Promise<void> {
    const normalizedCustomerId = this.uuid(customerId, 'customerId');
    const scope = await this.resolveCustomerRecordScope(principal);
    if (scope.mode === 'PLATFORM' || !scope.enrolmentsTablePresent) return;

    const rows: Array<{ institution_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT institution_id FROM customer_institution_enrolments WHERE customer_id=$1`,
      [normalizedCustomerId],
    );
    const enrolledIds = rows.map((row) => row.institution_id);

    if (scope.mode === 'ASSIGNED_INSTITUTIONS') {
      const allowed = new Set(scope.institutionIds);
      if (!enrolledIds.some((id) => allowed.has(id))) {
        throw new NotFoundException('Resource not found');
      }
      return;
    }

    // UNASSIGNED_DIRECT_ONLY: cannot access institution-enrolled customer records
    if (enrolledIds.length > 0) {
      throw new NotFoundException('Resource not found');
    }
  }

  /**
   * Enforces server-side institution scope for a support ticket (which may reference a customer,
   * an agent, both, or neither).
   */
  async assertCanAccessSupportTicketRecord(
    principal: AuthorizationPrincipal | undefined,
    record: { customerId: string | null; agentId: string | null },
  ): Promise<void> {
    const scope = await this.resolveCustomerRecordScope(principal);
    if (scope.mode === 'PLATFORM') return;

    const recordInstitutionIds = new Set<string>();
    if (record.customerId && scope.enrolmentsTablePresent) {
      const rows: Array<{ institution_id: string }> = await this.dataSource.query(
        `SELECT DISTINCT institution_id FROM customer_institution_enrolments WHERE customer_id=$1`,
        [record.customerId],
      );
      for (const row of rows) recordInstitutionIds.add(row.institution_id);
    }
    if (record.agentId && scope.agentAffiliationsTablePresent) {
      const rows: Array<{ institution_id: string }> = await this.dataSource.query(
        `SELECT DISTINCT institution_id FROM institution_agent_affiliations
          WHERE agent_id=$1 AND status='ACTIVE'`,
        [record.agentId],
      );
      for (const row of rows) recordInstitutionIds.add(row.institution_id);
    }

    if (scope.mode === 'ASSIGNED_INSTITUTIONS') {
      const allowed = new Set(scope.institutionIds);
      const hasMatch = Array.from(recordInstitutionIds).some((id) => allowed.has(id));
      if (!hasMatch) {
        throw new NotFoundException('Support ticket not found');
      }
      return;
    }

    if (recordInstitutionIds.size > 0) {
      throw new NotFoundException('Support ticket not found');
    }
  }

  private async tableExists(tableName: string): Promise<boolean> {
    const rows: Array<{ present: boolean }> = await this.dataSource.query(
      `SELECT to_regclass($1) IS NOT NULL AS present`,
      [`public.${tableName}`],
    );
    return rows[0]?.present === true;
  }

  private toView(row: {
    id: string;
    principal_id: string;
    institution_id: string;
    status: string;
    granted_by: string;
    granted_at: Date;
    revoked_by: string | null;
    revoked_at: Date | null;
  }): WorkforceInstitutionAssignmentView {
    return {
      id: row.id,
      principalId: row.principal_id,
      institutionId: row.institution_id,
      status: row.status as 'ACTIVE' | 'REVOKED',
      grantedBy: row.granted_by,
      grantedAt: row.granted_at.toISOString(),
      revokedBy: row.revoked_by,
      revokedAt: row.revoked_at?.toISOString() ?? null,
    };
  }

  private uuid(value: string, field: string): string {
    const normalized = value?.trim().toLowerCase();
    if (!normalized || !UUID_PATTERN.test(normalized)) {
      throw new BadRequestException(`${field} must be a UUID`);
    }
    return normalized;
  }

  private requiredText(value: string | undefined | null, field: string, max: number): string {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed.length < 3 || trimmed.length > max) {
      throw new BadRequestException(`${field} must be between 3 and ${max} characters`);
    }
    return trimmed;
  }
}
