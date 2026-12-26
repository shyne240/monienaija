import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cash-in, cash-out and agent float movements get the same plain numbers customers already see on
 * transfers (000149). The number comes from the shared counter when the ledger entry is written; the
 * entry's own long reference, which retries depend on, is left exactly as it was.
 */
export class AgentPaymentNumbers1785753602500 implements MigrationInterface {
  name = 'AgentPaymentNumbers1785753602500';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE agent_payment_numbers (
        journal_id uuid PRIMARY KEY REFERENCES ledger_journals(id) ON DELETE RESTRICT,
        number varchar(20) NOT NULL UNIQUE CHECK (number ~ '^[0-9]{6,20}$'),
        created_at timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`
      CREATE FUNCTION give_agent_payment_number() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE next_number text;
      BEGIN
        next_number := nextval('payment_reference_sequence')::text;
        INSERT INTO agent_payment_numbers (journal_id, number)
        VALUES (NEW.id, lpad(next_number, greatest(6, length(next_number)), '0'));
        RETURN NULL;
      END $$`);
    const wanted = (row: string) =>
      `${row}.reversal_of_journal_id IS NULL AND COALESCE(${row}.reference,'') !~ '^[0-9]{6,}$'
       AND (${row}.metadata->>'canonicalService' IN ('CASH_IN','CASH_OUT')
            OR (${row}.metadata->>'direction' IN ('FUND','DEFUND') AND ${row}.metadata->>'agentId' IS NOT NULL))`;
    await q.query(`
      INSERT INTO agent_payment_numbers (journal_id, number)
      SELECT id, lpad(n, greatest(6, length(n)), '0') FROM (
        SELECT id, nextval('payment_reference_sequence')::text AS n
          FROM (SELECT j.id FROM ledger_journals j WHERE ${wanted('j')} ORDER BY j.created_at, j.id) old
      ) numbered`);
    await q.query(`
      CREATE TRIGGER trg_give_agent_payment_number AFTER INSERT ON ledger_journals
      FOR EACH ROW WHEN (${wanted('NEW')}) EXECUTE FUNCTION give_agent_payment_number()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS trg_give_agent_payment_number ON ledger_journals`);
    await q.query(`DROP FUNCTION IF EXISTS give_agent_payment_number()`);
    await q.query(`DROP TABLE IF EXISTS agent_payment_numbers`);
  }
}
