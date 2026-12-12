import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource, type DeepPartial, type EntityManager, type Repository } from 'typeorm';
import { AuditService } from '../operations/audit.service';
import { runSerializableWithRetry } from '../common/serializable-transaction';
import { AuthorizationCatalogueRuntimeService } from '../authorization-catalogue/authorization-catalogue-runtime.service';
import { AuthorizationRole } from '../authorization-catalogue/authorization-role.entity';
import { PrivilegedActionApprovalService } from './privileged-action-approval.service';
import { ProtectedAuthorityService } from './protected-authority.service';
import type { AuthorizationPrincipal } from './authorization.types';
import {
  A2FinanceRoleAssignment,
  A2WorkforceBootstrapConsumption,
} from './workforce-authentication.entity';
import { A2_WORKFORCE_CONFIG } from './workforce-oidc.service';
import type {
  A2BootstrapStatementV1,
  A2FinanceRoleAssignmentViewV1,
  A2RoleAssignmentCommandV1,
  A2WorkforceConfigurationV1,
} from './workforce-authentication.types';
import { canonical, instant, parseCompactJws, sha256, text, verifyRs256 } from './workforce-crypto';
// V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01: ADMINISTRATOR's OWN assignment is
// governed exactly like the three Finance roles (SUPER_ADMIN-only, first-assignment-then-maker/
// checker) — see GOVERNANCE-DECISIONS-01 Decision 2 item 5. It is deliberately NOT added to
// ADMINISTRATOR_OPERATIONAL_ROLE_KEYS below (that set is for the roles ADMINISTRATOR may in turn
// delegate, which never includes itself — no lateral self-proliferation).
const INITIAL_BOOTSTRAP_ASSIGNABLE_ROLES = new Set([
  'FINANCE_PREPARER',
  'FINANCE_CONTROLLER',
  'FINANCE_AUDITOR',
  'ADMINISTRATOR',
]);
/**
 * V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01 (GOVERNANCE-DECISIONS-01 Decision 2):
 * the exact six catalogue-only organizational roles ADMINISTRATOR (and SUPER_ADMIN, which retains
 * every capability ADMINISTRATOR has) may assign/revoke by direct EXECUTE, no second approver.
 * This list is also the DB CHECK constraint's allow-list (migration 1785753600085) — kept in sync
 * manually, since the two live in different systems (TypeScript vs. SQL) by design: the database
 * constraint is the backstop that holds even if this TypeScript list is ever wrong, not a
 * duplicate implementation of the same control. Exported so the controller can route on it
 * without hand-duplicating the set (single source of truth within the application layer).
 */
export const ADMINISTRATOR_OPERATIONAL_ROLE_KEYS: ReadonlySet<string> = new Set([
  'OPERATIONS',
  'AGENT_NETWORK_MANAGER',
  'COMPLIANCE',
  'RISK_FRAUD',
  'CUSTOMER_SERVICE',
  'TREASURY',
]);
/**
 * V1-SECURITY-SUPER-ADMIN-RECOVERY-01: extracted (unchanged formula) from the private
 * `reference()` method below so `SuperAdminRecoveryService` can compute the IDENTICAL
 * `assignmentReference` a SUPER_ADMIN bootstrap row was given, without duplicating the hash
 * formula in a second file. Pure function — no I/O, no side effects.
 */
export function financeRoleAssignmentReference(
  principalId: string,
  roleKey: string,
  environment: string,
): string {
  return `a2-fin-role-${sha256(canonical({ principalId, roleKey, environment })).slice(0, 32)}`;
}

/**
 * The assignment-slot uniqueness constraints, and ONLY them.
 *
 * `uq_a2_finance_assignment_active_slot` is the partial unique index that allows at most ONE
 * live grant per slot, and `uq_a2_finance_assignment_reference_version` is the unique
 * constraint that records the slot's append-only version sequence. A violation of one of them
 * IS the business conflict the client is expected to see, so it is reported as HTTP 409.
 *
 * Every other database failure — a different table's unique violation, a check violation, a
 * permission error, a serialization failure that exhausted its retry budget — is NOT a conflict
 * and must not be dressed up as one: it keeps its own outcome (a sanitized 5xx) and it never
 * exposes the driver's error to the client.
 */
export const ASSIGNMENT_SLOT_UNIQUE_CONSTRAINTS: ReadonlySet<string> = new Set([
  'uq_a2_finance_assignment_active_slot',
  'uq_a2_finance_assignment_reference_version',
]);

/**
 * The intended assignment-slot unique constraint a driver error violates, or null when the
 * error is something else entirely.
 *
 * The check is deliberately narrow on BOTH axes: the SQLSTATE must be `23505` (unique
 * violation) AND the constraint must be one of {@link ASSIGNMENT_SLOT_UNIQUE_CONSTRAINTS}.
 * TypeORM wraps the driver error, but a raw driver error (a trigger, a raw query) reaches the
 * same handler unwrapped, so both shapes are inspected.
 */
