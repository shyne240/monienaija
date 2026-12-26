import React from 'react';
import { Share } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import {
  AgentReceipt,
  buildPublicCashToCashLocatorShareText,
  receiptFromCashInResult,
  receiptFromCashToCashResult,
  receiptFromCashToCashClaimResult,
  receiptFromHistoryItem,
  sanitizeNarration,
} from '../src/components/AgentReceipt';
import type {
  AgentCashInResult,
  AgentCashToCashClaimResult,
  AgentCashToCashResult,
  AgentHistoryItem,
} from '../src/services/agent-api';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const completedResult: AgentCashInResult = {
  status: 'COMPLETED',
  journalId: 'internal-journal-9',
  agentId: 'internal-agent-1',
  recipientCustomerId: 'internal-customer-1',
  recipientReceivingNumber: '8000000001',
  amountMinor: '250000',
  currency: 'NGN',
  idempotencyKey: 'c2w-abc',
  requestHash: 'internal-hash',
  replayed: false,
  reference: 'CASH_IN-c2w-abc',
  createdAt: '2026-06-01T12:30:00.000Z',
};

const completedCashToCashResult: AgentCashToCashResult = {
  status: 'COMPLETED',
  transferId: 'c2c-transfer-uuid',
  journalId: 'internal-journal-10',
  agentId: 'internal-agent-1',
  beneficiaryPhone: '8098765000',
  principalMinor: '500000',
  feeMinor: '0',
  vatMinor: '0',
  totalMinor: '500000',
  currency: 'NGN',
  amountMinor: '500000',
  idempotencyKey: 'c2c-xyz',
  requestHash: 'internal-hash-c2c',
  replayed: false,
  reference: 'CASH_TO_CASH-c2c-xyz',
  createdAt: '2026-06-01T12:30:00.000Z',
  transferCode: 'SECRET_CODE_9999',
};

const completedCashToCashClaimResult: AgentCashToCashClaimResult = {
  status: 'COMPLETED',
  transferId: 'c2c-claim-transfer-uuid',
  journalId: 'internal-claim-journal-uuid',
  beneficiaryPhone: '8087654321',
  principalMinor: '450000',
  currency: 'NGN',
  amountMinor: '450000',
  claimantCustomerId: 'internal-claim-customer-uuid',
  idempotencyKey: 'claim-key-1',
  requestHash: 'internal-claim-hash',
  replayed: false,
  reference: 'CASH_TO_CASH_CLAIM-claim-key-1',
  claimedAt: '2026-06-01T13:30:00.000Z',
};

const SECRET_MARKERS = [
  'transferCode',
  'SECRET_CODE_9999',
  'internal-journal-9',
  'internal-journal-10',
  'internal-customer-1',
  'internal-hash',
  'internal-agent-1',
];

function expectSecretFree(text: string) {
  for (const marker of SECRET_MARKERS) {
    expect(text).not.toContain(marker);
  }
  expect(text).not.toContain('1234'); // never a PIN
  expect(text).not.toContain('4261'); // never an OTP
}

