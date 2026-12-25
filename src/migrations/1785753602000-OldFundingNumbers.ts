import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Money added before references became plain numbers was given a long CF code. Each of those records
 * gets a number from the same counter to show people. The original reference and the posted ledger
 * entries are left exactly as they were.
 */
export class OldFundingNumbers1785753602000 implements MigrationInterface {
  name = 'OldFundingNumbers1785753602000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE customer_funding_requests ADD COLUMN short_reference varchar(20)`);
    await q.query(`
      WITH numbered AS (
        SELECT id, nextval('payment_reference_sequence')::text AS n
          FROM (SELECT id FROM customer_funding_requests WHERE reference LIKE 'CF-%'
                 ORDER BY created_at, id) old
      )
      UPDATE customer_funding_requests f SET short_reference = lpad(n, greatest(6, length(n)), '0')
        FROM numbered WHERE numbered.id = f.id`);
    await q.query(
      `CREATE UNIQUE INDEX uq_customer_funding_requests_short_reference
         ON customer_funding_requests (short_reference) WHERE short_reference IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE customer_funding_requests DROP COLUMN short_reference`);
  }
}
