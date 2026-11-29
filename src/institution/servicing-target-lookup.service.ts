import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { InstitutionWorkforceScopeService } from './institution-workforce-scope.service';

/** A write-form lookup, not permission to browse a customer profile or the agent directory. */
@Injectable()
export class ServicingTargetLookupService {
  constructor(
    private readonly db: DataSource,
    private readonly scope: InstitutionWorkforceScopeService,
  ) {}

  async search(kind: 'customer' | 'agent', principal: AuthorizationPrincipal, search?: string) {
    const term = typeof search === 'string' ? search.trim() : '';
    if (term.length < 2 || term.length > 160) {
      throw new BadRequestException('Enter 2 to 160 characters of a business reference.');
    }
    const reach = await this.scope.resolveCustomerRecordScope(principal);
    const isCustomer = kind === 'customer';
    const params: unknown[] = [term];
    let scopeFilter = '';
    if (reach.mode === 'PLATFORM') {
      // Do not turn a legacy schema without the assignment table into a platform-wide picker.
      if (!this.scope.hasPlatformAuthority(principal)) {
        throw new ServiceUnavailableException('Institution scope unavailable');
      }
    } else {
      if (!(isCustomer ? reach.enrolmentsTablePresent : reach.agentAffiliationsTablePresent)) {
        throw new ServiceUnavailableException('Institution links unavailable');
      }
      // Match the case/customer and support/agent write guards: any customer enrolment, but
      // only ACTIVE agent affiliations. Direct-only staff see records with no such link.
      const link = isCustomer
        ? 'customer_institution_enrolments l WHERE l.customer_id = t.id'
        : "institution_agent_affiliations l WHERE l.agent_id = t.id AND l.status = 'ACTIVE'";
      if (reach.mode === 'UNASSIGNED_DIRECT_ONLY') {
        scopeFilter = `AND NOT EXISTS (SELECT 1 FROM ${link})`;
      } else {
        params.push(reach.institutionIds);
        scopeFilter = `AND EXISTS (SELECT 1 FROM ${link} AND l.institution_id = ANY($2::uuid[]))`;
      }
    }
    // Search the *displayed* reference (including masking phone-derived references), not a
    // withheld phone/name/contact field. strpos treats %, _ and backslashes as literal input.
    const rows = await this.db.query<Array<{ id: string; reference: string }>>(
      `SELECT id, reference FROM (
         SELECT t.id, CASE
           WHEN t.reference ~* '^mn-[0-9]{6,15}$' THEN left(t.reference, 3) || '••••' || right(t.reference, 4)
           WHEN regexp_replace(t.reference, '[[:space:]()-]', '', 'g') ~ '^[+]?(234)?[789][0-9]{9}$'
             THEN '••••' || right(regexp_replace(t.reference, '[^0-9]', '', 'g'), 4)
           ELSE t.reference END AS reference
         FROM ${isCustomer ? 'customers' : 'agents'} t
         WHERE t.deleted_at IS NULL ${scopeFilter}
       ) targets
       WHERE strpos(lower(reference), lower($1)) > 0 OR id::text = lower($1)
       ORDER BY reference, id LIMIT 21`,
      params,
    );
    return { items: rows.slice(0, 20), hasMore: rows.length > 20 };
  }
}
