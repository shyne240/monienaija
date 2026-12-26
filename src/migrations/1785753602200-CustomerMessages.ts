import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Messages staff write to customers, shown on the app's Notifications page: the messages, saved
 * wordings to use again, and staff's own wording for the automatic money messages.
 */
export class CustomerMessages1785753602200 implements MigrationInterface {
  name = 'CustomerMessages1785753602200';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE customer_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      kind varchar(10) NOT NULL CHECK (kind IN ('MESSAGE','WORDING')),
      title varchar(60) NOT NULL,
      body varchar(500) NOT NULL,
      audience varchar(20) CHECK (audience IN ('ALL','KYC_LEVEL','CUSTOMER_CLASS','CUSTOMER')),
      audience_value varchar(80),
      event_key varchar(40),
      send_at timestamptz,
      ends_at timestamptz,
      status varchar(10) NOT NULL DEFAULT 'WAITING'
        CHECK (status IN ('WAITING','APPROVED','REFUSED','STOPPED')),
      people integer,
      published_at timestamptz,
      created_by varchar(255) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      decided_by varchar(255),
      decided_at timestamptz,
      decision_note varchar(500),
      stopped_by varchar(255),
      stopped_at timestamptz,
      CHECK ((kind='MESSAGE') = (audience IS NOT NULL)),
      CHECK ((kind='WORDING') = (event_key IS NOT NULL)),
      CHECK (audience IS NULL OR (audience='ALL') = (audience_value IS NULL)),
      CHECK (decided_by IS NULL OR decided_by <> created_by OR audience='CUSTOMER'),
      CHECK (kind='WORDING' OR status NOT IN ('APPROVED','STOPPED') OR published_at IS NOT NULL)
    )`);
    await q.query(
      `CREATE INDEX idx_customer_messages_shown ON customer_messages (published_at)
        WHERE kind='MESSAGE' AND status='APPROVED'`,
    );
    await q.query(`CREATE INDEX idx_customer_messages_created ON customer_messages (created_at)`);
    await q.query(`CREATE TABLE customer_message_templates (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name varchar(60) NOT NULL,
      title varchar(60) NOT NULL,
      body varchar(500) NOT NULL,
      updated_by varchar(255) NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz
    )`);
    await q.query(`CREATE UNIQUE INDEX uq_customer_message_templates_name
      ON customer_message_templates (lower(name)) WHERE deleted_at IS NULL`);
    await q.query(`CREATE TABLE customer_message_wordings (
      event_key varchar(40) PRIMARY KEY,
      title varchar(60) NOT NULL,
      body varchar(500) NOT NULL,
      updated_by varchar(255) NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE customer_message_wordings`);
    await q.query(`DROP TABLE customer_message_templates`);
    await q.query(`DROP TABLE customer_messages`);
  }
}
