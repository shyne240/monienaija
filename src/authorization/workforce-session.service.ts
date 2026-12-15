import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { DataSource, In, IsNull, Raw, type EntityManager } from 'typeorm';
import { AuditService } from '../operations/audit.service';
import { AuthorizationCatalogueRuntimeService } from '../authorization-catalogue/authorization-catalogue-runtime.service';
import { AuthorizationRole } from '../authorization-catalogue/authorization-role.entity';
import type { AuthorizationPrincipal } from './authorization.types';
import { A2FinanceRoleAssignment, A2WorkforceSession } from './workforce-authentication.entity';
import { A2_WORKFORCE_CONFIG } from './workforce-oidc.service';
import { ProtectedAuthorityService } from './protected-authority.service';
import type {
  A2WorkforceAssertionEvidenceV1,
  A2WorkforceConfigurationV1,
  A2WorkforceSessionTokenV1,
} from './workforce-authentication.types';
const hash = (v: string) => createHash('sha256').update(v).digest('hex');

interface ResolvedPrincipalRoles {
  roles: readonly string[];
  scopes: readonly string[];
  /** V1-ADMIN-AUTHORIZATION-RUNTIME-01: catalogue- (or, as fallback, legacy-config-) derived. */
  administrativeCapability: boolean;
  /** V1-ADMIN-AUTHORIZATION-RUNTIME-01: true only when every recognized role is catalogue-flagged read-only. */
  readOnlyPrincipal: boolean;
}

