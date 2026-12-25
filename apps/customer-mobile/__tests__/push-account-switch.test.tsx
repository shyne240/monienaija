import { act, renderHook, waitFor } from '@testing-library/react-native';

import { decidePushNavigation } from '../src/services/push-navigation';
import { pushNotifications } from '../src/services/push-notifications';
import { usePushNotifications } from '../src/hooks/use-push-notifications';
import { useAuthStore } from '../src/store/auth-store';

/**
 * ARENA 22 — a notification that outlived the account it was produced for.
 *
 * The dangerous case is not "tapped after logout" (there is no session, so the tap is dropped).
 * It is "A's notification is still in the tray, B signs in on the same handset, then the stale
 * notification is tapped while B is authenticated". The app must never present A's message as
 * though it belonged to B, and the device must be re-registered for B.
 */

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args) }),
}));

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
}));

jest.mock('../src/services/push-notifications', () => ({
  pushNotifications: {
    register: jest.fn(async () => ({ outcome: 'REGISTERED' })),
    beforeCustomerSignOut: jest.fn(async () => ({ revoked: true, pending: false })),
    startTokenRefreshListener: jest.fn(async () => () => undefined),
    subscribeToConsentChanges: jest.fn(() => () => undefined),
    redeemPendingRevocation: jest.fn(async () => ({ outcome: 'NONE' })),
    currentRegistrationLink: jest.fn(async () => 'LINK-FOR-CURRENT-LOGIN'),
  },
}));

jest.mock('../src/services/push-identity', () => ({
  ...jest.requireActual('../src/services/push-identity'),
  clearDisplayedNotifications: jest.fn(async () => undefined),
  rememberRegistrationLink: jest.fn(async () => undefined),
}));

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), request: jest.fn(), delete: jest.fn() },
  onCustomerSessionExpired: jest.fn(),
}));

const CUSTOMER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CUSTOMER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const register = pushNotifications.register as unknown as jest.Mock;

function signIn(customerId: string) {
  act(() => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      customerId,
      session: {
        accessToken: `token-${customerId.slice(0, 1)}`,
        sessionId: `session-${customerId.slice(0, 1)}`,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        customerId,
        audience: 'customer-api',
      },
    });
  });
}

