/**
 * Arena 3 / B11 usability slice — Wallet to Bank operator wording.
 *
 * These are the rules the screenshots and the acceptance note depend on: a reserved transfer says
 * the funds are reserved and the bank transfer is awaiting confirmation, the total debited prefers
 * the fee binding's customer debit, and a UUID-only reference is reported as not human-readable
 * without being hidden from support.
 */
import {
  hasHumanReadableReference,
  humaniseCode,
  walletToBankAmount,
  walletToBankStatusCopy,
  walletToBankTechnicalRows,
} from '../src/screens/authenticated/wallet-to-bank-presentation';

describe('Wallet to Bank status copy', () => {
  it('explains RESERVED in plain language without claiming the transfer completed', () => {
    const copy = walletToBankStatusCopy('RESERVED');
    expect(copy.label).toBe('Reserved');
    expect(copy.explanation).toBe(
      'The money has left the wallet. We are waiting for the bank to confirm.',
    );
    expect(copy.explanation.toLowerCase()).not.toContain('completed');
  });

  it('gives a plain label for the settled and released states', () => {
    expect(walletToBankStatusCopy('SETTLED').label).toBe('Settled');
    expect(walletToBankStatusCopy('RELEASED').label).toBe('Released');
  });

  it('never invents an outcome for a lifecycle state it does not know', () => {
    const copy = walletToBankStatusCopy('PENDING_RECOVERY');
    expect(copy.label).toBe('Pending recovery');
    expect(copy.explanation).toBe(
      'The ledger records this transfer as pending recovery. Open the journal to see what was posted.',
    );
  });

  it('humanises codes in one place', () => {
    expect(humaniseCode('WALLET_TO_BANK')).toBe('Wallet to bank');
    expect(humaniseCode('')).toBe('Not recorded');
  });
});

describe('walletToBankAmount — what the headline may claim', () => {
  it('calls the principal a transfer amount when no debit is recorded', () => {
    const amount = walletToBankAmount({ amountMinor: '250000', feeMinor: null });
    expect(amount.kind).toBe('TRANSFER_AMOUNT');
    expect(amount.label).toBe('Transfer amount');
    expect(amount.minor).toBe('250000');
    expect(amount.chargesMinor).toBeNull();
    expect(amount.fee).toEqual({ state: 'MISSING' });
    // It says out loud that the debit is not established, instead of implying 250000 was paid.
    expect(amount.note).toContain('not established');
    expect(amount.note).toContain('transfer amount only');
    expect(amount.note).toContain('No fee, tax or debit is recorded');
  });

  it('never adds a principal to a fee and calls the sum a total debited', () => {
    // The old helper returned 255000 here. A fee without an authoritative debit is still not a
    // substantiated debit, so the headline stays the transfer amount.
    const amount = walletToBankAmount({ amountMinor: '250000', feeMinor: '5000' });
    expect(amount.kind).toBe('TRANSFER_AMOUNT');
    expect(amount.minor).toBe('250000');
    expect(amount.note).toContain("There was a fee, but we cannot confirm the total taken from the customer. This is the transfer amount only.");
    expect(amount.note).toContain("There was a fee, but we cannot confirm the total taken from the customer. This is the transfer amount only.");
  });

  it('uses Total debited when the fee binding publishes the customer debit, charges included', () => {
    const amount = walletToBankAmount({
      amountMinor: '250000',
      feeMinor: '5000',
      vatMinor: '375',
      investigation: { totalDebitMinor: '255375' },
    });
    expect(amount.kind).toBe('TOTAL_DEBITED');
    expect(amount.label).toBe('Total debited');
    expect(amount.minor).toBe('255375');
    expect(amount.transferAmountMinor).toBe('250000');
    expect(amount.chargesMinor).toBe('5375');
    expect(amount.note).toBeNull();
  });

  it('keeps an explicit zero fee distinct from a missing one', () => {
    const zero = walletToBankAmount({
      amountMinor: '250000',
      feeMinor: '0',
      investigation: { totalDebitMinor: '250000' },
    });
    expect(zero.fee).toEqual({ state: 'RECORDED', minor: '0' });
    expect(zero.kind).toBe('TOTAL_DEBITED');
    expect(zero.chargesMinor).toBe('0');

    const missing = walletToBankAmount({ amountMinor: '250000', feeMinor: null });
    expect(missing.fee).toEqual({ state: 'MISSING' });
    expect(missing.kind).toBe('TRANSFER_AMOUNT');
  });

  it('does not treat a zero fee as a zero debit', () => {
    // Fee 0 but no published customer debit: still not a substantiated debit.
    const amount = walletToBankAmount({ amountMinor: '250000', feeMinor: '0' });
    expect(amount.kind).toBe('TRANSFER_AMOUNT');
    expect(amount.fee).toEqual({ state: 'RECORDED', minor: '0' });
    expect(amount.note).toContain("There was a fee, but we cannot confirm the total taken from the customer. This is the transfer amount only.");
  });

  it('refuses values it cannot state truthfully', () => {
    const amount = walletToBankAmount({
      amountMinor: 'not-a-number',
      investigation: { totalDebitMinor: '12.5' },
    });
    expect(amount.kind).toBe('TRANSFER_AMOUNT');
    expect(amount.minor).toBeNull();
    expect(amount.transferAmountMinor).toBeNull();
  });

  it('reports the charges only when the debit covers the principal', () => {
    const amount = walletToBankAmount({
      amountMinor: '250000',
      investigation: { totalDebitMinor: '200000' },
    });
    expect(amount.kind).toBe('TOTAL_DEBITED');
    expect(amount.chargesMinor).toBeNull();
  });
});

