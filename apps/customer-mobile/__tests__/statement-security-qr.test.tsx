import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import { SecurityScreen } from '../src/screens/authenticated/SecurityScreen';
import { StatementScreen } from '../src/screens/authenticated/StatementScreen';
import { BlockAccountScreen } from '../src/screens/unauthenticated/BlockAccountScreen';
import { ApiClient, ApiError } from '../src/services/api-client';
import { qrSquares, readPaymentCode, writePaymentCode } from '../src/services/payment-code';
import { savePdf } from '../src/services/pdf-file';
import { statementPeriods } from '../src/services/statement-periods';
import { useAuthStore } from '../src/store/auth-store';

jest.mock('../src/services/api-client', () => ({
  ...jest.requireActual('../src/services/api-client'),
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));
jest.mock('../src/services/pdf-file', () => ({
  savePdf: jest.fn().mockResolvedValue(undefined),
  sharePdf: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/services/fingerprint-sign-in', () => ({
  fingerprintSupported: () => false,
  fingerprintOwner: jest.fn().mockResolvedValue(null),
  enableFingerprint: jest.fn(),
  disableFingerprint: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), popToTop: jest.fn() }),
  useFocusEffect: (effect: () => void) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('react').useEffect(() => effect(), [effect]);
  },
}));
const get = ApiClient.get as jest.Mock;
const post = ApiClient.post as jest.Mock;
beforeEach(() => jest.clearAllMocks());

describe('payment codes', () => {
  test('a request survives being written and read back', () => {
    const code = { to: '8000314308', amountMinor: '150050', note: 'Rent & light, January' };
    expect(readPaymentCode(writePaymentCode(code))).toEqual(code);
    expect(readPaymentCode('8000314308')).toEqual({ to: '8000314308' });
  });

  test.each([
    'https://example.com/pay?to=8000314308',
    'monienaija:pay?to=12345',
    'monienaija:pay?amount=5000',
    'monienaija:pay?to=8000314308&note=%E0%A4%A',
    '',
  ])('refuses %s', (text) => expect(readPaymentCode(text)).toBeNull());

  test('a bad amount is dropped and a note is cleaned', () => {
    expect(readPaymentCode('monienaija:pay?to=8000314308&amount=-5&note=%3Cb%3Ehi')).toEqual({
      to: '8000314308',
      note: 'bhi',
    });
  });

  test('draws a square code with its three corner markers', () => {
    const rows = qrSquares(writePaymentCode({ to: '8000314308' }));
    expect(rows.every((row) => row.length === rows.length)).toBe(true);
    const corner = '1111111';
    const bits = (row: boolean[]) => row.map(Number).join('');
    expect(bits(rows[0]!.slice(0, 7))).toBe(corner);
    expect(bits(rows[0]!.slice(-7))).toBe(corner);
    expect(bits(rows[rows.length - 1]!.slice(0, 7))).toBe(corner);
  });
});

describe('statement', () => {
  test('periods follow the calendar across a new year and a leap year', () => {
    expect(statementPeriods(new Date(2028, 0, 15)).LAST_MONTH).toEqual({
      from: '2027-12-01',
      to: '2027-12-31',
    });
    expect(statementPeriods(new Date(2028, 2, 31))).toMatchObject({
      LAST_MONTH: { from: '2028-02-01', to: '2028-02-29' },
      THREE_MONTHS: { from: '2028-01-01', to: '2028-03-31' },
    });
  });

  test('downloads the chosen period', async () => {
    get.mockResolvedValue({ fileName: 'statement x.pdf', transactions: 0, contentBase64: 'AAA' });
    const view = render(<StatementScreen />);
    fireEvent.press(view.getByText('Last month'));
    await act(async () => fireEvent.press(view.getByTestId('statement-download')));
    const { from, to } = statementPeriods(new Date()).LAST_MONTH;
    expect(get).toHaveBeenCalledWith(`/customers/me/statement?from=${from}&to=${to}`);
    expect(savePdf).toHaveBeenCalledWith('AAA', 'statement-x');
    view.getByText('Statement saved. There were no transactions in this period.');
  });
});

describe('blocking the account', () => {
  test('a wrong passcode blocks nothing and says so', async () => {
    useAuthStore.setState({ customerId: 'c1' });
    get.mockResolvedValue({ sessions: [] });
    post.mockRejectedValue(new ApiError('no', 401));
    const view = render(<SecurityScreen />);
    fireEvent.press(await view.findByTestId('start-block'));
    expect(post).not.toHaveBeenCalled();
    fireEvent.changeText(view.getByLabelText('Login passcode'), '111111');
    await act(async () => fireEvent.press(view.getByTestId('confirm-block')));
    view.getByText('That passcode is not correct. Your account is not blocked.');
  });

  test('other phones can be signed out', async () => {
    const later = new Date(Date.now() + 60_000).toISOString();
    const row = { status: 'ACTIVE', issuedAt: later, expiresAt: later, lastSeenAt: null };
    get.mockResolvedValueOnce({
      sessions: [
        { ...row, id: 'a', current: true },
        { ...row, id: 'b' },
        { ...row, id: 'c', status: 'REVOKED' },
      ],
    });
    get.mockResolvedValue({ sessions: [{ ...row, id: 'a', current: true }] });
    post.mockResolvedValue({ signedOut: true });
    const view = render(<SecurityScreen />);
    await view.findByText('Your account is also signed in at 1 other place.');
    await act(async () => fireEvent.press(view.getByText('Sign out other phones')));
    expect(post).toHaveBeenCalledWith('/customers/me/sessions/revoke-others');
    await view.findByText('Your account is signed in on this phone only.');
  });

  test('works from another phone without keeping a session there', async () => {
    post.mockResolvedValueOnce({ accessToken: 'tok' }).mockResolvedValueOnce({ blocked: true });
    const view = render(<BlockAccountScreen />);
    fireEvent.changeText(view.getByLabelText('Phone number'), '08030000001');
    fireEvent.changeText(view.getByLabelText('6-digit login passcode'), '482915');
    await act(async () => fireEvent.press(view.getByText('Block my account now')));
    expect(post).toHaveBeenLastCalledWith(
      '/customers/me/block',
      { passcode: '482915' },
      expect.objectContaining({
        customerSession: expect.objectContaining({ accessToken: 'tok' }),
      }),
    );
    view.getByTestId('account-blocked');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});
