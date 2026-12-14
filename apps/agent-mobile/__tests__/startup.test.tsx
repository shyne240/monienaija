import React from 'react';
import { render, waitFor } from '@testing-library/react-native';

import App from '../App';
import { useAuthStore } from '../src/store/auth-store';
import { AGENT_SESSION_KEYS } from '../src/services/api-client';
import { SecureStorage } from '../src/services/secure-storage';

/**
 * Startup bootstrap regression tests.
 *
 * These render the REAL root `App` — not `AppNavigator` in isolation — on purpose. The defect these
 * cover was invisible to every navigator test: those tests set `isLoading` by hand, so they all
 * passed while the shipped app never called `restoreSession()` at all and therefore never left the
 * Splash route. The only way to catch a missing startup side effect is to mount the component that
 * owns startup and let the store drive the navigator.
 *
 * Route assertions reuse the convention from navigation.test.tsx: the native stack mock renders each
 * registered screen as a `mock-screen` element carrying its route `name`.
 */

jest.mock('@react-navigation/native-stack', () => {
  const mockReact = require('react');
  return {
    createNativeStackNavigator: () => {
      const Navigator = ({ children }: any) => {
        const flatten = (nodes: any): any[] => {
          let result: any[] = [];
          mockReact.Children.forEach(nodes, (node: any) => {
            if (!node) return;
            if (node.type === mockReact.Fragment) {
              result = result.concat(flatten(node.props.children));
            } else {
              result.push(node);
            }
          });
          return result;
        };
        return mockReact.createElement(mockReact.Fragment, null, flatten(children));
      };
      const Screen = ({ name, component: Component, children }: any) => {
        const label = Component?.name || Component?.displayName || name;
        return mockReact.createElement('mock-screen', {
          name,
          'component-name': label,
          hasChildren: !!children,
        });
      };
      return { Navigator, Screen };
    },
  };
});

// SafeAreaProvider's real implementation waits for a native layout event that never fires under
// jest, so it renders no children. Use the mock the library ships for exactly this case.
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@react-navigation/native', () => {
  const mockReact = require('react');
  return {
    // A pass-through container: the navigator topology is what these tests assert.
    NavigationContainer: ({ children }: any) =>
      mockReact.createElement(mockReact.Fragment, null, children),
    // A088: `App` creates a container ref for the post-sign-in recovery redirect. The real factory
    // returns a ref whose `isReady()` is false until a container mounts; here we return the same
    // shape with `isReady()` false, so the recovery hook retries and never navigates — which is
    // correct for these startup assertions and keeps the mock faithful in shape.
    createNavigationContainerRef: () => ({ isReady: () => false, navigate: jest.fn() }),
    useNavigation: () => ({ navigate: jest.fn() }),
  };
});

describe('App startup: session restore bootstrap', () => {
  const liveSession = () => ({
    accessToken: 'agent-session-token-1',
    tokenType: 'Bearer',
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    agentId: 'agent-1',
    sessionId: 'session-uuid-1',
  });

  async function clearPersistedSession() {
    await SecureStorage.remove(AGENT_SESSION_KEYS.token);
    await SecureStorage.remove(AGENT_SESSION_KEYS.agentId);
    await SecureStorage.remove(AGENT_SESSION_KEYS.sessionData);
  }

  beforeEach(async () => {
    await clearPersistedSession();
    useAuthStore.setState({
      isAuthenticated: false,
      // The shipped store initialises `isLoading: true`; mirror that here so the test starts from
      // the same state the app actually boots with.
      isLoading: true,
      session: null,
      agentId: null,
      pendingRotation: null,
      error: null,
    });
  });

  function routeNames() {
    const { root } = render(<App />);
    return (root.findAllByType('mock-screen') as any[]).map((s) => s.props.name);
  }

  test('a signed-out launch settles on Sign In instead of hanging on Splash', async () => {
    // No persisted session: restore finds nothing and must still clear isLoading.
    const { root } = render(<App />);

    await waitFor(() => {
      const names = (root.findAllByType('mock-screen') as any[]).map((s) => s.props.name);
      expect(names).toEqual(['Login']);
    });
    expect(useAuthStore.getState().isLoading).toBe(false);
  });

  test('a valid stored session restores the agent workspace without any bootstrap shim', async () => {
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'agent-session-token-1');
    await SecureStorage.set(AGENT_SESSION_KEYS.agentId, 'agent-1');
    await SecureStorage.set(AGENT_SESSION_KEYS.sessionData, JSON.stringify(liveSession()));

    const { root } = render(<App />);

    await waitFor(() => {
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
    });
    await waitFor(() => {
      const names = (root.findAllByType('mock-screen') as any[]).map((s) => s.props.name);
      expect(names[0]).toBe('Home');
      expect(names).not.toContain('Splash');
      expect(names).not.toContain('Login');
    });
    expect(useAuthStore.getState().isLoading).toBe(false);
  });

  test('an expired stored session fails closed to Sign In and is purged', async () => {
    await SecureStorage.set(AGENT_SESSION_KEYS.token, 'stale-token');
    await SecureStorage.set(AGENT_SESSION_KEYS.agentId, 'agent-1');
    await SecureStorage.set(
      AGENT_SESSION_KEYS.sessionData,
      JSON.stringify({ ...liveSession(), expiresAt: new Date(Date.now() - 60_000).toISOString() }),
    );

    const { root } = render(<App />);

    await waitFor(() => {
      const names = (root.findAllByType('mock-screen') as any[]).map((s) => s.props.name);
      expect(names).toEqual(['Login']);
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    // Restoring an expired session must not leave credentials behind.
    expect(await SecureStorage.get(AGENT_SESSION_KEYS.token)).toBeNull();
    expect(await SecureStorage.get(AGENT_SESSION_KEYS.sessionData)).toBeNull();
  });

  test('restore runs exactly once for a single mount', async () => {
    const restoreSpy = jest.spyOn(useAuthStore.getState(), 'restoreSession');
    render(<App />);

    await waitFor(() => {
      expect(useAuthStore.getState().isLoading).toBe(false);
    });
    expect(restoreSpy).toHaveBeenCalledTimes(1);
    restoreSpy.mockRestore();
  });

  // Guard against the regression that made this file necessary: if someone removes the hook call
  // from App, the first assertion (Splash → Login) hangs and the suite fails.
  test('routeNames helper sanity: a still-loading store shows Splash', () => {
    // Explicitly not restored — proves the Splash branch is genuinely reachable, so the passing
    // assertions above mean "restore cleared it" rather than "Splash never renders".
    useAuthStore.setState({ isLoading: true });
    expect(routeNames()).toEqual(['Splash']);
  });
});
