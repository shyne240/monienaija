import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  InternalServerErrorException,
} from '@nestjs/common';
import { AdminNotificationProviderController } from './admin-notification-provider.controller';

/**
 * Dispatch evidence for controlled test-send. The decisive observable is whether
 * `provider.send` was called: refusals before dispatch must not call it, and any result after
 * a provider call must not be reported as a pre-dispatch refusal.
 */

type Snap = {
  provider: string;
  enabled: boolean;
  source: string;
  misconfigurationCode: string | null;
  gates: { configured: boolean };
  version: number;
};

function snap(overrides: Partial<Snap> = {}): Snap {
  return {
    provider: 'brevo',
    enabled: true,
    source: 'DATABASE',
    misconfigurationCode: null,
    gates: { configured: true },
    version: 3,
    ...overrides,
  };
}

function build(options: {
  email?: Partial<Snap>;
  sms?: Partial<Snap>;
  quotaCount?: number;
  reserveFails?: boolean;
  sendImpl?: () => Promise<unknown>;
}) {
  const sendCalls: unknown[] = [];
  const transactionCalls = { count: 0 };
  const provider = {
    send: jest.fn((req: unknown): Promise<unknown> => {
      sendCalls.push(req);
      return options.sendImpl
        ? options.sendImpl()
        : Promise.resolve({ success: true, providerRef: 'brevo-msg-1' });
    }),
  };
  const dataSource = {
    transaction: jest.fn((work: (manager: unknown) => Promise<unknown>): Promise<unknown> => {
      transactionCalls.count += 1;
      if (options.reserveFails && transactionCalls.count === 1) {
        return Promise.reject(new Error('connection reset'));
      }
      const manager = {
        query: jest.fn(
          (sql: string): Promise<Array<{ count: string }>> =>
            Promise.resolve(
              sql.includes('count(*)') ? [{ count: String(options.quotaCount ?? 0) }] : [],
            ),
        ),
      };
      return work(manager);
    }),
  };
  const auditService = { record: jest.fn((): Promise<undefined> => Promise.resolve(undefined)) };
  const auth = {
    authorize: jest.fn((): Promise<{ allowed: boolean }> => Promise.resolve({ allowed: true })),
  };
  const providerConfigService = {
    getOverview: jest.fn(
      (): Promise<{ email: Snap; sms: Snap }> =>
        Promise.resolve({
          email: snap({ provider: 'console', source: 'DATABASE', ...options.email }),
          sms: snap({ provider: 'console', source: 'DATABASE', ...options.sms }),
        }),
    ),
    recordTestSendOutcome: jest.fn((): Promise<undefined> => Promise.resolve(undefined)),
  };
  const controller = new AdminNotificationProviderController(
    dataSource as never,
    auditService as never,
    auth as never,
    provider as never,
    provider as never,
    providerConfigService as never,
  );
  const req = {
    authorizationPrincipal: {
      principalId: 'principal-1',
      readOnlyPrincipal: false,
      roles: ['SUPER_ADMIN'],
      scopes: ['notification.test_send'],
    },
  };
  return { controller, req, sendCalls, dataSource, providerConfigService };
}

const body = { channel: 'EMAIL', destination: 'n11-synthetic@example.com' };

describe('controlled test-send dispatch evidence', () => {
  it('refuses a disabled provider before quota reservation and before any send', async () => {
    const h = build({ email: { enabled: false } });
    await expect(h.controller.testSend(h.req as never, body)).rejects.toMatchObject({
      status: 400,
      response: { message: 'EMAIL_PROVIDER_DISABLED' },
    });
    expect(h.dataSource.transaction).not.toHaveBeenCalled();
    expect(h.sendCalls).toHaveLength(0);
  });

  it('refuses a missing governed configuration before any send', async () => {
    const h = build({ email: { provider: 'none', source: 'ENVIRONMENT', enabled: false } });
    await expect(h.controller.testSend(h.req as never, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(h.sendCalls).toHaveLength(0);
  });

  it('refuses quota exhaustion with 429 before any send', async () => {
    const h = build({ quotaCount: 5 });
    await expect(h.controller.testSend(h.req as never, body)).rejects.toMatchObject({
      status: 429,
      response: { message: 'NOTIFICATION_TEST_RATE_LIMITED' },
    });
    expect(h.sendCalls).toHaveLength(0);
  });

  it('a failed quota reservation returns 500 and does not send (refusal not provable from the code)', async () => {
    const h = build({ reserveFails: true });
    await expect(h.controller.testSend(h.req as never, body)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
    expect(h.sendCalls).toHaveLength(0);
  });

  it('a provider result of success:false after the call is FAILED, not a refusal, and the send happened', async () => {
    const h = build({
      sendImpl: (): Promise<{ success: boolean; error: string }> =>
        Promise.resolve({ success: false, error: 'PROVIDER_FAILURE' }),
    });
    const result = await h.controller.testSend(h.req as never, body);
    expect(h.sendCalls).toHaveLength(1);
    expect(result).toMatchObject({
      status: 'FAILED',
      errorCode: 'PROVIDER_FAILURE',
      providerRef: null,
    });
  });

  it('a thrown provider error after the call is reported as FAILED (may have reached the provider)', async () => {
    const h = build({
      sendImpl: (): Promise<never> => Promise.reject(new Error('socket hang up')),
    });
    const result = await h.controller.testSend(h.req as never, body);
    expect(h.sendCalls).toHaveLength(1);
    expect(result).toMatchObject({ status: 'FAILED' });
  });

  it('a successful send is SENT with the provider reference', async () => {
    const h = build({});
    const result = await h.controller.testSend(h.req as never, body);
    expect(h.sendCalls).toHaveLength(1);
    expect(result).toMatchObject({ status: 'SENT' });
    expect((result as { providerRef: string }).providerRef).toMatch(/^pvr1:external:[0-9a-f]+$/);
  });

  it('a read-only principal is refused before any send (only via the authorization path)', async () => {
    const h = build({});
    (
      h.req as { authorizationPrincipal: { readOnlyPrincipal: boolean } }
    ).authorizationPrincipal.readOnlyPrincipal = true;
    await expect(h.controller.testSend(h.req as never, body)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(h.sendCalls).toHaveLength(0);
  });

  it('exposes HttpException for every pre-dispatch refusal so the client can classify by code', async () => {
    const h = build({ email: { enabled: false } });
    await expect(h.controller.testSend(h.req as never, body)).rejects.toBeInstanceOf(HttpException);
  });
});
