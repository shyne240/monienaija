/* eslint-disable @typescript-eslint/require-await */
import { generateKeyPairSync } from 'node:crypto';

import { FcmNotificationProvider } from '../src/notification/fcm-notification-provider';
import {
  buildFcmMessage,
  buildPushEnvelope,
  maskSensitiveAmounts,
  pushNavigationTarget,
} from '../src/notification/push-payload';
import { ConsolePushProvider } from '../src/notification/console-push-provider';
import { parsePushServiceAccount } from '../src/notification/push-service-account';
import {
  SAFE_PROVIDER_REF_PATTERN,
  PINNED_PROVIDER_ORIGINS,
} from '../src/notification/provider-security';
import type { NotificationSendRequest } from '../src/notification/notification.types';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

const serviceAccount = {
  type: 'service_account',
  project_id: 'moneynaija-staging',
  client_email: 'push-sender@moneynaija-staging.iam.gserviceaccount.com',
  private_key: privateKey,
};

const request = (overrides: Partial<NotificationSendRequest> = {}): NotificationSendRequest => ({
  channel: 'PUSH',
  destination: 'fcm-token_' + 'a'.repeat(40),
  message: 'Your transfer of NGN 1,000.00 was completed.',
  payload: { reference: 'TRF-ABC123', amountMinor: '100000' },
  eventType: 'transfer.completed',
  eventKey: 'transfer.completed:evt-1:v1',
  recipientType: 'CUSTOMER',
  recipientId: '11111111-1111-4111-8111-111111111111',
  // The scope is mandatory now. This fixture models the customer app, so it names that scope
  // explicitly rather than relying on a default; tests that want the missing-scope path override
  // it to `undefined`.
  pushAppScope: 'CUSTOMER_ANDROID',
  ...overrides,
});

type Call = {
  url: string;
  init: { method: string; headers: Record<string, string>; body: string };
};

function fcmHarness(
  messageResponse: { ok: boolean; status: number; body: unknown } = {
    ok: true,
    status: 200,
    body: { name: 'projects/moneynaija-staging/messages/1234567890' },
  },
) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: Call['init']) => {
    calls.push({ url, init });
    if (url === 'https://oauth2.googleapis.com/token') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: `ya29.${'s'.repeat(40)}`, expires_in: 3600 }),
      };
    }
    return {
      ok: messageResponse.ok,
      status: messageResponse.status,
      json: async () => messageResponse.body,
    };
  };
  const provider = new FcmNotificationProvider(
    { serviceAccount, requestTimeoutMs: 1000, now: () => 1_700_000_000_000 },
    fetchImpl,
  );
  return { provider, calls };
}

