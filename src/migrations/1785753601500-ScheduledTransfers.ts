import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Transfers a customer sets up once and MonieNaija makes on the agreed days. Additive only. */
export class ScheduledTransfers1785753601500 implements MigrationInterface {
  name = 'ScheduledTransfers1785753601500';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE scheduled_transfers (
      id uuid PRIMARY KEY,
      customer_id uuid NOT NULL REFERENCES customers(id),
      request_key varchar(255) NOT NULL,
      source_wallet_id uuid NOT NULL REFERENCES wallet_accounts(id),
      destination_wallet_id uuid NOT NULL REFERENCES wallet_accounts(id),
      recipient_name varchar(200) NOT NULL,
      recipient_number varchar(20) NOT NULL,
      amount_minor bigint NOT NULL CHECK (amount_minor > 0),
      currency varchar(3) NOT NULL DEFAULT 'NGN',
      note varchar(60),
      frequency varchar(10) NOT NULL CHECK (frequency IN ('ONCE','WEEKLY','MONTHLY')),
      starts_on date NOT NULL,
      next_run_on date,
      status varchar(10) NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('ACTIVE','CANCELLED','FINISHED','STOPPED')),
      misses smallint NOT NULL DEFAULT 0 CHECK (misses >= 0),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_scheduled_transfers_request UNIQUE (customer_id, request_key),
      CONSTRAINT chk_scheduled_transfers_wallets CHECK (source_wallet_id <> destination_wallet_id),
      CONSTRAINT chk_scheduled_transfers_next CHECK ((status = 'ACTIVE') = (next_run_on IS NOT NULL))
    )`);
    await queryRunner.query(
      `CREATE INDEX idx_scheduled_transfers_due ON scheduled_transfers (next_run_on) WHERE status = 'ACTIVE'`,
    );
    await queryRunner.query(`CREATE TABLE scheduled_transfer_runs (
      id uuid PRIMARY KEY,
      schedule_id uuid NOT NULL REFERENCES scheduled_transfers(id),
      due_on date NOT NULL,
      outcome varchar(10) NOT NULL CHECK (outcome IN ('SENT','FAILED')),
      transfer_id uuid REFERENCES transfers(id),
      reason varchar(200),
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT uq_scheduled_transfer_runs_day UNIQUE (schedule_id, due_on),
      CONSTRAINT chk_scheduled_transfer_runs_result
        CHECK ((outcome = 'SENT') = (transfer_id IS NOT NULL))
    )`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE scheduled_transfer_runs');
    await queryRunner.query('DROP TABLE scheduled_transfers');
  }
}