export function assignmentSlotUniqueViolation(error: unknown): string | null {
  const candidates: unknown[] = [
    (error as { driverError?: unknown } | null)?.driverError,
    error,
  ];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const record = candidate as { code?: unknown; constraint?: unknown };
    if (record.code !== '23505') continue;
    const constraint = typeof record.constraint === 'string' ? record.constraint : null;
    if (constraint && ASSIGNMENT_SLOT_UNIQUE_CONSTRAINTS.has(constraint)) return constraint;
  }
  return null;
}
@Injectable()
export class A2FinanceRoleAdministrationService {
  constructor(
    private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly approvals: PrivilegedActionApprovalService,
    @Inject(A2_WORKFORCE_CONFIG) private readonly config: A2WorkforceConfigurationV1,
    private readonly catalogue: AuthorizationCatalogueRuntimeService,
    @Optional() private readonly protectedAuthority?: ProtectedAuthorityService,
  ) {}

  /**
   * Workforce role assignments and bootstrap consumptions are protected authentication/authority
   * evidence. Every read used for authorization and every write runs on the authority connection;
   * ordinary runtime credentials have no write privilege on either table.
   */
  private get authoritySource(): DataSource {
    return this.protectedAuthority?.dataSource ?? this.ds;
  }
  /**
   * Deterministic 64-bit advisory-lock key for one assignment slot.
   *
   * The slot is `(principal, role)` — the same pair the deterministic `assignmentReference`
   * hashes. The key is derived from that reference so the lock is stable across processes and
   * across the runtime/authority connections: `pg_advisory_xact_lock` is scoped to the database,
   * and every write to the slot happens in the authority database.
   */
  private slotLockKey(reference: string): string {
    return BigInt.asIntN(64, BigInt(`0x${sha256(reference).slice(0, 16)}`)).toString();
  }
  /**
   * Serialises every mutation of one assignment slot for the life of the transaction.
   *
   * A `SELECT ... FOR UPDATE` cannot do this on its own: the FIRST grant of a slot has no rows
   * to lock, so two concurrent first grants would both observe "no live row" and both proceed.
   * The advisory lock is taken before the slot is read, so the loser of the race observes the
   * winner's committed row instead of racing it.
   */
  private async lockSlot(manager: EntityManager, reference: string): Promise<void> {
    await manager.query('SELECT pg_advisory_xact_lock($1::bigint)', [
      this.slotLockKey(reference),
    ]);
  }
  /**
   * Live per-slot assignment version — the highest version ever persisted for the slot.
   *
   * The slot's history is append-only: a grant appends a new row with the next version and a
   * revocation retires the live row in place WITHOUT renumbering it. The live version is
   * therefore the maximum version across the whole slot, not the version of the currently
   * ACTIVE row — after a revocation the live version is still the revoked row's version, and a
   * re-grant must present it and persist the next one.
   */
  private async liveSlotVersion(manager: EntityManager, reference: string): Promise<number> {
    const rows = (await manager.query(
      `SELECT COALESCE(MAX(assignment_version), 0)::int AS "liveVersion"
         FROM a2_finance_role_assignments
        WHERE assignment_reference = $1`,
      [reference],
    )) as Array<{ liveVersion: number }>;
    return Number(rows[0]?.liveVersion ?? 0);
  }
  /**
   * The version contract every governed grant must satisfy.
   *
   * `expectedVersion` is REQUIRED: the first grant of a slot presents `0` (the slot has no
   * history yet) and every later grant presents the slot's live version. Omitting it is a
   * conflict, not a default — an omitted version would silently mean "whatever is current",
   * which is exactly the blind overwrite this contract exists to prevent.
   */
  private assertExpectedVersion(
    expectedVersion: number | undefined,
    liveVersion: number,
    required: boolean,
  ): void {
    if (expectedVersion === undefined) {
      if (required)
        throw new ConflictException(
          'Expected assignment version is required; refresh and retry',
        );
      return;
    }
    if (expectedVersion !== liveVersion)
      throw new ConflictException(
        `Assignment version is stale (expected ${expectedVersion}, current ${liveVersion}); refresh and retry`,
      );
  }
  /**
   * Opens the assignment slot for a governed change: locks it, reads its live version and
   * checks the caller's expected version against it.
   *
   * Every caller runs this INSIDE the same transaction that performs the write, so the version
   * comparison and the write cannot be separated by a concurrent change.
   *
   * `requireVersion` is true for a GRANT: the grant's whole contract is that it presents the
   * version it was decided against. A REVOCATION may omit it — the revocation of a role the
   * target already holds is not a blind overwrite — but when a revocation DOES present a
   * version, it must match the slot's live version, so a revocation decided against an older
   * grant cannot silently retire a newer one.
   */
  private async openSlot(
    manager: EntityManager,
    c: A2RoleAssignmentCommandV1,
    requireVersion: boolean,
  ): Promise<{ reference: string; liveVersion: number }> {
    const reference = this.reference(c.targetPrincipalId, c.roleKey);
    await this.lockSlot(manager, reference);
    const liveVersion = await this.liveSlotVersion(manager, reference);
    this.assertExpectedVersion(c.expectedVersion, liveVersion, requireVersion);
    return { reference, liveVersion };
  }
  async consumeBootstrap(compact: string, principal: AuthorizationPrincipal, now = new Date()) {
    if (!this.config.bootstrapEnabled) throw new ForbiddenException('Bootstrap disabled');
    if (principal.assuranceLevel !== 'MFA') throw new ForbiddenException('Bootstrap requires MFA');
    const j = parseCompactJws(compact),
      kid = String(j.header.kid),
      key = this.config.bootstrapKeys.find(
        (k) => k.kid === kid && k.environment === this.config.environment,
      );
    if (!key) throw new UnauthorizedException('Unknown bootstrap signing key');
    verifyRs256(j, key, now);
    const encoded = Buffer.from(canonical(j.payload)).toString('base64url');
    if (compact.split('.')[1] !== encoded)
      throw new UnauthorizedException('Bootstrap payload is not canonical');
    const s = this.statement(j.payload),
      statementHash = sha256(canonical(s));
    if (
      s.schemaVersion !== 1 ||
      s.environment !== this.config.environment ||
      s.audience !== this.config.bootstrapAudience ||
      s.principalId !== `${s.issuer}:${s.workforceSubject}` ||
      s.principalId !== principal.principalId ||
      s.signingKeyReference !== kid
    )
      throw new UnauthorizedException('Bootstrap identity or environment mismatch');
    if (
      s.initialRoleKey !== 'SUPER_ADMIN' ||
      canonical([...s.scopes].sort()) !==
        canonical([...this.config.bootstrapFinanceAdminScopes].sort())
    )
      throw new ForbiddenException('Bootstrap role or scopes not allowed');
    const from = instant(s.effectiveFrom, 'effectiveFrom'),
      to = instant(s.effectiveTo, 'effectiveTo'),
      issued = instant(s.issuedAt, 'issuedAt'),
      expires = instant(s.expiresAt, 'expiresAt');
    if (to <= from || from > now || to <= now || issued > now || expires <= now)
      throw new UnauthorizedException('Bootstrap outside validity');
    return this.authoritySource.transaction('SERIALIZABLE', async (m) => {
      const cr = m.getRepository(A2WorkforceBootstrapConsumption);
      const existing = await cr.findOne({ where: { nonce: s.nonce } });
      if (existing)
        throw new ConflictException(
          existing.statementHash === statementHash
            ? 'Bootstrap replayed'
            : 'Bootstrap nonce conflict',
        );
      const ar = m.getRepository(A2FinanceRoleAssignment);
      if (await ar.findOne({ where: { roleKey: 'SUPER_ADMIN', status: 'ACTIVE' } }))
        throw new ConflictException('Finance bootstrap already completed');
      const ref = this.reference(s.principalId, 'SUPER_ADMIN');
      await this.lockSlot(m, ref);
      const bootstrapLiveVersion = await this.liveSlotVersion(m, ref);
      const assignment = await ar.save(
        ar.create({
          id: randomUUID(),
          assignmentReference: ref,
          assignmentVersion: bootstrapLiveVersion + 1,
            principalId: s.principalId,
            roleKey: 'SUPER_ADMIN',
            scopes: s.scopes,
            status: 'ACTIVE',
            interim: true,
            initiatedScope: 'SUPER_ADMIN_SCOPE',
            effectiveFrom: from,
            effectiveTo: to,
            assignedBy: `bootstrap:${s.approvalChangeReference}`,
            assignedAt: now,
            revokedBy: null,
            revokedAt: null,
            bootstrapReference: `a2-bootstrap-${statementHash.slice(0, 32)}`,
            approvalIds: [],
            auditReferences: [],
            recordVersion: 1,
            createdAt: now,
            updatedAt: now,
          }),
        );
      const event = await this.audit.record(m, {
        entityType: 'A2_FINANCE_ROLE_ASSIGNMENT',
        entityId: assignment.id,
        action: 'WORKFORCE_BOOTSTRAP_CONSUMED',
        actor: principal.principalId,
        newValues: {
          bootstrapReference: assignment.bootstrapReference,
          nonce: s.nonce,
          issuer: s.issuer,
          subject: s.workforceSubject,
          principalId: s.principalId,
          role: 'SUPER_ADMIN',
          scopes: s.scopes,
          environment: s.environment,
          audience: s.audience,
          effectiveFrom: from,
          effectiveTo: to,
          approvalChangeReference: s.approvalChangeReference,
          signingKeyReference: s.signingKeyReference,
          kid,
        },
      });
      assignment.auditReferences = [event.id];
      await ar.save(assignment);
      await cr.save(
        cr.create({
          id: randomUUID(),
          bootstrapReference: assignment.bootstrapReference!,
          nonce: s.nonce,
          statementHash,
          principalId: s.principalId,
          roleKey: 'SUPER_ADMIN',
          scopes: s.scopes,
          environment: s.environment,
          audience: s.audience,
          signingKeyReference: s.signingKeyReference,
          approvalChangeReference: s.approvalChangeReference,
          consumedAt: now,
          auditReference: event.id,
          createdAt: now,
        }),
      );
      return this.view(assignment, now);
    });
  }
  /**
   * V1-ADMIN-UAT-IDENTITY-01 — LOCAL DEVELOPMENT / TEST ONLY.
   * V1-ADMIN-AUTHORIZATION-RUNTIME-01: renamed from `grantLocalAdministratorFinanceAdmin` —
   * grants SUPER_ADMIN (the functional successor of the legacy FINANCE_ADMIN role; see
   * workforce-configuration.ts) instead of FINANCE_ADMIN. Behaviour and every invariant below
   * are otherwise unchanged.
   *
   * Grants the single SUPER_ADMIN role assignment backing the local administrator seeded by
   * `scripts/local-dev-seed-admin.js`, through this service's OWN `A2FinanceRoleAssignment`
   * persistence, assignment-reference derivation, and audit trail — i.e. the SAME table and
   * SAME infrastructure every other role grant in this codebase uses. This is deliberately NOT
   * the production SUPER_ADMIN bootstrap ceremony (`consumeBootstrap()` above, which requires
   * an externally-signed, one-time JWS and remains the ONLY way a real deployment may ever
   * grant SUPER_ADMIN) — that method, and its "exactly one ACTIVE SUPER_ADMIN across the
   * whole deployment" invariant, are completely untouched by this method. Local development has
   * no external signing authority to produce that JWS, so this narrowly-scoped method exists
   * purely to let the local-admin seed script hand its one fixed administrator identity a REAL,
   * persisted, per-principal role-assignment row instead of relying on the blanket
   * config-driven `mock-sandbox-subject` grant that used to back it.
   *
   * Idempotency is keyed to the target `principalId` alone (a second call for the SAME
   * principal is a no-op returning the existing row) rather than `consumeBootstrap()`'s global
   * single-SUPER_ADMIN check — conflating the two would make the local-dev seed script fail
   * non-idempotently the moment any other principal's bootstrap-consumption test happened to
   * touch the same database, which would defeat the point of a local developer convenience.
   *
   * Hard-gated to NODE_ENV=development|test independently of (and in addition to) the identical
   * gate already enforced by every caller in `LocalAdminAuthenticationService` — this method
   * must never be reachable in a way that grants SUPER_ADMIN in production.
   */
  async grantLocalAdministratorSuperAdmin(
    principalId: string,
    assignedBy: string,
    now = new Date(),
  ): Promise<A2FinanceRoleAssignmentViewV1> {
    if (process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
      throw new ForbiddenException(
        'grantLocalAdministratorSuperAdmin refuses to run outside NODE_ENV=development or NODE_ENV=test',
      );
    }
    const def = this.config.roles.find((r) => r.roleKey === 'SUPER_ADMIN' && r.enabled);
    if (!def)
      throw new ForbiddenException('SUPER_ADMIN role is disabled or undefined in configuration');

    const ref = this.reference(principalId, 'SUPER_ADMIN');
    return runSerializableWithRetry(
      this.authoritySource,
      'Local administrator SUPER_ADMIN grant',
      async (manager) => {
        const r = manager.getRepository(A2FinanceRoleAssignment);
        await this.lockSlot(manager, ref);
        const existing = await r.findOne({
          where: { assignmentReference: ref, status: 'ACTIVE' },
        });
        if (existing) return this.view(existing, now);

        // A long-lived local-dev convenience window, not a real expiry policy — mirrors the
        // "disposable local fixture" nature of the credential this backs (see
        // docs/V1/V1-ADMIN-LOCAL-LOGIN-01.md).
        const effectiveTo = new Date(now.getTime() + 100 * 365 * 24 * 60 * 60 * 1000);
        const liveVersion = await this.liveSlotVersion(manager, ref);
        const row = await r.save(
          r.create({
            id: randomUUID(),
            assignmentReference: ref,
            assignmentVersion: liveVersion + 1,
            principalId,
            roleKey: 'SUPER_ADMIN',
            scopes: def.scopes,
            status: 'ACTIVE',
            interim: true,
            initiatedScope: 'SUPER_ADMIN_SCOPE',
            effectiveFrom: now,
            effectiveTo,
            assignedBy,
            assignedAt: now,
            revokedBy: null,
            revokedAt: null,
            bootstrapReference: null,
            approvalIds: [],
            auditReferences: [],
            recordVersion: 1,
            createdAt: now,
            updatedAt: now,
          }),
        );
        const event = await this.audit.record(manager, {
          entityType: 'A2_FINANCE_ROLE_ASSIGNMENT',
          entityId: row.id,
          action: 'LOCAL_ADMIN_SUPER_ADMIN_GRANTED',
          actor: assignedBy,
          newValues: {
            assignmentReference: ref,
            assignmentVersion: row.assignmentVersion,
            principalId,
            roleKey: 'SUPER_ADMIN',
            scopes: def.scopes,
            effectiveFrom: now,
            effectiveTo,
          },
        });
        row.auditReferences = [event.id];
        await r.save(row);
        return this.view(row, now);
      },
    );
  }
  async assign(c: A2RoleAssignmentCommandV1): Promise<A2FinanceRoleAssignmentViewV1> {
    await this.validateCommand(c);
    if (c.principal.principalId === c.targetPrincipalId)
      throw new ForbiddenException('Self assignment prohibited');
    if (c.principal.assuranceLevel !== 'MFA')
      throw new ForbiddenException('Finance administration requires MFA');
    if (c.roleKey === 'SUPER_ADMIN')
      throw new ForbiddenException('SUPER_ADMIN assignment prohibited');
    // V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01: the six operational roles are
    // NEVER routed through the legacy Finance-style maker/checker path below (which stays
    // byte-for-byte unchanged for the three Finance roles and ADMINISTRATOR's own assignment) —
    // they go through the new, dedicated, database-CHECK-constrained direct-EXECUTE path.
    if (ADMINISTRATOR_OPERATIONAL_ROLE_KEYS.has(c.roleKey)) {
      return this.assignOperational(c);
    }
    /**
     * V1 configurable workforce roles (Arena B9): a role DEFINED through
     * `RoleDefinitionGovernanceService` is a catalogue role that is not one of the eleven seeded
     * roles. Its first assignment must never take the bootstrap path — that path exists so the
     * very first Finance/ADMINISTRATOR grant can be made before any role exists, and it trusts the
     * bootstrap allow-list. A custom role instead always needs an independent checker, exactly
     * like every later grant of a seeded role. The role must already exist and be active in the
     * catalogue, which is what `apply()` on an approved CREATE proposal produces.
     */
    const customRole = await this.isCustomCatalogueRole(c.roleKey);
    const first =
      (await this.ds
        .getRepository(A2FinanceRoleAssignment)
        .count({ where: { roleKey: c.roleKey, status: 'ACTIVE' } })) === 0;
    /**
     * The maker/checker POLICY is decided before the version precondition is evaluated. An
     * operator who cannot present the required independent approvals is refused for that reason
     * (403), not for a stale version (409) — the version contract guards concurrency, it does not
     * replace the authorization decision.
     */
    if (customRole) {
      this.assertApprovalCount('FINANCE_ROLE_ASSIGN', c);
    } else if (first) {
      if (
        !c.principal.roles.includes('SUPER_ADMIN') ||
        !INITIAL_BOOTSTRAP_ASSIGNABLE_ROLES.has(c.roleKey)
      )
        throw new ForbiddenException('Initial Finance role assignment denied');
    } else {
      const rule = this.config.makerCheckerRules.find(
        (item) => item.action === 'FINANCE_ROLE_ASSIGN',
      );
      if (!rule?.initiatingRoles.some((role) => c.principal.roles.includes(role)))
        throw new ForbiddenException('Finance role assignment initiator denied');
      this.assertApprovalCount('FINANCE_ROLE_ASSIGN', c);
    }
    /**
     * ARENA 4 workforce role governance remediation: the whole governed grant is ONE
     * transaction. The approval consumption, the assignment row and the audit evidence are
     * written through the same transaction manager, so a failure anywhere rolls the approval
     * back to APPROVED and leaves it reusable (subject to its normal expiry, scope and
     * validity checks) instead of burning it on a grant that never happened.
     */
    return runSerializableWithRetry(
      this.authoritySource,
      'Workforce role assignment',
      async (manager) => {
        const slot = await this.openSlot(manager, c, true);
        if (customRole || !first)
          await this.consumeApprovals(manager, 'FINANCE_ROLE_ASSIGN', c);
        return this.persist(
          manager,
          c,
          'FINANCE_ROLE_ASSIGN',
          c.approvalIds ?? [],
          'SUPER_ADMIN_SCOPE',
          slot,
        );
      },
    );
  }
  async revoke(c: A2RoleAssignmentCommandV1) {
    await this.validateCommand(c);
    if (c.principal.principalId === c.targetPrincipalId)
      throw new ForbiddenException('Self revocation prohibited');
    if (ADMINISTRATOR_OPERATIONAL_ROLE_KEYS.has(c.roleKey)) {
      return this.revokeOperational(c);
    }
    this.assertApprovalCount('FINANCE_ROLE_REVOKE', c);
    /**
     * ARENA 4 workforce role governance remediation: the revocation is ONE transaction too —
     * the approval consumption, the state change and the audit evidence share it, so a revoked
     * approval is never burned by a revocation that could not be written.
     */
    return runSerializableWithRetry(
      this.authoritySource,
      'Workforce role revocation',
      async (manager) => {
        const slot = await this.openSlot(manager, c, false);
        await this.consumeApprovals(manager, 'FINANCE_ROLE_REVOKE', c);
        const r = manager.getRepository(A2FinanceRoleAssignment);
        const row = await r.findOne({
          where: { assignmentReference: slot.reference, status: 'ACTIVE' },
        });
        if (!row) throw new ConflictException('Active assignment not found');
        const now = c.now ?? new Date();
        row.status = 'REVOKED';
        row.revokedBy = c.principal.principalId;
        row.revokedAt = now;
        await r.save(row);
        const event = await this.audit.record(manager, {
          entityType: 'A2_FINANCE_ROLE_ASSIGNMENT',
          entityId: row.id,
          action: 'FINANCE_ROLE_REVOKED',
          actor: c.principal.principalId,
          correlationId: c.correlationId,
          previousValues: {
            assignmentReference: slot.reference,
            assignmentVersion: row.assignmentVersion,
            status: 'ACTIVE',
          },
          newValues: {
            assignmentReference: slot.reference,
            targetPrincipalId: c.targetPrincipalId,
            roleKey: c.roleKey,
            status: 'REVOKED',
            revokedAt: now.toISOString(),
          },
        });
        row.auditReferences = [...row.auditReferences, event.id];
        await r.save(row);
        return this.view(row, now);
      },
    );
  }
  /**
   * V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01 (GOVERNANCE-DECISIONS-01 Decision 2):
   * direct EXECUTE, no second human approver — the `initiated_scope = 'ADMINISTRATOR_SCOPE'` tag
   * plus the database CHECK constraint (migration 1785753600085) is the control, not a
   * maker/checker pair. `ADMINISTRATOR_OPERATIONAL_ROLE_KEYS.has(c.roleKey)` and the initiator
   * role check below are defense-in-depth at the application layer; the CHECK constraint is what
   * makes this safe even if both were ever wrong or bypassed.
   */
  private async assignOperational(
    c: A2RoleAssignmentCommandV1,
  ): Promise<A2FinanceRoleAssignmentViewV1> {
    if (!ADMINISTRATOR_OPERATIONAL_ROLE_KEYS.has(c.roleKey))
      throw new ForbiddenException('Role is not administrator-assignable');
    if (!c.principal.roles.includes('ADMINISTRATOR') && !c.principal.roles.includes('SUPER_ADMIN'))
      throw new ForbiddenException('Operational role assignment initiator denied');
    return runSerializableWithRetry(
      this.authoritySource,
      'Operational role assignment',
      async (manager) => {
        const slot = await this.openSlot(manager, c, true);
        return this.persist(
          manager,
          c,
          'WORKFORCE_ROLE_ASSIGN_OPERATIONAL',
          [],
          'ADMINISTRATOR_SCOPE',
          slot,
        );
      },
    );
  }
  private async revokeOperational(c: A2RoleAssignmentCommandV1) {
    if (!ADMINISTRATOR_OPERATIONAL_ROLE_KEYS.has(c.roleKey))
      throw new ForbiddenException('Role is not administrator-assignable');
    if (!c.principal.roles.includes('ADMINISTRATOR') && !c.principal.roles.includes('SUPER_ADMIN'))
      throw new ForbiddenException('Operational role revocation initiator denied');
    return runSerializableWithRetry(
      this.authoritySource,
      'Operational role revocation',
      async (manager) => {
        const slot = await this.openSlot(manager, c, false);
        const r = manager.getRepository(A2FinanceRoleAssignment);
        const row = await r.findOne({
          where: { assignmentReference: slot.reference, status: 'ACTIVE' },
        });
        if (!row) throw new ConflictException('Active assignment not found');
        const now = c.now ?? new Date();
        row.status = 'REVOKED';
        row.revokedBy = c.principal.principalId;
        row.revokedAt = now;
        await r.save(row);
        const event = await this.audit.record(manager, {
          entityType: 'A2_FINANCE_ROLE_ASSIGNMENT',
          entityId: row.id,
          action: 'WORKFORCE_ROLE_REVOKED_OPERATIONAL',
          actor: c.principal.principalId,
          correlationId: c.correlationId,
          newValues: {
            assignmentReference: slot.reference,
            targetPrincipalId: c.targetPrincipalId,
            roleKey: c.roleKey,
            initiatedScope: 'ADMINISTRATOR_SCOPE',
          },
        });
        row.auditReferences = [...row.auditReferences, event.id];
        await r.save(row);
        return this.view(row, now);
      },
    );
  }
  async exportForB9() {
    const rows = await this.ds
      .getRepository(A2FinanceRoleAssignment)
      .find({ order: { principalId: 'ASC', roleKey: 'ASC', assignmentVersion: 'ASC' } });
    return {
      schemaVersion: 1,
      authority: 'A2_INTERIM',
      assignments: rows.map((r) => this.view(r, new Date(0))),
    };
  }
  fingerprint(op: 'FINANCE_ROLE_ASSIGN' | 'FINANCE_ROLE_REVOKE', c: A2RoleAssignmentCommandV1) {
    const d = this.config.roles.find((r) => r.roleKey === c.roleKey);
    return sha256(
      canonical({
        operation: op,
        assignmentReference: this.reference(c.targetPrincipalId, c.roleKey),
        targetPrincipalId: c.targetPrincipalId,
        roleKey: c.roleKey,
        scopes: d?.scopes ?? [],
        effectiveFrom: new Date(c.effectiveFrom).toISOString(),
        effectiveTo: new Date(c.effectiveTo).toISOString(),
        expectedVersion: c.expectedVersion ?? null,
        environment: this.config.environment,
      }),
    );
  }
  /**
   * Consumes the maker-checker approvals a governed role change needs INSIDE the caller's
   * transaction.
   *
   * ARENA 4 workforce role governance remediation: this used to open its OWN transaction per
   * approval, so an approval was marked CONSUMED before the assignment was even attempted. A
   * conflict, a unique-constraint failure or any other write error then left the caller with a
   * burned approval and no assignment — the retry was refused with `CONSUMED`. Consuming through
   * the supplied manager makes the consumption part of the same transaction as the assignment
   * write, so a rollback returns the approval to APPROVED and it stays reusable (subject to its
   * normal expiry, scope and validity checks).
   */
  /**
   * The maker/checker POLICY check that does not need the database: the action must have a rule
   * and the caller must have presented at least as many distinct approvals as the rule requires.
   *
   * It runs BEFORE the version precondition so that a caller who cannot present the required
   * independent approvals is refused for that reason, not for a stale version.
   */
  private assertApprovalCount(
    action: 'FINANCE_ROLE_ASSIGN' | 'FINANCE_ROLE_REVOKE',
    c: A2RoleAssignmentCommandV1,
  ): void {
    const rule = this.config.makerCheckerRules.find((item) => item.action === action);
    if (!rule) throw new ForbiddenException('Role approval policy missing');
    const ids = [...new Set(c.approvalIds ?? [])];
    if (ids.length < rule.minimumApprovals) throw new ForbiddenException('Insufficient approvals');
  }
  private async consumeApprovals(
    manager: EntityManager,
    action: 'FINANCE_ROLE_ASSIGN' | 'FINANCE_ROLE_REVOKE',
    c: A2RoleAssignmentCommandV1,
  ) {
    const rule = this.config.makerCheckerRules.find((item) => item.action === action);
    if (!rule) throw new ForbiddenException('Role approval policy missing');
    const ids = [...new Set(c.approvalIds ?? [])];
    if (ids.length < rule.minimumApprovals) throw new ForbiddenException('Insufficient approvals');
    const approvers = new Set<string>();
    for (const approvalId of ids) {
      const result = await this.approvals.consumeInTransaction(manager, {
        principal: c.principal,
        approvalId,
        actionType: action,
        resource: {
          type: 'A2_FINANCE_ROLE_ASSIGNMENT',
          id: this.reference(c.targetPrincipalId, c.roleKey),
        },
        actionFingerprint: this.fingerprint(action, c),
        now: c.now,
      });
      if (!result.approved || !result.approval?.approvedBy)
        throw new ForbiddenException(`Role approval rejected: ${result.reason}`);
      approvers.add(result.approval.approvedBy);
    }
    if (approvers.size < rule.minimumApprovals)
      throw new ForbiddenException('Distinct approval count insufficient');
    if (rule.selfApprovalProhibited && approvers.has(c.principal.principalId))
      throw new ForbiddenException('Self approval prohibited');
  }
  /**
   * V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01: generalized to accept an
   * `auditAction` (was hardcoded to the Finance-specific `'FINANCE_ROLE_ASSIGNED'`) and an
   * `initiatedScope` tag (new `a2_finance_role_assignments.initiated_scope` column — see
   * migration 1785753600085), so the single, unchanged insert/audit mechanics below serve both
   * the existing Finance-style path and the new ADMINISTRATOR-initiated operational path — one
   * persistence implementation, never a second one duplicated for the new path. `scopes` falls
   * back to the catalogue's function codes for the target role when it is not present in the
   * legacy `A2_FINANCE_ROLES_JSON` vocabulary (true for all six operational roles) — this is
   * informational/view-only data (see A2WorkforceSessionService.resolve(), which recomputes
   * authoritative scopes fresh at session-resolution time and never reads this column).
   */
  /**
   * Persists the assignment row and maps ONLY the intended assignment-slot uniqueness
   * constraints to a conflict (HTTP 409).
   *
   * The application-level slot-occupancy check above already turns a duplicate live grant into
   * a conflict, and the version precondition turns a stale grant into one, so the database
   * constraint is the BACKSTOP: it fires only when the slot's uniqueness is violated by a write
   * the application did not make (an out-of-band writer, or a second writer that bypassed the
   * slot lock). That backstop is the SAME business conflict, so it is reported as a 409 too.
   *
   * Every other database error keeps its own outcome: it is rethrown untouched and the global
   * exception filter turns it into a sanitized 5xx that exposes no table name, constraint name,
   * SQLSTATE or stack. Nothing else is ever dressed up as a conflict.
   */
  private async insertAssignmentRow(
    r: Repository<A2FinanceRoleAssignment>,
    values: DeepPartial<A2FinanceRoleAssignment>,
  ): Promise<A2FinanceRoleAssignment> {
    try {
      return await r.save(r.create(values));
    } catch (error) {
      const constraint = assignmentSlotUniqueViolation(error);
      if (constraint === 'uq_a2_finance_assignment_active_slot')
        throw new ConflictException('Active assignment exists');
      if (constraint === 'uq_a2_finance_assignment_reference_version')
        throw new ConflictException('Assignment slot version already exists');
      throw error;
    }
  }
  private async persist(
    manager: EntityManager,
    c: A2RoleAssignmentCommandV1,
    auditAction: string,
    approvalIds: readonly string[],
    initiatedScope: 'SUPER_ADMIN_SCOPE' | 'ADMINISTRATOR_SCOPE',
    slot: { reference: string; liveVersion: number },
  ) {
    const legacyDef = this.config.roles.find((r) => r.roleKey === c.roleKey),
      now = c.now ?? new Date(),
      ref = slot.reference,
      r = manager.getRepository(A2FinanceRoleAssignment);
    if (await r.findOne({ where: { assignmentReference: ref, status: 'ACTIVE' } }))
      throw new ConflictException('Active assignment exists');
    const scopes =
      legacyDef?.scopes ?? (await this.catalogue.resolveForRoleKeys([c.roleKey])).functionCodes;
    /**
     * ARENA 4 workforce role governance remediation: the slot's history is APPEND-ONLY. Every
     * grant persists a NEW row with the next version of the slot — it never renumbers or
     * overwrites an earlier grant. The version is the slot's live version plus one, so the
     * `(assignment_reference, assignment_version)` unique constraint records the whole grant
     * sequence of the slot instead of colliding with its own first grant.
     */
    const row = await this.insertAssignmentRow(r, {
      id: randomUUID(),
      assignmentReference: ref,
      assignmentVersion: slot.liveVersion + 1,
      principalId: c.targetPrincipalId,
      roleKey: c.roleKey,
      scopes,
      status: 'ACTIVE',
      interim: true,
      initiatedScope,
      effectiveFrom: new Date(c.effectiveFrom),
      effectiveTo: new Date(c.effectiveTo),
      assignedBy: c.principal.principalId,
      assignedAt: now,
      revokedBy: null,
      revokedAt: null,
      bootstrapReference: null,
      approvalIds,
      auditReferences: [],
      recordVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    const e = await this.audit.record(manager, {
      entityType: 'A2_FINANCE_ROLE_ASSIGNMENT',
      entityId: row.id,
      action: auditAction,
      actor: c.principal.principalId,
      correlationId: c.correlationId,
      newValues: {
        assignmentReference: ref,
        assignmentVersion: row.assignmentVersion,
        targetPrincipalId: c.targetPrincipalId,
        roleKey: c.roleKey,
        scopes,
        initiatedScope,
        effectiveFrom: c.effectiveFrom,
        effectiveTo: c.effectiveTo,
        interim: true,
      },
    });
    row.auditReferences = [e.id];
    await r.save(row);
    return this.view(row, now);
  }
  /**
   * V1-ADMINISTRATOR-ROLE-AND-ASSIGNMENT-IMPLEMENTATION-01: now async — a roleKey not present in
   * the legacy `A2_FINANCE_ROLES_JSON` vocabulary (true for all six operational roles, which
   * deliberately have no entry there — see workforce-configuration.ts) is additionally checked
   * against the authoritative catalogue (`authorization_roles`, active rows only). SUPER_ADMIN
   * remains unconditionally rejected here regardless of either source — this exact guard is what
   * `GOVERNANCE-01`/`GOVERNANCE-DECISIONS-01` both call "the single most important invariant not
   * to regress while implementing" ADMINISTRATOR's new initiator path.
   */
  /**
   * True only for a catalogue role DEFINED through the governed role-definition workflow:
   * it exists, is active, and is not one of the eleven seeded roles. Seeded roles keep their
   * existing (unchanged) bootstrap and maker/checker handling above.
   */
  private async isCustomCatalogueRole(roleKey: string): Promise<boolean> {
    const row = await this.ds
      .getRepository(AuthorizationRole)
      .findOne({ where: { roleKey } as never });
    return Boolean(row && row.isActive && row.isSystemSeeded === false);
  }
  private async validateCommand(c: A2RoleAssignmentCommandV1) {
    if (c.roleKey === 'SUPER_ADMIN') throw new ForbiddenException('Role not allowed');
    const legacyDef = this.config.roles.find((r) => r.roleKey === c.roleKey && r.enabled);
    if (!legacyDef) {
      const resolved = await this.catalogue.resolveForRoleKeys([c.roleKey]);
      if (!resolved.recognizedRoleKeys.includes(c.roleKey))
        throw new ForbiddenException('Role disabled or undefined');
    }
    const f = new Date(c.effectiveFrom),
      t = new Date(c.effectiveTo);
    if (!Number.isFinite(f.getTime()) || !Number.isFinite(t.getTime()) || t <= f)
      throw new ConflictException('Invalid assignment window');
  }
  private statement(p: Record<string, unknown>): A2BootstrapStatementV1 {
    return {
      schemaVersion: p.schemaVersion as 1,
      environment: text(p.environment, 'environment', 80),
      issuer: text(p.issuer, 'issuer', 2048),
      workforceSubject: text(p.workforceSubject, 'subject'),
      principalId: text(p.principalId, 'principalId', 160),
      initialRoleKey: p.initialRoleKey as 'SUPER_ADMIN',
      scopes:
        Array.isArray(p.scopes) && p.scopes.every((x) => typeof x === 'string') ? p.scopes : [],
      effectiveFrom: text(p.effectiveFrom, 'effectiveFrom'),
      effectiveTo: text(p.effectiveTo, 'effectiveTo'),
      audience: text(p.audience, 'audience', 80),
      approvalChangeReference: text(p.approvalChangeReference, 'approvalChangeReference', 160),
      nonce: text(p.nonce, 'nonce'),
      issuedAt: text(p.issuedAt, 'issuedAt'),
      expiresAt: text(p.expiresAt, 'expiresAt'),
      signingKeyReference: text(p.signingKeyReference, 'signingKeyReference', 160),
    };
  }
  private reference(p: string, r: string) {
    return financeRoleAssignmentReference(p, r, this.config.environment);
  }
  private view(a: A2FinanceRoleAssignment, now: Date): A2FinanceRoleAssignmentViewV1 {
    return {
      assignmentReference: a.assignmentReference,
      assignmentVersion: a.assignmentVersion,
      principalId: a.principalId,
      roleKey: a.roleKey,
      scopes: a.scopes,
      status: a.status === 'ACTIVE' && a.effectiveTo <= now ? 'EXPIRED' : a.status,
      interim: true,
      effectiveFrom: a.effectiveFrom.toISOString(),
      effectiveTo: a.effectiveTo.toISOString(),
      assignedBy: a.assignedBy,
      assignedAt: a.assignedAt.toISOString(),
      revokedBy: a.revokedBy,
      revokedAt: a.revokedAt?.toISOString() ?? null,
      bootstrapReference: a.bootstrapReference,
      approvalIds: a.approvalIds,
      auditReferences: a.auditReferences,
    };
  }
}