@Injectable()
export class A2WorkforceSessionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly catalogue: AuthorizationCatalogueRuntimeService,
    @Inject(A2_WORKFORCE_CONFIG) private readonly config: A2WorkforceConfigurationV1,
    @Optional() private readonly protectedAuthority?: ProtectedAuthorityService,
  ) {}

  /**
   * Session issuance, validation refresh, revocation and role resolution are protected
   * authentication evidence. They run on the credential-separated authority connection (migration
   * 1785753600501 revokes the corresponding tables from the ordinary runtime role), so runtime SQL
   * can neither mint a session nor rewrite a legitimate checker's token hash or role set.
   */
  private get authoritySource(): DataSource {
    return this.protectedAuthority?.dataSource ?? this.dataSource;
  }

  /** Only this aggregate leaves the protected session store; no session rows or token data. */
  async countActiveSessions(): Promise<number> {
    return this.authoritySource
      .getRepository(A2WorkforceSession)
      .createQueryBuilder('session')
      .where('session.status = :status AND session.expiresAt > CURRENT_TIMESTAMP', {
        status: 'ACTIVE',
      })
      .getCount();
  }

  /** For rechecking an approval requester's current reach. This cannot issue a session or impersonate that person. */
  async currentScopeSubject(
    principalId: string,
  ): Promise<Pick<AuthorizationPrincipal, 'principalId' | 'scopes'> | undefined> {
    try {
      return { principalId, scopes: (await this.resolve(principalId, new Date())).scopes };
    } catch (error) {
      if (error instanceof UnauthorizedException) return undefined;
      throw error;
    }
  }

  async establish(
    e: A2WorkforceAssertionEvidenceV1,
    now = new Date(),
  ): Promise<A2WorkforceSessionTokenV1> {
    if (e.assuranceLevel !== 'MFA')
      throw new UnauthorizedException('Privileged workforce session requires recent MFA');
    const token = randomBytes(32).toString('base64url'),
      expires = new Date(now.getTime() + this.config.sessionTtlSeconds * 1000),
      resolved = await this.resolve(e.principalId, now);
    const row = await this.authoritySource.transaction(async (m) => {
      const r = m.getRepository(A2WorkforceSession),
        s = await r.save(
          r.create({
            id: randomUUID(),
            principalId: e.principalId,
            issuer: e.issuer,
            subject: e.subject,
            tokenHash: hash(token),
            audience: this.config.internalAudience,
            status: 'ACTIVE',
            assuranceLevel: e.assuranceLevel,
            roles: resolved.roles,
            scopes: resolved.scopes,
            assertionEvidence: e,
            authenticatedAt: new Date(e.authenticatedAt),
            issuedAt: now,
            expiresAt: expires,
            lastSeenAt: now,
            revokedAt: null,
            revokeReason: null,
            version: 1,
            createdAt: now,
            updatedAt: now,
          }),
        );
      await this.audit.record(m, {
        entityType: 'A2_WORKFORCE_SESSION',
        entityId: s.id,
        action: 'WORKFORCE_SESSION_ESTABLISHED',
        actor: e.principalId,
        newValues: {
          issuer: e.issuer,
          subject: e.subject,
          audience: s.audience,
          assuranceLevel: e.assuranceLevel,
          roles: s.roles,
          scopes: s.scopes,
          expiresAt: expires,
        },
      });
      return s;
    });
    return {
      accessToken: token,
      tokenType: 'Bearer',
      sessionId: row.id,
      expiresAt: expires.toISOString(),
      principal: this.principal(row, resolved),
    };
  }
  async validate(
    token: string,
    audience: string,
    now = new Date(),
  ): Promise<AuthorizationPrincipal> {
    const r = this.authoritySource.getRepository(A2WorkforceSession),
      s = await r.findOne({ where: { tokenHash: hash(token) } });
    if (!s || s.status !== 'ACTIVE' || s.expiresAt <= now || s.audience !== audience) {
      if (s && s.status === 'ACTIVE' && s.expiresAt <= now) {
        // Never overwrite a revocation which won the race after this row was read.
        await r.update({ id: s.id, status: 'ACTIVE' }, { status: 'EXPIRED' });
      }
      throw new UnauthorizedException('Invalid workforce session');
    }
    const resolved = await this.resolve(s.principalId, now);
    // A full save of the stale entity can restore status=ACTIVE after a concurrent logout.
    // Update only the validation fields while the session is still active, and fail closed if
    // revocation, audience/identity changes, or expiration has won the race. Use the
    // database clock at the conditional write, not the earlier validation timestamp.
    const refreshed = await r.update(
      { id: s.id, principalId: s.principalId, audience, status: 'ACTIVE', revokedAt: IsNull(),
        expiresAt: Raw((column) => `${column} > clock_timestamp()`) },
      { roles: resolved.roles, scopes: resolved.scopes, lastSeenAt: now },
    );
    if (refreshed.affected !== 1) throw new UnauthorizedException('Invalid workforce session');
    return this.principal(s, resolved);
  }
  async revoke(
    sessionId: string,
    principal: AuthorizationPrincipal,
    reason: string,
    now = new Date(),
  ) {
    const r = this.authoritySource.getRepository(A2WorkforceSession),
      s = await r.findOne({ where: { id: sessionId } });
    if (!s) throw new UnauthorizedException('Session not found');
    if (s.principalId !== principal.principalId && !principal.scopes.includes('privileged:execute'))
      throw new UnauthorizedException('Session revocation denied');
    // A conditional update and its audit share the authority transaction. A replay
    // never rewrites the first revocation or converts an EXPIRED session to REVOKED.
    await this.authoritySource.transaction(async (manager) => {
      const repository = manager.getRepository(A2WorkforceSession);
      const result = await repository.update(
        { id: sessionId, principalId: s.principalId, status: 'ACTIVE', revokedAt: IsNull() },
        { status: 'REVOKED', revokedAt: now, revokeReason: reason.slice(0, 500) },
      );
      if (result.affected === 1) {
        await this.audit.record(manager, {
          entityType: 'A2_WORKFORCE_SESSION', entityId: sessionId,
          action: 'WORKFORCE_SESSION_REVOKED', actor: principal.principalId,
          newValues: { targetPrincipalId: s.principalId, actorSessionId: principal.sessionId ?? null },
        });
        return;
      }
      // READ COMMITTED sees the winning writer after its row lock is released.
      // Recheck identity before treating a concurrent terminal state as idempotent.
      const current = await repository.findOne({ where: { id: sessionId } });
      if (!current || current.principalId !== s.principalId)
        throw new UnauthorizedException('Session revocation denied');
      if (current.status === 'REVOKED' || current.status === 'EXPIRED') return;
      throw new UnauthorizedException('Session revocation denied');
    });
  }
  /**
   * V1-SECURITY-SUPER-ADMIN-RECOVERY-01: manager-scoped (unlike `revoke()` above, which uses
   * `this.dataSource` directly) so it can participate in the recovery ceremony's own
   * SERIALIZABLE transaction — immediate session revocation is part of the same atomic
   * operation as the SUPER_ADMIN assignment revocation, not a separate best-effort step that
   * could succeed or fail independently of it. Revokes EVERY currently-ACTIVE session for the
   * given principal (there may be more than one), not a single session by id.
   */
  async revokeAllForPrincipal(
    manager: EntityManager,
    principalId: string,
    reason: string,
    now = new Date(),
  ): Promise<number> {
    const result = await manager.getRepository(A2WorkforceSession).update(
      { principalId, status: 'ACTIVE' },
      { status: 'REVOKED', revokedAt: now, revokeReason: reason.slice(0, 500) },
    );
    return result.affected ?? 0;
  }
  /**
   * V1-ADMIN-AUTHORIZATION-RUNTIME-01: roles/scopes now resolve against BOTH sources —
   *
   *   1. `this.config.roles` (A2_FINANCE_ROLES_JSON) — the legacy, 4-slot configuration that
   *      supplies the literal scope strings (`privileged:execute`, `finance:prepare`, ...) the
   *      out-of-scope B1/B2F maker/checker frameworks and `PrivilegedActionApprovalService` still
   *      consume directly. SUPER_ADMIN occupies the slot FINANCE_ADMIN used to (see
   *      workforce-configuration.ts) — this config is NOT the organizational role authority
   *      anymore, it is retained only as a legacy scope-compatibility provider.
   *   2. `authorization_roles` / `authorization_role_functions` (the DB catalogue seeded by
   *      AuthorizationCatalogueSeedService) — the authoritative, ten-role organizational model.
   *      Every role key held by a principal is looked up here regardless of whether it is also
   *      present in (1), which is what makes the six catalogue-only roles (OPERATIONS,
   *      AGENT_NETWORK_MANAGER, COMPLIANCE, RISK_FRAUD, CUSTOMER_SERVICE, TREASURY) resolvable at
   *      all — `config.roles` has no entries for them and never will (they have no legacy scope
   *      semantics to provide).
   *
   * `principal.scopes` is the UNION of both sources' outputs, so existing `requiredScopes`
   * policies (legacy strings) and new `requiredFunctions` policies (catalogue function codes)
   * can both be evaluated off the same flat array.
   */
  private async resolve(principalId: string, now: Date): Promise<ResolvedPrincipalRoles> {
    // INTEGRATION (integration/main-backend-frontend-20261030): the `mock-sandbox-subject`
    // blanket grant that used to sit here is removed, adopting main's retirement of the
    // development mock assertion path (main deleted the matching `mock-sandbox-token-*` string
    // bypass in A2WorkforceOidcService.validate() and pins the retirement with
    // test/a2-workforce-oidc.service.spec.ts and the regression test 'never escalates a principal
    // resembling the removed development mock subject' in test/a2-workforce-session.integration.spec.ts).
    // Every principal — including one whose subject resembles the retired mock subject — now
    // resolves its roles exclusively from real ACTIVE a2_finance_role_assignments joined with the
    // authorization catalogue below. Local development administrator login is unaffected: it goes
    // through LocalAdminAuthenticationService, which builds its own identity-specific evidence and
    // never relied on this grant (see its V1-ADMIN-UAT-IDENTITY-01 note).
    const rows = await this.authoritySource
      .getRepository(A2FinanceRoleAssignment)
      .find({ where: { principalId, status: 'ACTIVE', revokedAt: IsNull() } });
    const legacyDefs = new Map(
      this.config.roles.filter((r) => r.enabled).map((r) => [r.roleKey, r]),
    );
    const active = rows.filter((a) => a.effectiveFrom <= now && a.effectiveTo > now);
    const activeRoleKeys = [...new Set(active.map((a) => a.roleKey))];

    const catalogue = await this.catalogue.resolveForRoleKeys(activeRoleKeys);
    const catalogueDefinitions = activeRoleKeys.length
      ? await this.authoritySource.getRepository(AuthorizationRole).find({
          where: { roleKey: In(activeRoleKeys) },
        })
      : [];
    const explicitlyDisabledRoleKeys = new Set(
      catalogueDefinitions
        .filter((definition) => !definition.isActive)
        .map((definition) => definition.roleKey),
    );

    // Legacy scopes remain a compatibility source only for catalogue roles that have not been
    // explicitly disabled. A disabled catalogue role must not be resurrected by a matching
    // legacy JSON entry, and a principal with no active recognized role cannot establish or
    // retain a workforce session.
    const recognizedRoleKeys = activeRoleKeys.filter(
      (k) =>
        !explicitlyDisabledRoleKeys.has(k) &&
        (legacyDefs.has(k) || catalogue.recognizedRoleKeys.includes(k)),
    );
    if (recognizedRoleKeys.length === 0) {
      throw new UnauthorizedException('No valid workforce roles');
    }
    const legacyScopes = recognizedRoleKeys.flatMap((k) => legacyDefs.get(k)?.scopes ?? []);
    const legacyAdministrative = recognizedRoleKeys.some(
      (k) => legacyDefs.get(k)?.administrativeCapability === true,
    );

    return {
      roles: recognizedRoleKeys.sort(),
      scopes: [...new Set([...legacyScopes, ...catalogue.functionCodes])].sort(),
      administrativeCapability: legacyAdministrative || catalogue.hasAdministrativeCapability,
      readOnlyPrincipal:
        catalogue.recognizedRoleKeys.length > 0 &&
        recognizedRoleKeys.every((k) => catalogue.recognizedRoleKeys.includes(k)) &&
        catalogue.allRecognizedRolesReadOnly,
    };
  }
  private principal(
    s: A2WorkforceSession,
    resolved: ResolvedPrincipalRoles,
  ): AuthorizationPrincipal {
    return {
      // V1-ADMIN-AUTHORIZATION-RUNTIME-01: generalized from the hardcoded
      // `roles.includes('FINANCE_ADMIN')` literal to the catalogue's (or, as fallback, legacy
      // config's) `administrative_capability` flag — see ResolvedPrincipalRoles. `type` here is
      // still only ever OPERATOR/PRIVILEGED; it is NOT a proxy for any specific administrative
      // function (see `requiredFunctions` / AuthorizationCatalogueRuntimeService for that).
      type: resolved.administrativeCapability ? 'PRIVILEGED' : 'OPERATOR',
      principalId: s.principalId,
      sessionId: s.id,
      audience: s.audience,
      roles: resolved.roles,
      scopes: resolved.scopes,
      customerAccess: 'NONE',
      assuranceLevel: s.assuranceLevel,
      readOnlyPrincipal: resolved.readOnlyPrincipal,
    };
  }
}
