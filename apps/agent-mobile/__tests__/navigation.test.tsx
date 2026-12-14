import React from 'react';
import { render } from '@testing-library/react-native';
import { AppNavigator } from '../src/navigation/AppNavigator';
import { useAuthStore } from '../src/store/auth-store';

// Render registered screens as named mock elements for route assertions
// (mirrors the customer-mobile navigation test convention). A View root is
// required: a Fragment root exposes only its first child to findAll* in this
// RNTL line, which silently makes multi-screen assertions vacuous.
jest.mock('@react-navigation/native-stack', () => {
  const mockReact = require('react');
  return {
    createNativeStackNavigator: () => {
      const Navigator = (props: any) => {
        const { children } = props;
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
        // NOTE: a Fragment ROOT exposes only its first child to
        // ReactTestInstance.findAll* in this RNTL line (verified directly), which
        // silently made multi-screen assertions vacuous. A View root walks
        // correctly, so every registered screen is observable.
        const { View } = require('react-native');
        return mockReact.createElement(View, { testID: 'mock-navigator' }, flatten(children));
      };
      const Screen = ({ name, component: Component, children }: any) => {
        const label = Component?.name || Component?.displayName || name;
        return mockReact.createElement('mock-screen', {
          name,
          'component-name': label,
          hasChildren: !!children,
        });
      };
      return {
        Navigator,
        Screen,
      };
    },
  };
});

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));

describe('AppNavigator routing (foundation)', () => {
  beforeEach(() => {
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      agentId: null,
      pendingRotation: null,
      error: null,
      pendingRecoveryLanding: false,
    });
  });

  function screenNames() {
    const { root } = render(<AppNavigator />);
    return (root.findAllByType('mock-screen') as any[]).map((s) => s.props.name);
  }

  test('app initialization: session restore keeps the app on the splash route', () => {
    useAuthStore.setState({ isLoading: true });
    expect(screenNames()).toEqual(['Splash']);
  });

  test('unauthenticated: login is the only route', () => {
    expect(screenNames()).toEqual(['Login']);
  });

  test('pending mandatory rotation gates the app onto RotateCredential only', () => {
    useAuthStore.setState({ pendingRotation: { agentId: 'agent-1' } });
    expect(screenNames()).toEqual(['RotateCredential']);
  });

  test('authenticated: home stack; login and rotation routes are removed', () => {
    useAuthStore.setState({
      isAuthenticated: true,
      agentId: 'agent-1',
      session: {
        accessToken: 't',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        agentId: 'agent-1',
        sessionId: 's',
      },
    });
    const names = screenNames();
    expect(names[0]).toBe('Home');
    expect(names).not.toContain('Login');
    expect(names).not.toContain('RotateCredential');
    expect(names).not.toContain('Splash');
    // Ordinary sign-in: no recovery landing — Home is the first (landing) screen.
    expect(names).not.toContain('PendingOperationRecovery');
  });

  test('ARENA 3 A088: recovery landing declares PendingOperationRecovery as the first screen', () => {
    useAuthStore.setState({
      isAuthenticated: true,
      pendingRecoveryLanding: true,
      agentId: 'agent-1',
      session: {
        accessToken: 't',
        tokenType: 'Bearer',
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        agentId: 'agent-1',
        sessionId: 's',
      },
    });
    const names = screenNames();
    // The allowlisted destination is declared FIRST — the same landing mechanism
    // that puts an ordinary sign-in on Home puts this one on the recovery check.
    expect(names[0]).toBe('PendingOperationRecovery');
    expect(names).toContain('Home');
    expect(names).toContain('WalletToCash');
  });

});
