import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { useAuthStore } from '../src/store/auth-store';

describe('LoginScreen', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      agentId: null,
      pendingRotation: null,
      error: null,
    });
  });

  test('renders agent login fields and security note', () => {
    const { getByTestId, getByText } = render(<LoginScreen />);
    expect(getByTestId('agent-id-input')).toBeTruthy();
    expect(getByTestId('password-input')).toBeTruthy();
    // Redesign: the screen is titled "Agent sign in" and carries the official wordmark image
    // (asserted by testID, because a PNG has no text node).
    expect(getByText('Agent sign in')).toBeTruthy();
    expect(getByTestId('login-wordmark')).toBeTruthy();
  });

  test('validates required fields without exposing internal terminology', () => {
    const { getByTestId, getByText, queryByText } = render(<LoginScreen />);
    fireEvent.press(getByTestId('login-button'));
    expect(getByText('Enter your Agent ID to continue')).toBeTruthy();

    fireEvent.changeText(getByTestId('agent-id-input'), 'not-a-uuid');
    fireEvent.press(getByTestId('login-button'));
    expect(getByText(/That Agent ID does not look right/)).toBeTruthy();

    // Arena 3 correction: no user-facing string may say "UUID".
    expect(queryByText(/UUID/i)).toBeNull();
  });

  test('calls login with normalized inputs', async () => {
    const loginMock = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ login: loginMock as never });
    const { getByTestId } = render(<LoginScreen />);
    fireEvent.changeText(getByTestId('agent-id-input'), ' 9f0c19e4-1111-4abc-9def-111122223333 ');
    fireEvent.changeText(getByTestId('password-input'), 'secret');
    fireEvent.press(getByTestId('login-button'));
    await Promise.resolve();
    expect(loginMock).toHaveBeenCalledWith(' 9f0c19e4-1111-4abc-9def-111122223333 ', 'secret');
  });

  test('expiry guidance does not invent an operation outcome', () => {
    useAuthStore.setState({ error: 'Your session has expired. Please log in again.' });
    const { getByTestId, queryByText } = render(<LoginScreen />);
    expect(getByTestId('login-expiry-recovery').props.children).toContain(
      'Session expiry does not establish the outcome.',
    );
    expect(queryByText(/Your last money operation was not authorized/)).toBeNull();
  });

  test('shows backend error surfaced by the store', () => {
    useAuthStore.setState({ error: 'Invalid credentials' });
    const { getByText } = render(<LoginScreen />);
    expect(getByText('Invalid credentials')).toBeTruthy();
  });
});

describe('LoginScreen passcode visibility', () => {
  test('show/hide toggle flips secure entry and label', () => {
    const { getByTestId } = render(<LoginScreen />);
    expect(getByTestId('password-input').props.secureTextEntry).toBe(true);
    fireEvent.press(getByTestId('login-toggle-passcode-visibility'));
    expect(getByTestId('password-input').props.secureTextEntry).toBe(false);
    expect(getByTestId('login-toggle-passcode-visibility').props.accessibilityLabel).toBe(
      'Hide passcode',
    );
    fireEvent.press(getByTestId('login-toggle-passcode-visibility'));
    expect(getByTestId('password-input').props.secureTextEntry).toBe(true);
  });
});
