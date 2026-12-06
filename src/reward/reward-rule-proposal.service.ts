import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager } from 'typeorm';
import { In, Repository } from 'typeorm';

import { AuthorizationService } from '../authorization/authorization.service';
import type { AuthorizationPrincipal } from '../authorization/authorization.types';
import { PrivilegedActionApproval } from '../authorization/privileged-action-approval.entity';
import { PrivilegedActionApprovalStatus } from '../authorization/privileged-action-approval.enums';
import { PrivilegedActionApprovalService } from '../authorization/privileged-action-approval.service';

import { RewardRuleProposalLink } from './reward-rule-proposal-link.entity';

/**
 * Arena 15 — reward proposal tracking (maker receipt + controller queue).
 *
 * The problem this closes, as observed in the operator audit: a Finance Preparer submitted a
 * reward rule, the drawer closed with no reference, and the reward registry still showed zero
 * rules. After approval the controller's inbox emptied ("0 matching") while the same proposal was
 * still awaiting application. Nobody could answer "which proposal, in what state, produced which
 * saved rule?" without a database query.
 *
 * WHAT THIS SURFACE IS
 *   A read model over the EXISTING approval ledger plus the outcome link written at execution
 *   time. It adds no new approval capability and never mutates an approval:
 *     - `own`    — rows where `requester_principal_id` is the caller. This is the only new read
 *                  grant, and it is scoped to the caller's own proposals; another preparer's rows
 *                  are invisible by predicate, not by UI filtering.
 *     - `queue`  — the SAME rows `PrivilegedActionApprovalService.listApprovals` already returns
 *                  to an authorized checker (approval-scope membership, per-action approving
 *                  roles, MFA assurance and SUPER_ADMIN exclusions all still apply), narrowed to
 *                  the two reward actions.
 *
 *   Whatever a maker can see here they authored; whatever a checker can see here they can already
 *   decide on the approvals screen. Nothing in this service can approve, reject, execute or
 *   consume — `execute-create` remains the single write path, and it is still bound to the
 *   approved fingerprint, the approving controller and the approval buffer.
 *
 * WHAT IT DELIBERATELY DOES NOT RETURN
 *   Requester / approver principal ids, the action fingerprint, approval policy internals and
 *   session ids. A proposal is identified by its approval id (the reference staff copy), not by
 *   who holds it. `execution` (the exact replay payload) is attached only for a row the caller is
 *   authorized to apply, so a preparer can never use this list to execute a change.
 */
export type RewardProposalLifecycle =
  | 'AWAITING_APPROVAL'
  | 'APPROVED_NOT_APPLIED'
  | 'APPLIED'
  | 'REJECTED'
  | 'EXPIRED';

export interface RewardProposalTerms {
  productCode: string | null;
  /** Catalogue display name for productCode; null when the stored code left the catalogue. */
  productName: string | null;
  currency: string | null;
  beneficiaryType: string | null;
  rewardType: string | null;
  calculationModel: string | null;
  calculationBasis: string | null;
  flatRewardMinor: string | null;
  percentageBps: number | null;
  minimumRewardMinor: string | null;
  maximumRewardMinor: string | null;
  customerKycLevel: string | null;
  campaignCode: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  priority: number | null;
  isActive: boolean | null;
}

export interface RewardProposalView {
  approvalId: string;
  actionType: string;
  /** Plain-language lifecycle the console renders; derived from status + expiry, never invented. */
  lifecycle: RewardProposalLifecycle;
  /** Raw ledger status, shown as secondary technical detail. */
  status: string;
  change: 'CREATE' | 'MODIFY';
  reason: string;
  requestedAt: string;
  expiresAt: string;
  approvedAt: string | null;
  consumedAt: string | null;
  terms: RewardProposalTerms;
  /** Exact saved rule after application; null until a controller applies the proposal. */
  savedRule: { id: string; version: number } | null;
  /** True only when THIS caller may apply the approved change, mirroring consume()'s checks. */
  canApply: boolean;
  /** Replay payload for the execution endpoint; present only when `canApply` is true. */
  execution: { path: string; payload: Record<string, unknown> } | null;
}

export interface RewardProposalList {
  scope: 'own' | 'queue';
  generatedAt: string;
  items: RewardProposalView[];
}

const REWARD_ACTIONS = ['REWARD_RULE_CREATE', 'REWARD_RULE_MODIFY'] as const;
const MAX_LIMIT = 50;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value : null;
const integer = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
const bool = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

