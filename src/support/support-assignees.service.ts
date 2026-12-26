import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';

/**
 * Support assignee directory.
 *
 * Turns ticket assignment from a free-text principal identifier into a bounded, server-validated
 * choice:
 *
 *  - only principals that can actually open the Support Inbox are offered — they must hold an
 *    ACTIVE, time-valid `customer.manage_support_case` catalogue grant;
 *  - the offered set is narrowed to the acting operator's institution reach, using the same
 *    `workforce_institution_assignments` evidence the rest of the platform uses (never cached,
 *    re-read per request so a revocation takes effect for existing sessions);
 *  - `assignTicket` calls `resolve()` before it touches the ticket, so a fabricated, inactive or
 *    out-of-scope principal is refused without changing the ticket or writing an audit event.
 *
 * Names come from the authoritative staff sources already used by workforce visibility: a SUPPORT
 * account username, or the local administrator e-mail derived from the principal's subject key.
 * Nothing here grants authority; it only narrows a choice.
 */

export interface AssignableStaffMember {
  principalId: string;
  displayName: string;
  roleKeys: string[];
  /** 'PLATFORM' when the principal holds `institution.attribution.view`, else 'INSTITUTIONS'. */
  scopeMode: 'PLATFORM' | 'INSTITUTIONS' | 'NONE';
  institutionIds: string[];
  scopeLabel: string;
}

export interface AssignableStaffPage {
  data: AssignableStaffMember[];
  total: number;
  /** Stated so the picker cannot be mistaken for a grant. */
  accessMode: 'READ_ONLY';
  note: string;
}

export interface ResolvedAssignee {
  principalId: string;
  displayName: string;
}

export type AssigneeState = 'UNASSIGNED' | 'KNOWN' | 'UNRESOLVED';

export interface AssigneeDescriptor {
  displayName: string | null;
  known: boolean;
  state: AssigneeState;
}

export const SUPPORT_ASSIGNEE_NOTE =
  'Only staff with an active customer.manage_support_case grant inside your institution scope can be assigned.';

interface EvidenceRow {
  principal_id: string;
  role_keys: string[] | null;
  active_support_grant: boolean;
  platform_scope: boolean;
  has_assignment_history: boolean;
}

interface InstitutionRow {
  principal_id: string;
  institution_id: string;
  legal_name: string | null;
  code: string | null;
}

const SUPPORT_FUNCTION = 'customer.manage_support_case';
const SUBJECT_KEY_PREFIX = ':local-admin-credential:';

@Injectable()
export class SupportAssigneeDirectoryService {
  constructor(
    private readonly dataSource: DataSource,
    @Optional() private readonly institutionScope?: InstitutionWorkforceScopeService,
  ) {}

