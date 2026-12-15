/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
import { randomUUID } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parse as parseEnv } from 'dotenv';
import { join, resolve } from 'node:path';
import type { DataSource } from 'typeorm';
import { redactSensitiveText } from '../src/common/sensitive-data-redaction';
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

function sanitizedChildStderr(stderr: string, credentials: readonly string[]): string {
  let text = stderr.slice(0, 8192);
  for (const value of credentials.filter(Boolean)) text = text.split(value).join('[REDACTED]');
  text = text.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[REDACTED-DB-URL]')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[REDACTED-ID]');
  return redactSensitiveText(text).slice(0, 4096);
}

/** Disposable-only, synthetic owner-written history; NOT a working governance journey. */
describe('Arena 23 contained application forward transition rehearsal', () => {
  it('retains useful synthetic diagnostics while redacting credentials and identifiers', () => {
    const diagnostic = sanitizedChildStderr('Cannot initialize configuration A2_WORKFORCE_ENABLED synthetic-secret Bearer synthetic-token 123e4567-e89b-12d3-a456-426614174000', ['synthetic-secret']);
    expect(diagnostic).toContain('Cannot initialize configuration A2_WORKFORCE_ENABLED');
    expect(diagnostic).not.toContain('synthetic-secret');
    expect(diagnostic).not.toContain('synthetic-token');
    expect(diagnostic).not.toContain('123e4567-e89b-12d3-a456-426614174000');
  });
  it('retains ledger, protected roles, synthetic history and HTTP denials across pinned app processes', async () => {
    const repository = resolve('.');
    const reviewedSha = '017996f9b248daec11cf3ee518d17b4725d76e23';
    const forwardSha = process.env.A23_FORWARD_SHA;
    expect(forwardSha).toMatch(/^[a-f0-9]{40}$/);
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()).toBe(forwardSha);
    execFileSync('git', ['diff', '--quiet', 'HEAD', '--']);
    const scratch = mkdtempSync(join(tmpdir(), 'a23-forward-'));
    const parent = join(scratch, 'reviewed');
    const current = join(scratch, 'forward');
    const phase = 'test/support/arena23-rehearsal-phase.ts';
    let parentAdded = false, currentAdded = false;
    try {
      execFileSync('git', ['worktree', 'add', '--detach', parent, reviewedSha], { stdio: 'pipe' });
      parentAdded = true;
      execFileSync('git', ['worktree', 'add', '--detach', current, forwardSha!], { stdio: 'pipe' });
      currentAdded = true;
      expect(readFileSync(join(parent, phase))).toEqual(readFileSync(join(current, phase)));
      const dependencies = realpathSync(join(repository, 'node_modules'));
      for (const root of [parent, current]) {
        symlinkSync(dependencies, join(root, 'node_modules'), 'dir');
        // Block accidental dotenv loading from any user's checkout or parent directory.
        writeFileSync(join(root, '.env'), '# isolated synthetic rehearsal\n', { flag: 'wx', mode: 0o600 });
      }
      const synthetic = parseEnv(readFileSync(join(current, '.env.example')));
      const template = parseEnv(readFileSync(join(current, 'docs/deployment/config/v1-workforce-bootstrap.env.template')));
      for (const key of ['A2_WORKFORCE_ENABLED', 'A2_WORKFORCE_OIDC_ISSUER', 'A2_WORKFORCE_OIDC_JWKS_URI',
        'A2_WORKFORCE_OIDC_AUDIENCE', 'A2_WORKFORCE_OIDC_CLIENT_ID', 'A2_FINANCE_ROLES_JSON',
        'A2_MAKER_CHECKER_RULES_JSON', 'A2_WORKFORCE_RATE_LIMITS_JSON']) {
        if (!template[key]) throw new Error(`Missing synthetic template configuration ${key}`);
        synthetic[key] = template[key]!;
      }
      synthetic.HTTP_CORS_ORIGINS_JSON = '["https://admin.example.test"]';
      synthetic.NODE_ENV = 'test';
      synthetic.DB_HOST = '127.0.0.1';
      synthetic.DB_PORT = process.env.DB_PORT!;
      synthetic.DB_SSL = 'false';
      synthetic.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER = 'yes';
      synthetic.PG_TEST_RUN_ID = process.env.PG_TEST_RUN_ID!;
      synthetic.PROTECTED_AUTHORITY_DB_HOST = '127.0.0.1';
      synthetic.PROTECTED_AUTHORITY_DB_PORT = process.env.DB_PORT!;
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
              ...synthetic,
              PATH: process.env.PATH,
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
        // The child can print request metadata. Expose only bounded sanitized diagnostics,
        // never raw output or credentials. Native exit and signal remain visible on failure.
        const stderr = result.stderr ?? '';
        const diagnostic = {
          phaseFailureMarker: stderr.includes('A23_REHEARSAL_PHASE_FAILED'),
          configuration: /Invalid environment|environment validation|ZodError/i.test(stderr),
          database: /ECONNREFUSED|permission denied|password authentication failed/i.test(stderr),
          assertion: /AssertionError|ERR_ASSERTION/i.test(stderr),
          // Fixed vocabulary only: actionable configuration fields without copying
          // arbitrary stderr, request metadata, connection strings or credentials.
          configurationFields: ['HTTP_CORS_ORIGINS_JSON', 'A2_FINANCE_ROLES_JSON',
            'A2_MAKER_CHECKER_RULES_JSON', 'A2_WORKFORCE_ENABLED', 'DB_HOST', 'DB_PORT',
            'DB_NAME', 'PROTECTED_AUTHORITY_DB_USER'].filter((key) => stderr.includes(key)),
          failureTypes: ['ECONNREFUSED', 'ETIMEDOUT', 'ERR_ASSERTION', 'permission denied',
            'password authentication failed'].filter((type) => stderr.includes(type)),
          stderrBytes: Buffer.byteLength(stderr),
          excerpt: sanitizedChildStderr(stderr, [roles.runtimePassword, roles.authorityPassword, roles.migratorPassword, process.env.DB_PASSWORD ?? '']),
        };
        console.info('A23_CHILD', JSON.stringify({ label, status: result.status, signal: result.signal,
          spawnError: result.error?.name ?? null, sanitizedStderr: diagnostic }));
        expect({ label, status: result.status, error: result.error?.name }).toEqual({
          label, status: 0, error: undefined,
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
    } finally {
      if (currentAdded) execFileSync('git', ['worktree', 'remove', '--force', current], { cwd: repository });
      if (parentAdded) execFileSync('git', ['worktree', 'remove', '--force', parent], { cwd: repository });
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 300000);
});
