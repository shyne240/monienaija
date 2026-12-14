/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DataSource } from 'typeorm';
import {
  createIntegrationDataSource,
  destroyIntegrationDataSource,
  integrationDatabaseName,
} from './support/pg-harness';
import {
  adminConnectionTo,
  createMigratorOwnedDatabase,
  migratorDataSource,
  provisionClusterRoles,
  provisionDatabaseAfterMigrations,
  provisionDatabaseBeforeMigrations,
  provisionedRoleSet,
} from './support/protected-authority-provisioning';

/** Disposable-only, synthetic owner-written history; NOT a working governance journey. */
describe('Arena 23 contained application forward transition rehearsal', () => {
  it('retains ledger, protected roles, synthetic history and HTTP denials across pinned app processes', async () => {
    const parent = resolve(process.env.A23_REVIEWED_PARENT_WORKTREE ?? '');
    const current = resolve('.');
    expect(parent).not.toBe(current);
    expect(
      execFileSync('git', ['-C', parent, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    ).toBe('7921721e7322959bf792b1a0b0881d469304751d');
    const phase = 'test/support/arena23-rehearsal-phase.ts';
    expect(readFileSync(join(parent, phase))).toEqual(readFileSync(join(current, phase)));
    const admin = await createIntegrationDataSource('a23rehadmin');
    const roles = provisionedRoleSet('a23rehearsal');
    const database = integrationDatabaseName('a23rehearsal');
    let target: DataSource | undefined;
    try {
      await provisionClusterRoles(admin, roles);
      await createMigratorOwnedDatabase(admin, database, roles.migratorRole);
      target = adminConnectionTo(admin, database);
      await target.initialize();
      await provisionDatabaseBeforeMigrations(target, roles, database);
      const migrator = migratorDataSource(admin, roles, database);
      await migrator.initialize();
      try {
        await migrator.runMigrations({ transaction: 'all' });
        expect(await migrator.showMigrations()).toBe(false);
      } finally {
        await migrator.destroy();
      }
      await provisionDatabaseAfterMigrations(target, roles, database);
      const ownership = () =>
        target!.query(
          `SELECT pg_get_userbyid(datdba) AS database_owner,
            (SELECT rolname FROM pg_roles WHERE oid=(SELECT nspowner FROM pg_namespace WHERE nspname='public')) AS schema_owner
            FROM pg_database WHERE datname=current_database()`,
        );
      const initialOwnership = await ownership();
      expect(initialOwnership).toEqual([
        { database_owner: roles.migratorRole, schema_owner: roles.migratorRole },
      ]);
      expect(new Set([roles.migratorRole, roles.runtimeRole, roles.authorityRole]).size).toBe(3);
      const ledgerBefore = await target.query(
        'SELECT timestamp::text, name FROM typeorm_migrations ORDER BY timestamp, name',
      );
      expect(ledgerBefore).toHaveLength(187);
      expect(ledgerBefore.at(-1)).toEqual({
        timestamp: '1785753601303',
        name: 'CreateCustomerIdentityGlobalScope1785753601303',
      });
      const approval = randomUUID(),
        checkerSession = randomUUID();
      await target.query(
        `INSERT INTO privileged_action_approvals
        (id,action_type,resource_type,resource_id,action_fingerprint,policy,approval_scope,requester_principal_id,requester_session_id,reason,status,requested_at,expires_at)
        VALUES ($1,'CUSTOMER_IDENTITY_GLOBAL_GRANT','WORKFORCE_PRINCIPAL','synthetic-subject',repeat('a',64),jsonb_build_object('requestDetails',jsonb_build_object('validFrom','2026-01-01T00:00:00Z','expiresAt','2026-01-01T01:00:00Z')),'fixture','maker',gen_random_uuid(),'synthetic reason','REQUESTED',clock_timestamp(),clock_timestamp()+interval '1 hour')`,
        [approval],
      );
      await target.query(
        `INSERT INTO protected_authority.checker_decisions (approval_id,action_type,action_fingerprint,payload_digest,decision,checker_principal_id,checker_session_id,assurance_level,decided_at,expires_at)
        SELECT id,action_type,action_fingerprint,protected_authority.approval_payload_digest(id),'APPROVED','checker',$2,'MFA',clock_timestamp(),expires_at FROM privileged_action_approvals WHERE id=$1`,
        [approval, checkerSession],
      );
      await target.query(
        `UPDATE privileged_action_approvals SET status='APPROVED',approved_by='checker',approver_session_id=$2,approved_at=clock_timestamp() WHERE id=$1`,
        [approval, checkerSession],
      );
      await target.query(
        `INSERT INTO protected_authority.approval_consumptions (approval_id,payload_digest,executor_principal_id,executor_session_id,consumed_at) SELECT id,protected_authority.approval_payload_digest(id),'checker',$2,clock_timestamp() FROM privileged_action_approvals WHERE id=$1`,
        [approval, checkerSession],
      );
      await target.query(
        `UPDATE privileged_action_approvals SET status='CONSUMED',consumed_at=clock_timestamp() WHERE id=$1`,
        [approval],
      );
      await target.query(
        `INSERT INTO protected_authority.customer_identity_global_assignments (principal_id,reason,maker_principal_id,checker_principal_id,approval_id,valid_from,expires_at) VALUES ('synthetic-subject','synthetic reason','maker','checker',$1,'2026-01-01T00:00:00Z','2026-01-01T01:00:00Z')`,
        [approval],
      );
      await target.query(
        `UPDATE protected_authority.customer_identity_global_assignments SET revoked_at=clock_timestamp(),revoked_by='synthetic-revoker',revocation_reason='synthetic revocation' WHERE approval_id=$1`,
        [approval],
      );
      const history = () =>
        target!.query(
          'SELECT h.* FROM protected_authority.customer_identity_global_history h WHERE approval_id=$1 ORDER BY recorded_at,id',
          [approval],
        );
      const before = await history();
      expect(before.map((r: { action: string }) => r.action)).toEqual(['GRANTED', 'REVOKED']);
      const [customer] = await target.query(
        `INSERT INTO customers(reference,customer_type,status,kyc_level,kyc_status) VALUES ($1,'INDIVIDUAL','ACTIVE','LEVEL_1','APPROVED') RETURNING id`,
        [`a23-${randomUUID()}`],
      );
      const [credential] = await target.query(
        `INSERT INTO customer_authentication_credentials(customer_id,password_hash,hash_algorithm,password_version,password_changed_at,status,account_locked,failed_authentication_count) VALUES ($1,'synthetic-hash','PBKDF2',1,now(),'ACTIVE',true,5) RETURNING id`,
        [customer.id],
      );
      for (const [label, root] of [
        ['reviewed', parent],
        ['forward', current],
      ] as const) {
        const result = spawnSync(
          process.execPath,
          [
            '-r',
            join(current, 'test/support/mission-25c-network-guard.cjs'),
            '-r',
            join(current, 'node_modules/ts-node/register/transpile-only'),
            join(root, phase),
          ],
          {
            cwd: root,
            encoding: 'utf8',
            timeout: 120000,
            maxBuffer: 10 * 1024 * 1024,
            env: {
              ...process.env,
              DB_NAME: database,
              DB_USER: roles.runtimeRole,
              DB_PASSWORD: roles.runtimePassword,
              PROTECTED_AUTHORITY_DB_USER: roles.authorityRole,
              PROTECTED_AUTHORITY_DB_PASSWORD: roles.authorityPassword,
              PROTECTED_AUTHORITY_DB_NAME: '',
              A23_CUSTOMER_ID: customer.id,
              A23_CREDENTIAL_ID: credential.id,
            },
          },
        );
        // Never print child stdout/stderr: it may contain request metadata. Only a fixed marker and statuses leave the child.
        expect({ label, status: result.status, error: result.error?.message }).toEqual({
          label,
          status: 0,
          error: undefined,
        });
        expect(result.stdout).toContain('A23_REHEARSAL_PHASE_OK');
        expect(await history()).toEqual(before);
        expect(await ownership()).toEqual(initialOwnership);
        expect(
          await target.query(
            'SELECT timestamp::text, name FROM typeorm_migrations ORDER BY timestamp, name',
          ),
        ).toEqual(ledgerBefore);
      }
    } finally {
      if (target?.isInitialized) await target.destroy();
      await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
      await destroyIntegrationDataSource(admin);
    }
  }, 300000);
});
