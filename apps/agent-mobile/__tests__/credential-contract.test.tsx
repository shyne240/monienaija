import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { LoginScreen } from '../src/screens/unauthenticated/LoginScreen';
import { SetTransactionPinScreen } from '../src/screens/authenticated/pin/SetTransactionPinScreen';
import { useAuthStore } from '../src/store/auth-store';
import * as credentialFormat from '../src/config/credential-format';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), reset: jest.fn() }),
  useRoute: () => ({ key: 'k', name: 'SetTransactionPin', params: { mode: 'CREATE' } }),
}));

jest.mock('../src/services/agent-api', () => {
  const actual = jest.requireActual('../src/services/agent-api');
  return {
    ...actual,
    setAgentTransactionPin: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
    changeAgentTransactionPin: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
    getAgentTransactionPinStatus: jest.fn().mockResolvedValue({ status: 'NOT_SET' }),
  };
});

/**
 * The two Agent secrets are different sizes, serve different purposes, and must never be
 * conflated. These regressions pin the boundary in place:
 *
 *   sign-in passcode ....... 6 digits  → proves who the Agent is
 *   transaction PIN ........ 4 digits  → authorizes money movement
 */

const AGENT_ID = 'f7f95e3e-345b-4f5e-8a76-30b563ebcb87';
/** What the admin issuance endpoint produces today: 16 base64url characters. */
const TEMPORARY_CREDENTIAL = 'A1b2C3d4E5f6G7h8';

function renderLoginWithSpy() {
  const loginMock = jest.fn().mockResolvedValue(undefined);
  useAuthStore.setState({
    isAuthenticated: false,
    isLoading: false,
    session: null,
    agentId: null,
    pendingRotation: null,
    error: null,
    login: loginMock as never,
  });
  const utils = render(<LoginScreen />);
  return { ...utils, loginMock };
}

describe('sign-in passcode contract', () => {
  beforeEach(() => jest.restoreAllMocks());

  test('a six-digit passcode is sent to the server unchanged', async () => {
    const { getByTestId, loginMock } = renderLoginWithSpy();
    fireEvent.changeText(getByTestId('agent-id-input'), AGENT_ID);
    fireEvent.changeText(getByTestId('password-input'), '482915');
    fireEvent.press(getByTestId('login-button'));
    await Promise.resolve();
    expect(loginMock).toHaveBeenCalledWith(AGENT_ID, '482915');
  });

  test('LEGACY: the 16-char temporary credential still signs in, not truncated', async () => {
    const { getByTestId, loginMock } = renderLoginWithSpy();
    fireEvent.changeText(getByTestId('agent-id-input'), AGENT_ID);
    fireEvent.changeText(getByTestId('password-input'), TEMPORARY_CREDENTIAL);
    fireEvent.press(getByTestId('login-button'));
    await Promise.resolve();
    expect(loginMock).toHaveBeenCalledWith(AGENT_ID, TEMPORARY_CREDENTIAL);
  });

  test('LEGACY: an older free-text password still signs in', async () => {
    const { getByTestId, loginMock } = renderLoginWithSpy();
    fireEvent.changeText(getByTestId('agent-id-input'), AGENT_ID);
    fireEvent.changeText(getByTestId('password-input'), 'Agent-Own-1234-pw');
    fireEvent.press(getByTestId('login-button'));
    await Promise.resolve();
    expect(loginMock).toHaveBeenCalledWith(AGENT_ID, 'Agent-Own-1234-pw');
  });

  test('an empty passcode is caught before any request', async () => {
    const { getByTestId, getByText, loginMock } = renderLoginWithSpy();
    fireEvent.changeText(getByTestId('agent-id-input'), AGENT_ID);
    fireEvent.press(getByTestId('login-button'));
    expect(getByText('Enter your 6-digit passcode to continue')).toBeTruthy();
    expect(loginMock).not.toHaveBeenCalled();
  });

  test('the field is labelled as a six-digit passcode, never "password"', () => {
    const { getByText, queryByText } = renderLoginWithSpy();
    expect(getByText('Passcode (6 digits)')).toBeTruthy();
    expect(queryByText('Password')).toBeNull();
  });

  test('the numeric keypad is used only while the entry is all digits', () => {
    const { getByTestId } = renderLoginWithSpy();
    const field = getByTestId('password-input');
    // Empty entry → numeric pad, ready for a passcode.
    expect(field.props.keyboardType).toBe('number-pad');

    // Legacy credential containing letters → full keyboard, otherwise it is untypable.
    fireEvent.changeText(field, 'A1b2');
    expect(getByTestId('password-input').props.keyboardType).toBe('default');
  });

  /**
   * Regression: the field must never cap entry at six characters.
   *
   * A live browser run found the numeric-pad branch capping `maxLength` at six, so a staff-issued
   * temporary credential or legacy password was silently truncated to `AuditA`, the server answered
   * "Invalid credentials", and the Agent was told their passcode was wrong. Six digits is a rule for
   * credentials being SET, not for what may be typed when signing in.
   */
  test('the sign-in field accepts a full legacy credential without truncating it', () => {
    const { getByTestId } = renderLoginWithSpy();
    const field = getByTestId('password-input');
    expect(field.props.maxLength).toBeGreaterThanOrEqual(26);

    fireEvent.changeText(field, 'AuditAgent!2026');
    expect(getByTestId('password-input').props.value).toBe('AuditAgent!2026');

    // A 16-character temporary credential is just as long-lived; it must survive intact too.
    fireEvent.changeText(field, TEMPORARY_CREDENTIAL);
    expect(getByTestId('password-input').props.value).toBe(TEMPORARY_CREDENTIAL);
  });
});

