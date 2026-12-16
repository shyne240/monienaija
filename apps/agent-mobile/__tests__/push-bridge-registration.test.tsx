/**
 * ARENA 3 — PushNotificationBridge registration call site.
 *
 * SCOPE, STATED PLAINLY: this is a MOCKED test. It never contacts a server and never loads a
 * native module. It asserts only that the app wires `register()` to a session becoming available,
 * exactly once per (agent, session), and that it releases a retryable failure so the next attempt
 * can try again. Whether the SERVER accepts that registration is proved separately, against a real
 * Arena 22 build over real HTTP — see `.handoff/push/evidence/`.
 *
 * This test exists because the defect it now guards was real: `register()` had no call site at all,
 * so the app never created a destination. A binding client that is never called is not an
 * integration.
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
  setNotificationChannelAsync: jest.fn(async () => null),
  setNotificationHandler: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponseAsync: jest.fn(async () => null),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
  getPresentedNotificationsAsync: jest.fn(async () => []),
}));

const session = (sessionId: string) => ({
  accessToken: 'a'.repeat(40),
  tokenType: 'Bearer',
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  agentId: AGENT,
  sessionId,
});

describe('ARENA 3 — registration call site (mocked)', () => {
  let register: jest.SpyInstance;

  beforeEach(() => {
    register = jest
      .spyOn(agentPushClient, 'register')
      .mockResolvedValue({ outcome: 'REGISTERED', recovery: 'NONE' });
    jest.spyOn(agentPushClient, 'registeredAgentId').mockResolvedValue(AGENT);
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      agentId: null,
      session: null,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('registers once the session becomes available', async () => {
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({
        isAuthenticated: true,
        agentId: AGENT,
        session: session(SESSION),
      });
    });

    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith(AGENT, SESSION, { requestPermission: true });
  });

  it('does not register while signed out', () => {
    render(<PushNotificationBridge />);
    expect(register).not.toHaveBeenCalled();
  });

  it('does not re-register on an unrelated store update for the same session', async () => {
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId: AGENT, session: session(SESSION) });
    });
    // A second update that changes nothing relevant: the dedupe must hold.
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
    });
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
    });

    expect(register).toHaveBeenCalledTimes(1);
  });

  it('registers again for a new session, because the server binds the row to the session', async () => {
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId: AGENT, session: session(SESSION) });
    });
    await act(async () => {
      useAuthStore.setState({ session: session(OTHER_SESSION) });
    });

    expect(register).toHaveBeenCalledTimes(2);
    expect(register).toHaveBeenLastCalledWith(AGENT, OTHER_SESSION, { requestPermission: true });
  });

  it('registers again for a different Agent, never reusing the previous binding', async () => {
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId: AGENT, session: session(SESSION) });
    });
    await act(async () => {
      useAuthStore.setState({ agentId: OTHER_AGENT, session: session(OTHER_SESSION) });
    });

    expect(register).toHaveBeenCalledTimes(2);
    expect(register).toHaveBeenLastCalledWith(OTHER_AGENT, OTHER_SESSION, {
      requestPermission: true,
    });
  });

  it('releases a retryable failure so a later attempt can succeed', async () => {
    register.mockResolvedValueOnce({ outcome: 'NETWORK_FAILED', retryable: true });
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId: AGENT, session: session(SESSION) });
    });
    expect(register).toHaveBeenCalledTimes(1);

    // Any later store update retries, because the key was released.
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
    });
    expect(register).toHaveBeenCalledTimes(2);
  });

  it('does not retry a terminal outcome such as a denied permission', async () => {
    register.mockResolvedValueOnce({ outcome: 'PERMISSION_DENIED' });
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId: AGENT, session: session(SESSION) });
    });
    await act(async () => {
      useAuthStore.setState({ agentId: AGENT });
    });

    expect(register).toHaveBeenCalledTimes(1);
  });

  it('is inert off Android', async () => {
    // The Platform module is a plain mocked object here, so `OS` is a data property and
    // replaceProperty (not spyOn-as-getter) is the correct way to override it.
    const restore = jest.replaceProperty(Platform, 'OS', 'ios');
    render(<PushNotificationBridge />);

    await act(async () => {
      useAuthStore.setState({ isAuthenticated: true, agentId: AGENT, session: session(SESSION) });
    });

    expect(register).not.toHaveBeenCalled();
    restore.restore();
    expect(Platform.OS).toBe('android');
  });
});