@Injectable()
export class RewardRuleProposalService {
  constructor(
    @InjectRepository(PrivilegedActionApproval)
    private readonly approvals: Repository<PrivilegedActionApproval>,
    @InjectRepository(RewardRuleProposalLink)
    private readonly links: Repository<RewardRuleProposalLink>,
    private readonly approvalLifecycle: PrivilegedActionApprovalService,
    private readonly auth: AuthorizationService,
  ) {}

  /**
   * Maker view: only rows this principal requested. No scope/role filter can widen it, because the
   * predicate is the requester identity itself.
   */
  async listOwn(
    principal: AuthorizationPrincipal | undefined,
    options: { limit?: number } = {},
  ): Promise<RewardProposalList> {
    if (!principal) throw new ForbiddenException('Authentication required');
    // Same read function the reward registry already requires — no new grant is created.
    await this.auth.requireFunction(principal, 'reward_rule.view', 'reward_proposal_tracker', [
      'OPERATOR',
      'SERVICE',
      'PRIVILEGED',
    ]);

    const limit = Math.min(Math.max(options.limit ?? 25, 1), MAX_LIMIT);
    const rows = await this.approvals.find({
      where: {
        requesterPrincipalId: principal.principalId,
        actionType: In([...REWARD_ACTIONS]),
      },
      order: { requestedAt: 'DESC' },
      take: limit,
    });
    return {
      scope: 'own',
      generatedAt: new Date().toISOString(),
      items: await this.project(rows, principal),
    };
  }

  /**
   * Controller view: the reward rows the caller is already entitled to decide on. Delegates to the
   * approval service's scoped list per action, so no new visibility rule exists here.
   */
  async listQueue(
    principal: AuthorizationPrincipal | undefined,
    options: { limit?: number } = {},
  ): Promise<RewardProposalList> {
    if (!principal) throw new ForbiddenException('Authentication required');
    await this.auth.requireFunction(principal, 'reward_rule.view', 'reward_proposal_tracker', [
      'OPERATOR',
      'SERVICE',
      'PRIVILEGED',
    ]);

    const limit = Math.min(Math.max(options.limit ?? 25, 1), MAX_LIMIT);
    const pages = await Promise.all(
      REWARD_ACTIONS.map((actionType) =>
        this.approvalLifecycle.listApprovals({ principal, actionType, limit, offset: 0 }),
      ),
    );
    const merged = pages
      .flatMap((page) => page.items)
      .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());