describe('transaction PIN contract', () => {
  /** The PIN screen reads route params and queries, so it needs the same harness the app gives it. */
  const wrap = (ui: React.ReactElement) => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false, gcTime: 0 } },
    });
    return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  };

  beforeEach(() => jest.restoreAllMocks());

  test('a new PIN must be four digits, so a six-digit passcode cannot be set as a PIN', () => {
    const { getByTestId, getByText } = wrap(<SetTransactionPinScreen />);
    fireEvent.changeText(getByTestId('pin-input-new'), '482915');
    fireEvent.changeText(getByTestId('pin-input-confirm'), '482915');
    fireEvent.press(getByTestId('pin-submit-button'));
    expect(getByText('Your new Transaction PIN must be exactly 4 digits.')).toBeTruthy();
  });

  test('a four-digit PIN is accepted', () => {
    const { getByTestId, queryByText } = wrap(<SetTransactionPinScreen />);
    fireEvent.changeText(getByTestId('pin-input-new'), '1234');
    fireEvent.changeText(getByTestId('pin-input-confirm'), '1234');
    fireEvent.press(getByTestId('pin-submit-button'));
    expect(queryByText('Your new Transaction PIN must be exactly 4 digits.')).toBeNull();
  });
});

describe('credential-format helpers are shared, not duplicated per screen', () => {
  test('the client mirror states the same lengths the server enforces', () => {
    expect(credentialFormat.AGENT_PASSCODE_LENGTH).toBe(6);
    expect(credentialFormat.AGENT_TRANSACTION_PIN_LENGTH).toBe(4);
  });

  test('sign-in accepts both shapes but identifies which one needs migrating', () => {
    expect(credentialFormat.isAcceptableSignInCredential('482915')).toBe(true);
    expect(credentialFormat.isLegacyAgentCredential('482915')).toBe(false);

    expect(credentialFormat.isAcceptableSignInCredential(TEMPORARY_CREDENTIAL)).toBe(true);
    expect(credentialFormat.isLegacyAgentCredential(TEMPORARY_CREDENTIAL)).toBe(true);
  });

  test('a legacy transaction PIN is accepted for entry but flagged for rotation', () => {
    expect(credentialFormat.isAcceptableTransactionPinEntry('1234')).toBe(true);
    expect(credentialFormat.isLegacyAgentTransactionPin('1234')).toBe(false);

    expect(credentialFormat.isAcceptableTransactionPinEntry('123456')).toBe(true);
    expect(credentialFormat.isLegacyAgentTransactionPin('123456')).toBe(true);
  });

  test('the six-digit passcode and the four-digit PIN are not the same shape', () => {
    expect(credentialFormat.isNewAgentPasscode('1234')).toBe(false);
    expect(credentialFormat.isNewAgentTransactionPin('482915')).toBe(false);
  });
});
