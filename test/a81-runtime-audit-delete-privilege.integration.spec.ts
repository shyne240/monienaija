/**
 * Issue #81 — the application's database role must not be able to delete audit evidence.
 *
 * HOW THIS SUITE AVOIDS THE USUAL FALSE PASS
 *   The integration harness creates a migrated database with the ordinary migration superuser and
 *   never runs `infra/postgres/init/01-runtime-privileges.sh` (that script runs once, on data-directory
 *   initialisation, before any migration exists). So in a harness database `monienaija_runtime` holds
 *   no privileges at all, and a naive "the runtime role cannot DELETE" test would pass without
 *   exercising anything — it would be asserting that a role with no grants cannot delete.
 *
 *   This suite therefore reproduces the real deployment for the role's privileges: it executes the
 *   actual SQL from the real init script, read out of the repository rather than re-typed here, so
 *   the grants under test cannot drift from the grants production installs. A harness database
 *   already contains `audit_events`, created before any deployment default existed, so the blanket
 *   grant that the script's ALTER DEFAULT PRIVILEGES produced on a real first boot is applied
 *   explicitly. Everything after that is the product's own migration, run by the real chain.
 *
 *   The positive control proves the reproduction is real: a role holding DELETE — the pre-#81 state
 *   — can complete the two-statement sequence. Only then do the refusals mean anything.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';

import { RevokeRuntimeAuditEventDelete1785753601200 } from '../src/migrations/1785753601200-RevokeRuntimeAuditEventDelete';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

const RUNTIME_ROLE = 'monienaija_runtime';
const INIT_SCRIPT = join(process.cwd(), 'infra/postgres/init/01-runtime-privileges.sh');

const OTHER_EVIDENCE_TABLES = [
  'ledger_journals',
  'ledger_lines',
  'inbound_funding_receipts',
  'external_callback_receipts',
  'settlement_report_imports',
] as const;

/**
 * The privilege-bearing SQL from the real init script.
 *
 * Only the first heredoc is reproduced — it provisions the role and applies the grants. The second
 * targets the optional `protected_authority` schema and is a no-op when that schema is absent, which
 * it is here. psql's `\$` escaping is undone so the DO block is valid SQL for a plain driver.
 */
function initScriptGrantSql(runtimeUser: string): string {
  const source = readFileSync(INIT_SCRIPT, 'utf8');
  const start = source.indexOf('<<-SQL');
  const end = source.indexOf('\nSQL', start);
  if (start < 0 || end < 0)
    throw new Error('could not locate the grant heredoc in the init script');
  return source
    .slice(start + '<<-SQL'.length, end)
    .replace(/\\\$/g, '$')
    .replace(/\$\{RUNTIME_USER\}/g, runtimeUser)
    .replace(/\$\{DB\}/g, '__A81_DATABASE__')
    .trim();
}

let dataSource: DataSource;
let loginRole: string;
let databaseName: string;

/**
 * The throwaway roles this suite logs in as need a password.
 *
 * Locally the cluster usually trusts loopback, but CI's PostgreSQL is configured with SCRAM and
 * refuses a passwordless login with `SASL: client password must be a string`. Both roles are
 * randomly named, created here, and dropped in `afterAll`, so the value is per-run and never
 * leaves the disposable cluster.
 */
const TEST_ROLE_PASSWORD = `A81-${randomUUID()}`;

function loginDataSource(role: string): DataSource {
  const options = dataSource.options as { host?: string; port?: number; database?: string };
  return new DataSource({
    type: 'postgres',
    host: options.host,
    port: options.port,
    username: role,
    password: TEST_ROLE_PASSWORD,
    database: options.database,
    synchronize: false,
    migrationsRun: false,
    logging: false,
    entities: [],
    extra: { max: 1 },
  } as never);
}

/** A brand-new connection per case, so no session-scoped GUC can leak between assertions. */
async function withFreshSession<T>(work: (ds: DataSource) => Promise<T>): Promise<T> {
  const session = loginDataSource(loginRole);
  await session.initialize();
  try {
    return await work(session);
  } finally {
    if (session.isInitialized) await session.destroy();
  }
}

