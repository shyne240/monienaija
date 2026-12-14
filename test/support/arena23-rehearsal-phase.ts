/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
// Executed as a separate process from each explicitly pinned source tree. Synthetic fixtures only.
import 'reflect-metadata';
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import * as request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { A2WorkforceSessionService } from '../../src/authorization/workforce-session.service';
import { ProtectedAuthorityService } from '../../src/authorization/protected-authority.service';
import { PrivilegedActionApprovalService } from '../../src/authorization/privileged-action-approval.service';
import { NOTIFICATION_PROVIDER_TOKEN } from '../../src/notification/notification.constants';
import { TestNotificationProvider } from '../../src/notification/notification-provider.interface';

async function main(): Promise<void> {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(process.env.PG_TEST_CONFIRM_DISPOSABLE_CLUSTER, 'yes');
  assert.equal(process.env.DB_HOST, '127.0.0.1');
  assert.match(process.env.DB_NAME ?? '', /^mn_it_a23rehearsal_[a-z0-9_]+$/);
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(NOTIFICATION_PROVIDER_TOKEN)
    .useValue(new TestNotificationProvider())
    .compile();
  const app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
  try {
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    const authority = module.get(ProtectedAuthorityService);
    const verified = await authority.requireVerifiedDataSource();
    const runtime = module.get(DataSource);
    assert.notEqual(verified, runtime);
    const [roles] = await runtime.query(
      'SELECT current_user AS who, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname=current_user',
    );
    assert.equal(
      roles.rolsuper || roles.rolcreaterole || roles.rolcreatedb || roles.rolbypassrls,
      false,
    );
    const [protectedRole] = await verified.query(
      'SELECT current_user AS who, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname=current_user',
    );
    assert.notEqual(roles.who, protectedRole.who);
    assert.equal(
      protectedRole.rolsuper ||
        protectedRole.rolcreaterole ||
        protectedRole.rolcreatedb ||
        protectedRole.rolbypassrls,
      false,
    );
    const [privileges] = await runtime.query(
      "SELECT bool_or(CASE WHEN c.relname='customer_identity_global_assignments' THEN has_table_privilege(c.oid,'INSERT') ELSE false END) AS i, bool_or(CASE WHEN c.relname='customer_identity_global_assignments' THEN has_table_privilege(c.oid,'UPDATE') ELSE false END) AS u, bool_or(CASE WHEN c.relname='customer_identity_global_history' THEN has_table_privilege(c.oid,'DELETE') ELSE false END) AS d FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='protected_authority' AND c.relname IN ('customer_identity_global_assignments','customer_identity_global_history')",
    );
    assert.deepEqual(privileges, { i: false, u: false, d: false });
    await assert.rejects(
      runtime.query('SELECT * FROM protected_authority.customer_identity_global_assignments'),
      /permission denied/i,
    );
    const principalId = `rehearsal-${randomUUID()}`;
    await verified.query(
      `INSERT INTO a2_finance_role_assignments
      (id,assignment_reference,assignment_version,principal_id,role_key,scopes,status,initiated_scope,interim,effective_from,effective_to,assigned_by,assigned_at,approval_ids,audit_references)
      VALUES ($1,$2,1,$2,'SUPER_ADMIN','[]','ACTIVE','SUPER_ADMIN_SCOPE',true,now()-interval '1 minute',now()+interval '1 hour','synthetic',now(),'[]','[]')`,
      [randomUUID(), principalId],
    );
    const now = new Date();
    const session = await module.get(A2WorkforceSessionService).establish({
      issuer: 'https://local-dev-identity.monienaija.invalid',
      subject: principalId,
      principalId,
      audience: ['workforce-admin'],
      issuedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3600000).toISOString(),
      authenticatedAt: now.toISOString(),
      assuranceLevel: 'MFA',
      amr: ['pwd', 'otp'],
      acr: null,
      signingKeyId: 'synthetic',
    });
    await assert.rejects(
      verified.transaction((manager) =>
        module.get(PrivilegedActionApprovalService).requestInTransaction(manager, {
          principal: {
            type: 'PRIVILEGED',
            principalId,
            roles: ['SUPER_ADMIN'],
            scopes: [],
            customerAccess: 'NONE',
          },
          policy: {
            resourceType: 'WORKFORCE_PRINCIPAL',
            action: 'CUSTOMER_IDENTITY_GLOBAL_GRANT',
            customerAccess: 'NONE',
          },
          resource: { type: 'WORKFORCE_PRINCIPAL', id: principalId },
          actionFingerprint: 'b'.repeat(64),
          reason: 'synthetic',
        }),
      ),
      /Customer identity governance is not yet available/,
    );
    const customer = process.env.A23_CUSTOMER_ID!;
    const credential = process.env.A23_CREDENTIAL_ID!;
    const legacy = await request(app.getHttpServer())
      .post(`/api/v1/customers/${customer}/authentication-credentials/${credential}/unlock`)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({ actor: 'synthetic' });
    const issuance = await request(app.getHttpServer())
      .post(`/api/v1/internal/admin/customers/${customer}/credentials`)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({});
    const reissue = await request(app.getHttpServer())
      .post(`/api/v1/internal/admin/customers/${customer}/credentials/reissue`)
      .set('Authorization', `Bearer ${session.accessToken}`)
      .send({});
    assert.equal(legacy.status, 403);
    assert.equal(issuance.status, 503);
    assert.equal(reissue.status, 503);
    const [row] = await runtime.query(
      'SELECT password_version, account_locked FROM customer_authentication_credentials WHERE id=$1',
      [credential],
    );
    assert.equal(Number(row.password_version), 1);
    assert.equal(row.account_locked, true);
    process.stdout.write(
      'A23_REHEARSAL_PHASE_OK ' +
        JSON.stringify({
          legacyUnlock: legacy.status,
          issuance: issuance.status,
          reissue: reissue.status,
          strictAuthority: 'verified',
          runtimeProtectedWrites: false,
          credentialUnchanged: true,
          reservedActionService: 'denied',
        }) +
        '\n',
    );
  } finally {
    await app.close();
  }
}
main().catch((e: unknown) => {
  console.error('A23_REHEARSAL_PHASE_FAILED', e instanceof Error ? e.message : 'unknown');
  process.exitCode = 1;
});
