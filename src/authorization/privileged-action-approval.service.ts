import { namePeople } from '../operations/audit-people';
import { createHash, randomUUID } from 'node:crypto';

import { BadRequestException, ConflictException, Injectable, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';

import { redactRecord } from '../common/sensitive-data-redaction';
import { InstitutionWorkforceScopeService } from '../institution/institution-workforce-scope.service';
import { AuditService } from '../operations/audit.service';
import { SecurityEventHistory } from '../customer-authentication/security-event-history.entity';
import { SecurityEventType } from '../customer-authentication/customer-authentication.enums';
import { RoleFunctionAccessType } from '../authorization-catalogue/authorization-catalogue.enums';
import { AuthorizationCatalogueRuntimeService } from '../authorization-catalogue/authorization-catalogue-runtime.service';
import { AuthorizationService } from './authorization.service';
import {
  AGENT_FUNDING_ACTIONS,
  CUSTOMER_CLASS_TIER_DEFAULTS_ACTION,
  GOVERNED_ACTIONS,
  governedAction,
  functionMayInitiate,
} from './governed-action.registry';
import { isProtectedAuthorityAction } from './protected-authority.actions';
import { ProtectedAuthorityService } from './protected-authority.service';
import { NotificationDispatcherService } from '../notification/notification-dispatcher.service';
import type { AuthorizationPrincipal } from './authorization.types';
import { PrivilegedActionApproval } from './privileged-action-approval.entity';
import { PrivilegedActionApprovalStatus } from './privileged-action-approval.enums';
import type {
  ConsumePrivilegedActionCommand,
  DecidePrivilegedActionCommand,
  EmergencyAccessCommand,
  ListPrivilegedApprovalsQuery,
  ListPrivilegedApprovalsResult,
  PrivilegedActionApprovalView,
  PrivilegedActionDecision,
  RequestPrivilegedActionCommand,
} from './privileged-action-approval.types';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/i;
const MIN_APPROVAL_TTL_SECONDS = 60;
const MAX_APPROVAL_TTL_SECONDS = 86_400;
const MIN_EMERGENCY_TTL_SECONDS = 60;
const MAX_EMERGENCY_TTL_SECONDS = 900;

const PRICE_COLUMNS = (part: string) =>
  `r.id::text AS id, r.product_code AS "productCode", r.flat_${part}_minor::text AS "flat${part[0]!.toUpperCase()}${part.slice(1)}Minor",
   r.percentage_bps AS "percentageBps", r.agent_class_id::text AS "agentClassId"`;
/** Reads that name the rule behind a change request. Terms only: no customer record is read. */
const RULES_BEING_CHANGED: ReadonlyArray<[string, string]> = [
  [
    'LIMIT_RULE_UPDATE',
    `SELECT id::text AS id, limit_profile_code AS "limitProfileCode", product, dimension,
            limit_value_minor::text AS "limitValueMinor", limit_value_count AS "limitValueCount"
       FROM limit_rules WHERE id::text = ANY($1)`,
  ],
  [
    'FEE_RULE_MODIFY',
    `SELECT ${PRICE_COLUMNS('fee')}, r.customer_class_code AS "customerClassCode",
            r.amount_bands AS "amountBands", ac.name AS "agentClassName"
       FROM fee_rules r LEFT JOIN agent_classes ac ON ac.id = r.agent_class_id
      WHERE r.id::text = ANY($1)`,
  ],
  [
    'COMMISSION_RULE_MODIFY',
    `SELECT ${PRICE_COLUMNS('commission')}, r.recipient_type AS "recipientType", ac.name AS "agentClassName"
       FROM commission_rules r LEFT JOIN agent_classes ac ON ac.id = r.agent_class_id
      WHERE r.id::text = ANY($1)`,
  ],
  [
    'REWARD_RULE_MODIFY',
    `SELECT ${PRICE_COLUMNS('reward')}, ac.name AS "agentClassName"
       FROM reward_rules r LEFT JOIN agent_classes ac ON ac.id = r.agent_class_id
      WHERE r.id::text = ANY($1)`,
  ],
];

@Injectable()
export class PrivilegedActionApprovalService {
  constructor(
    @InjectRepository(PrivilegedActionApproval)
    private readonly approvalRepository: Repository<PrivilegedActionApproval>,
    @InjectRepository(SecurityEventHistory)
    private readonly securityEventRepository: Repository<SecurityEventHistory>,
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly authorizationService: AuthorizationService,
    @Optional() private readonly protectedAuthority?: ProtectedAuthorityService,
    @Optional() private readonly notificationDispatcher?: NotificationDispatcherService,
    @Optional() private readonly catalogueRuntime?: AuthorizationCatalogueRuntimeService,
  ) {}

  private isTierDefaultsAction(actionType: string): boolean {
    return actionType === CUSTOMER_CLASS_TIER_DEFAULTS_ACTION.action;
  }

  private async hasCatalogueFunctionCapacity(
    roleKeys: readonly string[],
    functionCodes: readonly string[],
    allowedAccessTypes: readonly RoleFunctionAccessType[],
  ): Promise<boolean> {
    if (!this.catalogueRuntime || functionCodes.length === 0) {
      return true;
    }
    const evaluation = await this.catalogueRuntime.evaluateFunctionAccess(
      roleKeys,
      functionCodes,
      allowedAccessTypes,
    );
    return evaluation.recognized ? evaluation.allowed : true;
  }

  /** The requester's roles, beyond the named maker roles, whose ticked box lets them start this. */
  async tickedMakerRoles(action: string, roleKeys: readonly string[]): Promise<readonly string[]> {
    const definition = governedAction(action);
    if (!definition || !functionMayInitiate(action)) return [];
    const holding = await this.rolesThatMayStart(definition.initiatingFunctionCodes, roleKeys);
    return holding.filter((role) => !definition.initiatingRoles.includes(role));
  }

  /** Of `roleKeys`, those granted every function to start or carry out, not merely see or approve. */
  async rolesThatMayStart(
    functionCodes: readonly string[],
    roleKeys: readonly string[],
  ): Promise<readonly string[]> {
    if (!this.catalogueRuntime) return [];
    return this.catalogueRuntime.roleKeysHolding(roleKeys, functionCodes, [
      RoleFunctionAccessType.INITIATE,
      RoleFunctionAccessType.EXECUTE,
    ]);
  }

  /**
   * Writes to privileged approvals happen on the protected-authority connection. A separate
   * credential is the boundary: ordinary runtime credentials can neither manufacture a protected
   * decision nor consume one (migration 1785753600501 also enforces this in the database).
   */
  private get authoritySource(): DataSource {
    return this.protectedAuthority?.dataSource ?? this.dataSource;
  }

  async getApproval(approvalId: string): Promise<PrivilegedActionApprovalView | null> {
    const approval = await this.findApproval(approvalId);
    return approval ? this.toView(approval) : null;
  }

  /** Names of the staff who asked, so the approver sees a person instead of a login key. */
  requesterNames(ids: string[]): Promise<Map<string, string>> {
    return namePeople((sql, parameters) => this.approvalRepository.query(sql, parameters), ids);
  }

  /**
   * What a change request is changing. The request itself holds only the new values, so without this
   * an approver would read "Change limit: ₦250,000" and not know which service or whose limit.
   */
  async rulesBeingChanged(
    items: ReadonlyArray<{ actionType: string; resourceId: string | null }>,
  ): Promise<Map<string, Record<string, unknown>>> {
    const found = new Map<string, Record<string, unknown>>();
    for (const [action, sql] of RULES_BEING_CHANGED) {
      const ids = items
        .filter((item) => item.actionType === action && item.resourceId)
        .map((item) => item.resourceId as string);
      if (ids.length === 0) continue;
      const rows = await this.approvalRepository.query<Array<Record<string, unknown>>>(sql, [ids]);
      for (const { id, ...row } of rows) found.set(`${action}:${String(id)}`, row);
    }
    return found;
  }

  async listApprovals(query: ListPrivilegedApprovalsQuery): Promise<ListPrivilegedApprovalsResult> {
    const { principal } = query;
    if (!['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type)) {
      return { items: [], total: 0 };
    }
    if (!principal.scopes.length) {
      return { items: [], total: 0 };
    }

    const limit = Math.min(Math.max(query.limit ?? 50, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    const qb = this.approvalRepository
      .createQueryBuilder('approval')
      .orderBy('approval.requestedAt', 'DESC')
      .addOrderBy('approval.id', 'ASC')
      .andWhere('approval.approvalScope IN (:...scopes)', { scopes: principal.scopes });

    if (principal.assuranceLevel !== 'MFA') {
      qb.andWhere('approval.requiredAssurance != :mfaAssurance', { mfaAssurance: 'MFA' });
    }

    if (principal.roles.includes('SUPER_ADMIN')) {
      const agentFundingActions = Object.values(AGENT_FUNDING_ACTIONS).map((a) => a.action);
      if (agentFundingActions.length > 0) {
        qb.andWhere('approval.actionType NOT IN (:...agentFundingActions)', {
          agentFundingActions,
        });
      }
    }

    const forbiddenRegisteredActions: string[] = [];
    for (const def of Object.values(GOVERNED_ACTIONS)) {
      if (!this.isTierDefaultsAction(def.action)) {
        if (!def.approvingRoles.some((role) => principal.roles.includes(role))) {
          forbiddenRegisteredActions.push(def.action);
        }
        continue;
      }
      if (
        principal.readOnlyPrincipal ||
        !def.approvingFunctionCodes.every((fn) => principal.scopes.includes(fn)) ||
        !(await this.hasCatalogueFunctionCapacity(principal.roles, def.approvingFunctionCodes, [
          RoleFunctionAccessType.APPROVE,
          RoleFunctionAccessType.EXECUTE,
        ]))
      ) {
        forbiddenRegisteredActions.push(def.action);
      }
    }
    if (forbiddenRegisteredActions.length > 0) {
      qb.andWhere('approval.actionType NOT IN (:...forbiddenRegisteredActions)', {
        forbiddenRegisteredActions,
      });
    }

    const registeredActions = Object.keys(GOVERNED_ACTIONS);
    const hasFallbackRole =
      principal.roles.includes('FINANCE_CONTROLLER') || principal.roles.includes('SUPER_ADMIN');
    if (!hasFallbackRole) {
      const principalRoles = principal.roles.length > 0 ? principal.roles : ['__NONE__'];
      const approvingRolesArr =
        "CASE WHEN jsonb_typeof(approval.policy -> 'approvingRoles') = 'array' THEN approval.policy -> 'approvingRoles' ELSE '[]'::jsonb END";
      const requiredRolesArr =
        "CASE WHEN jsonb_typeof(approval.policy -> 'requiredRoles') = 'array' THEN approval.policy -> 'requiredRoles' ELSE '[]'::jsonb END";
      qb.andWhere(
        `(
          approval.actionType IN (:...registeredActions)
          OR (
            jsonb_array_length(${approvingRolesArr}) > 0
            AND (${approvingRolesArr}) ?| :principalRoles
          )
          OR (
            jsonb_array_length(${approvingRolesArr}) = 0
            AND jsonb_array_length(${requiredRolesArr}) > 0
            AND (${requiredRolesArr}) ?| :principalRoles
          )
          OR (
            jsonb_array_length(${approvingRolesArr}) = 0
            AND jsonb_array_length(${requiredRolesArr}) = 0
          )
        )`,
        { registeredActions, principalRoles },
      );
    }

    // A consumed fee's proposal card and its bookmark must lose visibility together. Apply
    // institution reach before pagination/count, including on the generic single-approval read.
    if (!principal.scopes.includes(InstitutionWorkforceScopeService.PLATFORM_FUNCTION)) {
      qb.andWhere(
        `(approval.actionType <> 'FEE_RULE_CREATE' OR approval.status <> 'CONSUMED' OR (
          jsonb_typeof(approval.policy -> 'requestDetails') = 'object' AND (
            approval.policy -> 'requestDetails' ->> 'institutionId' IS NULL OR EXISTS (
              SELECT 1 FROM workforce_institution_assignments s
              WHERE s.principal_id = :feeReader AND s.status = 'ACTIVE'
                AND s.institution_id::text = lower(approval.policy -> 'requestDetails' ->> 'institutionId')
            )
          )
        ))`,
        { feeReader: principal.principalId },
      );
    }

    if (query.approvalId) {
      qb.andWhere('approval.id = :approvalId', { approvalId: query.approvalId });
    }
    if (query.status) {
      qb.andWhere('approval.status = :status', { status: query.status });
    }
    if (query.actionType?.trim()) {
      qb.andWhere('approval.actionType = :actionType', {
        actionType: query.actionType.trim(),
      });
    }
    if (query.resourceType?.trim()) {
      qb.andWhere('approval.resourceType = :resourceType', {
        resourceType: query.resourceType.trim(),
      });
    }
    if (query.institutionId?.trim()) {
      const institutionId = query.institutionId.trim();
      qb.andWhere(
        "(approval.resourceId = :institutionId OR approval.policy ->> 'institutionId' = :institutionId OR approval.policy -> 'requestDetails' ->> 'institutionId' = :institutionId)",
        { institutionId },
      );
    }

    const [rows, total] = await qb.skip(offset).take(limit).getManyAndCount();
    return {
      items: rows.map((a) => this.toAuthorizedListView(a, principal)),
      total,
    };
  }

  /**
   * Single-approval read for an authorized checker (Arena B9).
   *
   * WHY THIS EXISTS
   *   The Approvals workspace must be able to answer, from authoritative state, "was this decision
   *   recorded, and has it been applied?" — including after a request whose outcome was
   *   unconfirmed (network loss, 5xx, session change). Without it a checker could only guess
   *   between "approved", "rejected", "stale", "already applied" or "not recorded at all".
   *
   * WHY IT CANNOT WIDEN VISIBILITY
   *   It is `listApprovals` with an id filter: the same approval-scope membership, MFA assurance,
   *   SUPER_ADMIN agent-funding exclusion and per-action approving-role filters all still apply,
   *   and the same `toAuthorizedListView` redaction runs. An approval outside the caller's scope is
   *   reported as not found (indistinguishable from a nonexistent id), so this cannot be used as an
   *   enumeration or existence oracle.
   */
  async getVisibleApproval(
    approvalId: string,
    principal: AuthorizationPrincipal,
  ): Promise<PrivilegedActionApprovalView | null> {
    const id = String(approvalId ?? '').trim();
    if (!UUID_PATTERN.test(id)) return null;
    const { items } = await this.listApprovals({ principal, approvalId: id, limit: 1, offset: 0 });
    return items[0] ?? null;
  }

  private toAuthorizedListView(
    approval: PrivilegedActionApproval,
    principal: AuthorizationPrincipal,
  ): PrivilegedActionApprovalView {
    const view = this.toView(approval);
    const def = governedAction(approval.actionType);
    if (
      def &&
      def.approvingFunctionCodes.length > 0 &&
      !principal.scopes.includes('privileged:execute') &&
      !def.approvingFunctionCodes.every((fn) => principal.scopes.includes(fn))
    ) {
      const { requestDetails: _omitted, ...restPolicy } = view.policy ?? {};
      void _omitted;
      return { ...view, policy: restPolicy };
    }
    return view;
  }

  async request(command: RequestPrivilegedActionCommand): Promise<PrivilegedActionDecision> {
    return this.authoritySource.transaction((manager) =>
      this.requestInTransaction(manager, command),
    );
  }

  /** Create an approval inside a domain transaction that also persists its request record. */
  async requestInTransaction(
    manager: EntityManager,
    command: RequestPrivilegedActionCommand,
  ): Promise<PrivilegedActionDecision> {
    const actionFingerprint = this.normalizeFingerprint(command.actionFingerprint);
    const reason = this.normalizeText(command.reason, 'reason', 500);
    const approvalId = command.id?.trim() || randomUUID();
    if (!UUID_PATTERN.test(approvalId)) {
      throw new BadRequestException('approval id must be a UUID');
    }
    const registeredAction = governedAction(command.policy.action);
    const approvalScope = this.normalizeText(
      registeredAction?.approvalScope ?? command.approvalScope ?? 'privileged:approve',
      'approvalScope',
      160,
    );
    if (registeredAction && command.resource.type !== registeredAction.resourceType) {
      return { approved: false, reason: 'RESOURCE_TYPE_MISMATCH' };
    }
    const tickedRoles = registeredAction
      ? await this.tickedMakerRoles(registeredAction.action, command.principal.roles)
      : [];
    const policy = registeredAction
      ? {
          ...command.policy,
          resourceType: registeredAction.resourceType,
          action: registeredAction.action,
          allowedPrincipalTypes: ['OPERATOR', 'SERVICE', 'PRIVILEGED'] as const,
          // `initiatingRoles` are ALTERNATIVES (a maker holds one of them), while
          // `requiredRoles` is evaluated all-of, so they are recorded as `requiredAnyRole`.
          // Recording them as `requiredRoles` made every multi-role action impossible to request:
          // a COMPLIANCE maker was refused because it did not also hold SUPER_ADMIN.
          requiredAnyRole: [...registeredAction.initiatingRoles, ...tickedRoles],
          // The caller names the built-in maker role, which a role allowed by its ticked box need not be.
          ...(tickedRoles.length > 0 ? { requiredRoles: [] } : {}),
          requiredFunctions: registeredAction.initiatingFunctionCodes,
          minimumAssurance: registeredAction.minimumAssurance,
        }
      : command.policy;
    const identityKeys = (command.requestDetailsIdentityKeys ?? []).filter(
      (key): key is string => typeof key === 'string' && key.trim().length > 0,
    );
    const safeRequestDetails = command.requestDetails
      ? redactRecord(command.requestDetails, { preserveKeys: identityKeys })
      : undefined;
    const recordedPolicy = safeRequestDetails
      ? {
          ...policy,
          requestDetails: safeRequestDetails,
          // Remembered with the record, so the read path can preserve exactly these keys and no
          // others: re-redacting `requestDetails` on read would otherwise rewrite an entity
          // identifier (a product `code`) that the executor must replay verbatim.
          ...(identityKeys.length > 0 ? { requestDetailsIdentityKeys: identityKeys } : {}),
        }
      : policy;
    const authorization = await this.authorizationService.authorize(
      command.principal,
      recordedPolicy,
      command.resource,
    );
    if (!authorization.allowed) {
      return { approved: false, authorization, reason: authorization.reason };
    }
    if (registeredAction && this.isTierDefaultsAction(registeredAction.action)) {
      if (command.principal.readOnlyPrincipal) {
        return { approved: false, reason: 'READ_ONLY_PRINCIPAL' };
      }
      if (
        !(await this.hasCatalogueFunctionCapacity(
          command.principal.roles,
          registeredAction.initiatingFunctionCodes,
          [RoleFunctionAccessType.INITIATE, RoleFunctionAccessType.EXECUTE],
        ))
      ) {
        return { approved: false, reason: 'FUNCTION_MISSING' };
      }
    }

    await command.validateTargets?.(manager);
    const now = command.now ?? new Date();
    const expiresAt = new Date(now.getTime() + this.normalizeTtl(command.expiresInSeconds) * 1000);
    const repository = manager.getRepository(PrivilegedActionApproval);
    const approval = await repository.save(
      repository.create({
        id: approvalId,
        actionType: command.policy.action,
        resourceType: command.resource.type,
        resourceId: command.resource.id ?? null,
        customerId: command.resource.customerId ?? command.principal.customerId ?? null,
        actionFingerprint,
        policy: recordedPolicy as unknown as Record<string, unknown>,
        approvalScope,
        requiredAssurance: policy.minimumAssurance ?? 'MFA',
        requesterPrincipalId: command.principal.principalId,
        requesterSessionId: command.principal.sessionId ?? null,
        approvedBy: null,
        approverSessionId: null,
        reason,
        status: PrivilegedActionApprovalStatus.REQUESTED,
        isEmergency: false,
        requestedAt: now,
        expiresAt,
        approvedAt: null,
        rejectedAt: null,
        cancelledAt: null,
        consumedAt: null,
        version: 1,
      }),
    );
    await this.audit(
      manager,
      approval,
      'PRIVILEGED_ACTION_REQUESTED',
      command.principal.principalId,
      {
        actionType: approval.actionType,
        resourceType: approval.resourceType,
        resourceId: approval.resourceId,
        customerId: approval.customerId,
        approvalScope: approval.approvalScope,
        requiredAssurance: approval.requiredAssurance,
        expiresAt: approval.expiresAt,
      },
    );
    await this.securityEvent(
      manager,
      approval,
      SecurityEventType.PRIVILEGED_ACTION_REQUESTED,
      command.principal.principalId,
      {
        actionType: approval.actionType,
        resourceType: approval.resourceType,
      },
    );
    return { approved: false, approval: this.toView(approval), authorization, reason: 'REQUESTED' };
  }

  async approve(command: DecidePrivilegedActionCommand): Promise<PrivilegedActionDecision> {
    return this.decide(command, true);
  }

  async reject(command: DecidePrivilegedActionCommand): Promise<PrivilegedActionDecision> {
    return this.decide(command, false);
  }

  async cancel(command: DecidePrivilegedActionCommand): Promise<PrivilegedActionDecision> {
    return this.authoritySource.transaction<PrivilegedActionDecision>(async (manager) => {
      // Read the current lifecycle state only after acquiring the same row lock used by approve,
      // reject, and consume. Saving a pre-transaction entity can overwrite a decision that
      // committed while this cancellation was waiting for the lock.
      const approval = await this.findApprovalIn(manager, command.approvalId, true);
      if (!approval) return { approved: false, reason: 'NOT_FOUND' };
      if (approval.requesterPrincipalId !== command.principal.principalId) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: 'APPROVAL_SCOPE_MISSING',
        };
      }
      if (approval.status !== PrivilegedActionApprovalStatus.REQUESTED) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: this.statusReason(approval.status),
        };
      }

      const now = command.now ?? new Date();
      if (await this.expireIfNeededIn(manager, approval, now)) {
        return { approved: false, approval: this.toView(approval), reason: 'EXPIRED' };
      }
      approval.status = PrivilegedActionApprovalStatus.CANCELLED;
      approval.cancelledAt = now;
      const saved = await manager.getRepository(PrivilegedActionApproval).save(approval);
      await this.audit(
        manager,
        saved,
        'PRIVILEGED_ACTION_CANCELLED',
        command.principal.principalId,
        { comment: command.comment ?? null },
      );
      await this.securityEvent(
        manager,
        saved,
        SecurityEventType.PRIVILEGED_ACTION_CANCELLED,
        command.principal.principalId,
        { comment: command.comment ?? null },
      );
      return { approved: false, approval: this.toView(saved), reason: 'CANCELLED' };
    });
  }

  async consume(command: ConsumePrivilegedActionCommand): Promise<PrivilegedActionDecision> {
    return this.authoritySource.transaction((manager) =>
      this.consumeInTransaction(manager, command),
    );
  }

  /**
   * Transaction-aware variant of {@link consume}.
   *
   * Callers that already own a transaction — notably the SERIALIZABLE Finance (B2F) and
   * B1T12 boundaries — must use this method. Calling {@link consume} from inside such a
   * boundary opens a nested transaction on a second pooled connection, which cannot observe
   * the caller's uncommitted writes and yields PostgreSQL serialization/atomicity failures.
   *
   * Approval enforcement, maker-checker semantics and A2 involvement are identical to
   * {@link consume}; only the transaction boundary differs.
   */
  async consumeInTransaction(
    manager: EntityManager,
    command: ConsumePrivilegedActionCommand,
  ): Promise<PrivilegedActionDecision> {
    const approval = await this.findApprovalIn(manager, command.approvalId, true);
    if (!approval) return { approved: false, reason: 'NOT_FOUND' };
    const now = command.now ?? new Date();
    const expired = await this.expireIfNeededIn(manager, approval, now);
    if (expired) return { approved: false, approval: this.toView(approval), reason: 'EXPIRED' };
    if (approval.status !== PrivilegedActionApprovalStatus.APPROVED) {
      return {
        approved: false,
        approval: this.toView(approval),
        reason: this.statusReason(approval.status),
      };
    }
    const registeredAction = governedAction(command.actionType);
    if (
      registeredAction &&
      this.isTierDefaultsAction(registeredAction.action) &&
      command.principal.readOnlyPrincipal
    ) {
      return { approved: false, approval: this.toView(approval), reason: 'READ_ONLY_PRINCIPAL' };
    }
    if (
      registeredAction &&
      !['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(command.principal.type)
    ) {
      return { approved: false, approval: this.toView(approval), reason: 'PRINCIPAL_TYPE_DENIED' };
    }
    if (registeredAction && this.isAgentFundingAction(command.actionType)) {
      // Agent funding is stricter than the established privileged:execute consume rule: only
      // the independent FINANCE_CONTROLLER who approved the request may execute it. In
      // particular, SUPER_ADMIN can never substitute for the checker.
      if (command.principal.roles.includes('SUPER_ADMIN')) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: 'SUPER_ADMIN_NOT_ALLOWED',
        };
      }
      if (!registeredAction.approvingRoles.some((role) => command.principal.roles.includes(role))) {
        return { approved: false, approval: this.toView(approval), reason: 'ROLE_MISSING' };
      }
      if (
        !registeredAction.approvingFunctionCodes.every((functionCode) =>
          command.principal.scopes.includes(functionCode),
        )
      ) {
        return { approved: false, approval: this.toView(approval), reason: 'FUNCTION_MISSING' };
      }
      if (approval.approvedBy !== command.principal.principalId) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: 'APPROVAL_SCOPE_MISSING',
        };
      }
    } else if (
      approval.approvedBy !== command.principal.principalId &&
      !command.principal.scopes.includes('privileged:execute')
    ) {
      // Preserve the established consume contract for other privileged actions: the
      // recorded checker may execute directly, or a separately authorized privileged:execute
      // principal may consume the already-approved change.
      return { approved: false, approval: this.toView(approval), reason: 'APPROVAL_SCOPE_MISSING' };
    }
    if (
      approval.actionType !== command.actionType ||
      approval.resourceType !== command.resource.type ||
      approval.resourceId !== (command.resource.id ?? null) ||
      approval.customerId !== (command.resource.customerId ?? null)
    ) {
      return { approved: false, approval: this.toView(approval), reason: 'RESOURCE_MISMATCH' };
    }
    if (approval.actionFingerprint !== this.normalizeFingerprint(command.actionFingerprint)) {
      return { approved: false, approval: this.toView(approval), reason: 'FINGERPRINT_MISMATCH' };
    }

    if (isProtectedAuthorityAction(approval.actionType)) {
      if (!command.principal.sessionId) {
        return { approved: false, approval: this.toView(approval), reason: 'SESSION_REQUIRED' };
      }
      await this.recordProtectedConsumption(manager, approval.id, command.principal, now);
    }
    approval.status = PrivilegedActionApprovalStatus.CONSUMED;
    approval.consumedAt = now;
    const saved = await manager.getRepository(PrivilegedActionApproval).save(approval);
    await this.audit(manager, saved, 'PRIVILEGED_ACTION_CONSUMED', command.principal.principalId, {
      actionType: saved.actionType,
      resourceType: saved.resourceType,
      resourceId: saved.resourceId,
      customerId: saved.customerId,
      consumedAt: saved.consumedAt,
    });
    await this.securityEvent(
      manager,
      saved,
      SecurityEventType.PRIVILEGED_ACTION_CONSUMED,
      command.principal.principalId,
      {
        actionType: saved.actionType,
        resourceType: saved.resourceType,
      },
    );
    return { approved: true, approval: this.toView(saved), reason: 'CONSUMED' };
  }

  async activateEmergencyAccess(
    command: EmergencyAccessCommand,
  ): Promise<PrivilegedActionDecision> {
    if (
      command.principal.type !== 'PRIVILEGED' ||
      command.principal.assuranceLevel !== 'MFA' ||
      !command.principal.scopes.includes('privileged:break-glass')
    ) {
      return { approved: false, reason: 'INVALID_EMERGENCY_ACCESS' };
    }
    const reason = this.normalizeText(command.reason, 'reason', 500);
    const now = command.now ?? new Date();
    const expiresAt = new Date(
      now.getTime() + this.normalizeEmergencyTtl(command.expiresInSeconds) * 1000,
    );
    const saved = await this.authoritySource.transaction(async (manager) => {
      const approval = await manager.getRepository(PrivilegedActionApproval).save(
        manager.getRepository(PrivilegedActionApproval).create({
          id: randomUUID(),
          actionType: 'EMERGENCY_ACCESS',
          resourceType: command.resourceType,
          resourceId: command.resourceId ?? null,
          customerId: command.principal.customerId ?? null,
          actionFingerprint: this.fingerprint({
            action: 'EMERGENCY_ACCESS',
            resourceType: command.resourceType,
            resourceId: command.resourceId ?? null,
          }),
          policy: { action: 'EMERGENCY_ACCESS', resourceType: command.resourceType },
          approvalScope: 'privileged:break-glass',
          requiredAssurance: 'MFA',
          requesterPrincipalId: command.principal.principalId,
          requesterSessionId: command.principal.sessionId ?? null,
          approvedBy: command.principal.principalId,
          approverSessionId: command.principal.sessionId ?? null,
          reason,
          status: PrivilegedActionApprovalStatus.EMERGENCY_ACTIVE,
          isEmergency: true,
          requestedAt: now,
          expiresAt,
          approvedAt: now,
          rejectedAt: null,
          cancelledAt: null,
          consumedAt: null,
          version: 1,
        }),
      );
      await this.audit(
        manager,
        approval,
        'EMERGENCY_ACCESS_ACTIVATED',
        command.principal.principalId,
        {
          resourceType: approval.resourceType,
          resourceId: approval.resourceId,
          reason: approval.reason,
          expiresAt: approval.expiresAt,
        },
      );
      await this.securityEvent(
        manager,
        approval,
        SecurityEventType.EMERGENCY_ACCESS_ACTIVATED,
        command.principal.principalId,
        {
          resourceType: approval.resourceType,
          resourceId: approval.resourceId,
          expiresAt: approval.expiresAt,
        },
      );
      return approval;
    });
    return { approved: true, approval: this.toView(saved), reason: 'APPROVED' };
  }

  async revokeEmergencyAccess(
    approvalId: string,
    principal: AuthorizationPrincipal,
    now = new Date(),
  ): Promise<PrivilegedActionDecision> {
    const approval = await this.findApproval(approvalId);
    if (!approval || !approval.isEmergency) return { approved: false, reason: 'NOT_FOUND' };
    if (
      approval.requesterPrincipalId !== principal.principalId &&
      !principal.scopes.includes('privileged:break-glass')
    ) {
      return { approved: false, approval: this.toView(approval), reason: 'APPROVAL_SCOPE_MISSING' };
    }
    if (approval.status !== PrivilegedActionApprovalStatus.EMERGENCY_ACTIVE) {
      return {
        approved: false,
        approval: this.toView(approval),
        reason: this.statusReason(approval.status),
      };
    }
    approval.status = PrivilegedActionApprovalStatus.EMERGENCY_REVOKED;
    approval.cancelledAt = now;
    const saved = await this.authoritySource.transaction(async (manager) => {
      const result = await manager.getRepository(PrivilegedActionApproval).save(approval);
      await this.audit(manager, result, 'EMERGENCY_ACCESS_REVOKED', principal.principalId, {
        resourceType: result.resourceType,
        resourceId: result.resourceId,
      });
      await this.securityEvent(
        manager,
        result,
        SecurityEventType.EMERGENCY_ACCESS_REVOKED,
        principal.principalId,
        {
          resourceType: result.resourceType,
          resourceId: result.resourceId,
        },
      );
      return result;
    });
    return { approved: false, approval: this.toView(saved), reason: 'CANCELLED' };
  }

  private async recordProtectedDecision(
    manager: EntityManager,
    approvalId: string,
    principal: AuthorizationPrincipal,
    now: Date,
  ): Promise<void> {
    const rows: unknown = await manager.query(
      `INSERT INTO protected_authority.checker_decisions
         (approval_id, action_type, action_fingerprint, payload_digest, decision,
          checker_principal_id, checker_session_id, assurance_level, decided_at, expires_at)
       SELECT a.id, a.action_type, a.action_fingerprint,
              protected_authority.approval_payload_digest(a.id), 'APPROVED',
              $2, $3, 'MFA', $4, a.expires_at
         FROM public.privileged_action_approvals a
        WHERE a.id = $1
       RETURNING approval_id`,
      [approvalId, principal.principalId, principal.sessionId, now],
    );
    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new ConflictException('Protected checker decision could not be recorded');
    }
  }

  private async recordProtectedConsumption(
    manager: EntityManager,
    approvalId: string,
    principal: AuthorizationPrincipal,
    now: Date,
  ): Promise<void> {
    const rows: unknown = await manager.query(
      `INSERT INTO protected_authority.approval_consumptions
         (approval_id, payload_digest, executor_principal_id, executor_session_id, consumed_at)
       SELECT a.id, protected_authority.approval_payload_digest(a.id), $2, $3, $4
         FROM public.privileged_action_approvals a
        WHERE a.id = $1
       RETURNING approval_id`,
      [approvalId, principal.principalId, principal.sessionId, now],
    );
    if (!Array.isArray(rows) || rows.length !== 1) {
      throw new ConflictException('Protected approval consumption could not be recorded');
    }
  }

  private async decide(
    command: DecidePrivilegedActionCommand,
    approve: boolean,
  ): Promise<PrivilegedActionDecision> {
    return this.authoritySource.transaction((manager) =>
      this.decideInTransaction(manager, command, approve),
    );
  }

  /**
   * Transaction-aware decision path used by dedicated workflows that must commit the approval
   * decision together with their own state transition (for example agent funding rejection).
   */
  async rejectInTransaction(
    manager: EntityManager,
    command: DecidePrivilegedActionCommand,
  ): Promise<PrivilegedActionDecision> {
    return this.decideInTransaction(manager, command, false);
  }

  /** Commit a domain-specific approval and its checked proposal in one transaction. */
  async approveInTransaction(
    manager: EntityManager,
    command: DecidePrivilegedActionCommand,
  ): Promise<PrivilegedActionDecision> {
    return this.decideInTransaction(manager, command, true);
  }

  private async decideInTransaction(
    manager: EntityManager,
    command: DecidePrivilegedActionCommand,
    approve: boolean,
  ): Promise<PrivilegedActionDecision> {
    const approval = await this.findApprovalIn(manager, command.approvalId, true);
    if (!approval) return { approved: false, reason: 'NOT_FOUND' };
    const now = command.now ?? new Date();
    if (await this.expireIfNeededIn(manager, approval, now)) {
      return { approved: false, approval: this.toView(approval), reason: 'EXPIRED' };
    }
    if (approval.status !== PrivilegedActionApprovalStatus.REQUESTED) {
      return {
        approved: false,
        approval: this.toView(approval),
        reason: this.statusReason(approval.status),
      };
    }
    if (command.expectedVersion !== undefined && approval.version !== command.expectedVersion) {
      return {
        approved: false,
        approval: this.toView(approval),
        reason: 'STALE_VERSION',
      };
    }
    if (approval.requesterPrincipalId === command.principal.principalId) {
      return {
        approved: false,
        approval: this.toView(approval),
        reason: 'SELF_APPROVAL_FORBIDDEN',
      };
    }
    const registeredAction = governedAction(approval.actionType);
    if (registeredAction) {
      if (!['OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(command.principal.type)) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: 'PRINCIPAL_TYPE_DENIED',
        };
      }
      if (
        this.isAgentFundingAction(approval.actionType) &&
        command.principal.roles.includes('SUPER_ADMIN')
      ) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: 'SUPER_ADMIN_NOT_ALLOWED',
        };
      }
      if (this.isTierDefaultsAction(registeredAction.action)) {
        if (command.principal.readOnlyPrincipal) {
          return {
            approved: false,
            approval: this.toView(approval),
            reason: 'READ_ONLY_PRINCIPAL',
          };
        }
      } else if (
        !registeredAction.approvingRoles.some((role) => command.principal.roles.includes(role))
      ) {
        return { approved: false, approval: this.toView(approval), reason: 'ROLE_MISSING' };
      }
      if (
        !registeredAction.approvingFunctionCodes.every((functionCode) =>
          command.principal.scopes.includes(functionCode),
        )
      ) {
        return { approved: false, approval: this.toView(approval), reason: 'FUNCTION_MISSING' };
      }
      if (
        this.isTierDefaultsAction(registeredAction.action) &&
        !(await this.hasCatalogueFunctionCapacity(
          command.principal.roles,
          registeredAction.approvingFunctionCodes,
          [RoleFunctionAccessType.APPROVE, RoleFunctionAccessType.EXECUTE],
        ))
      ) {
        return { approved: false, approval: this.toView(approval), reason: 'FUNCTION_MISSING' };
      }
      if (approval.resourceType !== registeredAction.resourceType) {
        return {
          approved: false,
          approval: this.toView(approval),
          reason: 'RESOURCE_TYPE_MISMATCH',
        };
      }
    }
    if (!command.principal.scopes.includes(approval.approvalScope)) {
      return { approved: false, approval: this.toView(approval), reason: 'APPROVAL_SCOPE_MISSING' };
    }
    if (approval.requiredAssurance === 'MFA' && command.principal.assuranceLevel !== 'MFA') {
      return { approved: false, approval: this.toView(approval), reason: 'MFA_REQUIRED' };
    }
    if (approve && isProtectedAuthorityAction(approval.actionType)) {
      // The decision record is appended before the approval becomes APPROVED. It is derived from
      // the locked approval row (never from caller-supplied identity, MFA or digest claims) and is
      // written on the protected authority connection by the caller of this transaction.
      if (!command.principal.sessionId) {
        return { approved: false, approval: this.toView(approval), reason: 'SESSION_REQUIRED' };
      }
      await this.recordProtectedDecision(manager, approval.id, command.principal, now);
    }

    approval.status = approve
      ? PrivilegedActionApprovalStatus.APPROVED
      : PrivilegedActionApprovalStatus.REJECTED;
    approval.approvedBy = approve ? command.principal.principalId : null;
    approval.approverSessionId = approve ? (command.principal.sessionId ?? null) : null;
    approval.approvedAt = approve ? now : null;
    approval.rejectedAt = approve ? null : now;
    const result = await manager.getRepository(PrivilegedActionApproval).save(approval);
    await this.audit(
      manager,
      result,
      approve ? 'PRIVILEGED_ACTION_APPROVED' : 'PRIVILEGED_ACTION_REJECTED',
      command.principal.principalId,
      { comment: command.comment ?? null, status: result.status },
    );
    await this.securityEvent(
      manager,
      result,
      approve
        ? SecurityEventType.PRIVILEGED_ACTION_APPROVED
        : SecurityEventType.PRIVILEGED_ACTION_REJECTED,
      command.principal.principalId,
      { status: result.status },
    );
    return {
      approved: approve,
      approval: this.toView(result),
      reason: approve ? 'APPROVED' : 'REJECTED',
    };
  }

  private isAgentFundingAction(actionType: string): boolean {
    return Object.values(AGENT_FUNDING_ACTIONS).some((action) => action.action === actionType);
  }

  private async findApproval(approvalId: string): Promise<PrivilegedActionApproval | null> {
    if (!UUID_PATTERN.test(approvalId)) return null;
    return this.approvalRepository.findOne({ where: { id: approvalId } });
  }

  /** Transaction-aware variant of {@link findApproval}. */
  private async findApprovalIn(
    manager: EntityManager,
    approvalId: string,
    lockForUpdate = false,
  ): Promise<PrivilegedActionApproval | null> {
    if (!UUID_PATTERN.test(approvalId)) return null;
    const query = manager
      .getRepository(PrivilegedActionApproval)
      .createQueryBuilder('approval')
      .where('approval.id = :approvalId', { approvalId });
    if (lockForUpdate) query.setLock('pessimistic_write');
    return query.getOne();
  }

  private requiresExpiry(approval: PrivilegedActionApproval, now: Date): boolean {
    return (
      approval.expiresAt.getTime() <= now.getTime() &&
      [
        PrivilegedActionApprovalStatus.REQUESTED,
        PrivilegedActionApprovalStatus.APPROVED,
        PrivilegedActionApprovalStatus.EMERGENCY_ACTIVE,
      ].includes(approval.status)
    );
  }

  private async applyExpiry(
    manager: EntityManager,
    approval: PrivilegedActionApproval,
    now: Date,
  ): Promise<void> {
    approval.status = PrivilegedActionApprovalStatus.EXPIRED;
    const saved = await manager.getRepository(PrivilegedActionApproval).save(approval);
    await this.audit(manager, saved, 'PRIVILEGED_ACTION_EXPIRED', 'approval-lifecycle', {
      actionType: saved.actionType,
      resourceType: saved.resourceType,
      resourceId: saved.resourceId,
      isEmergency: saved.isEmergency,
      expiredAt: now,
    });
    await this.securityEvent(
      manager,
      saved,
      SecurityEventType.PRIVILEGED_ACTION_EXPIRED,
      'approval-lifecycle',
      {
        actionType: saved.actionType,
        resourceType: saved.resourceType,
        isEmergency: saved.isEmergency,
      },
    );
  }

  /** Transaction-aware variant of {@link expireIfNeeded}. */
  private async expireIfNeededIn(
    manager: EntityManager,
    approval: PrivilegedActionApproval,
    now: Date,
  ): Promise<boolean> {
    if (!this.requiresExpiry(approval, now)) {
      return false;
    }
    await this.applyExpiry(manager, approval, now);
    return true;
  }

  private statusReason(status: PrivilegedActionApprovalStatus): PrivilegedActionDecision['reason'] {
    switch (status) {
      case PrivilegedActionApprovalStatus.APPROVED:
        return 'APPROVED';
      case PrivilegedActionApprovalStatus.REJECTED:
        return 'REJECTED';
      case PrivilegedActionApprovalStatus.CANCELLED:
      case PrivilegedActionApprovalStatus.EMERGENCY_REVOKED:
        return 'CANCELLED';
      case PrivilegedActionApprovalStatus.CONSUMED:
        return 'CONSUMED';
      case PrivilegedActionApprovalStatus.EXPIRED:
        return 'EXPIRED';
      default:
        return 'REQUESTED';
    }
  }

  /**
   * Redacts the policy for a response, keeping the identifiers the recording principal declared as
   * identity keys.
   *
   * The stored `requestDetails` were already sanitized and redacted when the approval was written, so
   * re-redacting them wholesale is not defence in depth but loss: it rewrites a product `code` into
   * `[REDACTED]`, and the checker's replay of that record can then never reproduce the approved
   * fingerprint (PR27-BROWSER-02). Only the explicitly recorded keys are preserved, and only at the
   * top level of `requestDetails`.
   */
  private presentPolicy(policy: Record<string, unknown>): Record<string, unknown> {
    const redacted = redactRecord(policy);
    const declared = policy.requestDetailsIdentityKeys;
    const details = policy.requestDetails;
    if (
      !Array.isArray(declared) ||
      declared.length === 0 ||
      !details ||
      typeof details !== 'object'
    ) {
      return redacted;
    }
    const keys = declared.filter((key): key is string => typeof key === 'string');
    if (keys.length === 0) return redacted;
    return {
      ...redacted,
      requestDetails: redactRecord(details as Record<string, unknown>, { preserveKeys: keys }),
    };
  }

  toView(approval: PrivilegedActionApproval): PrivilegedActionApprovalView {
    return {
      id: approval.id,
      actionType: approval.actionType,
      resourceType: approval.resourceType,
      resourceId: approval.resourceId,
      customerId: approval.customerId,
      actionFingerprint: approval.actionFingerprint,
      requesterPrincipalId: approval.requesterPrincipalId,
      approvedBy: approval.approvedBy,
      reason: approval.reason,
      approvalScope: approval.approvalScope,
      requiredAssurance: approval.requiredAssurance,
      policy: this.presentPolicy(approval.policy ?? {}),
      status: approval.status,
      isEmergency: approval.isEmergency,
      requestedAt: approval.requestedAt,
      expiresAt: approval.expiresAt,
      approvedAt: approval.approvedAt,
      rejectedAt: approval.rejectedAt,
      cancelledAt: approval.cancelledAt,
      consumedAt: approval.consumedAt,
      version: approval.version,
    };
  }

  private async audit(
    manager: EntityManager,
    approval: PrivilegedActionApproval,
    action: string,
    actor: string,
    values: Record<string, unknown>,
  ): Promise<void> {
    await this.auditService.record(manager, {
      entityType: 'PRIVILEGED_ACTION_APPROVAL',
      entityId: approval.id,
      action,
      actor,
      newValues: values,
    });
  }

  private async securityEvent(
    manager: EntityManager,
    approval: PrivilegedActionApproval,
    eventType: SecurityEventType,
    actor: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    if (!approval.customerId) {
      return;
    }
    const event = await manager.getRepository(SecurityEventHistory).save(
      manager.getRepository(SecurityEventHistory).create({
        id: randomUUID(),
        customerId: approval.customerId ?? SYSTEM_CUSTOMER_ID,
        credentialId: null,
        eventType,
        actor,
        metadata: redactRecord({ approvalId: approval.id, ...metadata }),
        occurredAt: new Date(),
        deletedAt: null,
      }),
    );
    await this.audit(manager, approval, 'SECURITY_EVENT_RECORDED', actor, {
      securityEventId: event.id,
      eventType,
    });
  }

  private normalizeText(value: string, field: string, max: number): string {
    const normalized = value.trim();
    if (!normalized || normalized.length > max) {
      throw new BadRequestException(`${field} must contain 1 to ${max} characters`);
    }
    return normalized;
  }

  private normalizeFingerprint(value: string): string {
    const normalized = value.trim().toLowerCase();
    if (!FINGERPRINT_PATTERN.test(normalized)) {
      throw new BadRequestException('actionFingerprint must be a SHA-256 hex value');
    }
    return normalized;
  }

  private normalizeTtl(value: number | undefined): number {
    // A day by default: the approver is another person, who may not be at their desk right now.
    const ttl = value ?? 86_400;
    if (
      !Number.isSafeInteger(ttl) ||
      ttl < MIN_APPROVAL_TTL_SECONDS ||
      ttl > MAX_APPROVAL_TTL_SECONDS
    ) {
      throw new BadRequestException(
        `expiresInSeconds must be between ${MIN_APPROVAL_TTL_SECONDS} and ${MAX_APPROVAL_TTL_SECONDS}`,
      );
    }
    return ttl;
  }

  private normalizeEmergencyTtl(value: number | undefined): number {
    const ttl = value ?? 300;
    if (
      !Number.isSafeInteger(ttl) ||
      ttl < MIN_EMERGENCY_TTL_SECONDS ||
      ttl > MAX_EMERGENCY_TTL_SECONDS
    ) {
      throw new BadRequestException(
        `expiresInSeconds must be between ${MIN_EMERGENCY_TTL_SECONDS} and ${MAX_EMERGENCY_TTL_SECONDS}`,
      );
    }
    return ttl;
  }

  private fingerprint(value: Record<string, unknown>): string {
    return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
  }
}

const SYSTEM_CUSTOMER_ID = '00000000-0000-0000-0000-000000000000';
