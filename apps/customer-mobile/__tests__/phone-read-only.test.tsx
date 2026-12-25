import React from 'react';
import { render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiClient, setBaseUrl } from '../src/services/api-client';
import {
  isPhoneReadOnly,
  PHONE_READ_ONLY_MESSAGE,
  PhoneReadOnlyError,
} from '../src/services/phone-read-only';
import { PhoneReadOnlyBanner } from '../src/components/PhoneReadOnlyBanner';

jest.mock('../src/services/secure-storage', () => {
  const get = jest.fn(async () => null);
  const set = jest.fn(async () => undefined);
  const remove = jest.fn(async () => undefined);
  return {
    SecureStorage: {
      get,
      set,
      remove,
      getDurable: get,
      setDurable: set,
      removeDurable: remove,
    },
  };
});

// Expo inlines dot-notation EXPO_PUBLIC_* reads during transformation (same
// constraint documented in push-preview-bridge.test.tsx), so this suite is
// run in two separate Jest processes: once normally, and once with
// EXPO_PUBLIC_PHONE_READ_ONLY=1 set before Jest starts (use --no-cache so a
// transform cached from the other mode is never reused). The bracket-notation
// read below is deliberately not inlined; changing the env after import is
// too late.
const readOnly = process.env['EXPO_PUBLIC_PHONE_READ_ONLY'] === '1';

describe(`phone read-only preview mode (flag ${readOnly ? 'on' : 'off'} in this process)`, () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    setBaseUrl('https://preview-api.example.test');
    fetchMock = jest.fn(async () => ({
      ok: true,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true }),
    }));
    global.fetch = fetchMock;
  });

  afterEach(() => {
    (global as any).fetch = undefined;
  });

  test('isPhoneReadOnly reflects the build-time flag', () => {
    expect(isPhoneReadOnly()).toBe(readOnly);
  });

  if (readOnly) {
    test('blocked mutations never reach the network and explain themselves', async () => {
      const blocked: Array<() => Promise<unknown>> = [
        // Money movement
        () => ApiClient.post('/customers/me/transfers', { amountMinor: '1000' }),
        () => ApiClient.post('/customers/me/transfer-quotes', { amountMinor: '1000' }),
        () => ApiClient.post('/customers/me/transfer-quotes/quote-1/confirm', { pin: '0000' }),
        () => ApiClient.post('/customers/me/withdrawal-commitments', { amountMinor: '1000' }),
        () => ApiClient.post('/deposits', { amountMinor: '1000' }),
        () => ApiClient.post('/withdrawals', { amountMinor: '1000' }),
        // Account mutations
        () => ApiClient.post('/customers/me/beneficiaries', { beneficiaryIdentifier: 'x' }),
        () => ApiClient.patch('/customers/me/beneficiaries/ben-1', { status: 'DELETED' }),
        () => ApiClient.patch('/customers/cust-1/preferences', { notifications: { push: true } }),
        () => ApiClient.post('/customers/me/transaction-pin', { pin: '0000' }),
        () => ApiClient.post('/customers/me/transaction-pin/change', { newPin: '0000' }),
        () => ApiClient.post('/customers/me/activation', {}),
        () => ApiClient.post('/customers/me/banking/virtual-account?walletId=w1', {}),
        () => ApiClient.post('/customers/me/banking/account-enquiry', { accountNumber: 'x' }),
        // Support writes
        () => ApiClient.post('/customers/me/support/tickets', { subject: 'x' }),
        () => ApiClient.post('/customers/me/support/tickets/t1/messages', { body: 'x' }),
        // Registration and credential mutations
        () => ApiClient.post('/customers/registration-sessions/start', { phone: 'x' }),
        () => ApiClient.post('/customers/credential-recovery/challenges', { phone: 'x' }),
        () => ApiClient.post('/customers/credential-recovery/complete', { newSecret: 'x' }),
        () => ApiClient.post('/customers/credentials/rotate', { newPassword: 'x' }),
        // KYC mutations (status/availability reads stay allowed, below)
        () => ApiClient.post('/customers/me/kyc/consent', { kind: 'BVN' }),
        () => ApiClient.post('/customers/me/kyc/verification', { identifier: 'x' }),
        // Push-token writes (push is separately disabled in preview builds)
        () => ApiClient.post('/customers/me/push-tokens', { token: 'x' }),
        () =>
          ApiClient.request('/customers/me/push-tokens', {
            method: 'DELETE',
            body: { installationId: 'x' },
          }),
        // No prefix or api/v1 smuggling past the exact-match allowlist
        () => ApiClient.post('/customers/sessions/extra', {}),
        () => ApiClient.post('/api/v1/customers/me/transfers', { amountMinor: '1000' }),
        () => ApiClient.request('/customers/me/wallets', { method: 'PUT', body: {} }),
      ];

      for (const attempt of blocked) {
        await expect(attempt()).rejects.toBeInstanceOf(PhoneReadOnlyError);
        await expect(attempt()).rejects.toMatchObject({
          code: 'PHONE_READ_ONLY',
          message: PHONE_READ_ONLY_MESSAGE,
        });
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test('reads still reach the network', async () => {
      await expect(ApiClient.get('/customers/me/wallets')).resolves.toEqual({ ok: true });
      await expect(ApiClient.get('/customers/me/dashboard')).resolves.toEqual({ ok: true });
      await expect(ApiClient.get('/customers/me/transactions')).resolves.toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      for (const [, init] of fetchMock.mock.calls) {
        expect(init.method).toBe('GET');
      }
    });

    test('session establishment/teardown and documented POST reads still work', async () => {
      await expect(
        ApiClient.post('/customers/sessions', { identifier: 'x', password: 'y' }),
      ).resolves.toEqual({ ok: true });
      await expect(ApiClient.post('/customers/sessions/logout')).resolves.toEqual({ ok: true });
      await expect(
        ApiClient.post(
          '/customers/registration-sessions/onboarding-state',
          { sessionId: 's1' },
          { registrationBearer: 'fixture' },
        ),
      ).resolves.toEqual({ ok: true });
      await expect(ApiClient.post('/customers/me/kyc/status', {})).resolves.toEqual({
        ok: true,
      });
      await expect(
        ApiClient.post('/customers/me/kyc/availability', { kind: 'BVN' }),
      ).resolves.toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(5);
    });
  } else {
    test('normal mode is unaffected: writes reach the network', async () => {
      await expect(
        ApiClient.post('/customers/me/transfers', { amountMinor: '1000' }),
      ).resolves.toEqual({ ok: true });
      await expect(
        ApiClient.patch('/customers/cust-1/preferences', { notifications: { push: false } }),
      ).resolves.toEqual({ ok: true });
      await expect(ApiClient.get('/customers/me/wallets')).resolves.toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  }

  test('banner is shown only in read-only mode', () => {
    const metrics = {
      frame: { x: 0, y: 0, width: 390, height: 844 },
      insets: { top: 47, left: 0, right: 0, bottom: 34 },
    };
    const view = render(
      <SafeAreaProvider initialMetrics={metrics}>
        <PhoneReadOnlyBanner />
      </SafeAreaProvider>,
    );
    if (readOnly) {
      expect(view.getByTestId('phone-read-only-banner')).toBeTruthy();
      expect(view.getByText('Read-only preview')).toBeTruthy();
      expect(view.getByText(PHONE_READ_ONLY_MESSAGE)).toBeTruthy();
    } else {
      expect(view.queryByTestId('phone-read-only-banner')).toBeNull();
    }
  });
});
