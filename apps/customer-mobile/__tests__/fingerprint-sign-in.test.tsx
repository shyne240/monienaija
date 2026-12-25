import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { FingerprintCard } from '../src/components/FingerprintCard';
import {
  disableFingerprint,
  enableFingerprint,
  fingerprintOwner,
} from '../src/services/fingerprint-sign-in';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('expo-secure-store', () => ({
  canUseBiometricAuthentication: jest.fn(() => true),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  getItemAsync: jest.fn().mockResolvedValue(null),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/services/api-client', () => ({
  ...jest.requireActual('../src/services/api-client'),
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), setOptions: jest.fn() }),
}));

const saved = JSON.stringify({ customerId: 'c1', passcode: '482915' });

describe('fingerprint sign-in', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    useAuthStore.setState({ isLoading: false, isAuthenticated: false, session: null });
    await enableFingerprint('c1', '482915');
  });

  test('the passcode is only ever stored behind the phone’s own check', () => {
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'fingerprint.passcode',
      saved,
      expect.objectContaining({ requireAuthentication: true }),
    );
  });

  test('signs in through the ordinary server check', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(saved);
    (ApiClient.post as jest.Mock).mockResolvedValue({
      accessToken: 'x',
      customerId: 'c1',
      sessionId: 's1',
    });
    const view = render(<LoginScreen />);
    const button = await view.findByTestId('login-fingerprint');
    await act(async () => fireEvent.press(button));
    expect(ApiClient.post).toHaveBeenCalledWith('/customers/sessions', {
      identifier: 'c1',
      password: '482915',
    });
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  test('a changed passcode switches it off and says so', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(saved);
    (ApiClient.post as jest.Mock).mockRejectedValue(new ApiError('no', 401));
    const view = render(<LoginScreen />);
    const button = await view.findByTestId('login-fingerprint');
    await act(async () => fireEvent.press(button));
    await view.findByText('Use your new passcode');
    await waitFor(async () => expect(await fingerprintOwner()).toBeNull());
  });

  test('cancelling leaves the passcode form untouched', async () => {
    (SecureStore.getItemAsync as jest.Mock).mockRejectedValue(new Error('cancelled'));
    const view = render(<LoginScreen />);
    const button = await view.findByTestId('login-fingerprint');
    await act(async () => fireEvent.press(button));
    expect(ApiClient.post).not.toHaveBeenCalled();
    expect(view.queryByRole('alert')).toBeNull();
  });

  test('a phone with no fingerprint saved explains why, instead of hiding the option', () => {
    (SecureStore.canUseBiometricAuthentication as jest.Mock).mockReturnValueOnce(false);
    const view = render(<FingerprintCard customerId="c1" />);
    view.getByText(/no fingerprint saved/);
    expect(view.getByTestId('fingerprint-switch').props.disabled).toBe(true);
  });

  test('Home asks once, and Not now is remembered', async () => {
    await disableFingerprint();
    const view = render(<FingerprintCard customerId="c1" offer />);
    fireEvent.press(await view.findByText('Not now'));
    expect(view.queryByText('Use your fingerprint next time?')).toBeNull();
    const again = render(<FingerprintCard customerId="c1" offer />);
    await act(async () => undefined);
    expect(again.queryByText('Use your fingerprint next time?')).toBeNull();
  });
});
