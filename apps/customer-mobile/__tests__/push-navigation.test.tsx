import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import { decidePushNavigation, isNotificationTap } from '../src/services/push-navigation';
import {
  NotificationsScreen,
  channelLabel,
} from '../src/screens/authenticated/NotificationsScreen';
import { ApiClient } from '../src/services/api-client';

/**
 * ARENA 22 — a push tap is navigation only.
 *
 * The payload is treated as an untrusted hint: these tests pin the closed allowlist, the
 * unauthenticated behaviour, the reference rule, and the fact that the destination screen loads
 * its content from the API rather than rendering anything out of the push payload.
 */

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), request: jest.fn(), delete: jest.fn() },
}));

const api = ApiClient as unknown as { get: jest.Mock };

jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: () => void) => {
    const mockReact = require('react');
    mockReact.useEffect(callback, [callback]);
  },
  useNavigation: () => ({ navigate: jest.fn() }),
}));

describe('push navigation decisions', () => {
  it('drops a tap entirely when the customer is not signed in', () => {
    const decision = decidePushNavigation({ target: 'TRANSACTIONS' }, { isAuthenticated: false });
    expect(decision).toEqual({
      navigate: false,
      route: null,
      droppedReason: 'UNAUTHENTICATED',
    });
  });

  it('routes the four supported targets', () => {
    const context = { isAuthenticated: true };
    expect(decidePushNavigation({ target: 'TRANSACTIONS' }, context).route).toEqual({
      screen: 'Transactions',
    });
    expect(decidePushNavigation({ target: 'SUPPORT' }, context).route).toEqual({
      screen: 'Support',
    });
    expect(decidePushNavigation({ target: 'KYC_STATUS' }, context).route).toEqual({
      screen: 'KycStatus',
    });
    expect(decidePushNavigation({ target: 'INBOX' }, context).route).toEqual({
      screen: 'Notifications',
    });
  });

  it('sends an unknown or absent target to the inbox rather than an arbitrary route', () => {
    const context = { isAuthenticated: true };
    for (const data of [
      { target: 'WALLET_TRANSFER_SUBMIT' },
      { target: undefined },
      null,
      undefined,
      { target: 42 },
    ]) {
      const decision = decidePushNavigation(data as never, context);
      expect(decision.route).toEqual({ screen: 'Notifications' });
      expect(decision.droppedReason).toBe('UNKNOWN_TARGET');
    }
  });

  it('opens a transaction detail only for a bounded public reference', () => {
    const context = { isAuthenticated: true };
    expect(
      decidePushNavigation({ target: 'TRANSACTION_DETAIL', reference: 'MN-2026-0001' }, context)
        .route,
    ).toEqual({ screen: 'TransactionDetail', params: { transactionId: 'MN-2026-0001' } });

    for (const reference of [
      undefined,
      '',
      'has space',
      'a'.repeat(65),
      'https://evil.example/x',
      '<script>',
    ]) {
      const decision = decidePushNavigation({ target: 'TRANSACTION_DETAIL', reference }, context);
      expect(decision.route).toEqual({ screen: 'Notifications' });
      expect(decision.droppedReason).toBe('MISSING_REFERENCE');
    }
  });

  it('ignores a dismissal or a custom action', () => {
    expect(
      isNotificationTap({ actionIdentifier: 'expo.modules.notifications.actions.DEFAULT' }),
    ).toBe(true);
    expect(
      isNotificationTap({ actionIdentifier: 'expo.modules.notifications.actions.DISMISSED' }),
    ).toBe(false);
    expect(isNotificationTap({ actionIdentifier: 'MARK_READ' })).toBe(false);
  });
});

describe('notification history screen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('renders the inbox from the authenticated API and labels channels without provider detail', async () => {
    api.get.mockResolvedValue({
      items: [
        {
          id: 'd1',
          type: 'transfer.completed',
          category: 'TRANSFER',
          title: 'Transfer Completed',
          message: 'Your transfer of NGN 1,000.00 was completed.',
          createdAt: '2026-12-11T10:00:00.000Z',
          reference: 'MN-2026-0001',
          channel: 'PUSH',
          status: 'AVAILABLE',
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNextPage: false },
    });

    const screen = render(<NotificationsScreen />);

    await waitFor(() => expect(screen.getByText('Transfer Completed')).toBeTruthy());
    // The full, unmasked wording comes from the API — not from the lock-screen payload.
    expect(screen.getByText('Your transfer of NGN 1,000.00 was completed.')).toBeTruthy();
    expect(screen.getByText('App notification')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/customers/me/notifications?page=1&limit=20');
    expect(channelLabel('SMS')).toBe('SMS');
    expect(channelLabel('EMAIL')).toBe('Email');
    expect(channelLabel('WHATEVER')).toBe('Notification');
  });

  it('shows an honest empty state and an honest error state', async () => {
    api.get.mockResolvedValueOnce({
      items: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNextPage: false },
    });
    const empty = render(<NotificationsScreen />);
    await waitFor(() =>
      expect(
        empty.getByText(
          'You have no notifications yet. Transaction and support updates will appear here.',
        ),
      ).toBeTruthy(),
    );

    api.get.mockRejectedValueOnce(new Error('offline'));
    const failed = render(<NotificationsScreen />);
    await waitFor(() =>
      expect(
        failed.getByText('Could not load your notifications. Pull down to try again.'),
      ).toBeTruthy(),
    );
  });
});

