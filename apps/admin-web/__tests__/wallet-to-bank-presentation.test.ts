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
  totalDebitedMinor,
  walletToBankStatusCopy,
  walletToBankTechnicalRows,
} from '../src/screens/authenticated/wallet-to-bank-presentation';

describe('Wallet to Bank status copy', () => {
  it('explains RESERVED in plain language without claiming the transfer completed', () => {
    const copy = walletToBankStatusCopy('RESERVED');
    expect(copy.label).toBe('Reserved');
    expect(copy.explanation).toBe(
      'Funds are reserved and the bank transfer is awaiting confirmation.',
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

describe('totalDebitedMinor', () => {
  it("prefers the fee binding's customer debit when the server publishes one", () => {
    expect(
      totalDebitedMinor({
        amountMinor: '250000',
        feeMinor: '5000',
        investigation: { totalDebitMinor: '256250' },
      }),
    ).toBe('256250');
  });

  it('adds the recorded fee when no customer debit was bound', () => {
    expect(totalDebitedMinor({ amountMinor: '250000', feeMinor: '5000' })).toBe('255000');
  });

  it('reports the principal when the fee is not recorded', () => {
    expect(totalDebitedMinor({ amountMinor: '250000', feeMinor: null })).toBe('250000');
  });

  it('refuses a value it cannot state truthfully', () => {
    expect(totalDebitedMinor({ amountMinor: 'not-a-number' })).toBeNull();
    expect(
      totalDebitedMinor({ amountMinor: '1', investigation: { totalDebitMinor: '12.5' } }),
    ).toBe('1');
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
    expect(byLabel['Business transaction ID']).toBe('53457c5e-8b23-463f-92a3-a3b13cc02bdf');
    expect(byLabel['Lifecycle state code']).toBe('RESERVED');
    expect(byLabel['Fee (minor units)']).toBe('Not recorded');
    expect(byLabel['Institution']).toBe('Unattributed (platform-wide)');
    expect(byLabel['Principal type']).toBe('CUSTOMER');
    expect(byLabel['Wallet ID']).toBe('b7f0f0f0-0000-4000-8000-000000000001');
    // Absent provider plumbing is omitted rather than rendered as "null".
    expect(rows.some((row) => row.value === 'null')).toBe(false);
    expect(byLabel['Provider reference']).toBeUndefined();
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
