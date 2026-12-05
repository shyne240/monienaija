import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Arena 15 — record the rule a governed reward proposal produced.
 *
 * Additive only: no approval column, constraint or lifecycle is altered. The table is written
 * inside the execution transaction, so a row exists only when the rule committed.
 */
export class RewardRuleProposalLinks1785753601100 implements MigrationInterface {
  name = 'RewardRuleProposalLinks1785753601100';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS reward_rule_proposal_links (
        approval_id uuid PRIMARY KEY,
        action_type varchar(120) NOT NULL,
        rule_id uuid NOT NULL,
        rule_version integer NOT NULL,
        applied_by varchar(255) NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT chk_reward_rule_proposal_links_action
          CHECK (action_type IN ('REWARD_RULE_CREATE', 'REWARD_RULE_MODIFY')),
        CONSTRAINT chk_reward_rule_proposal_links_version CHECK (rule_version > 0)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_reward_rule_proposal_links_rule
        ON reward_rule_proposal_links (rule_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS idx_reward_rule_proposal_links_rule`);
    await queryRunner.query(`DROP TABLE IF EXISTS reward_rule_proposal_links`);
  }
}
