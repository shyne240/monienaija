import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fees by amount range, and an account that holds the fee of a bank transfer until the bank confirms
 * it. Existing fees and records are untouched.
 */
export class FeeAmountRanges1785753601700 implements MigrationInterface {
  name = 'FeeAmountRanges1785753601700';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE fee_rules ADD COLUMN amount_bands jsonb`);
    await q.query(`ALTER TABLE fee_rules DROP CONSTRAINT chk_fee_rules_params`);
    await q.query(
      `ALTER TABLE fee_rules ADD CONSTRAINT chk_fee_rules_params
       CHECK (flat_fee_minor IS NOT NULL OR percentage_bps IS NOT NULL OR amount_bands IS NOT NULL)`,
    );
    await q.query(
      `ALTER TABLE fee_rules ADD CONSTRAINT chk_fee_rules_amount_bands
       CHECK (amount_bands IS NULL OR (jsonb_typeof(amount_bands) = 'array'
         AND flat_fee_minor IS NULL AND percentage_bps IS NULL
         AND minimum_fee_minor IS NULL AND maximum_fee_minor IS NULL))`,
    );
    // A wallet without an institution pays the same fee as any other.
    await q.query(
      `ALTER TABLE banking_operation_fee_bindings ALTER COLUMN institution_id DROP NOT NULL`,
    );
    await q.query(
      `INSERT INTO ledger_accounts
         (id, code, name, account_type, normal_balance, currency, accounting_unit, allow_negative_balance, is_active)
       VALUES (gen_random_uuid(), 'PAYMENT-BANK_FEE_HOLD-NGN', 'Bank transfer fees held NGN',
               'LIABILITY', 'CREDIT', 'NGN', 'CUSTOMER_FUNDS', false, true)`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // These fail, on purpose, once the new features have been used: the records could not be read back.
    await q.query(`DELETE FROM ledger_accounts WHERE code = 'PAYMENT-BANK_FEE_HOLD-NGN'`);
    await q.query(
      `ALTER TABLE banking_operation_fee_bindings ALTER COLUMN institution_id SET NOT NULL`,
    );
    await q.query(`ALTER TABLE fee_rules DROP CONSTRAINT chk_fee_rules_amount_bands`);
    await q.query(`ALTER TABLE fee_rules DROP CONSTRAINT chk_fee_rules_params`);
    await q.query(
      `ALTER TABLE fee_rules ADD CONSTRAINT chk_fee_rules_params
       CHECK (flat_fee_minor IS NOT NULL OR percentage_bps IS NOT NULL)`,
    );
    await q.query(`ALTER TABLE fee_rules DROP COLUMN amount_bands`);
  }
}
