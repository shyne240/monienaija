import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Issue #81 — the application's database role must not be able to delete audit evidence.
 *
 * WHY THIS EXISTS
 *   `audit_events` is protected by `reject_audit_event_mutation`, which refuses every UPDATE and
 *   every DELETE except when the ordinary session GUC `app.audit_retention_delete` equals 'on'.
 *   That GUC is self-issuable by any connection, so it is not an authority: it is a note the caller
 *   writes to itself. Whatever the application layer does, a database identity that holds DELETE on
 *   this table can remove regulated evidence in two statements. Only a privilege can close that.
 *
 *   The runtime role obtains DELETE here in one way: the blanket
 *   `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public` in
 *   `infra/postgres/init/01-runtime-privileges.sh`. That script runs once, on data-directory
 *   initialisation, before any migration exists.
 *
 *     - On a genuine first boot the script's grant matches no tables yet; the role picks up
 *       DELETE through the script's ALTER DEFAULT PRIVILEGES when a later migration creates
 *       `audit_events`. This migration is the durable fix for that path: it runs after the table
 *       exists and takes the privilege away again.
 *     - On a restored or re-provisioned data directory the script's own table-level REVOKE closes
 *       it directly. Both paths are covered, and neither relies on the other.
 *
 * WHAT IT DOES
 *   - Revokes DELETE and TRUNCATE on `audit_events` from the runtime role, if that role exists.
 *   - Does NOT touch SELECT or INSERT: the application must keep writing audit evidence and
 *     reading it through authorized endpoints. Removing either would break the product rather than
 *     secure it, and the acceptance test fails on that regression.
 *   - Does NOT touch any other table. "Must not alter any other grant" is an acceptance criterion,
 *     and the tests assert the finance tables keep DELETE.
 *
 * WHY NOT THE OBVIOUS MORE-THOROUGH-LOOKING STATEMENTS
 *   - `ALTER DEFAULT PRIVILEGES ... GRANT SELECT, INSERT, UPDATE ON TABLES` would not remove the
 *     DELETE default; ALTER DEFAULT PRIVILEGES GRANT is additive, so that form looks like a fix and
 *     changes nothing. It is omitted rather than included as decoration.
 *   - `ALTER DEFAULT PRIVILEGES ... REVOKE DELETE, TRUNCATE ON TABLES` *would* remove it, but
 *     default privileges are schema-wide: it would strip DELETE from every future table in `public`,
 *     including the finance and ledger tables that are meant to have it. That violates the scope of
 *     this change, so the revocation is table-level and this table only.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *   - It does not delete the GUC check in the trigger. The privilege check runs before the trigger
 *     is reached, so the exemption stops being reachable from this role either way; and when an
 *     approved retention authority eventually exists it will run under a separate identity.
 *     Removing the exemption now would make that future work indistinguishable from a bug.
 *   - It does not re-enable retention execution over HTTP. That stays disabled (#76).
 *   - It does not create a maintenance role or grant anything to one. There is no approved disposal
 *     authority yet; archive retrieval, legal holds and disposal authority are tracked separately.
 *
 * ROLLBACK
 *   `down` restores exactly what the init script's blanket grant produced for this table — DELETE on
 *   `audit_events` to the runtime role — and nothing more. A rollback that left more privilege in
 *   place than the pre-migration state would make this migration unsafe to revert.
 */
export class RevokeRuntimeAuditEventDelete1785753601200 implements MigrationInterface {
  name = 'RevokeRuntimeAuditEventDelete1785753601200';

  private static readonly RUNTIME_ROLE = 'monienaija_runtime';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        -- The runtime role is created by an earlier migration, but a database restored from a
        -- partial dump may not have it. Absence is not an error: there is nothing to revoke.
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RevokeRuntimeAuditEventDelete1785753601200.RUNTIME_ROLE}') THEN
          RETURN;
        END IF;

        REVOKE DELETE, TRUNCATE ON TABLE public.audit_events
          FROM ${RevokeRuntimeAuditEventDelete1785753601200.RUNTIME_ROLE};
      END
      $$;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${RevokeRuntimeAuditEventDelete1785753601200.RUNTIME_ROLE}') THEN
          RETURN;
        END IF;

        GRANT DELETE ON TABLE public.audit_events
          TO ${RevokeRuntimeAuditEventDelete1785753601200.RUNTIME_ROLE};
      END
      $$;
    `);
  }
}