describe('reference readability', () => {
  it('treats a commitment UUID as not human-readable', () => {
    expect(hasHumanReadableReference('53457c5e-8b23-463f-92a3-a3b13cc02bdf')).toBe(false);
  });

  it('treats a published operation reference as human-readable', () => {
    expect(hasHumanReadableReference('W2B-2026-000123')).toBe(true);
  });

  it('treats an absent reference as not human-readable', () => {
    expect(hasHumanReadableReference('')).toBe(false);
  });
});

describe('technical rows', () => {
  it('keeps raw ids and codes, and labels the ones it knows', () => {
    const rows = walletToBankTechnicalRows({
      id: '53457c5e-8b23-463f-92a3-a3b13cc02bdf',
      status: 'RESERVED',
      reference: '53457c5e-8b23-463f-92a3-a3b13cc02bdf',
      institutionId: undefined,
      amountMinor: '250000',
      feeMinor: null,
      vatMinor: null,
      investigation: {
        principalType: 'CUSTOMER',
        walletId: 'b7f0f0f0-0000-4000-8000-000000000001',
        providerReference: null,
        externalOperationId: null,
        totalDebitMinor: null,
      },
    });
    const byLabel = Object.fromEntries(rows.map((row) => [row.label, row.value]));
    expect(byLabel['Business transaction ID']).toBe("53457C5E");
    expect(byLabel['Lifecycle state code']).toBe('RESERVED');
    expect(byLabel['Service fee (minor units)']).toBe('Not recorded');
    expect(byLabel['Tax (minor units)']).toBe('Not recorded');
    expect(byLabel['Institution']).toBe('Unattributed (platform-wide)');
    expect(byLabel['Principal type']).toBe('CUSTOMER');
    expect(byLabel['Wallet ID']).toBe('b7f0f0f0-0000-4000-8000-000000000001');
    // Absent provider plumbing is omitted rather than rendered as "null".
    expect(rows.some((row) => row.value === 'null')).toBe(false);
    expect(byLabel['Provider reference']).toBeUndefined();
  });

  it('prints a recorded zero fee as zero, not as missing', () => {
    const rows = walletToBankTechnicalRows({
      id: 'x',
      status: 'RESERVED',
      amountMinor: '250000',
      feeMinor: '0',
      vatMinor: '0',
    });
    const byLabel = Object.fromEntries(rows.map((row) => [row.label, row.value]));
    expect(byLabel['Service fee (minor units)']).toBe('0');
    expect(byLabel['Tax (minor units)']).toBe('0');
  });

  it('humanises an investigation key it has no label for instead of dropping it', () => {
    const rows = walletToBankTechnicalRows({
      id: 'x',
      status: 'RESERVED',
      investigation: { someNewField: 'value' },
    });
    expect(rows).toContainEqual({ label: 'Some new field', value: 'value' });
  });
});
