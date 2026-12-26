import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { RotateCredentialScreen } from '../src/screens/unauthenticated/RotateCredentialScreen';
import { useAuthStore } from '../src/store/auth-store';

/**
 * Mandatory first-login rotation under the owner-approved credential contract:
 * the NEW sign-in credential is six numeric digits, while the CURRENT credential may be anything
 * the platform issued (legacy password or the 16-char base64url temporary credential).
 */
describe('RotateCredentialScreen (mandatory first-login rotation)', () => {
  /** The shape the admin issuance endpoint actually produces today. */
  const TEMP = 'A1b2C3d4E5f6G7h8';

  beforeEach(() => {
    jest.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: false,
      isLoading: false,
      session: null,
      agentId: null,
      pendingRotation: { agentId: 'a1' },
      error: null,
    });
  });

  test('renders current/new/confirm credential inputs', () => {
    const { getByTestId } = render(<RotateCredentialScreen />);
    expect(getByTestId('current-password-input')).toBeTruthy();
    expect(getByTestId('new-password-input')).toBeTruthy();
    expect(getByTestId('confirm-password-input')).toBeTruthy();
  });

  test('navigator owns the title so the body does not repeat it', () => {
    const { queryByText } = render(<RotateCredentialScreen />);
    expect(queryByText('Choose your passcode')).toBeNull();
  });

  test('the new passcode label states the six-digit rule', () => {
    const { getByText } = render(<RotateCredentialScreen />);
    expect(getByText('New passcode (6 digits)')).toBeTruthy();
    expect(getByText('Set your passcode')).toBeTruthy();
  });

  test('rejects a new passcode that is not exactly six digits', () => {
    const { getByTestId, getByText } = render(<RotateCredentialScreen />);

    for (const bad of ['short', '12345', '1234567', '12a456']) {
      fireEvent.changeText(getByTestId('current-password-input'), TEMP);
      fireEvent.changeText(getByTestId('new-password-input'), bad);
      fireEvent.changeText(getByTestId('confirm-password-input'), bad);
      fireEvent.press(getByTestId('rotate-button'));
      expect(
        getByText('Your new passcode must be exactly 6 digits, using numbers only.'),
      ).toBeTruthy();
    }
  });

  test('rejects a mismatched confirmation', () => {
    const { getByTestId, getByText } = render(<RotateCredentialScreen />);
    fireEvent.changeText(getByTestId('current-password-input'), TEMP);
    fireEvent.changeText(getByTestId('new-password-input'), '482915');
    fireEvent.changeText(getByTestId('confirm-password-input'), '482916');
    fireEvent.press(getByTestId('rotate-button'));
    expect(getByText('The two passcodes do not match. Please re-enter them.')).toBeTruthy();
  });

  test('rejects reusing the issued credential as the new passcode', () => {
    const { getByTestId, getByText } = render(<RotateCredentialScreen />);
    // A legacy current credential that happens to be six digits, reused verbatim.
    fireEvent.changeText(getByTestId('current-password-input'), '482915');
    fireEvent.changeText(getByTestId('new-password-input'), '482915');
    fireEvent.changeText(getByTestId('confirm-password-input'), '482915');
    fireEvent.press(getByTestId('rotate-button'));
    expect(
      getByText('Choose a passcode that differs from the one you were issued.'),
    ).toBeTruthy();
  });

  test('a LEGACY temporary credential is accepted as the current credential', async () => {
    const rotateMock = jest.fn().mockResolvedValue(undefined);
    useAuthStore.setState({ rotateCredentials: rotateMock as never });
    const { getByTestId } = render(<RotateCredentialScreen />);

    fireEvent.changeText(getByTestId('current-password-input'), TEMP);
    fireEvent.changeText(getByTestId('new-password-input'), '482915');
    fireEvent.changeText(getByTestId('confirm-password-input'), '482915');
    fireEvent.press(getByTestId('rotate-button'));
    await Promise.resolve();

    // Passed through UNCHANGED — never truncated or coerced.
    expect(rotateMock).toHaveBeenCalledWith(TEMP, '482915');
  });

  test('surfaces backend rotation errors (e.g. 403 not pending)', () => {
    useAuthStore.setState({ error: 'Credential rotation is not pending' });
    const { getByText } = render(<RotateCredentialScreen />);
    expect(getByText('Credential rotation is not pending')).toBeTruthy();
  });

  test('Back to Sign In clears typed secrets and exits pending rotation state', () => {
    const { getByTestId } = render(<RotateCredentialScreen />);
    fireEvent.changeText(getByTestId('current-password-input'), TEMP);
    fireEvent.changeText(getByTestId('new-password-input'), '482915');
    fireEvent.changeText(getByTestId('confirm-password-input'), '482915');

    fireEvent.press(getByTestId('rotate-cancel-button'));
    expect(useAuthStore.getState().pendingRotation).toBeNull();
    expect(getByTestId('current-password-input').props.value).toBe('');
    expect(getByTestId('new-password-input').props.value).toBe('');
    expect(getByTestId('confirm-password-input').props.value).toBe('');
  });

  test('the copy states the passcode is separate from the transaction PIN', () => {
    const { getByText } = render(<RotateCredentialScreen />);
    expect(
      getByText(/Your sign-in passcode is separate from the 4-digit PIN/),
    ).toBeTruthy();
  });
});
