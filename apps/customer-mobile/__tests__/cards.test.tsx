import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { CardsScreen } from '../src/screens/authenticated/CardsScreen';

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

/**
 * N13 · Cards empty state (v8 p40).
 *
 * The screen renders the approved empty-state copy and the two approved actions, and it
 * never implies card issuance: no card product exists in the customer backend, so no
 * apply/issue/add-card action, card number or card balance may appear.
 */
describe('CardsScreen — approved empty state (N13)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders the approved design copy verbatim', () => {
    const { getByText, getByTestId } = render(<CardsScreen />);

    expect(getByTestId('cards-empty-illustration', { includeHiddenElements: true })).toBeTruthy();
    expect(getByText('No cards yet')).toBeTruthy();
    expect(
      getByText('When a card is available for your account, you’ll find it here.'),
    ).toBeTruthy();
    expect(getByText('Need help with your wallet? Our support team is here.')).toBeTruthy();
  });

  test('offers only the approved actions, wired to existing destinations', () => {
    const { getByText } = render(<CardsScreen />);

    fireEvent.press(getByText('Contact support'));
    expect(mockNavigate).toHaveBeenCalledWith('Support');

    fireEvent.press(getByText('Back to Home'));
    expect(mockNavigate).toHaveBeenCalledWith('Home');
  });

  test('never implies card issuance — no apply/issue action, card number or card balance', () => {
    const { queryByText, queryByTestId } = render(<CardsScreen />);

    expect(queryByText(/apply|get a card|add card|issue a card|order card/i)).toBeNull();
    expect(queryByText(/\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b/)).toBeNull();
    expect(queryByText(/available balance|card balance/i)).toBeNull();
    expect(queryByTestId('cards-apply')).toBeNull();
  });
});
