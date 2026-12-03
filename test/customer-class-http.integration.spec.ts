/* eslint-disable @typescript-eslint/no-unsafe-member-access */
import { randomUUID } from 'node:crypto';
import { UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { DataSource } from 'typeorm';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { CustomerService } from '../src/customer/customer.service';
import { CustomerType } from '../src/customer/customer.enums';
import { CustomerClassAssignmentService } from '../src/customer-class/customer-class-assignment.service';
import { A2WorkforceSessionService } from '../src/authorization/workforce-session.service';
import { A2_WORKFORCE_CONFIG } from '../src/authorization/workforce-oidc.service';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

describe('customer class HTTP authorization (PostgreSQL)', () => {
  let db: DataSource;
  let app: NestFastifyApplication;
  const auth = (token: string) => `Bearer ${token}`;
  beforeAll(async () => {
    db = await createIntegrationDataSource('class-http');
    const sessions = {
      validate: (token: string, audience: string) =>
        Promise.resolve().then(() => {
          const scopes =
            token === 'manager' || token === 'readonly-manager'
              ? ['customer.view', 'customer.manage_classes']
              : token === 'viewer'
                ? ['customer.view']
                : token === 'none'
                  ? []
                  : null;
          if (!scopes) throw new UnauthorizedException('invalid');
          return {
            type: 'OPERATOR',
            principalId: `operator-${token}`,
            audience,
            roles: [],
            scopes,
            customerAccess: 'NONE',
            agentAccess: 'NONE',
            aggregatorAccess: 'NONE',
            readOnlyPrincipal: token === 'readonly-manager',
          };
        }),
    };
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(db)
      .overrideProvider(A2WorkforceSessionService)
      .useValue(sessions)
      .overrideProvider(A2_WORKFORCE_CONFIG)
      .useValue({
        enabled: true,
        internalAudience: 'workforce-admin',
        trustedProxies: ['127.0.0.1'],
      })
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  }, 180000);
  afterAll(async () => {
    if (app) await app.close();
    if (db) await destroyIntegrationDataSource(db);
  });

  it('enforces view and manage permissions separately for catalogue and assignment', async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO customers(id,reference,customer_type,status,kyc_level,kyc_status,is_synthetic) VALUES($1,$2,'INDIVIDUAL','DRAFT','NONE','NOT_STARTED',false)`,
      [id, `http-${id}`],
    );
    const root = '/api/v1/internal/customer-classes';
    const assignment = `/api/v1/internal/customers/${id}/class`;
    expect((await request(app.getHttpServer()).get(root)).status).toBe(401);
    expect(
      (await request(app.getHttpServer()).get(root).set('Authorization', auth('none'))).status,
    ).toBe(403);
    expect(
      (await request(app.getHttpServer()).get(root).set('Authorization', auth('viewer'))).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .post(root)
          .set('Authorization', auth('viewer'))
          .send({ code: 'HTTP_TEST', name: 'Test' })
      ).status,
    ).toBe(403);
    const created = await request(app.getHttpServer())
      .post(root)
      .set('Authorization', auth('manager'))
      .send({ code: 'HTTP_TEST', name: 'Test' });
    expect(created.status).toBe(201);
    expect(
      (
        await request(app.getHttpServer())
          .patch(`${root}/${created.body.id}`)
          .set('Authorization', auth('viewer'))
          .send({ name: 'New', expectedVersion: 1 })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post(assignment)
          .set('Authorization', auth('viewer'))
          .send({ classCode: 'STANDARD', reason: 'Test assignment' })
      ).status,
    ).toBe(403);
    const assigned = await request(app.getHttpServer())
      .post(assignment)
      .set('Authorization', auth('manager'))
      .send({ classCode: 'STANDARD', reason: 'Test assignment' });
    expect(assigned.status).toBe(200);
    expect(
      (await request(app.getHttpServer()).get(assignment).set('Authorization', auth('viewer'))).body
        .classCode,
    ).toBe('STANDARD');
    expect(
      (
        await request(app.getHttpServer())
          .get(`${assignment}/history`)
          .set('Authorization', auth('viewer'))
      ).body,
    ).toHaveLength(1);
    expect(
      (
        await request(app.getHttpServer())
          .post(assignment)
          .set('Authorization', auth('manager'))
          .send({ classCode: 'PREMIUM', reason: 'Test switch', expectedVersion: 99 })
      ).status,
    ).toBe(409);

    // Invalid customer UUID returns 400 safely rather than a database cast error.
    expect(
      (
        await request(app.getHttpServer())
          .get('/api/v1/internal/customers/not-a-uuid/class')
          .set('Authorization', auth('viewer'))
      ).status,
    ).toBe(400);

    // Read-only principal can view but is denied mutations.
    expect(
      (await request(app.getHttpServer()).get(root).set('Authorization', auth('readonly-manager')))
        .status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .post(root)
          .set('Authorization', auth('readonly-manager'))
          .send({ code: 'READONLY_BLOCK', name: 'Blocked' })
      ).status,
    ).toBe(403);

    // Denied workforce function requests record authorization audit events.
    const denialAudits = await db.query<Array<{ count: string }>>(
      `SELECT count(*)::text AS count
         FROM audit_events
        WHERE actor = 'operator-viewer'
          AND entity_type = 'AUTHORIZATION_DECISION'
          AND action = 'DENIED'`,
    );
    expect(Number(denialAudits[0]!.count)).toBeGreaterThan(0);
  });

  it('reports the effective class with its provenance, and never contradicts its own review', async () => {
    const customers = app.get(CustomerService);
    const created = await customers.create({
      type: CustomerType.INDIVIDUAL,
      actor: 'workforce-test',
    });
    const assignment = `/api/v1/internal/customers/${created.id}/class`;

    // 1. An explicit staff assignment is reported as one. Registration already wrote a class, so
    //    the switch carries its version — the same optimistic-locking contract the UI follows.
    const live = await db.query<Array<{ version: number }>>(
      `SELECT version FROM customer_class_assignments
        WHERE customer_id=$1 AND is_active=TRUE AND deleted_at IS NULL`,
      [created.id],
    );
    expect(live).toHaveLength(1);
    const assigned = await request(app.getHttpServer())
      .post(assignment)
      .set('Authorization', auth('manager'))
      .send({
        classCode: 'PREMIUM',
        reason: 'Provenance check',
        expectedVersion: live[0]!.version,
      });
    expect(assigned.status).toBe(200);
    const explicit = await request(app.getHttpServer())
      .get(assignment)
      .set('Authorization', auth('viewer'));
    expect(explicit.status).toBe(200);
    expect(explicit.body.classCode).toBe('PREMIUM');
    expect(explicit.body).toMatchObject({
      resolution: 'ASSIGNMENT',
      explicitStaffAssignment: true,
      source: 'SWITCH',
    });

    // 2. With no assignment row at all, the approved tier default is the effective class — the
    //    same class the readiness projection reports for the same customer. Returning null here
    //    is what made the card say "Unresolved class" beside a review that said "STANDARD".
    await db.query(
      `UPDATE customer_class_assignments SET is_active=FALSE, effective_to=clock_timestamp()
        WHERE customer_id=$1 AND is_active`,
      [created.id],
    );
    await db.query(
      `UPDATE customer_tier_default_classes SET status='APPROVED', updated_at=clock_timestamp()
        WHERE tier='LEVEL_1'`,
    );
    // A tier default applies only to a customer with a verified tier; that predicate is part of
    // the contract, not an accident of the fixture.
    await db.query(
      `UPDATE customers SET kyc_level='LEVEL_1', kyc_status='APPROVED', updated_at=clock_timestamp()
        WHERE id=$1`,
      [created.id],
    );
    const tiered = await request(app.getHttpServer())
      .get(assignment)
      .set('Authorization', auth('viewer'));
    expect(tiered.status).toBe(200);
    expect(tiered.body).toMatchObject({
      classCode: 'STANDARD',
      resolution: 'TIER_DEFAULT',
      explicitStaffAssignment: false,
      source: 'TIER_DEFAULT',
    });
    const review = await request(app.getHttpServer())
      .get(`/api/v1/internal/customers/${created.id}/registration-review`)
      .set('Authorization', auth('viewer'));
    expect(review.status).toBe(200);
    const tieredBody = tiered.body as { classCode: string; source: string };
    expect(review.body.defaults.customerClass).toMatchObject({
      configured: true,
      // The review and the card must name the same class and the same provenance.
      classCode: tieredBody.classCode,
      source: tieredBody.source,
    });

    // 3. Neither step resolves: null, which is the genuine unresolved state.
    await db.query(
      `UPDATE customer_tier_default_classes SET status='PENDING_APPROVAL', updated_at=clock_timestamp()
        WHERE tier='LEVEL_1'`,
    );
    const unresolved = await request(app.getHttpServer())
      .get(assignment)
      .set('Authorization', auth('viewer'));
    expect(unresolved.status).toBe(200);
    expect(unresolved.body).toBeNull();
    await db.query(
      `UPDATE customer_tier_default_classes SET status='APPROVED', updated_at=clock_timestamp()
        WHERE tier='LEVEL_1'`,
    );
  });

  it('creates a draft with its default class in one transaction and rolls back if assignment fails', async () => {
    const customers = app.get(CustomerService);
    const assignments = app.get(CustomerClassAssignmentService);
    const created = await customers.create({
      type: CustomerType.INDIVIDUAL,
      actor: 'workforce-test',
    });
    const rows = await db.query<Array<{ code: string }>>(
      `SELECT c.code FROM customer_class_assignments a JOIN customer_classes c ON c.id=a.class_id WHERE a.customer_id=$1 AND a.is_active`,
      [created.id],
    );
    expect(rows).toEqual([{ code: 'STANDARD' }]);
    const reference = `atomic-${randomUUID()}`;
    const failing = jest
      .spyOn(assignments, 'assignDefaultOnRegistrationInManager')
      .mockRejectedValueOnce(new Error('class write failed'));
    try {
      await expect(
        customers.create({ type: CustomerType.INDIVIDUAL, actor: 'workforce-test', reference }),
      ).rejects.toThrow('class write failed');
      const count = await db.query<Array<{ count: string }>>(
        'SELECT count(*)::text AS count FROM customers WHERE reference=$1',
        [reference],
      );
      expect(count[0]!.count).toBe('0');
    } finally {
      failing.mockRestore();
    }
  });
});