/** Apply the deployment's own runtime grants, as a first initialisation would have. */
async function applyDeploymentGrants(): Promise<void> {
  const sql = initScriptGrantSql(RUNTIME_ROLE).replace(/__A81_DATABASE__/g, `"${databaseName}"`);
  await dataSource.query(sql);
  await dataSource.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${RUNTIME_ROLE}`,
  );
  // The migration already ran as part of the chain, before the grant above existed. Re-running it
  // here reproduces the ordering a real deployment goes through: provisioning first, migrations
  // second. Running the real migration class — not a copy of its SQL — is what keeps this honest.
  await new RevokeRuntimeAuditEventDelete1785753601200().up(dataSource.createQueryRunner());
}

async function seedAuditEvent(): Promise<string> {
  const id = randomUUID();
  await dataSource.query(
    `INSERT INTO audit_events (id, entity_type, entity_id, action, actor, new_values, occurred_at, created_at)
     VALUES ($1, 'AUDIT_EVENT', $1, 'A81_SEEDED_EVIDENCE', 'a81-suite', '{}'::jsonb, now() - interval '10 years', now() - interval '10 years')`,
    [id],
  );
  return id;
}

async function rowExists(id: string): Promise<boolean> {
  const rows: Array<{ present: boolean }> = await dataSource.query(
    `SELECT EXISTS (SELECT 1 FROM audit_events WHERE id = $1) AS present`,
    [id],
  );
  return rows[0]?.present === true;
}

/** Attempt the sequence the ticket describes; report whether the database permitted it. */
async function tryDeleteWithLocalGuc(session: DataSource, id: string): Promise<boolean> {
  try {
    await session.query('BEGIN');
    await session.query(`SET LOCAL app.audit_retention_delete = 'on'`);
    await session.query(`DELETE FROM audit_events WHERE id = $1`, [id]);
    await session.query('COMMIT');
    return true;
  } catch {
    await session.query('ROLLBACK').catch(() => undefined);
    return false;
  }
}

describe('A81 — the runtime database role cannot delete audit evidence', () => {
  beforeAll(async () => {
    dataSource = await createIntegrationDataSource(
      `a81auditpriv_${process.env.PG_TEST_RUN_ID ?? 'local'}`,
    );
    databaseName = (dataSource.options as { database?: string }).database as string;

    loginRole = `a81_rt_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await dataSource.query(
      `CREATE ROLE "${loginRole}" LOGIN PASSWORD '${TEST_ROLE_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
    );
    await dataSource.query(`GRANT ${RUNTIME_ROLE} TO "${loginRole}"`);
    await applyDeploymentGrants();
  }, 300_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.query(`REVOKE ${RUNTIME_ROLE} FROM "${loginRole}"`).catch(() => undefined);
      await dataSource.query(`DROP ROLE IF EXISTS "${loginRole}"`).catch(() => undefined);
    }
    if (dataSource) await destroyIntegrationDataSource(dataSource).catch(() => undefined);
  }, 120_000);

  it('authenticates as an ordinary login that is a member of the runtime role, and is not a superuser', async () => {
    await withFreshSession(async (session) => {
      const rows: Array<{ current_user: string; rolsuper: boolean; is_member: boolean }> =
        await session.query(
          `SELECT current_user::text AS current_user,
                  (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS rolsuper,
                  pg_has_role(current_user, $1, 'member') AS is_member`,
          [RUNTIME_ROLE],
        );
      expect(rows[0]?.current_user).toBe(loginRole);
      expect(rows[0]?.rolsuper).toBe(false);
      expect(rows[0]?.is_member).toBe(true);
    });
  });

  it('holds no DELETE or TRUNCATE on audit_events once the deployment has been applied', async () => {
    await withFreshSession(async (session) => {
      // has_table_privilege resolves the *effective* privilege for this session: direct grants,
      // grants inherited through membership, grants to PUBLIC, and ownership. Checking
      // information_schema.role_table_grants alone would miss an inherited grant — which is how this
      // gap would come back.
      const rows: Array<{ priv: string; granted: boolean }> = await session.query(
        `SELECT priv, has_table_privilege(current_user, 'public.audit_events', priv) AS granted
           FROM unnest(ARRAY['DELETE','TRUNCATE']) AS priv`,
      );
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        expect({ priv: row.priv, granted: row.granted }).toEqual({
          priv: row.priv,
          granted: false,
        });
      }
    });
  });

  it('POSITIVE CONTROL — the same harness permits the delete when the role holds DELETE', async () => {
    // Reproduces the pre-#81 state on purpose. If this does not succeed, the refusals below prove
    // nothing: they would only be showing that a role with no grant cannot delete.
    const id = await seedAuditEvent();
    const controlRole = `a81_ctrl_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await dataSource.query(
      `CREATE ROLE "${controlRole}" LOGIN PASSWORD '${TEST_ROLE_PASSWORD}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
    );
    await dataSource.query(`GRANT SELECT, DELETE ON public.audit_events TO "${controlRole}"`);
    try {
      const control = loginDataSource(controlRole);
      await control.initialize();
      try {
        const rows: Array<{ granted: boolean }> = await control.query(
          `SELECT has_table_privilege(current_user, 'public.audit_events', 'DELETE') AS granted`,
        );
        expect(rows[0]?.granted).toBe(true);
        expect(await tryDeleteWithLocalGuc(control, id)).toBe(true);
      } finally {
        if (control.isInitialized) await control.destroy();
      }
      // The row really went: the sequence is executable, so a refusal elsewhere is a privilege
      // refusal rather than a silently-empty statement.
      expect(await rowExists(id)).toBe(false);
    } finally {
      await dataSource.query(`REVOKE ALL ON public.audit_events FROM "${controlRole}"`);
      await dataSource.query(`DROP ROLE IF EXISTS "${controlRole}"`);
    }
  });

  it('cannot delete audit evidence with SET LOCAL app.audit_retention_delete = on, and the row survives', async () => {
    const id = await seedAuditEvent();
    const permitted = await withFreshSession((session) => tryDeleteWithLocalGuc(session, id));
    expect(permitted).toBe(false);
    expect(await rowExists(id)).toBe(true);
  });

  it('leaves the row present after COMMIT, so the failure is not merely a deferred abort', async () => {
    const id = await seedAuditEvent();
    await withFreshSession(async (session) => {
      await session.query('BEGIN');
      await expect(
        session.query(`SET LOCAL app.audit_retention_delete = 'on'`),
      ).resolves.toBeDefined();
      await expect(session.query(`DELETE FROM audit_events WHERE id = $1`, [id])).rejects.toThrow();
      await expect(session.query('ROLLBACK')).resolves.toBeDefined();
    });
    expect(await rowExists(id)).toBe(true);
  });

  it('cannot use a session-scoped GUC as a loophole', async () => {
    const id = await seedAuditEvent();
    await withFreshSession(async (session) => {
      // Session-scoped, not LOCAL: it persists past the statement, which is the form the ticket
      // reports. It must not become the loophole that LOCAL is not.
      await session.query(`SET app.audit_retention_delete = 'on'`);
      const after: Array<{ value: string | null }> = await session.query(
        `SELECT current_setting('app.audit_retention_delete', true) AS value`,
      );
      expect(after[0]?.value).toBe('on');
      await expect(session.query(`DELETE FROM audit_events WHERE id = $1`, [id])).rejects.toThrow();
    });
    expect(await rowExists(id)).toBe(true);
  });

  it('still writes audit evidence and reads it back', async () => {
    // Revoking DELETE must not have been achieved by making the table unwritable.
    const id = randomUUID();
    await withFreshSession(async (session) => {
      await session.query(
        `INSERT INTO audit_events (id, entity_type, entity_id, action, actor, new_values, occurred_at, created_at)
         VALUES ($1, 'AUDIT_EVENT', $1, 'A81_RUNTIME_APPEND', 'a81-runtime-write', '{}'::jsonb, now(), now())`,
        [id],
      );
      const rows: Array<{ action: string }> = await session.query(
        `SELECT action FROM audit_events WHERE id = $1`,
        [id],
      );
      expect(rows[0]?.action).toBe('A81_RUNTIME_APPEND');
    });
    expect(await rowExists(id)).toBe(true);
  });

  it('restores exactly the pre-migration grant on rollback, and nothing more', async () => {
    // down() must return the table to the state the blanket deployment grant produced: DELETE for the
    // runtime role, and no other privilege churn. A rollback that left extra privilege behind would
    // make the migration unsafe to revert.
    const migration = new RevokeRuntimeAuditEventDelete1785753601200();
    const runner = dataSource.createQueryRunner();
    try {
      type Privs = { d: boolean; s: boolean; i: boolean };
      const before: Privs[] = await dataSource.query(
        `SELECT has_table_privilege($1, 'public.audit_events', 'DELETE') AS d,
                has_table_privilege($1, 'public.audit_events', 'SELECT') AS s,
                has_table_privilege($1, 'public.audit_events', 'INSERT') AS i`,
        [RUNTIME_ROLE],
      );
      expect(before[0]).toEqual({ d: false, s: true, i: true });

      await migration.down(runner);
      const restored: Privs[] = await dataSource.query(
        `SELECT has_table_privilege($1, 'public.audit_events', 'DELETE') AS d,
                has_table_privilege($1, 'public.audit_events', 'SELECT') AS s,
                has_table_privilege($1, 'public.audit_events', 'INSERT') AS i`,
        [RUNTIME_ROLE],
      );
      expect(restored[0]).toEqual({ d: true, s: true, i: true });

      // Roll forward again so the suite ends in the state the rest of the assertions describe, and
      // to prove up() is repeatable on a table that already has the privilege removed.
      await migration.up(runner);
      const reapplied: Array<{ d: boolean }> = await dataSource.query(
        `SELECT has_table_privilege($1, 'public.audit_events', 'DELETE') AS d`,
        [RUNTIME_ROLE],
      );
      expect(reapplied[0]?.d).toBe(false);
    } finally {
      await runner.release();
    }
  });

  it('leaves every other evidence table grant untouched', async () => {
    const rows: Array<{ table_name: string; priv: string; granted: boolean }> =
      await withFreshSession((session) =>
        session.query(
          `SELECT t AS table_name, p AS priv,
                  has_table_privilege(current_user, ('public.' || t)::regclass, p) AS granted
             FROM unnest($1::text[]) AS t
             CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS p
            ORDER BY 1,2`,
          [OTHER_EVIDENCE_TABLES as unknown as string[]],
        ),
      );
    expect(rows).toHaveLength(OTHER_EVIDENCE_TABLES.length * 4);
    // The blanket deployment grant still reaches these tables: the audit gap must not have been
    // closed by revoking DELETE from the finance tables as a side effect.
    for (const table of OTHER_EVIDENCE_TABLES) {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        const granted = rows.find((r) => r.table_name === table && r.priv === priv)?.granted;
        expect({ table, priv, granted }).toEqual({ table, priv, granted: true });
      }
    }
  });
});
