import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A code sent by email or text when staff sign in, and staff logins whose email can be changed.
 *
 * Roles, history and names are tied to the email a login was first made with. `identity_email`
 * keeps that for good, so the person can move to a new address without losing anything and nobody
 * else can ever be given the old one.
 */
export class StaffSignInCodes1785753602300 implements MigrationInterface {
  name = 'StaffSignInCodes1785753602300';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE local_admin_credentials
      ADD COLUMN identity_email varchar(255),
      ADD COLUMN phone varchar(16) CHECK (phone ~ '^\\+234[789][0-9]{9}$')`);
    await q.query(`UPDATE local_admin_credentials SET identity_email=email`);
    await q.query(`CREATE FUNCTION keep_staff_login_identity() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          NEW.identity_email := COALESCE(NEW.identity_email, NEW.email);
        ELSIF NEW.identity_email IS DISTINCT FROM OLD.identity_email THEN
          RAISE EXCEPTION 'the identity of a staff login never changes';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`);
    await q.query(`CREATE TRIGGER trg_keep_staff_login_identity
      BEFORE INSERT OR UPDATE ON local_admin_credentials
      FOR EACH ROW EXECUTE FUNCTION keep_staff_login_identity()`);
    await q.query(`ALTER TABLE local_admin_credentials ALTER COLUMN identity_email SET NOT NULL`);
    await q.query(`CREATE UNIQUE INDEX uq_local_admin_credentials_identity
      ON local_admin_credentials (identity_email)`);
    await q.query(`CREATE TABLE staff_sign_in_codes (
      id uuid PRIMARY KEY,
      credential_id uuid NOT NULL REFERENCES local_admin_credentials(id) ON DELETE CASCADE,
      code_hash varchar(128) NOT NULL,
      sent_by varchar(5) NOT NULL CHECK (sent_by IN ('EMAIL','SMS','BOTH')),
      tries integer NOT NULL DEFAULT 0,
      expires_at timestamptz NOT NULL,
      used_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await q.query(`CREATE INDEX idx_staff_sign_in_codes_login
      ON staff_sign_in_codes (credential_id, created_at)`);
    await q.query(`ALTER TABLE security_settings
      ADD COLUMN staff_code_by varchar(5) NOT NULL DEFAULT 'EMAIL'
        CHECK (staff_code_by IN ('EMAIL','SMS','BOTH'))`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE security_settings DROP COLUMN staff_code_by`);
    await q.query(`DROP TABLE staff_sign_in_codes`);
    await q.query(`DROP TRIGGER trg_keep_staff_login_identity ON local_admin_credentials`);
    await q.query(`DROP FUNCTION keep_staff_login_identity()`);
    await q.query(`ALTER TABLE local_admin_credentials
      DROP COLUMN phone, DROP COLUMN identity_email`);
  }
}
