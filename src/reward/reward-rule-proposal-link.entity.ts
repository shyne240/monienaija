import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Arena 15 — outcome link between a governed reward-rule proposal and the rule it produced.
 *
 * WHY THIS TABLE EXISTS
 *   `privileged_action_approvals` records what was requested and who decided it, but a CREATE
 *   approval has `resource_id = NULL` until execution — and execution never writes the id back.
 *   A maker reopening their proposal (or a controller reopening an applied one) therefore had no
 *   way to learn *which* rule row, at *which* version, their approval produced. Guessing from
 *   `created_by`/timestamps would be an inference, not a record, and could point at a different
 *   rule written by the same operator.
 *
 *   This table is written ONLY inside the execution transaction of `execute-create` /
 *   `execute-modify` (see `RewardRuleProposalService.recordApplication`), so it exists exactly
 *   when the approval was consumed and the rule committed. If the write throws, the whole
 *   transaction rolls back and no link is left behind.
 *
 * WHAT IT IS NOT
 *   Not a grant, ledger entry, payout or accrual. It is a pointer from "proposal" to "saved
 *   definition", so applying a reward rule can be reopened later without implying any money moved.
 */
@Entity({ name: 'reward_rule_proposal_links' })
@Index('idx_reward_rule_proposal_links_rule', ['ruleId'])
export class RewardRuleProposalLink {
  /** The approval whose execution produced the rule. One approval can be applied at most once. */
  @PrimaryColumn({ name: 'approval_id', type: 'uuid' })
  approvalId!: string;

  @Column({ name: 'action_type', type: 'varchar', length: 120 })
  actionType!: string;

  @Column({ name: 'rule_id', type: 'uuid' })
  ruleId!: string;

  @Column({ name: 'rule_version', type: 'integer' })
  ruleVersion!: number;

  /** Principal that consumed the approval and wrote the rule (the executor, not the approver). */
  @Column({ name: 'applied_by', type: 'varchar', length: 255 })
  appliedBy!: string;

  @CreateDateColumn({ name: 'applied_at', type: 'timestamptz' })
  appliedAt!: Date;
}