  /**
   * Bounded staff picker. Excludes anyone the server would refuse in `resolve()`.
   */
  async list(
    principal: AuthorizationPrincipal,
    options: { search?: string; limit?: number } = {},
  ): Promise<AssignableStaffPage> {
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? 50) || 50, 1), 50);
    const actorScope = await this.actorScope(principal);
    const evidence = await this.loadEvidence();
    const institutions = await this.loadInstitutions(evidence.map((row) => row.principal_id));
    const names = await this.loadNames(evidence.map((row) => row.principal_id));

    const search = options.search?.trim().toLowerCase();
    const data = evidence
      .filter((row) => row.active_support_grant)
      .map((row) => this.toMember(row, institutions, names))
      .filter((member) => this.isAssignableBy(principal, actorScope, member))
      .filter((member) => {
        if (!search) return true;
        return (
          member.displayName.toLowerCase().includes(search) ||
          member.principalId.toLowerCase().includes(search) ||
          member.roleKeys.some((role) => role.toLowerCase().includes(search))
        );
      })
      .sort(
        (a, b) =>
          a.displayName.localeCompare(b.displayName) || a.principalId.localeCompare(b.principalId),
      )
      .slice(0, limit);

    return {
      data,
      total: data.length,
      accessMode: 'READ_ONLY',
      note: SUPPORT_ASSIGNEE_NOTE,
    };
  }

  /**
   * Server-side validation for `POST /internal/support/tickets/:id/assign`.
   * Throws without side effects: it performs reads only, and runs before the assigning
   * transaction opens.
   */
  async resolve(
    principal: AuthorizationPrincipal,
    assigneePrincipalId: string,
  ): Promise<ResolvedAssignee> {
    const actorScope = await this.actorScope(principal);
    const names = await this.loadNames([assigneePrincipalId]);

    if (assigneePrincipalId === principal.principalId) {
      // Self-assignment is always legitimate for an operator who already passed the ticket scope
      // check and holds customer.manage_support_case.
      return {
        principalId: assigneePrincipalId,
        displayName: names.get(assigneePrincipalId) ?? '',
      };
    }

    const evidenceRows = await this.loadEvidence(assigneePrincipalId);
    const row = evidenceRows[0];
    if (!row || !row.has_assignment_history) {
      throw new NotFoundException('Assignee is not a known workforce principal');
    }
    if (!row.active_support_grant) {
      if (row.role_keys && row.role_keys.length > 0) {
        throw new ForbiddenException(
          'Assignee does not hold customer.manage_support_case and cannot open support cases',
        );
      }
      throw new BadRequestException('Assignee is not an active workforce principal');
    }

    const institutions = await this.loadInstitutions([assigneePrincipalId]);
    const member = this.toMember(row, institutions, names);
    if (!this.isAssignableBy(principal, actorScope, member)) {
      throw new ForbiddenException('Assignee is outside your institution scope');
    }
    return { principalId: assigneePrincipalId, displayName: member.displayName };
  }

  /** Name + recognisability for the ticket projection (queue and detail). */
  async describe(
    principalIds: Array<string | null | undefined>,
  ): Promise<Map<string, AssigneeDescriptor>> {
    const ids = Array.from(
      new Set(principalIds.filter((value): value is string => Boolean(value && value.trim()))),
    );
    const result = new Map<string, AssigneeDescriptor>();
    if (ids.length === 0) return result;

    const names = await this.loadNames(ids);
    const knownRows = await this.dataSource.query<Array<{ principal_id: string }>>(
      `SELECT DISTINCT principal_id FROM (
         SELECT principal_id FROM a2_finance_role_assignments WHERE principal_id = ANY($1::text[])
         UNION
         SELECT principal_id FROM workforce_institution_assignments WHERE principal_id = ANY($1::text[])
         UNION
         SELECT id::text AS principal_id FROM support_workforce_users
          WHERE id::text = ANY($1::text[]) AND deleted_at IS NULL
       ) known`,
      [ids],
    );
    const known = new Set(knownRows.map((row) => row.principal_id));
    const localAdminEmails = await this.localAdminEmails();
    for (const id of ids) {
      const email = this.emailFor(id, localAdminEmails);
      const displayName = names.get(id) || email || null;
      const isKnown = known.has(id) || Boolean(email) || Boolean(displayName);
      result.set(id, {
        displayName,
        known: isKnown,
        state: isKnown ? 'KNOWN' : 'UNRESOLVED',
      });
    }
    return result;
  }

  // ── internals ─────────────────────────────────────────────

  private async actorScope(principal: AuthorizationPrincipal): Promise<{
    platform: boolean;
    institutionIds: string[];
  }> {
    if (this.institutionScope) {
      const scope = await this.institutionScope.resolveCustomerRecordScope(principal);
      return { platform: scope.mode === 'PLATFORM', institutionIds: scope.institutionIds };
    }
    return { platform: true, institutionIds: [] };
  }

  /**
   * The picker/server rule. Platform operators may assign any eligible staff member. Everyone
   * else may assign a platform operator, a staff member sharing an ACTIVE institution assignment,
   * or — only when neither side holds an institution assignment — a peer in the same
   * unassigned/direct cohort that the ticket scope rules already treat as equivalent.
   */
  private isAssignableBy(
    principal: AuthorizationPrincipal,
    actorScope: { platform: boolean; institutionIds: string[] },
    member: AssignableStaffMember,
  ): boolean {
    if (member.principalId === principal.principalId) return true;
    if (actorScope.platform || member.scopeMode === 'PLATFORM') return true;
    if (
      actorScope.institutionIds.length === 0 &&
      (member.scopeMode === 'NONE' || member.institutionIds.length === 0)
    ) {
      return true;
    }
    return member.institutionIds.some((id) => actorScope.institutionIds.includes(id));
  }

  private async loadEvidence(principalId?: string): Promise<EvidenceRow[]> {
    const params: unknown[] = [];
    const filter = principalId ? `WHERE principal_id = $1` : '';
    if (principalId) params.push(principalId);
    return this.dataSource.query<EvidenceRow[]>(
      `WITH principals AS (
         SELECT principal_id FROM a2_finance_role_assignments ${filter}
         UNION
         SELECT principal_id FROM workforce_institution_assignments ${filter}
         UNION
         SELECT id::text AS principal_id FROM support_workforce_users
          WHERE deleted_at IS NULL ${principalId ? 'AND id::text = $1' : ''}
       ), grants AS (
         SELECT a.principal_id,
                array_agg(DISTINCT a.role_key) AS role_keys
           FROM a2_finance_role_assignments a
          WHERE a.status = 'ACTIVE'
            AND a.effective_from <= NOW()
            AND a.effective_to > NOW()
            ${principalId ? 'AND a.principal_id = $1' : ''}
          GROUP BY a.principal_id
       ), functions AS (
         SELECT a.principal_id,
                bool_or(f.function_code = '${SUPPORT_FUNCTION}') AS active_support_grant,
                bool_or(f.function_code = 'institution.attribution.view') AS platform_scope
           FROM a2_finance_role_assignments a
           JOIN authorization_roles r ON r.role_key = a.role_key
           JOIN authorization_role_functions rf ON rf.role_id = r.id AND rf.is_active = TRUE
           JOIN authorization_functions f ON f.function_code = rf.function_code
          WHERE a.status = 'ACTIVE'
            AND a.effective_from <= NOW()
            AND a.effective_to > NOW()
            ${principalId ? 'AND a.principal_id = $1' : ''}
          GROUP BY a.principal_id
       )
       SELECT p.principal_id,
              g.role_keys,
              COALESCE(fn.active_support_grant, FALSE) AS active_support_grant,
              COALESCE(fn.platform_scope, FALSE) AS platform_scope,
              EXISTS (
                SELECT 1 FROM a2_finance_role_assignments h WHERE h.principal_id = p.principal_id
              ) OR EXISTS (
                SELECT 1 FROM workforce_institution_assignments w WHERE w.principal_id = p.principal_id
              ) OR EXISTS (
                SELECT 1 FROM support_workforce_users s
                 WHERE s.id::text = p.principal_id AND s.deleted_at IS NULL
              ) AS has_assignment_history
         FROM principals p
         LEFT JOIN grants g ON g.principal_id = p.principal_id
         LEFT JOIN functions fn ON fn.principal_id = p.principal_id`,
      params,
    );
  }

  private async loadInstitutions(principalIds: string[]): Promise<Map<string, InstitutionRow[]>> {
    const grouped = new Map<string, InstitutionRow[]>();
    if (principalIds.length === 0) return grouped;
    const rows = await this.dataSource.query<InstitutionRow[]>(
      `SELECT w.principal_id, w.institution_id, i.legal_name, i.code
         FROM workforce_institution_assignments w
         LEFT JOIN financial_institutions i ON i.id = w.institution_id
        WHERE w.status = 'ACTIVE'
          AND w.principal_id = ANY($1::text[])`,
      [principalIds],
    );
    for (const row of rows) {
      const bucket = grouped.get(row.principal_id) ?? [];
      bucket.push(row);
      grouped.set(row.principal_id, bucket);
    }
    return grouped;
  }

  private async loadNames(principalIds: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (principalIds.length === 0) return names;
    const supportRows = await this.dataSource.query<
      Array<{ principal_id: string; username: string }>
    >(
      `SELECT id::text AS principal_id, username FROM support_workforce_users
        WHERE id::text = ANY($1::text[]) AND deleted_at IS NULL`,
      [principalIds],
    );
    for (const row of supportRows) names.set(row.principal_id, row.username);
    const emails = await this.localAdminEmails();
    for (const id of principalIds) {
      if (names.has(id)) continue;
      const email = this.emailFor(id, emails);
      if (email) names.set(id, email);
    }
    return names;
  }

  /** local-admin subject key → e-mail, mirroring the workforce directory derivation. */
  private async localAdminEmails(): Promise<Map<string, string>> {
    const rows = await this.dataSource.query<Array<{ email: string; subject_key: string }>>(
      `SELECT email,
              'local-admin-credential:' || substr(encode(sha256(convert_to(identity_email, 'UTF8')), 'hex'), 1, 32) AS subject_key
         FROM local_admin_credentials`,
    );
    return new Map(rows.map((row) => [row.subject_key, row.email]));
  }

  private emailFor(principalId: string, emails: Map<string, string>): string | null {
    const index = principalId.indexOf(SUBJECT_KEY_PREFIX);
    if (index < 0) return null;
    const subjectKey = principalId.slice(index + 1);
    return emails.get(subjectKey) ?? null;
  }

  private toMember(
    row: EvidenceRow,
    institutions: Map<string, InstitutionRow[]>,
    names: Map<string, string>,
  ): AssignableStaffMember {
    const institutionRows = institutions.get(row.principal_id) ?? [];
    const scopeMode: AssignableStaffMember['scopeMode'] = row.platform_scope
      ? 'PLATFORM'
      : institutionRows.length > 0
        ? 'INSTITUTIONS'
        : 'NONE';
    const labels = institutionRows.map((institution) => institution.code || institution.legal_name);
    return {
      principalId: row.principal_id,
      displayName: names.get(row.principal_id) || row.principal_id,
      roleKeys: (row.role_keys ?? []).slice().sort(),
      scopeMode,
      institutionIds: institutionRows.map((institution) => institution.institution_id),
      scopeLabel:
        scopeMode === 'PLATFORM'
          ? 'Platform-wide'
          : labels.length > 0
            ? labels.filter(Boolean).join(', ')
            : 'No institution assignment',
    };
  }
}
