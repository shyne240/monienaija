import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Agent money may be started by any role whose box is ticked, so the role recorded on a request is
 * no longer always AGENT_NETWORK_MANAGER. The checker rules on the table are unchanged, and existing
 * requests keep the role they were made under.
 */
export class AgentFundingMakerByFunction1785753601900 implements MigrationInterface {
  name = 'AgentFundingMakerByFunction1785753601900';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE agent_funding_requests DROP CONSTRAINT agent_funding_requests_maker_role_check`,
    );
    await q.query(
      `ALTER TABLE agent_funding_requests ADD CONSTRAINT agent_funding_requests_maker_role_check
       CHECK (btrim(maker_role) <> '')`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE agent_funding_requests DROP CONSTRAINT agent_funding_requests_maker_role_check`,
    );
    // Fails, rather than rewriting history, when another role has already started a request.
    await q.query(
      `ALTER TABLE agent_funding_requests ADD CONSTRAINT agent_funding_requests_maker_role_check
       CHECK (maker_role = 'AGENT_NETWORK_MANAGER')`,
    );
  }
}
