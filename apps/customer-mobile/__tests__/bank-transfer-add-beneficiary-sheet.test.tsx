import React, { act } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { BankTransferAddBeneficiarySheet } from '../src/screens/authenticated/BankTransferAddBeneficiarySheet';
import { BankDirectoryApi, type AccountEnquiryResult } from '../src/services/bank-directory';

jest.mock('../src/services/bank-directory', () => ({
  BankDirectoryApi: {
    list: jest.fn(),
    enquire: jest.fn(),
  },
}));

jest.setTimeout(30000);

const mockEnquire = BankDirectoryApi.enquire as jest.Mock;
const mockList = BankDirectoryApi.list as jest.Mock;

const BANK_CODE = '058';
const ACCOUNT_NUMBER = '0123456789';

function resolved(
  bankCode = BANK_CODE,
  accountNumber = ACCOUNT_NUMBER,
  accountName = 'Amaka Obi',
): AccountEnquiryResult {
  return {
    bankCode,
    accountNumber,
    outcome: 'RESOLVED',
    accountName,
    establishesAccountOwnership: false,
    correlationId: `correlation-${bankCode}-${accountNumber}`,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderSheet() {
  const create = jest.fn().mockResolvedValue({ id: 'beneficiary-1', accountName: 'Amaka Obi' });
  const onCreated = jest.fn();
  const onCancel = jest.fn();
  const utils = render(
    <BankTransferAddBeneficiarySheet
      walletId="wallet-1"
      onCreated={onCreated}
      onCancel={onCancel}
      create={create}
    />,
  );
  await act(async () => {});
  return { ...utils, create, onCreated };
}

function enterDetails(
  utils: Awaited<ReturnType<typeof renderSheet>>,
  bankCode: string,
  accountNumber: string,
) {
  fireEvent.changeText(utils.getByTestId('add-bank-code'), bankCode);
  fireEvent.changeText(utils.getByTestId('add-account-number'), accountNumber);
}

async function verifyCurrentDetails(utils: Awaited<ReturnType<typeof renderSheet>>) {
  fireEvent.press(utils.getByTestId('add-enquire'));
  await waitFor(() => expect(utils.getByTestId('enquiry-account-name')).toBeTruthy());
}

describe('BankTransferAddBeneficiarySheet verification freshness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockList.mockResolvedValue([]);
    mockEnquire.mockResolvedValue(resolved());
  });

  test('clears a resolved verification when the bank changes', async () => {
    const utils = await renderSheet();
    enterDetails(utils, BANK_CODE, ACCOUNT_NUMBER);
    await verifyCurrentDetails(utils);

    fireEvent.changeText(utils.getByTestId('add-bank-code'), '035');

    expect(utils.queryByTestId('enquiry-account-name')).toBeNull();
    fireEvent.press(utils.getByTestId('add-save'));
    expect(utils.create).not.toHaveBeenCalled();
  });

  test('clears a resolved verification when the account number changes', async () => {
    const utils = await renderSheet();
    enterDetails(utils, BANK_CODE, ACCOUNT_NUMBER);
    await verifyCurrentDetails(utils);

    fireEvent.changeText(utils.getByTestId('add-account-number'), '9876543210');

    expect(utils.queryByTestId('enquiry-account-name')).toBeNull();
    fireEvent.press(utils.getByTestId('add-save'));
    expect(utils.create).not.toHaveBeenCalled();
  });

  test('ignores a late response after the account number changes', async () => {
    const pending = deferred<AccountEnquiryResult>();
    mockEnquire.mockReturnValueOnce(pending.promise);
    const utils = await renderSheet();
    enterDetails(utils, BANK_CODE, ACCOUNT_NUMBER);
    fireEvent.press(utils.getByTestId('add-enquire'));

    fireEvent.changeText(utils.getByTestId('add-account-number'), '9876543210');
    await act(async () => {
      pending.resolve(resolved());
      await pending.promise;
    });

    expect(utils.queryByTestId('enquiry-account-name')).toBeNull();
    fireEvent.press(utils.getByTestId('add-save'));
    expect(utils.create).not.toHaveBeenCalled();
  });

  test('ignores a resolved response whose details do not match the request', async () => {
    mockEnquire.mockResolvedValueOnce(resolved('035', ACCOUNT_NUMBER, 'Wrong Bank Account'));
    const utils = await renderSheet();
    enterDetails(utils, BANK_CODE, ACCOUNT_NUMBER);

    fireEvent.press(utils.getByTestId('add-enquire'));
    await act(async () => {});

    expect(utils.queryByTestId('enquiry-account-name')).toBeNull();
    fireEvent.press(utils.getByTestId('add-save'));
    expect(utils.create).not.toHaveBeenCalled();
  });

  test('does not let a superseded response overwrite the latest verification', async () => {
    const first = deferred<AccountEnquiryResult>();
    const second = deferred<AccountEnquiryResult>();
    mockEnquire.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const utils = await renderSheet();
    enterDetails(utils, BANK_CODE, ACCOUNT_NUMBER);
    fireEvent.press(utils.getByTestId('add-enquire'));

    enterDetails(utils, '035', '9876543210');
    fireEvent.press(utils.getByTestId('add-enquire'));
    await act(async () => {
      second.resolve(resolved('035', '9876543210', 'Latest Account'));
      await second.promise;
    });
    expect(utils.getByText(/Latest Account/)).toBeTruthy();

    await act(async () => {
      first.resolve(resolved(BANK_CODE, ACCOUNT_NUMBER, 'Stale Account'));
      await first.promise;
    });

    expect(utils.getByText(/Latest Account/)).toBeTruthy();
    expect(utils.queryByText(/Stale Account/)).toBeNull();
  });

  test('saves only after fresh verification of the current bank and account', async () => {
    const utils = await renderSheet();
    enterDetails(utils, BANK_CODE, ACCOUNT_NUMBER);
    await verifyCurrentDetails(utils);

    enterDetails(utils, '035', '9876543210');
    mockEnquire.mockResolvedValueOnce(resolved('035', '9876543210', 'Fresh Account'));
    await verifyCurrentDetails(utils);
    fireEvent.press(utils.getByTestId('add-save'));

    await waitFor(() =>
      expect(utils.create).toHaveBeenCalledWith({
        bankCode: '035',
        accountNumber: '9876543210',
        nickname: undefined,
        walletId: 'wallet-1',
      }),
    );
    expect(utils.onCreated).toHaveBeenCalledWith({
      id: 'beneficiary-1',
      accountName: 'Amaka Obi',
      bankCode: '035',
      accountNumber: '9876543210',
    });
  });
});