describe('Shared Agent receipt renderer', () => {
  test('wallet transfer history receipt shows status, direction, fees and VAT without internal ids', () => {
    const item: AgentHistoryItem = {
      id: 'internal-transfer-id',
      type: 'WALLET_TRANSFER',
      status: 'COMPLETED',
      amountMinor: '100000',
      currency: 'NGN',
      direction: 'DEBIT',
      createdAt: '2026-06-02T10:15:00.000Z',
      completedAt: '2026-06-02T10:15:01.000Z',
      reference: 'MN-REF-22',
      narration: null,
      feeMinor: '500',
      vatMinor: '50',
      counterparty: { type: 'AGENT' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    };
    const receipt = receiptFromHistoryItem(item);
    expect(receipt.heading).toBe('Send money receipt');
    expect(receipt.shareText).toContain('MN-REF-22');
    expect(receipt.shareText).toContain('MonieNaija agent');
    expect(receipt.shareText).toContain('Fee:');
    expect(receipt.shareText).toContain('VAT:');
    expect(receipt.shareText).not.toContain('internal-transfer-id');
  });

  test('C1: completed C2W result renders heading/status/amount/reference/time safely', () => {
    const receipt = receiptFromCashInResult(completedResult, 'Ada Nnaji');
    const { getByTestId, getByText, getByLabelText, queryByText } = render(<AgentReceipt receipt={receipt} />);

    expect(getByLabelText('MonieNaija')).toBeTruthy();
    expect(getByTestId('receipt-heading').props.children).toBe('Cash-in receipt');
    expect(getByTestId('receipt-status').props.children).toBe('Completed');
    expect(getByText('₦2,500.00')).toBeTruthy();
    expect(getByText('Ada Nnaji')).toBeTruthy();
    expect(getByText('800 *** 0001')).toBeTruthy(); // receiving number masked (board 07)
    expect(receipt.shareText).not.toContain('8000000001');
    expect(getByText('CASH_IN-c2w-abc')).toBeTruthy();
    for (const marker of SECRET_MARKERS) {
      expect(queryByText(new RegExp(marker))).toBeNull();
    }
  });

  test('C1c: completed Cash→Cash result renders safely WITHOUT transferCode', () => {
    const receipt = receiptFromCashToCashResult(completedCashToCashResult);
    const { getByTestId, getByText, getByLabelText, queryByText } = render(<AgentReceipt receipt={receipt} />);

    expect(getByLabelText('MonieNaija')).toBeTruthy();
    expect(getByTestId('receipt-heading').props.children).toBe('Send cash receipt');
    expect(getByTestId('receipt-status').props.children).toBe('Completed');
    expect(getByText('₦5,000.00')).toBeTruthy();
    expect(getByText('809 *** 5000')).toBeTruthy(); // beneficiary phone masked
    expect(receipt.shareText).not.toContain('8098765000');
    expect(getByText('CASH_TO_CASH-c2c-xyz')).toBeTruthy();
    expect(
      getByText(
        /money is kept safe until the receiver collects it/,
      ),
    ).toBeTruthy();
    expect(receipt.footerNote).not.toMatch(/paid out|collected already/i);

    // transferCode must NOT be anywhere in rendered text, view model, or share text:
    expect(queryByText(/SECRET_CODE_9999/)).toBeNull();
    expectSecretFree(JSON.stringify(receipt));
    expectSecretFree(receipt.shareText);
  });

  test('C1d: Cash-to-Cash claim receipt clearly states Customer-wallet credit and never physical payout', () => {
    const receipt = receiptFromCashToCashClaimResult(
      completedCashToCashClaimResult,
      'Emeka Obi',
      '8087654321',
    );
    const { getByTestId, getByText, getByLabelText, queryByText } = render(<AgentReceipt receipt={receipt} />);

    expect(getByTestId('receipt-heading').props.children).toBe('Claim cash receipt');
    expect(getByTestId('receipt-status').props.children).toBe('Completed');
    expect(getByText('Paid into the customer’s wallet')).toBeTruthy();
    expect(getByText('₦4,500.00')).toBeTruthy();
    expect(getByText('Emeka Obi')).toBeTruthy();
    expect(getByText('CASH_TO_CASH_CLAIM-claim-key-1')).toBeTruthy();
    expect(getByText(/No cash was given/)).toBeTruthy();
    expect(
      queryByText(/internal-claim-journal-uuid|internal-claim-customer-uuid|internal-claim-hash/),
    ).toBeNull();
    expectSecretFree(JSON.stringify(receipt));
    expectSecretFree(receipt.shareText);
  });

  test('C2: replayed result renders honest REPLAYED state and note', () => {
    const receipt = receiptFromCashInResult({
      ...completedResult,
      status: 'REPLAYED',
      replayed: true,
    });
    const { getByTestId, getByText } = render(<AgentReceipt receipt={receipt} />);
    expect(getByTestId('receipt-status').props.children).toBe('Already done');
    expect(getByText(/Nothing was sent twice/)).toBeTruthy();
  });

  test('C2b: replayed Cash→Cash result renders honest REPLAYED state and note', () => {
    const receipt = receiptFromCashToCashResult({
      ...completedCashToCashResult,
      status: 'REPLAYED',
      replayed: true,
      transferCode: undefined,
    });
    const { getByTestId, getByText } = render(<AgentReceipt receipt={receipt} />);
    expect(getByTestId('receipt-status').props.children).toBe('Already done');
    expect(getByText(/Nothing was sent twice/)).toBeTruthy();
  });

  test('C3: history item receipt includes fee/commission/narration only when authoritative', () => {
    const item: AgentHistoryItem = {
      id: 'id-scm-1',
      type: 'CASH_TO_CASH',
      status: 'CLAIMED',
      amountMinor: '500000',
      currency: 'NGN',
      direction: 'DEBIT',
      createdAt: '2026-06-03T09:00:00.000Z',
      completedAt: '2026-06-03T11:00:00.000Z',
      reference: 'C2C-x1',
      narration: 'Cash→Cash for 08030000099',
      feeMinor: '5000',
      counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08030000099' },
      commission: { commissionMinor: '2500', payable: true, treatment: 'ACCRUE' },
      failureCode: null,
      failureMessage: null,
    };
    const receipt = receiptFromHistoryItem(item);
    const { getByText } = render(<AgentReceipt receipt={receipt} />);
    expect(getByText('Send cash receipt')).toBeTruthy();
    expect(getByText('Collected')).toBeTruthy();
    expect(getByText('−₦5,000.00')).toBeTruthy();
    expect(getByText('₦50.00')).toBeTruthy(); // fee
    expect(getByText('₦25.00')).toBeTruthy(); // commission
    expect(getByText('Customer 080 *** 0099')).toBeTruthy(); // phone masked
    expect(receipt.lines.find((l) => l.label === 'Note')).toBeUndefined(); // system wording is not repeated
    expect(receipt.shareText).not.toContain('08030000099');
  });

  test('C3a: receipt strips raw internal UUIDs from narration but keeps the readable reference', () => {
    // Exact backend default narration for a Wallet→Cash write with no caller description.
    const item: AgentHistoryItem = {
      id: 'id-uuid-narration',
      type: 'CASH_OUT',
      status: 'COMPLETED',
      amountMinor: '150000',
      currency: 'NGN',
      direction: 'CREDIT',
      createdAt: '2026-12-10T23:32:51.000Z',
      completedAt: '2026-12-10T23:32:51.000Z',
      reference: 'CASH_OUT-w2c-mxi6ze6w-46810171',
      narration:
        'Wallet→Cash 150000 NGN from Customer 019201c4-4648-40c4-a1d9-5c75254550dc to Agent f6f8f072-e9be-4d57-a48d-88e8a244c9b9',
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    };
    const receipt = receiptFromHistoryItem(item);
    // The system's own description is not printed at all; the cleaned form is checked directly.
    expect(receipt.lines.find((l) => l.label === 'Note')).toBeUndefined();
    const narrationLine = { value: sanitizeNarration(item.narration!) };

    // No raw internal identifier survives on the receipt or in the share payload.
    const everything = JSON.stringify(receipt);
    expect(everything).not.toMatch(UUID);
    // The readable parts are preserved, and the human labels replace the ids.
    // The narration's own "150000 NGN" fragment is gone: 150000 is a MINOR-unit amount, so
    // labelling it "NGN" would claim ₦150,000 for a ₦1,500.00 transfer. Only the human labels
    // from the id rewrite remain.
    expect(narrationLine.value).toBe('Wallet→Cash from Customer wallet to this Agent');
    // And the narration cannot contradict the authoritative amount line.
    expect(narrationLine.value).not.toMatch(/150000|NGN/);
    expect(receipt.lines.find((l) => l.label === 'Amount')?.value).toBe('+₦1,500.00');
    // The resolvable business reference is still shown verbatim.
    expect(receipt.lines.find((l) => l.label === 'Reference')?.value).toBe(
      'CASH_OUT-w2c-mxi6ze6w-46810171',
    );
    expect(receipt.shareText).not.toMatch(UUID);
    expect(receipt.shareText).toContain('CASH_OUT-w2c-mxi6ze6w-46810171');
  });

  test('C3a3: narration money is dropped so it can never contradict the authoritative amount', () => {
    // Regression for the R23 capture, where the receipt showed Amount ₦1,500.00 next to
    // "Narration: Wallet→Cash 150000 NGN …" — a 100x overstatement caused by the backend
    // interpolating minor units while labelling them with the currency code.
    const item: AgentHistoryItem = {
      id: 'id-narration-money',
      type: 'CASH_OUT',
      status: 'COMPLETED',
      amountMinor: '150000',
      currency: 'NGN',
      direction: 'CREDIT',
      createdAt: '2026-12-10T23:32:51.000Z',
      completedAt: '2026-12-10T23:32:51.000Z',
      reference: 'CASH_OUT-w2c-mxi6ze6w-46810171',
      narration: 'Wallet→Cash 150000 NGN',
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    };

    const receipt = receiptFromHistoryItem(item);
    const narration = { value: sanitizeNarration(item.narration!) };
    expect(receipt.lines.find((l) => l.label === 'Note')).toBeUndefined();

    // The authoritative line keeps the correct minor→major conversion.
    expect(receipt.lines.find((l) => l.label === 'Amount')?.value).toBe('+₦1,500.00');
    // The narration carries no money at all — no bare minor-unit integer, no currency claim.
    expect(narration.value).toBe('Wallet→Cash');
    expect(narration.value).not.toMatch(/150000|NGN|\u20a6/);
    // Shared receipt text is held to the same rule, and still carries the reference.
    expect(receipt.shareText).toContain('Amount: +₦1,500.00');
    expect(receipt.shareText).toContain('Reference: CASH_OUT-w2c-mxi6ze6w-46810171');
    expect(receipt.shareText).not.toMatch(/150000 NGN|Note: Wallet→Cash/);
  });

  test('C3a4: sanitizeNarration handles formatted/decimal minor amounts without eating other numbers', () => {
    // Formatted and decimal amount fragments are removed together with their currency code.
    expect(sanitizeNarration('Wallet→Cash 150,000 NGN from Customer wallet')).toBe(
      'Wallet→Cash from Customer wallet',
    );
    expect(sanitizeNarration('Cash→Cash 500.00 NGN to beneficiary')).toBe(
      'Cash→Cash to beneficiary',
    );
    expect(sanitizeNarration('Wallet→Cash 150000 USD')).toBe('Wallet→Cash');
    // A phone number is not money, and a currency code with no amount is left alone.
    expect(sanitizeNarration('Cash→Cash for 08030000099')).toBe('Cash→Cash for 08030000099');
    expect(sanitizeNarration('Cash-to-Cash wallet claim')).toBe('Cash-to-Cash wallet claim');
  });

  test('C3a2: sanitizeNarration removes a bare UUID and leaves clean text untouched', () => {
    expect(sanitizeNarration('Wallet→Cash for 019201c4-4648-40c4-a1d9-5c75254550dc')).toBe(
      'Wallet→Cash for',
    );
    expect(sanitizeNarration('Cash→Cash for 08030000099')).toBe('Cash→Cash for 08030000099');
  });

  test('C3b: history-derived wallet claim receipt has claim-specific date and wallet-only note', () => {
    const item: AgentHistoryItem = {
      id: 'claim-history-internal-uuid',
      type: 'CASH_TO_CASH_CLAIM',
      status: 'COMPLETED',
      amountMinor: '450000',
      currency: 'NGN',
      direction: 'UNKNOWN',
      createdAt: '2026-06-04T11:30:00.000Z',
      completedAt: '2026-06-04T11:30:01.000Z',
      reference: 'CASH_TO_CASH_CLAIM-history-44',
      narration: 'Cash-to-Cash wallet claim',
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08030000123' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    };
    const receipt = receiptFromHistoryItem(item);
    const { getByTestId, getByText } = render(<AgentReceipt receipt={receipt} />);

    expect(getByTestId('receipt-heading').props.children).toBe(
      'Paid into wallet receipt',
    );
    expect(getByTestId('receipt-status').props.children).toBe('Completed');
    expect(getByText('₦4,500.00')).toBeTruthy();
    expect(getByText('Finished')).toBeTruthy();
    expect(getByText('Paid into wallet')).toBeTruthy();
    expect(getByText(/No cash was given/)).toBeTruthy();
    expect(getByText('Customer 080 *** 0123')).toBeTruthy();
  });

  test('C3c: history-derived Agent-cash receipt identifies float credit and separate handover', () => {
    const item: AgentHistoryItem = {
      id: 'cash-claim-history-internal-uuid',
      type: 'CASH_TO_CASH_CLAIM',
      status: 'COMPLETED',
      amountMinor: '450000',
      currency: 'NGN',
      direction: 'CREDIT',
      createdAt: '2026-06-04T11:30:00.000Z',
      completedAt: '2026-06-04T11:30:01.000Z',
      reference: 'CASH_TO_CASH_CLAIM-cash-44',
      narration: 'Cash-to-Cash cash payout',
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER', beneficiaryPhone: '08030000123' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    };
    const receipt = receiptFromHistoryItem(item);
    const { getByTestId, getByText } = render(<AgentReceipt receipt={receipt} />);

    expect(getByTestId('receipt-heading').props.children).toBe('Cash paid out receipt');
    expect(getByText('+₦4,500.00')).toBeTruthy();
    expect(getByText(/added to your float for the cash you paid out/)).toBeTruthy();
    expect(receipt.shareText).not.toMatch(/supervisor|workforce approval/i);
  });

  test('C4: missing optional fields are omitted gracefully', () => {
    const item: AgentHistoryItem = {
      id: 'id-x',
      type: 'CASH_IN',
      status: 'COMPLETED',
      amountMinor: '10000',
      currency: 'NGN',
      direction: 'DEBIT',
      createdAt: '2026-06-01T08:00:00.000Z',
      completedAt: null,
      reference: null,
      narration: null,
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER' },
      commission: null,
      failureCode: null,
      failureMessage: null,
    };
    const receipt = receiptFromHistoryItem(item);
    const { getByText, queryByText } = render(<AgentReceipt receipt={receipt} />);
    expect(getByText('Cash-in receipt')).toBeTruthy();
    expect(queryByText('Reference')).toBeNull();
    expect(queryByText('Fee')).toBeNull();
    expect(queryByText('Commission')).toBeNull();
  });

  test('C1b: no PIN/OTP exists anywhere in the receipt architecture (model accepts only safe fields)', () => {
    // Type contract inspection: the view model has no secret keys at all.
    const receipt = receiptFromCashInResult(completedResult);
    const keys =
      JSON.stringify(Object.keys(receipt)) +
      JSON.stringify(receipt.lines.map((l) => Object.keys(l)));
    expectSecretFree(keys);
    expectSecretFree(receipt.shareText);
  });

  test('share action asks RN Share with sanitized text only (no image export)', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValueOnce({ action: 'sharedAction' } as never);
    const receipt = receiptFromCashToCashResult(completedCashToCashResult);
    const { getByTestId } = render(<AgentReceipt receipt={receipt} />);
    fireEvent.press(getByTestId('receipt-share'));
    fireEvent.press(getByTestId('receipt-as-text'));
    await waitFor(() => expect(shareSpy).toHaveBeenCalled());
    const payload = shareSpy.mock.calls[0]?.[0] as { message: string };
    expect(payload.message).toContain('MonieNaija receipt');
    expect(payload.message).toContain('Status: Completed');
    expectSecretFree(payload.message);
    shareSpy.mockRestore();
  });

  test('E: transferCode-leak guard — even a leaked look-alike field never renders', () => {
    // History items never carry transferCode by contract; assert a hacked row
    // still can't smuggle display-once secrets into the receipt model.
    const hacked = receiptFromHistoryItem({
      id: 'hacked-id',
      type: 'CASH_TO_CASH',
      status: 'UNCLAIMED',
      amountMinor: '100000',
      currency: 'NGN',
      direction: 'DEBIT',
      createdAt: '2026-06-04T10:00:00.000Z',
      completedAt: null,
      reference: 'C2C-h',
      narration: null,
      feeMinor: '0',
      counterparty: { type: 'CUSTOMER' },
      commission: null,
      failureCode: null,
      failureMessage: null,
      // @ts-expect-error deliberately polluted fixture simulating a leak attempt
      transferCode: 'ABCD-1234',
    });
    const { queryByText } = render(<AgentReceipt receipt={hacked} />);
    expect(JSON.stringify(hacked)).not.toContain('ABCD-1234');
    expect(queryByText('ABCD-1234')).toBeNull();
  });

  test('F: ARENA 1 6-digit transferNumber and senderPhone render preserving leading zeros and zero secrets in locator/receipt share text', () => {
    const withLocator: AgentCashToCashResult = {
      ...completedCashToCashResult,
      senderPhone: '8039998877',
      transferNumber: '000042',
    };
    const locatorText = buildPublicCashToCashLocatorShareText(withLocator);
    expect(locatorText).not.toBeNull();
    expect(locatorText).toContain('000042');
    expect(locatorText).toContain('8039998877'); // sender phone is the public locator key
    expect(locatorText).not.toContain('8098765000'); // beneficiary phone never shared
    expectSecretFree(locatorText!);

    expect(buildPublicCashToCashLocatorShareText(completedCashToCashResult)).toBeNull();

    const receipt = receiptFromCashToCashResult(withLocator);
    const { getByText } = render(<AgentReceipt receipt={receipt} />);
    expect(getByText('000042')).toBeTruthy();
    expect(getByText('803 *** 8877')).toBeTruthy(); // sender phone masked on receipt
    expect(receipt.shareText).not.toContain('8039998877');
    expectSecretFree(JSON.stringify(receipt));
    expectSecretFree(receipt.shareText);
  });

  test('G: operation id stays on-screen for support but never enters share text', () => {
    const receipt = receiptFromCashInResult({
      ...completedResult,
      correlationId: 'corr-internal-42',
    } as AgentCashInResult);
    expect(receipt.lines.some((l) => l.label === 'Tracking number')).toBe(true);
    expect(receipt.shareText).not.toContain('corr-internal-42');
    expect(receipt.shareText).not.toContain('Tracking number');
  });
});
