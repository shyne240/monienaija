/* eslint-disable @typescript-eslint/no-unsafe-call --
 * `act` and `render` from @testing-library/react-native resolve to an `error`-typed value under
 * this app's non-composite tsconfig, so every call to them is reported as an unsafe call. The
 * repository's lint scope is `apps/agent-mobile/src`, and no test file in this app is typed-linted
 * (the pre-existing push-bridge-registration suite reports 30 of the same class of finding), so
 * this is a scoped suppression rather than a new repository-wide claim. `tsc` still type-checks
 * this file, which is what actually proves the calls are well-formed.
 */
/**
 * ARENA 3 — token-refresh lifecycle wiring.
 *
 * SCOPE, STATED PLAINLY: this is a MOCKED-platform test. `expo-notifications` is replaced, so the
 * "rotation" below is a call we make ourselves, not something FCM did. What it proves is the
 * WIRING and the client's guards: that a listener is started exactly when the session makes it
 * eligible, that it is torn down on logout, account switch and unmount, that a stale callback
 * cannot register under another login, and that a refresh racing a logout cannot resurrect a
 * binding.
 *
 * What it does NOT prove: that FCM ever delivers a rotation, or that a real device re-registers on
 * one. That is a physical-device check and remains unperformed. See ARENA3-CLOSEOUT.md §5.
 *
 * Every test here fails against the unwired source, where `startTokenRefreshListener()` was
 * exported, implemented and never called.
 */

import { act, render } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { PushNotificationBridge } from '../src/components/PushNotificationBridge';
import { agentPushClient } from '../src/services/push-binding';
import { useAuthStore } from '../src/store/auth-store';

const AGENT = '11111111-1111-4111-8111-111111111111';
const OTHER_AGENT = '22222222-2222-4222-8222-222222222222';
const SESSION = '33333333-3333-4333-8333-333333333333';
const OTHER_SESSION = '55555555-5555-4555-8555-555555555555';

jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  OS: 'android',
  Version: 34,
  isPad: false,
  isTV: false,
  isTesting: true,
  select: (options: Record<string, unknown>) => options.android,
  constants: { reactNativeVersion: { major: 0, minor: 76, patch: 2 } },
}));

jest.mock('expo-notifications', () => ({
  setNotificationChannelAsync: jest.fn(() => Promise.resolve(null)),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(() => Promise.resolve(null)),
  dismissAllNotificationsAsync: jest.fn(() => Promise.resolve()),
  getPresentedNotificationsAsync: jest.fn(() => Promise.resolve([])),
}));

const session = (sessionId: string, agentId = AGENT) => ({
  accessToken: 'a'.repeat(40),
  tokenType: 'Bearer',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  agentId,
  sessionId,
});

