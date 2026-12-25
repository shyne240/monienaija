import React from 'react';
import { Share } from 'react-native';
import { render, fireEvent, waitFor } from '@testing-library/react-native';

import { AddMoneyScreen } from '../src/screens/authenticated/AddMoneyScreen';
import { ApiClient } from '../src/services/api-client';
import * as Clipboard from 'expo-clipboard';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn() },
}));

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

jest.mock('../src/store/auth-store', () => ({
  useAuthStore: () => ({ customerId: 'customer-1' }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn() }),
}));

const dashboard = (overrides: Record<string, unknown> = {}) => ({
  identity: { id: 'customer-1' },
  profile: null,
  balance: {
    wallets: [{ id: 'w1', currency: 'NGN', status: 'ACTIVE', balanceMinor: '1000' }],
    primary: {
      id: 'w1',
      currency: 'NGN',
      status: 'ACTIVE',
      balanceMinor: '1000',
    },
  },
  receivingIdentity: '08031234567',
  recentTransactions: { items: [] },
  ...overrides,
});

const route = (options: Record<string, any>) =>
  (ApiClient.get as jest.Mock).mockImplementation((url: string) => {
    if (url === '/customers/me/dashboard') {
      return options.dashboardError
        ? Promise.reject(new Error('dashboard down'))
        : Promise.resolve(options.dashboard);
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });

describe('AddMoneyScreen — receiving number with Copy and Share', () => {
  beforeEach(() => jest.clearAllMocks());

  test('shows the MonieNaija receiving number with Copy and Share', async () => {
    route({ dashboard: dashboard() });
    const { getByText, getByLabelText } = render(<AddMoneyScreen />);

    await waitFor(() => expect(getByText('Receiving number')).toBeTruthy());
    expect(getByText('08031234567')).toBeTruthy();
    expect(getByText('Copy')).toBeTruthy();
    expect(getByText('Share')).toBeTruthy();

    fireEvent.press(getByLabelText('Copy receiving number'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith('08031234567'));

    const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'dismissedAction' });
    fireEvent.press(getByLabelText('Share receiving number'));
    await waitFor(() =>
      expect(shareSpy).toHaveBeenCalledWith({
        title: 'My MonieNaija number',
        message: 'My MonieNaija receiving number: 08031234567',
      }),
    );
    shareSpy.mockRestore();
  });

  test('no agent instructions, funding history, limit diagnostics or bank setup', async () => {
    route({ dashboard: dashboard() });
    const { queryByText } = render(<AddMoneyScreen />);

    await waitFor(() => expect(queryByText('Receiving number')).toBeTruthy());
    expect(queryByText(/Cash through a MonieNaija agent/)).toBeNull();
    expect(queryByText(/Transfer from your bank/)).toBeNull();
    expect(queryByText(/Get my account number/)).toBeNull();
    expect(queryByText('Funding history')).toBeNull();
    expect(queryByText('Incoming limits')).toBeNull();
  });

  test('explains a customer record with no wallet instead of offering to fund nothing', async () => {
    route({
      dashboard: dashboard({
        balance: { wallets: [], primary: null },
        receivingIdentity: null,
      }),
    });
    const { getByText, queryByText } = render(<AddMoneyScreen />);

    await waitFor(() => expect(getByText('No wallet to fund yet')).toBeTruthy());
    expect(queryByText('Receiving number')).toBeNull();
    expect(getByText(/Your receiving number/)).toBeTruthy();
  });

  test('surfaces a plain error when the receiving number cannot be loaded', async () => {
    route({ dashboardError: true });
    const { getByText } = render(<AddMoneyScreen />);

    await waitFor(() =>
      expect(
        getByText('We could not load your receiving number. Pull down to retry.'),
      ).toBeTruthy(),
    );
  });
});
