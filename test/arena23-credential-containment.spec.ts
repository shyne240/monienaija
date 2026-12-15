import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CustomerAuthenticationController } from '../src/customer-authentication/customer-authentication.controller';
import { CustomerAuthenticationService } from '../src/customer-authentication/customer-authentication.service';
import { AdminCustomerCredentialsController } from '../src/admin/admin-customer-credentials.controller';
import { CustomerContactMethod } from '../src/customer/customer-contact-method.entity';
import { AuthenticationSessionService } from '../src/customer-authentication/authentication-session.service';
import { AuditService } from '../src/operations/audit.service';
import { NOTIFICATION_PROVIDER_TOKEN } from '../src/notification/notification.constants';
import {
  AUTHORIZATION_FUNCTION_SEED,
  AUTHORIZATION_ROLE_FUNCTION_SEED,
} from '../src/authorization-catalogue/authorization-catalogue.seed';

const id = '11111111-1111-4111-8111-111111111111';
const legacy = `/customers/${id}`;

describe('Arena 23 temporary credential containment', () => {
  let app: NestFastifyApplication;
  const service = { getCredential: jest.fn().mockResolvedValue({ id }) };
  const send = jest.fn();
  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [CustomerAuthenticationController, AdminCustomerCredentialsController],
      providers: [
        { provide: CustomerAuthenticationService, useValue: service },
        { provide: getRepositoryToken(CustomerContactMethod), useValue: {} },
        { provide: AuthenticationSessionService, useValue: {} },
        { provide: DataSource, useValue: {} },
        { provide: AuditService, useValue: {} },
        { provide: NOTIFICATION_PROVIDER_TOKEN, useValue: { send } },
      ],
    }).compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['POST', `${legacy}/authentication-credentials`],
    ['PATCH', `${legacy}/authentication-credentials/${id}`],
    ['POST', `${legacy}/authentication-credentials/${id}/password-rotate`],
    ['POST', `${legacy}/authentication-credentials/${id}/failed-attempt`],
    ['POST', `${legacy}/authentication-credentials/${id}/unlock`],
    ['POST', `${legacy}/password-reset-requests`],
    ['PATCH', `${legacy}/password-reset-requests/${id}`],
    ['POST', `${legacy}/password-reset-requests/${id}/token`],
    ['PATCH', `${legacy}/password-reset-requests/${id}/tokens/${id}`],
    ['POST', `${legacy}/mfa-enrollments`],
    ['PATCH', `${legacy}/mfa-enrollments/${id}`],
    ['POST', `${legacy}/mfa-enrollments/${id}/method`],
    ['PATCH', `${legacy}/mfa-methods/${id}`],
    ['POST', `${legacy}/trusted-devices`],
    ['PATCH', `${legacy}/trusted-devices/${id}`],
    ['POST', `${legacy}/recovery-codes`],
    ['PATCH', `${legacy}/recovery-codes/${id}`],
    ['POST', `/internal/admin/customers/${id}/credentials`],
    ['POST', `/internal/admin/customers/${id}/credentials/reissue`],
  ])('fails closed before mutation for %s %s', async (method, url) => {
    const response = await app.inject({
      method: method as 'POST' | 'PATCH',
      url,
      payload: { actor: 'forged' },
    });
    expect(response.statusCode).toBe(503);
    expect(response.body).not.toContain('forged');
    expect(send).not.toHaveBeenCalled();
  });

  it('does not blanket-disable credential reads', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `${legacy}/authentication-credentials`,
    });
    expect(response.statusCode).toBe(200);
    expect(service.getCredential).toHaveBeenCalledWith(id);
  });

  it('catalogues issuance for SUPER_ADMIN only and grants no unlock function', () => {
    expect(
      AUTHORIZATION_FUNCTION_SEED.find((f) => f.functionCode === 'customer.credentials.issue'),
    ).toBeDefined();
    expect(
      AUTHORIZATION_ROLE_FUNCTION_SEED.filter(
        (r) => r.functionCode === 'customer.credentials.issue',
      ).map((r) => [r.roleKey, r.accessType]),
    ).toEqual([['SUPER_ADMIN', 'EXECUTE']]);
    expect(
      AUTHORIZATION_FUNCTION_SEED.some((f) => f.functionCode === 'customer.credentials.unlock'),
    ).toBe(false);
  });
});

describe('legacy controller attribution defense in depth', () => {
  it('overwrites caller actor with the authenticated customer or workforce identity', async () => {
    const rotatePassword = jest.fn();
    const controller = new CustomerAuthenticationController({
      rotatePassword,
    } as unknown as CustomerAuthenticationService);
    const dto = {
      actor: 'forged',
      passwordHash: 'hash',
      hashAlgorithm: 'PBKDF2',
      passwordVersion: 2,
    } as Parameters<CustomerAuthenticationController['rotatePassword']>[2];
    const customer = {
      authorizationPrincipal: {
        type: 'CUSTOMER',
        principalId: 'untrusted-alias',
        customerId: id,
        roles: [],
        scopes: [],
        customerAccess: 'SELF',
      },
    } as Parameters<CustomerAuthenticationController['rotatePassword']>[3];
    await controller.rotatePassword(id, id, dto, customer);
    expect(rotatePassword).toHaveBeenLastCalledWith(id, id, expect.objectContaining({ actor: id }));
    const workforce = {
      authorizationPrincipal: {
        type: 'OPERATOR',
        principalId: 'real-operator',
        roles: [],
        scopes: [],
        customerAccess: 'NONE',
      },
    } as Parameters<CustomerAuthenticationController['rotatePassword']>[3];
    await controller.rotatePassword(id, id, dto, workforce);
    expect(rotatePassword).toHaveBeenLastCalledWith(
      id,
      id,
      expect.objectContaining({ actor: 'real-operator' }),
    );
    expect(() => controller.rotatePassword(id, id, dto, {})).toThrow(
      'Authenticated actor required',
    );
  });
});
