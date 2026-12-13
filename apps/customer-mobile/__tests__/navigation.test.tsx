import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { AppNavigator } from '../src/navigation/AppNavigator';
import { WelcomeScreen } from '../src/screens/unauthenticated/WelcomeScreen';
import { useAuthStore } from '../src/store/auth-store';

// Mock navigation components to make it safe to run in node jest tests
jest.mock('@react-navigation/native-stack', () => {
  const mockReact = require('react');
  return {
    createNativeStackNavigator: () => {
      const Navigator = ({ children }: any) =>
        mockReact.createElement(mockReact.Fragment, null, children);
      const Screen = ({ name, component: Component }: any) => {
        // Return a mock element with custom fields for assertions
        return mockReact.createElement('mock-screen', {
          name,
          'component-name': Component.name || Component.displayName,
        });
      };
      return {
        Navigator,
        Screen,
      };
    },
  };
});

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => {
  return {
    useNavigation: () => ({
      navigate: mockNavigate,
    }),
  };
});

describe('Navigation flow tests', () => {
  beforeEach(() => {
    mockNavigate.mockClear();
  });

  test('WelcomeScreen routes Log In to Login and Create New Wallet to Registration', () => {
    const { getByText } = render(<WelcomeScreen />);

    fireEvent.press(getByText('Sign in'));
    expect(mockNavigate).toHaveBeenCalledWith('Login');

    mockNavigate.mockClear();
    fireEvent.press(getByText('Create account'));
    expect(mockNavigate).toHaveBeenCalledWith('Registration');
  });
  test('should render SplashScreen only while the initial hydration is in flight', () => {
    useAuthStore.setState({
      isHydrating: true,
      isLoading: true,
      isAuthenticated: false,
    });

    const { root } = render(<AppNavigator />);
    const screens = root.findAllByType('mock-screen');

    expect(screens.length).toBeGreaterThanOrEqual(1);
    expect(screens[0].props.name).toBe('Splash');
  });

  test('a login attempt isLoading must NOT remount the navigator to Splash (N40)', () => {
    // The sign-in screen stays mounted during the attempt so its own failure state
    // (connection-unavailable / sign-in error) can render in place.
    useAuthStore.setState({
      isHydrating: false,
      isLoading: true,
      isAuthenticated: false,
    });

    const { root } = render(<AppNavigator />);
    const screens = root.findAllByType('mock-screen');

    expect(screens.length).toBeGreaterThanOrEqual(1);
    expect(screens[0].props.name).toBe('Welcome');
  });

  test('should render Unauthenticated stack when user is not authenticated', () => {
    useAuthStore.setState({
      isHydrating: false,
      isLoading: false,
      isAuthenticated: false,
    });

    const { root } = render(<AppNavigator />);
    const screens = root.findAllByType('mock-screen');

    expect(screens.length).toBeGreaterThanOrEqual(1);
    expect(screens[0].props.name).toBe('Welcome');
  });

  test('should render Authenticated stack when user is authenticated', () => {
    useAuthStore.setState({
      isHydrating: false,
      isLoading: false,
      isAuthenticated: true,
    });

    const { toJSON } = render(<AppNavigator />);
    const screens = toJSON();

    expect(screens).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ props: expect.objectContaining({ name: 'Home' }) }),
        expect.objectContaining({ props: expect.objectContaining({ name: 'TransactionReceipt' }) }),
      ]),
    );
  });
});