describe('ARENA 22 — stale notification after an account switch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({ isAuthenticated: false, isLoading: false, customerId: null });
  });

  it('re-registers this installation for each customer in turn, never reusing the previous identity', async () => {
    const view = renderHook(() => usePushNotifications());

    signIn(CUSTOMER_A);
    view.rerender(undefined);
    await waitFor(() =>
      expect(register).toHaveBeenCalledWith(CUSTOMER_A, {
        requestPermission: false,
        isCurrent: expect.any(Function),
        customerSession: { accessToken: 'token-a', isCurrent: expect.any(Function) },
      }),
    );

    // Account switch on the same handset.
    signIn(CUSTOMER_B);
    view.rerender(undefined);
    await waitFor(() =>
      expect(register).toHaveBeenCalledWith(CUSTOMER_B, {
        requestPermission: false,
        isCurrent: expect.any(Function),
        customerSession: { accessToken: 'token-b', isCurrent: expect.any(Function) },
      }),
    );

    // Both registrations happened, in order, each with the customer that was signed in at the time.
    expect(register.mock.calls.map((call) => call[0])).toEqual([CUSTOMER_A, CUSTOMER_B]);
  });

  it('removes a listener that finishes starting after logout', async () => {
    let finish!: (stop: () => void) => void;
    const stop = jest.fn();
    const start = pushNotifications.startTokenRefreshListener as jest.Mock;
    start.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    signIn(CUSTOMER_A);
    const view = renderHook(() => usePushNotifications());
    await waitFor(() => expect(start).toHaveBeenCalled());
    act(() => useAuthStore.setState({ isAuthenticated: false, customerId: null }));
    view.rerender(undefined);
    await act(async () => {
      finish(stop);
      await Promise.resolve();
    });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('does not register at all while signed out', async () => {
    renderHook(() => usePushNotifications());
    await act(async () => {
      await Promise.resolve();
    });
    expect(register).not.toHaveBeenCalled();
  });

  it("a stale tap carries no identity, so the destination must resolve with B's own session", () => {
    signIn(CUSTOMER_B);
    const aPayload = {
      eventType: 'transfer.completed',
      target: 'TRANSACTION_DETAIL',
      deliveryId: 'delivery-owned-by-a',
      reference: 'MN-A-0001',
    };

    const decision = decidePushNavigation(aPayload, { isAuthenticated: true });

    // The payload supplies a route parameter and nothing else.
    expect(decision.route).toEqual({
      screen: 'TransactionDetail',
      params: { transactionId: 'MN-A-0001' },
    });
    // No field in the envelope could identify, authenticate as, or scope to customer A.
    const serialized = JSON.stringify(aPayload);
    expect(serialized).not.toContain('customerId');
    expect(serialized).not.toContain('accessToken');
    expect(serialized).not.toContain('sessionId');
    expect(serialized).not.toContain(CUSTOMER_A);
    // The handler never navigated by itself during this assertion: navigation is the caller's act,
    // and the decision object is the whole of what it is allowed to ask for.
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('a stale tap while signed out is dropped entirely, so nothing renders at all', () => {
    const decision = decidePushNavigation(
      { target: 'TRANSACTION_DETAIL', reference: 'MN-A-0001' },
      { isAuthenticated: useAuthStore.getState().isAuthenticated },
    );
    expect(decision.navigate).toBe(false);
    expect(decision.route).toBeNull();
    expect(decision.droppedReason).toBe('UNAUTHENTICATED');
  });
});

describe('ARENA 22 — foreground presentation is gated on the current registration', () => {
  /**
   * Foreground presentation is an APPLICATION decision, not a platform limitation. Android gives
   * the handler the notification and we choose the answer, so signing out or switching accounts
   * must suppress it.
   */
  async function installedHandler() {
    const { Platform } = require('react-native') as { Platform: { OS: string } };
    Platform.OS = 'android';
    renderHook(() => usePushNotifications());
    const Notifications = jest.requireMock('expo-notifications') as {
      setNotificationHandler: jest.Mock;
    };
    await waitFor(() => expect(Notifications.setNotificationHandler).toHaveBeenCalled());
    const config = Notifications.setNotificationHandler.mock.calls[0]![0] as {
      handleNotification: (n: unknown) => Promise<Record<string, boolean>>;
    };
    return (data: unknown) => config.handleNotification({ request: { content: { data } } });
  }

  function notificationWith(link: string | null) {
    return {
      eventType: 'transfer.completed',
      target: 'TRANSACTIONS',
      deliveryId: 'delivery-1',
      ...(link ? { registrationLink: link } : {}),
    };
  }

  it('suppresses the alert entirely while signed out', async () => {
    const show = await installedHandler();
    useAuthStore.setState({ isAuthenticated: false, isLoading: false, customerId: null });
    const behaviour = await show(notificationWith('LINK-FOR-CURRENT-LOGIN'));
    expect(behaviour.shouldShowAlert).toBe(false);
  });

  it('suppresses a notification belonging to an earlier registration (different link)', async () => {
    const show = await installedHandler();
    signIn(CUSTOMER_B);
    // The payload is for the previous login on this handset, not the one signed in now.
    const behaviour = await show(notificationWith('LINK-FROM-THE-PREVIOUS-LOGIN'));
    expect(behaviour.shouldShowAlert).toBe(false);
  });

  it('presents a notification that matches the current registration', async () => {
    const show = await installedHandler();
    signIn(CUSTOMER_B);
    const behaviour = await show(notificationWith('LINK-FOR-CURRENT-LOGIN'));
    expect(behaviour.shouldShowAlert).toBe(true);
  });

  it('suppresses an unlinked notification it cannot attribute to the current account', async () => {
    const show = await installedHandler();
    signIn(CUSTOMER_B);
    const behaviour = await show(notificationWith(null));
    expect(behaviour.shouldShowAlert).toBe(false);
  });
});

describe('ARENA 22 — account switch clears what the previous account left behind', () => {
  it('dismisses every displayed notification and resets the badge', async () => {
    const { clearDisplayedNotifications } = jest.requireActual<
      typeof import('../src/services/push-identity')
    >('../src/services/push-identity');
    const fake = {
      dismissAllNotificationsAsync: jest.fn(async () => undefined),
      setBadgeCountAsync: jest.fn(async () => true),
    };
    await clearDisplayedNotifications(fake);
    expect(fake.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
    expect(fake.setBadgeCountAsync).toHaveBeenCalledWith(0);
  });

  it('never throws when the platform module cannot dismiss, so sign-out still completes', async () => {
    const { clearDisplayedNotifications } = jest.requireActual<
      typeof import('../src/services/push-identity')
    >('../src/services/push-identity');
    const failing = {
      dismissAllNotificationsAsync: jest.fn(async () => {
        throw new Error('unavailable');
      }),
      setBadgeCountAsync: jest.fn(async (): Promise<boolean> => {
        throw new Error('unavailable');
      }),
    };
    await expect(clearDisplayedNotifications(failing)).resolves.toBeUndefined();
  });

  it('the sign-out path invokes the cleanup (so the previous account leaves nothing behind)', async () => {
    const identity = jest.requireMock('../src/services/push-identity') as {
      clearDisplayedNotifications: jest.Mock;
    };
    const { pushNotifications: real } = jest.requireActual<
      typeof import('../src/services/push-notifications')
    >('../src/services/push-notifications');
    await real.beforeCustomerSignOut(null);
    expect(identity.clearDisplayedNotifications).toHaveBeenCalled();
  });
});