    // listApprovals returns its own view type; the projection only needs the fields it carries.
    const rows = merged.map((view) => ({
      ...(view as unknown as PrivilegedActionApproval),
    })) as PrivilegedActionApproval[];
    return {
      scope: 'queue',
      generatedAt: new Date().toISOString(),
      items: await this.project(rows, principal),
    };
  }

  /** The saved-rule readback for one proposal the caller is allowed to see. */
  async getVisibleProposal(
    principal: AuthorizationPrincipal | undefined,
    approvalId: string,
  ): Promise<RewardProposalView> {
    if (!principal) throw new ForbiddenException('Authentication required');
    const [own] = (await this.listOwn(principal, { limit: MAX_LIMIT })).items.filter(
      (item) => item.approvalId === approvalId,
    );
    if (own) return own;
    const [queued] = (await this.listQueue(principal, { limit: MAX_LIMIT })).items.filter(
      (item) => item.approvalId === approvalId,
    );
    // Outside the caller's own proposals or authorized queue the id is indistinguishable from an
    // unknown one — this read is not an existence oracle.
    if (!queued) throw new NotFoundException('Proposal not found');
    return queued;
  }

  /**
   * Records the rule a consumed approval produced. Callers MUST pass the execution transaction's
   * EntityManager: the link then commits exactly when the rule does, and rolls back with it.
   */
  async recordApplication(
    manager: EntityManager,
    input: {
      approvalId: string;
      actionType: string;
      ruleId: string;
      ruleVersion: number;
      appliedBy: string;
    },
  ): Promise<void> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(RewardRuleProposalLink)
      .values({
        approvalId: input.approvalId,
        actionType: input.actionType,
        ruleId: input.ruleId,
        ruleVersion: input.ruleVersion,
        appliedBy: input.appliedBy,
      })
      .orIgnore()
      .execute();
  }

  private async project(
    rows: PrivilegedActionApproval[],
    principal: AuthorizationPrincipal,
  ): Promise<RewardProposalView[]> {
    if (rows.length === 0) return [];
    const links = await this.links.find({
      where: { approvalId: In(rows.map((row) => row.id)) },
    });
    const byApproval = new Map(links.map((link) => [link.approvalId, link]));
    const names = await this.productNames(
      rows.map((row) => text(this.requestDetails(row).productCode)),
    );
    const now = Date.now();
    return rows.map((row) => {
      const details = this.requestDetails(row);
      const link = byApproval.get(row.id);
      const lifecycle = this.lifecycleOf(row, now);
      const savedRule = link ? { id: link.ruleId, version: link.ruleVersion } : null;
      const canApply = lifecycle === 'APPROVED_NOT_APPLIED' && this.mayApply(row, principal);
      return {
        approvalId: row.id,
        actionType: row.actionType,
        lifecycle,
        status: row.status,
        change: row.actionType === 'REWARD_RULE_MODIFY' ? 'MODIFY' : 'CREATE',
        reason: row.reason ?? '',
        requestedAt: row.requestedAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        approvedAt: row.approvedAt?.toISOString() ?? null,
        consumedAt: row.consumedAt?.toISOString() ?? null,
        terms: this.terms(details, names),
        savedRule,
        canApply,
        execution: canApply
          ? {
              path: `/internal/reward-rules/changes/${encodeURIComponent(row.id)}/execute-${
                row.actionType === 'REWARD_RULE_MODIFY' ? 'modify' : 'create'
              }`,
              payload: { ...details },
            }
          : null,
      };
    });
  }

  private lifecycleOf(row: PrivilegedActionApproval, now: number): RewardProposalLifecycle {
    if (row.status === PrivilegedActionApprovalStatus.CONSUMED) return 'APPLIED';
    if (row.status === PrivilegedActionApprovalStatus.REJECTED) return 'REJECTED';
    if (row.status === PrivilegedActionApprovalStatus.CANCELLED) return 'REJECTED';
    const expired = row.expiresAt.getTime() <= now;
    if (row.status === PrivilegedActionApprovalStatus.REQUESTED)
      return expired ? 'EXPIRED' : 'AWAITING_APPROVAL';
    if (row.status === PrivilegedActionApprovalStatus.APPROVED)
      return expired ? 'EXPIRED' : 'APPROVED_NOT_APPLIED';
    // Anything else (emergency/legacy statuses) is reported honestly as not actionable rather than
    // being folded into a lifecycle the console would describe wrongly.
    return 'EXPIRED';
  }

  /** Mirrors PrivilegedActionApprovalService.consume(): approving checker, or privileged:execute. */
  private mayApply(row: PrivilegedActionApproval, principal: AuthorizationPrincipal): boolean {
    if (row.approvedBy && row.approvedBy === principal.principalId) return true;
    return principal.scopes.includes('privileged:execute');
  }

  private requestDetails(row: PrivilegedActionApproval): Record<string, unknown> {
    const details = (row.policy as { requestDetails?: unknown } | undefined)?.requestDetails;
    return details && typeof details === 'object' && !Array.isArray(details)
      ? (details as Record<string, unknown>)
      : {};
  }

  /** Same one-query lookup the registry uses, so a proposal and the rule it saved agree by name. */
  private async productNames(codes: Array<string | null>): Promise<Map<string, string>> {
    const unique = [
      ...new Set(codes.filter((code): code is string => typeof code === 'string' && !!code)),
    ];
    if (unique.length === 0) return new Map();
    const rows: Array<{ code: string; name: string }> = await this.approvals.manager.query(
      `SELECT code, name FROM products WHERE code = ANY($1)`,
      [unique],
    );
    return new Map(rows.map((row) => [row.code, row.name]));
  }

  private terms(
    details: Record<string, unknown>,
    names: Map<string, string> = new Map(),
  ): RewardProposalTerms {
    const productCode = text(details.productCode);
    return {
      productCode,
      productName: productCode ? (names.get(productCode) ?? null) : null,
      currency: text(details.currency),
      beneficiaryType: text(details.beneficiaryType),
      rewardType: text(details.rewardType),
      calculationModel: text(details.calculationModel),
      calculationBasis: text(details.calculationBasis),
      flatRewardMinor: text(details.flatRewardMinor),
      percentageBps: integer(details.percentageBps),
      minimumRewardMinor: text(details.minimumRewardMinor),
      maximumRewardMinor: text(details.maximumRewardMinor),
      customerKycLevel: text(details.customerKycLevel),
      campaignCode: text(details.campaignCode),
      effectiveFrom: text(details.effectiveFrom),
      effectiveTo: text(details.effectiveTo),
      priority: integer(details.priority),
      isActive: bool(details.isActive),
    };
  }
}