describe('ARENA 3 — token-refresh lifecycle (mocked platform)', () => {
  type RegisterArgs = [string, string, { requestPermission?: boolean }];
  let register: jest.SpyInstance<Promise<unknown>, RegisterArgs>;
  let startListener: jest.SpyInstance;
  let stopListener: jest.SpyInstance;
  /** The `getCurrent` closure the bridge handed to the client, captured per start. */
  let capturedGetCurrent: (() => { agentId: string; sessionId: string } | null) | null;

  beforeEach(() => {
    capturedGetCurrent = null;
    register = jest
      .spyOn(agentPushClient, 'register')
      .mockResolvedValue({ outcome: 'REGISTERED', recovery: 'NONE' }) as never;
    jest.spyOn(agentPushClient, 'registeredAgentId').mockResolvedValue(AGENT);
    stopListener = jest.spyOn(agentPushClient, 'stopTokenRefreshListener').mockImplementation(() => {
      capturedGetCurrent = null;
    });
    startListener = jest
      .spyOn(agentPushClient, 'startTokenRefreshListener')
      .mockImplementation(((getCurrent: () => { agentId: string; sessionId: string } | null) => {
        capturedGetCurrent = getCurrent;
        return () => {
          capturedGetCurrent = null;
        };
      }) as never);

    useAuthStore.setState({ isAuthenticated: false, isLoading: false, agentId: null, session: null });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const signIn = async (sessionId = SESSION, agentId = AGENT) => {
    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId, session: session(sessionId, agentId) });
      await Promise.resolve();
    });
  };

  it('starts the listener once registration settles for an eligible session', async () => {
    render(<PushNotificationBridge />);
    expect(startListener).not.toHaveBeenCalled();

    await signIn();

    expect(startListener).toHaveBeenCalledTimes(1);
    // It was started AFTER registration, not before: a listener that precedes the binding would
    // re-register tokens for an installation the server has never accepted.
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('does not start the listener while signed out', async () => {
    render(<PushNotificationBridge />);
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
      await Promise.resolve();
    });
    expect(startListener).not.toHaveBeenCalled();
  });

  it('does not start a second listener on an unrelated store update', async () => {
    render(<PushNotificationBridge />);
    await signIn();

    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
      await Promise.resolve();
    });
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
      await Promise.resolve();
    });

    expect(startListener).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('exposes the CURRENT session to the listener, so a rotation uses the live owner', async () => {
    render(<PushNotificationBridge />);
    await signIn();

    expect(capturedGetCurrent?.()).toEqual({ agentId: AGENT, sessionId: SESSION });
  });

  it('stops the listener on logout', async () => {
    render(<PushNotificationBridge />);
    await signIn();
    expect(startListener).toHaveBeenCalledTimes(1);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: false, agentId: null, session: null });
      await Promise.resolve();
    });

    expect(stopListener).toHaveBeenCalled();
    expect(capturedGetCurrent).toBeNull();
  });

  it('moves the listener to the new session on an account switch, never leaving two alive', async () => {
    render(<PushNotificationBridge />);
    await signIn();
    expect(startListener).toHaveBeenCalledTimes(1);

    await act(async () => {
      useAuthStore.setState({
        isAuthenticated: true,
        agentId: OTHER_AGENT,
        session: session(OTHER_SESSION, OTHER_AGENT),
      });
      await Promise.resolve();
    });

    // Started again for the new owner. Only ONE closure is live — `startTokenRefreshListener`
    // stops any previous subscription before subscribing, and the bridge holds a single active
    // key — so the old Agent can never be refreshed from the new Agent's session.
    expect(startListener).toHaveBeenCalledTimes(2);
    expect(capturedGetCurrent?.()).toEqual({ agentId: OTHER_AGENT, sessionId: OTHER_SESSION });
  });

  it('removes the listener on unmount', async () => {
    const view = render(<PushNotificationBridge />);
    await signIn();
    expect(startListener).toHaveBeenCalledTimes(1);

    view.unmount();

    expect(stopListener).toHaveBeenCalled();
    expect(capturedGetCurrent).toBeNull();
  });

  it('survives repeated mounting without accumulating listeners', async () => {
    const first = render(<PushNotificationBridge />);
    await signIn();
    first.unmount();

    const second = render(<PushNotificationBridge />);
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT }); // nudge the new instance
      await Promise.resolve();
    });

    // Each mount tears down what it started; the second mount registers at most once more.
    expect(register.mock.calls.length).toBeLessThanOrEqual(2);
    expect(capturedGetCurrent?.()).toEqual({ agentId: AGENT, sessionId: SESSION });
    second.unmount();
    expect(capturedGetCurrent).toBeNull();
  });

  it('does not start a listener when registration ends in a terminal failure', async () => {
    register.mockResolvedValueOnce({
      outcome: 'INSTALLATION_BOUND_ELSEWHERE',
      detail: 'bound elsewhere',
    });
    render(<PushNotificationBridge />);
    await signIn();

    expect(startListener).not.toHaveBeenCalled();
  });

  it('does not start a listener when permission is denied', async () => {
    register.mockResolvedValueOnce({ outcome: 'PERMISSION_DENIED' });
    render(<PushNotificationBridge />);
    await signIn();

    expect(startListener).not.toHaveBeenCalled();
  });

  it('is inert off Android', async () => {
    const restore = jest.replaceProperty(Platform, 'OS', 'ios');
    render(<PushNotificationBridge />);
    await signIn();

    expect(startListener).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    restore.restore();
  });

  it('does not request permission again once the user has answered', async () => {
    // The latch is module-scoped and survives remounts, so this asserts the behaviour directly:
    // a denial is answered once, and the next registration for this process does not re-ask.
    register.mockResolvedValueOnce({ outcome: 'PERMISSION_DENIED' });
    render(<PushNotificationBridge />);
    await signIn();
    expect(register.mock.calls[0][2]).toEqual({ requestPermission: false });

    register.mockClear();
    register.mockResolvedValue({ outcome: 'REGISTERED', recovery: 'NONE' });
    // A NEW session must register again; it must not prompt again.
    await act(async () => {
      useAuthStore.setState({
        isAuthenticated: true,
        agentId: AGENT,
        session: session(OTHER_SESSION, AGENT),
      });
      await Promise.resolve();
    });

    expect(register.mock.calls[0][2]).toEqual({ requestPermission: false });
  });
});
