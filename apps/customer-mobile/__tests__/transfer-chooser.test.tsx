import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { TransferChooserScreen } from '../src/screens/authenticated/TransferChooserScreen';

/**
 * ARENA 20 — the Transfer footer entry exposes the two journeys as SEPARATE routes.
 * There is no Wallet/Bank mode toggle anywhere in this screen.
 */

const mockNavigate = jest.fn();

// The shared TabBar resolves routes through useNavigation; this suite renders the screen
// without a NavigationContainer, so the hook is mocked to the same navigate spy.
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

function renderChooser() {
  const route = { name: 'TransferChooser', key: 'tc', params: undefined } as any;
  const navigation = { navigate: mockNavigate, addListener: jest.fn(), dispatch: jest.fn() } as any;
  return render(<TransferChooserScreen route={route} navigation={navigation} />);
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('offers exactly the two approved routes as distinct choices', () => {
  const screen = renderChooser();
  expect(screen.getByTestId('route-to-monienaija')).toBeTruthy();
  expect(screen.getByTestId('route-to-banks')).toBeTruthy();
  expect(screen.getByText('To MonieNaija')).toBeTruthy();
  expect(screen.getByText('To Banks')).toBeTruthy();
  // No shared mode-toggle form exists on this screen.
  expect(screen.queryByText(/mode/i)).toBeNull();
  expect(screen.queryByText(/^Wallet$/i)).toBeNull();
});

test('To MonieNaija opens the internal journey and To Banks the external one', () => {
  const screen = renderChooser();
  fireEvent.press(screen.getByTestId('route-to-monienaija'));
  expect(mockNavigate).toHaveBeenCalledWith('SendMoney');
  fireEvent.press(screen.getByTestId('route-to-banks'));
  expect(mockNavigate).toHaveBeenCalledWith('BankTransfer');
});

test('renders the approved footer tabs with Transfer active', () => {
  const screen = renderChooser();
  expect(screen.getByText('Home')).toBeTruthy();
  // The screen title and the footer tab both read "Transfer".
  expect(screen.getAllByText('Transfer').length).toBeGreaterThanOrEqual(2);
  expect(screen.getByText('History')).toBeTruthy();
  expect(screen.getByText('Profile')).toBeTruthy();
});