describe('ARENA 22 — FCM push adapter', () => {
  it('sends to the project-scoped FCM endpoint with an OAuth bearer and no amount on the wire', async () => {
    const { provider, calls } = fcmHarness();
    const result = await provider.send(request());
    expect(result.success).toBe(true);
    expect(result.simulated).toBe(false);
    expect(result.providerRef).toMatch(SAFE_PROVIDER_REF_PATTERN);
    expect(calls.map((call) => call.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://fcm.googleapis.com/v1/projects/moneynaija-staging/messages:send',
    ]);
    const body = JSON.parse(calls[1]!.init.body) as {
      message: {
        token: string;
        notification: { title: string; body: string };
        data: Record<string, string>;
      };
    };
    expect(calls[1]!.init.headers.authorization).toBe(`Bearer ya29.${'s'.repeat(40)}`);
    expect(body.message.token).toBe(request().destination);
    // No amount anywhere in the display payload a lock screen could show.
    expect(calls[1]!.init.body).not.toContain('100000');
    expect(calls[1]!.init.body).not.toContain('1,000.00');
    expect(body.message.notification.body).toBe('Your transfer of •••• was completed.');
    expect(body.message.notification.body).not.toMatch(/\d/);
    expect(body.message.data.target).toBe('TRANSACTIONS');
    expect(body.message.data.reference).toBe('TRF-ABC123');
  });

  it('reuses the cached access token across sends instead of re-exchanging credentials', async () => {
    const { provider, calls } = fcmHarness();
    await provider.send(request());
    await provider.send(request({ eventKey: 'transfer.completed:evt-2:v1' }));
    expect(calls.filter((call) => call.url === 'https://oauth2.googleapis.com/token')).toHaveLength(
      1,
    );
  });

  it('classifies UNREGISTERED as permanent so the device token is retired', async () => {
    const { provider } = fcmHarness({
      ok: false,
      status: 404,
      body: { error: { status: 'UNREGISTERED' } },
    });
    const result = await provider.send(request());
    expect(result.success).toBe(false);
    expect(result.failureDisposition).toBe('PERMANENT');
    expect(result.error).toBe('FCM_UNREGISTERED');
  });

  it('classifies 401/403 and 429/5xx as retryable, never as a dead device', async () => {
    for (const [status, disposition, code] of [
      [401, 'RETRYABLE', 'FCM_HTTP_401_AUTH'],
      [403, 'RETRYABLE', 'FCM_HTTP_403_AUTH'],
      [429, 'RETRYABLE', 'FCM_HTTP_429_RETRYABLE'],
      [503, 'RETRYABLE', 'FCM_HTTP_503_RETRYABLE'],
    ] as const) {
      const { provider } = fcmHarness({
        ok: false,
        status,
        body: { error: { status: 'UNAVAILABLE' } },
      });
      const result = await provider.send(request());
      expect(result.failureDisposition).toBe(disposition);
      expect(result.error).toBe(code);
    }
  });

  it('never echoes an unlisted upstream error status', async () => {
    const { provider } = fcmHarness({
      ok: false,
      status: 400,
      body: { error: { status: 'SOMETHING_NEW_FROM_GOOGLE', message: 'token=secret' } },
    });
    const result = await provider.send(request());
    expect(result.success).toBe(false);
    expect(JSON.stringify(result)).not.toContain('SOMETHING_NEW_FROM_GOOGLE');
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it('refuses a non-PUSH request so a phone number can never reach FCM', async () => {
    const { provider, calls } = fcmHarness();
    const result = await provider.send(request({ channel: 'SMS', destination: '+2348012345678' }));
    expect(result.success).toBe(false);
    expect(result.error).toBe('FCM_CHANNEL_MISMATCH');
    expect(calls).toHaveLength(0);
  });

  it('rejects an unsafe payload before any network call', async () => {
    const { provider, calls } = fcmHarness();
    const result = await provider.send(request({ message: 'Bad\u0000body' }));
    expect(result.error).toBe('FCM_PAYLOAD_UNSAFE');
    expect(calls).toHaveLength(0);
  });

  it('rejects a non-service-account credential document', () => {
    expect(() => parsePushServiceAccount('{"apiKey":"abc"}')).toThrow();
    expect(() => parsePushServiceAccount('not-json')).toThrow();
    expect(() =>
      parsePushServiceAccount(JSON.stringify({ ...serviceAccount, project_id: 'BAD PROJECT!' })),
    ).toThrow();
    expect(parsePushServiceAccount(JSON.stringify(serviceAccount)).projectId).toBe(
      'moneynaija-staging',
    );
  });

  it('only allows the two pinned Google origins', () => {
    expect([...(PINNED_PROVIDER_ORIGINS.fcm ?? [])]).toEqual([
      'https://fcm.googleapis.com',
      'https://oauth2.googleapis.com',
    ]);
  });
});

describe('ARENA 22 — push payload safety and navigation', () => {
  it('maps every event family to a closed navigation target', () => {
    expect(pushNavigationTarget('transfer.completed')).toBe('TRANSACTIONS');
    expect(pushNavigationTarget('support.ticket.created')).toBe('SUPPORT');
    expect(pushNavigationTarget('customer.funding.approved')).toBe('TRANSACTIONS');
    expect(pushNavigationTarget('unknown.event')).toBe('INBOX');
  });

  it('drops a reference that could carry sensitive digits or prose', () => {
    const envelope = buildPushEnvelope({
      id: 'delivery-1',
      eventType: 'transfer.completed',
      message: 'Your transfer was completed.',
      payload: { reference: 'ACCOUNT 0123456789 1234567890' },
    });
    expect(envelope?.data.reference).toBeUndefined();
  });

  it('masks monetary amounts for the lock screen without changing the wording', () => {
    expect(maskSensitiveAmounts('Your transfer of NGN 1,000.00 was completed.')).toBe(
      'Your transfer of •••• was completed.',
    );
    expect(maskSensitiveAmounts('A deposit of ₦25,000.50 has been credited.')).toBe(
      'A deposit of •••• has been credited.',
    );
    expect(maskSensitiveAmounts('Your support ticket has been resolved.')).toBe(
      'Your support ticket has been resolved.',
    );
  });

  it('returns null (no send) when there is no message to display', () => {
    expect(
      buildPushEnvelope({ id: 'd', eventType: 'transfer.completed', message: '   ', payload: {} }),
    ).toBeNull();
  });

  it('marks console push as simulated so it can never read as handset receipt', async () => {
    const consoleProvider = new ConsolePushProvider();
    const result = await consoleProvider.send(request());
    expect(result.success).toBe(true);
    expect(result.simulated).toBe(true);
    expect(result.providerRef).toMatch(/^console-push-/);
  });
});

/**
 * ARENA 22 (expansion) — one transport, three app scopes.
 *
 * These tests exist to prove the claim that made Option A affordable: the web path is NOT a
 * second provider. Same endpoint, same OAuth exchange, same service account, same outcome
 * mapping — only the platform block inside the message differs.
 */
describe('ARENA 22 — shared FCM transport across app scopes', () => {
  const envelopeFor = () =>
    buildPushEnvelope({
      id: 'delivery-scope-1',
      eventType: 'transfer.completed',
      message: 'Your transfer of NGN 1,000.00 was completed.',
      payload: { reference: 'TRF-SCOPE-1' },
    })!;

  type MessageBody = {
    token: string;
    notification: { title: string; body: string };
    data: Record<string, string>;
    android?: Record<string, unknown>;
    webpush?: Record<string, unknown>;
  };

  /**
   * FCM v1 wraps the whole message in a `message` envelope: the wire body is
   * `{"message": {"token", "notification", "data", "android"|"webpush"}}`. Unwrap it here so each
   * assertion talks about the platform block rather than silently reading `undefined`.
   */
  const sentBody = (calls: Call[]): MessageBody =>
    (JSON.parse(calls[calls.length - 1]!.init.body) as { message: MessageBody }).message;

  it('customer and agent Android both use the android block and hit the identical endpoint', async () => {
    for (const scope of ['CUSTOMER_ANDROID', 'AGENT_ANDROID'] as const) {
      const { provider, calls } = fcmHarness();
      await provider.send(request({ pushAppScope: scope }));
      expect(calls.map((call) => call.url)).toEqual([
        'https://oauth2.googleapis.com/token',
        'https://fcm.googleapis.com/v1/projects/moneynaija-staging/messages:send',
      ]);
      const body = sentBody(calls);
      expect(body.android).toBeDefined();
      expect(body.webpush).toBeUndefined();
      expect(body.android).toMatchObject({ priority: 'HIGH' });
    }
  });

  it('staff web uses the webpush block with no android block, on the same endpoint', async () => {
    const { provider, calls } = fcmHarness();
    const result = await provider.send(
      request({ pushAppScope: 'STAFF_WEB', recipientType: 'STAFF' }),
    );
    expect(result.success).toBe(true);
    expect(calls.map((call) => call.url)).toEqual([
      'https://oauth2.googleapis.com/token',
      'https://fcm.googleapis.com/v1/projects/moneynaija-staging/messages:send',
    ]);
    const body = sentBody(calls);
    expect(body.webpush).toBeDefined();
    expect(body.android).toBeUndefined();
    // The web block must not advertise a default click-through: backend authorization decides
    // where a tap lands, so the client cannot be handed a URL to follow.
    expect(JSON.stringify(body.webpush)).not.toContain('link');
  });

  it('a missing scope is refused, never defaulted to the customer Android block', async () => {
    const { provider, calls } = fcmHarness();
    const result = await provider.send(request({ pushAppScope: undefined }));
    expect(result.success).toBe(false);
    expect(result.error).toBe('FCM_APP_SCOPE_REQUIRED');
    expect(result.failureDisposition).toBe('PERMANENT');
    // Nothing was sent at all: not even the OAuth exchange happened, so no message could have
    // reached FCM with a guessed platform block.
    expect(calls).toHaveLength(0);
  });

  it('an unsupported scope is refused rather than coerced to Android', async () => {
    for (const bogus of ['customer_android', 'CUSTOMER_WEB', 'IOS', '', 'STAFF_ANDROID']) {
      const { provider, calls } = fcmHarness();
      const result = await provider.send(request({ pushAppScope: bogus as never }));
      expect(result.success).toBe(false);
      expect(result.error).toBe('FCM_APP_SCOPE_UNSUPPORTED');
      expect(calls).toHaveLength(0);
    }
  });

  it('the payload builder itself rejects an out-of-set scope', () => {
    expect(() => buildFcmMessage(envelopeFor(), 'IOS' as never, 'tok')).toThrow(
      'PUSH_APP_SCOPE_UNSUPPORTED',
    );
  });

  it('Android and Web payloads are distinguishable, not merely "both present"', () => {
    // Asserted structurally on the same envelope so the ONLY difference is the scope. A test that
    // merely checked "a body was built" would pass for either platform.
    const android = buildFcmMessage(envelopeFor(), 'AGENT_ANDROID', 'tok');
    const web = buildFcmMessage(envelopeFor(), 'STAFF_WEB', 'tok');
    expect(android).toHaveProperty('android');
    expect(android).not.toHaveProperty('webpush');
    expect(web).toHaveProperty('webpush');
    expect(web).not.toHaveProperty('android');
    // The data contract is identical across platforms, so a client cannot receive a differently
    // shaped payload just because it is a browser.
    expect(android.data).toEqual(web.data);
    expect(android.notification).toEqual(web.notification);
  });

  it('every data value is a string, because FCM rejects anything else', () => {
    const envelope = buildPushEnvelope({
      id: 'delivery-9',
      eventType: 'transfer.completed',
      message: 'Your transfer was completed.',
      payload: { reference: 'TRF-OK1' },
    })!;
    for (const scope of ['CUSTOMER_ANDROID', 'AGENT_ANDROID', 'STAFF_WEB'] as const) {
      const message = buildFcmMessage(envelope, scope, 'token-value');
      for (const [key, value] of Object.entries(message.data)) {
        expect(typeof value).toBe('string');
        expect(value.length).toBeGreaterThan(0);
        expect(key.length).toBeGreaterThan(0);
      }
    }
  });

  it('the amount mask and the data contract hold for the web block too', () => {
    const envelope = buildPushEnvelope({
      id: 'delivery-10',
      eventType: 'transfer.completed',
      message: 'Your transfer of NGN 1,000.00 was completed.',
      payload: {},
    })!;
    const message = buildFcmMessage(envelope, 'STAFF_WEB', 'token-value');
    expect(message.webpush).toBeDefined();
    expect(JSON.stringify(message)).not.toContain('1,000.00');
    expect(message.notification.body).toBe('Your transfer of •••• was completed.');
  });
});
