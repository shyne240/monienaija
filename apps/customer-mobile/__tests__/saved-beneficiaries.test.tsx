import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { SavedBeneficiariesScreen } from '../src/screens/authenticated/SavedBeneficiariesScreen';
import { ApiClient } from '../src/services/api-client';

jest.mock('../src/services/api-client', () => ({
  ApiClient: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
}));

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'ben-1',
  nickname: 'Ada',
  displayName: 'Ada Obi',
  receivingNumber: '8012345678',
  beneficiaryType: 'INTERNAL_CUSTOMER',
  status: 'ACTIVE',
  isVerified: true,
  isActive: true,
  ...overrides,
});

const get = ApiClient.get as jest.Mock;
const post = ApiClient.post as jest.Mock;
const patch = ApiClient.patch as jest.Mock;

describe('SavedBeneficiariesScreen (O24 management surface)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    get.mockResolvedValue({
      items: [
        row(),
        row({
          id: 'ben-2',
          nickname: 'Chidi',
          displayName: 'Chidi Okeke',
          receivingNumber: '8098765432',
        }),
      ],
    });
    patch.mockResolvedValue({ status: 'DELETED' });
    post.mockResolvedValue(row({ id: 'ben-3', nickname: 'New', receivingNumber: '8055551234' }));
  });

  test('lists the customer saved beneficiaries with search narrowing the rows', async () => {
    const v = render(<SavedBeneficiariesScreen />);
    expect(await v.findByText('Ada')).toBeTruthy();
    expect(v.getByText('Chidi')).toBeTruthy();
    expect(v.getByText('8012345678')).toBeTruthy();

    fireEvent.changeText(v.getByTestId('beneficiary-search'), 'chidi');
    expect(v.queryByText('Ada')).toBeNull();
    expect(v.getByText('Chidi')).toBeTruthy();

    fireEvent.changeText(v.getByTestId('beneficiary-search'), 'no-match');
    expect(v.queryByText('Chidi')).toBeNull();
    expect(v.getByText('No saved beneficiary matches your search.')).toBeTruthy();
  });

  test('Manage reveals Remove which calls the audited PATCH status=DELETED contract', async () => {
    const v = render(<SavedBeneficiariesScreen />);
    expect(await v.findByText('Ada')).toBeTruthy();
    // Remove is hidden until Manage is on.
    expect(v.queryByTestId('remove-ben-1')).toBeNull();

    fireEvent.press(v.getByTestId('manage-toggle'));
    fireEvent.press(v.getByTestId('remove-ben-1'));

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith('/customers/me/beneficiaries/ben-1', {
        status: 'DELETED',
      }),
    );
    await waitFor(() => expect(v.queryByText('Ada')).toBeNull());
    expect(v.getByText('Chidi')).toBeTruthy();
    // Removal never touches any other contract.
    expect(post).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(1);
  });

  test('offers no rename affordance while its audit/migration proposal is unapproved', async () => {
    const v = render(<SavedBeneficiariesScreen />);
    expect(await v.findByText('Ada')).toBeTruthy();
    fireEvent.press(v.getByTestId('manage-toggle'));
    expect(v.queryByText('Rename')).toBeNull();
    expect(v.queryByTestId('rename-ben-1')).toBeNull();
    // The footnote records the deliberate gap.
    expect(v.getByText(/Saved names are not renamed here/)).toBeTruthy();
  });

  test('adding a beneficiary posts the real contract and refreshes the list', async () => {
    const v = render(<SavedBeneficiariesScreen />);
    expect(await v.findByText('Ada')).toBeTruthy();

    fireEvent.press(v.getByTestId('add-beneficiary-open'));
    expect(v.getByTestId('add-beneficiary-form')).toBeTruthy();

    // Local validation before any network call.
    fireEvent.press(v.getByText('Save beneficiary'));
    await waitFor(() =>
      expect(v.getByText('Enter the MonieNaija receiving number (10 or 11 digits).')).toBeTruthy(),
    );
    expect(post).not.toHaveBeenCalled();

    fireEvent.changeText(v.getByTestId('add-beneficiary-number'), '8055551234');
    fireEvent.changeText(v.getByTestId('add-beneficiary-nickname'), 'New');
    fireEvent.press(v.getByText('Save beneficiary'));

    await waitFor(() =>
      expect(post).toHaveBeenCalledWith('/customers/me/beneficiaries', {
        beneficiaryIdentifier: '8055551234',
        nickname: 'New',
      }),
    );
    expect(await v.findByText('New')).toBeTruthy();
    expect(v.queryByTestId('add-beneficiary-form')).toBeNull();
  });

  test('a failed read is reported honestly without fabricating rows', async () => {
    get.mockRejectedValueOnce(new Error('down'));
    const v = render(<SavedBeneficiariesScreen />);
    expect(
      await v.findByText('Your saved beneficiaries could not be loaded. Nothing was changed.'),
    ).toBeTruthy();
    expect(v.queryByText('Ada')).toBeNull();
  });

  test('a failed removal keeps the row and surfaces an honest error', async () => {
    patch.mockRejectedValueOnce(new Error('down'));
    const v = render(<SavedBeneficiariesScreen />);
    expect(await v.findByText('Ada')).toBeTruthy();
    fireEvent.press(v.getByTestId('manage-toggle'));
    fireEvent.press(v.getByTestId('remove-ben-1'));
    expect(
      await v.findByText('This beneficiary could not be removed. Nothing was changed — try again.'),
    ).toBeTruthy();
    expect(v.getByText('Ada')).toBeTruthy();
  });
});