describe('ARENA 22 — taps after logout, session expiry or account switch', () => {
  const payload = {
    eventType: 'transfer.completed',
    target: 'TRANSACTION_DETAIL',
    deliveryId: 'delivery-1',
    reference: 'MN-2026-0002',
  };

  it('a tap that arrives after logout is dropped, not routed into an authenticated screen', () => {
    // `logout()` and the session-expiry listener both set isAuthenticated=false; the tap handler
    // reads that state at the moment of the tap, so a stale lock-screen notification cannot open
    // a receipt for whoever is holding the handset.
    const decision = decidePushNavigation(payload, { isAuthenticated: false });
    expect(decision.navigate).toBe(false);
    expect(decision.route).toBeNull();
    expect(decision.droppedReason).toBe('UNAUTHENTICATED');
  });

  it('a tap after session expiry is dropped for the same reason', () => {
    const decision = decidePushNavigation(payload, { isAuthenticated: false });
    expect(decision.navigate).toBe(false);
  });

  it('the same tap routes normally once the legitimate customer signs back in', () => {
    const decision = decidePushNavigation(payload, { isAuthenticated: true });
    expect(decision.route).toEqual({
      screen: 'TransactionDetail',
      params: { transactionId: 'MN-2026-0002' },
    });
  });

  it('a payload from the previous account carries no identity and cannot select a customer', () => {
    // The envelope has no customer id field at all: an old payload cannot address the new user's
    // data, because the destination screen scopes every read to the current session.
    const decision = decidePushNavigation(payload, { isAuthenticated: true });
    const serialized = JSON.stringify(decision);
    expect(serialized).not.toContain('customerId');
    expect(serialized).not.toContain('accessToken');
    expect(serialized).not.toContain('token');
  });
});

describe('ARENA 22 — lock-screen content and inbox authorization', () => {
  beforeEach(() => jest.clearAllMocks());

  it('renders only what the API returns for the signed-in customer; the payload is never rendered', async () => {
    (ApiClient as unknown as { get: jest.Mock }).get.mockResolvedValue({
      items: [
        {
          id: 'd1',
          type: 'transfer.completed',
          category: 'TRANSFER',
          title: 'Transfer Completed',
          message: 'Your transfer of NGN 1,000.00 was completed.',
          createdAt: '2026-12-11T10:00:00.000Z',
          reference: 'MN-2026-0001',
          channel: 'PUSH',
          status: 'AVAILABLE',
        },
      ],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNextPage: false },
    });

    const screen = render(<NotificationsScreen />);
    await waitFor(() => expect(screen.getByText('Transfer Completed')).toBeTruthy());

    // The inbox is the authoritative, unmasked view …
    expect(screen.getByText('Your transfer of NGN 1,000.00 was completed.')).toBeTruthy();
    // … and it always reads from the authenticated endpoint with the session, never from a payload.
    expect(ApiClient.get).toHaveBeenCalledWith('/customers/me/notifications?page=1&limit=20');
  });

  it('an unauthorized inbox read renders an error and no invented content', async () => {
    (ApiClient as unknown as { get: jest.Mock }).get.mockRejectedValue(
      Object.assign(new Error('Customer authentication required'), { status: 401 }),
    );
    const screen = render(<NotificationsScreen />);
    await waitFor(() =>
      expect(
        screen.getByText('Could not load your notifications. Pull down to try again.'),
      ).toBeTruthy(),
    );
    expect(screen.queryByText('Transfer Completed')).toBeNull();
  });
});

describe('ARENA 22 — stale-account taps are rejected before navigation', () => {
  const CURRENT = 'LINK-FOR-THE-SIGNED-IN-LOGIN';

  it('drops a tap whose link belongs to a previous registration', () => {
    const decision = decidePushNavigation(
      {
        target: 'TRANSACTION_DETAIL',
        reference: 'MN-A-0001',
        registrationLink: 'LINK-FROM-THE-PREVIOUS_LOGIN',
      },
      { isAuthenticated: true, currentRegistrationLink: CURRENT },
    );
    expect(decision.navigate).toBe(false);
    expect(decision.route).toBeNull();
    expect(decision.droppedReason).toBe('STALE_REGISTRATION');
  });

  it('drops an unlinked tap while a link is held (cannot be attributed to this account)', () => {
    const decision = decidePushNavigation(
      { target: 'TRANSACTIONS' },
      { isAuthenticated: true, currentRegistrationLink: CURRENT },
    );
    expect(decision.navigate).toBe(false);
    expect(decision.droppedReason).toBe('STALE_REGISTRATION');
  });

  it('allows a tap that matches the current registration', () => {
    const decision = decidePushNavigation(
      { target: 'TRANSACTIONS', registrationLink: CURRENT },
      { isAuthenticated: true, currentRegistrationLink: CURRENT },
    );
    expect(decision.navigate).toBe(true);
    expect(decision.route).toEqual({ screen: 'Transactions' });
    expect(decision.droppedReason).toBeUndefined();
  });

  it('still drops everything while signed out, even with a matching link', () => {
    const decision = decidePushNavigation(
      { target: 'TRANSACTIONS', registrationLink: CURRENT },
      { isAuthenticated: false, currentRegistrationLink: CURRENT },
    );
    expect(decision.navigate).toBe(false);
    expect(decision.droppedReason).toBe('UNAUTHENTICATED');
  });

  it('keeps authentication-only behaviour when no link is available (no regression)', () => {
    const decision = decidePushNavigation({ target: 'SUPPORT' }, { isAuthenticated: true });
    expect(decision.navigate).toBe(true);
    expect(decision.route).toEqual({ screen: 'Support' });
  });
});
