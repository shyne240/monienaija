import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';

import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { FingerprintCard } from '../src/components/FingerprintCard';
import {
  disableFingerprint,
  enableFingerprint,
  fingerprintOwner,
  readWithFingerprint,
} from '../src/services/fingerprint-sign-in';
import { SecureStorage } from '../src/services/secure-storage';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('expo-secure-store', () => ({
  canUseBiometricAuthentication: jest.fn(() => true),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  getItemAsync: jest.fn().mockResolvedValue(null),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo-local-authentication', () => ({
  authenticateAsync: jest.fn().mockResolvedValue({ success: true }),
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
    await SecureStorage.removeDurable('fingerprint.mode');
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

  test('a phone that accepts the finger but refuses the chip key still works', async () => {
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(
      new Error("Could not encrypt the value for key 'x'. Caused by: Key user not authenticated"),
    );
    await enableFingerprint('c1', '482915');
    // The finger was already accepted once, so the customer is not asked a second time.
    expect(LocalAuthentication.authenticateAsync).not.toHaveBeenCalled();
    expect(await fingerprintOwner()).toBe('c1');

    (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(saved);
    await expect(readWithFingerprint()).resolves.toEqual({ customerId: 'c1', passcode: '482915' });
    expect(LocalAuthentication.authenticateAsync).toHaveBeenCalledTimes(1);

    (LocalAuthentication.authenticateAsync as jest.Mock).mockResolvedValueOnce({
      success: false,
      error: 'user_cancel',
    });
    (SecureStore.getItemAsync as jest.Mock).mockClear();
    await expect(readWithFingerprint()).rejects.toThrow();
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  });

  test('cancelling while turning it on saves nothing', async () => {
    await disableFingerprint();
    (SecureStore.setItemAsync as jest.Mock)
      .mockClear()
      .mockRejectedValueOnce(
        new Error('Could not Authenticate the user: User canceled the authentication'),
      );
    await expect(enableFingerprint('c1', '482915')).rejects.toThrow();
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(await fingerprintOwner()).toBeNull();
  });
});
