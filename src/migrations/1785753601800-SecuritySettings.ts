import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Sign-out times and the first-day sending cap, changed from Admin Web with a second approval. */
export class SecuritySettings1785753601800 implements MigrationInterface {
  name = 'SecuritySettings1785753601800';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE security_settings (
      id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      app_idle_minutes integer NOT NULL DEFAULT 5 CHECK (app_idle_minutes BETWEEN 1 AND 60),
      app_session_hours integer NOT NULL DEFAULT 24 CHECK (app_session_hours BETWEEN 1 AND 24),
      staff_idle_minutes integer NOT NULL DEFAULT 15 CHECK (staff_idle_minutes BETWEEN 5 AND 60),
      first_day_cap_enabled boolean NOT NULL DEFAULT false,
      first_day_cap_minor bigint NOT NULL DEFAULT 2000000
        CHECK (first_day_cap_minor BETWEEN 1 AND 2000000),
      version integer NOT NULL DEFAULT 1,
      updated_by varchar(255) NOT NULL DEFAULT 'SYSTEM',
      updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await q.query(`INSERT INTO security_settings (id) VALUES (1)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE security_settings`);
  }
}
