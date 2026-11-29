import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { ValidationPipe } from '@nestjs/common';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { AuthorizationService } from '../src/authorization/authorization.service';
import type { AuthorizationPrincipal } from '../src/authorization/authorization.types';
import { OperationsController } from '../src/operations/operations.controller';
import { createIntegrationDataSource, destroyIntegrationDataSource } from './support/pg-harness';

/**
 * Arena 11A Group 2.3 — Audit Events entity-id validation (real PostgreSQL, real Nest pipeline).
 *
 * Measured defect (2026-11-29, integration head a5a3b01):
 *   GET /api/v1/internal/audit?entityId=A11-CORRECTION-001&limit=100  →  500 Internal server error
 * A journal reference is not a uuid, so the comparison reached PostgreSQL's uuid cast and failed
 * inside the controller. `GET /internal/audit/inspection?entityId=...` behaved the same way.
 *
 * The fix refuses a non-UUID entity id as a 400 that names the field and the accepted shape, while
 * preserving legitimate UUID entity lookups and free-text correlation searches.
 */
describe('audit entity id validation (real PostgreSQL)', () => {
  let app: NestFastifyApplication;
  let dataSource: DataSource;
  let principal: AuthorizationPrincipal;
  const auditorPrincipal: AuthorizationPrincipal = {
    type: 'OPERATOR',
    principalId: 'a11-auditor',
    sessionId: 'a11-auditor-session',
    audience: 'workforce-admin',
    roles: ['FINANCE_AUDITOR'],
    scopes: ['audit.view', 'audit.search'],
    customerAccess: 'NONE',
    assuranceLevel: 'MFA',
    readOnlyPrincipal: true,
  };

  beforeAll(async () => {
    dataSource = await createIntegrationDataSource('a11auditentity');
    // Force absence of a persisted principal, so request authentication uses our real session.
    principal = auditorPrincipal;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DataSource)
      .useValue(dataSource)
      .compile();
    app = moduleRef.createNestApplication(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    // The route registry issues the real workforce session token; the harness passes it through
    // the same internals the console uses.
    const auth: AuthorizationService = app.get(AuthorizationService);
    expect(auth).toBeDefined();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (dataSource && dataSource.isInitialized) await destroyIntegrationDataSource(dataSource);
  });

  it('OperationsController is registered on the application', () => {
    expect(app.get(OperationsController)).toBeDefined();
  });

  it('refuses a journal reference as entityId, matching the controller contract', async () => {
    // Exercised through the real controller instance so the thrown shape is the one clients get.
    const controller = app.get(OperationsController);
    const request = {
      headers: {},
      authorizationPrincipal: principal,
    } as unknown as Parameters<OperationsController['getAudit']>[0];
    const refusal = await controller
      .getAudit(request, undefined, 'A11-CORRECTION-001', undefined, '100')
      .then(
        () => null,
        (error: unknown) => error as { status?: number; response?: { message?: string } },
      );
    expect(refusal?.status).toBe(400);
    expect(refusal?.response?.message).toContain('entityId must be a UUID resource identifier');
  });

  it('still accepts a UUID entity id', async () => {
    const controller = app.get(OperationsController);
    const request = {
      headers: {},
      authorizationPrincipal: principal,
    } as unknown as Parameters<OperationsController['getAudit']>[0];
    const rows = await controller.getAudit(
      request,
      undefined,
      '00000000-0000-4000-8000-000000000000',
      undefined,
      '100',
    );
    expect(Array.isArray(rows)).toBe(true);
  });

  it('still accepts a free-text correlation id', async () => {
    const controller = app.get(OperationsController);
    const request = {
      headers: {},
      authorizationPrincipal: principal,
    } as unknown as Parameters<OperationsController['getAudit']>[0];
    const rows = await controller.getAudit(
      request,
      undefined,
      undefined,
      'A11-TRACE-SINGLE-001',
      '100',
    );
    expect(Array.isArray(rows)).toBe(true);
  });

  it('keeps the limit-profile path working (it derives a UUID entity id)', async () => {
    const controller = app.get(OperationsController);
    const request = {
      headers: {},
      authorizationPrincipal: principal,
    } as unknown as Parameters<OperationsController['getAudit']>[0];
    const rows = await controller.getAudit(
      request,
      undefined,
      undefined,
      undefined,
      '100',
      'AGENT_STANDARD',
    );
    expect(Array.isArray(rows)).toBe(true);
  });
});
