import {
  resolveTransactionHistoryLink,
  transactionHistoryLink,
} from '../src/screens/authenticated/transaction-history-link';
import { missingHistoryScopes } from '../src/screens/authenticated/TransactionHistoryScreen';

const journal = (kind: 'NORMAL' | 'IS_REVERSAL' | 'REVERSED' = 'NORMAL') => ({
  id: '5f0c6f4e-1111-4222-8333-444455556666',
  reversal: { kind },
});

describe('Finance → Transaction History detail-link contract', () => {
  it('uses the published hash format', () => {
    expect(transactionHistoryLink('WALLET_TRANSFER', 'abc-123')).toBe(
      '#transaction-history/WALLET_TRANSFER/abc-123',
    );
  });

  it('links a wallet transfer by transfers.id', () => {
    const resolved = resolveTransactionHistoryLink(
      { type: 'TRANSFER', id: 'transfer-id' },
      journal(),
    );
    expect(resolved).toEqual({
      available: true,
      target: { type: 'WALLET_TRANSFER', id: 'transfer-id' },
    });
  });

  it('links cash-to-cash by the parent cash_to_cash_transfers.id', () => {
    const resolved = resolveTransactionHistoryLink(
      { type: 'CASH_TO_CASH', id: 'c2c-id' },
      journal(),
    );
    expect(resolved.available && resolved.target).toEqual({
      type: 'CASH_TO_CASH',
      id: 'c2c-id',
    });
  });

  it('links cash-in/out by the original posted journal ID, not the deposit id', () => {
    const deposit = resolveTransactionHistoryLink({ type: 'DEPOSIT', id: 'deposit-id' }, journal());
    const withdrawal = resolveTransactionHistoryLink(
      { type: 'WITHDRAWAL', id: 'withdrawal-id' },
      journal('REVERSED'),
    );
    expect(deposit.available && deposit.target).toEqual({
      type: 'CASH_IN',
      id: journal().id,
    });
    expect(withdrawal.available && withdrawal.target).toEqual({
      type: 'CASH_OUT',
      id: journal().id,
    });
  });

  it('never links a reversal journal as the cash-in/out business key', () => {
    const resolved = resolveTransactionHistoryLink(
      { type: 'DEPOSIT', id: 'deposit-id' },
      journal('IS_REVERSAL'),
    );
    expect(resolved.available).toBe(false);
    if (!resolved.available) expect(resolved.reason).toMatch(/This is a reversed record\. Open the first record to see the cash in or cash out\./i);
  });

  it('links Bank to Wallet by the persisted immutable bank-intake UUID', () => {
    const intake = '1c8c3340-ccec-41f5-882b-80a0c93a3a82';
    const resolved = resolveTransactionHistoryLink(
      { type: 'BANK_TO_WALLET', id: intake },
      journal(),
    );
    expect(resolved.available && resolved.target).toEqual({ type: 'BANK_TO_WALLET', id: intake });
  });

  it('never links Bank to Wallet without a real intake UUID or from a reversal journal', () => {
    const receiptId = '1c8c3340-ccec-41f5-882b-80a0c93a3a82';
    const missing = resolveTransactionHistoryLink(
      { type: 'BANK_TO_WALLET', id: 'not-a-uuid' },
      journal(),
    );
    const reversal = resolveTransactionHistoryLink(
      { type: 'BANK_TO_WALLET', id: receiptId },
      journal('IS_REVERSAL'),
    );
    expect(missing.available).toBe(false);
    if (!missing.available) expect(missing.reason).toMatch(/We could not find the bank payment for this record\./i);
    expect(reversal.available).toBe(false);
    if (!reversal.available) expect(reversal.reason).toMatch(/This is a reversed record\. Open the first record to see the transaction\./i);
  });

  it('returns Agent Funding to its governed funding request UUID (B03)', () => {
    const requestId = '8b1d0f4e-2222-4333-8444-555566667777';
    const resolved = resolveTransactionHistoryLink(
      { type: 'AGENT_FUNDING', id: requestId },
      journal(),
    );
    expect(resolved).toEqual({
      available: true,
      target: { type: 'AGENT_FUNDING', id: requestId },
    });
  });

  it('returns Agent Defunding as AGENT_DEFUNDING, never as a funding instruction', () => {
    const requestId = '8b1d0f4e-2222-4333-8444-555566667777';
    const resolved = resolveTransactionHistoryLink(
      { type: 'AGENT_DEFUNDING', id: requestId },
      journal(),
    );
    expect(resolved).toEqual({
      available: true,
      target: { type: 'AGENT_DEFUNDING', id: requestId },
    });
  });

  it('never builds an Agent funding link from a non-UUID or journal-derived identity', () => {
    const journalId = journal().id;
    for (const id of ['not-a-uuid', journalId.replace(/-/g, ''), 'AGENT-FUNDING-1']) {
      const resolved = resolveTransactionHistoryLink({ type: 'AGENT_FUNDING', id }, journal());
      expect(resolved.available).toBe(false);
      if (!resolved.available) expect(resolved.reason).toMatch(/We could not find the agent money request for this record\./i);
    }
  });

  it('links a Wallet to Bank commitment by financial_commitments.id (B11)', () => {
    const commitmentId = 'c1a2b3c4-3333-4444-8555-666677778888';
    const resolved = resolveTransactionHistoryLink(
      { type: 'WALLET_TO_BANK', id: commitmentId },
      journal(),
    );
    expect(resolved).toEqual({
      available: true,
      target: { type: 'WALLET_TO_BANK', id: commitmentId },
    });
    expect(transactionHistoryLink('WALLET_TO_BANK', commitmentId)).toBe(
      `#transaction-history/WALLET_TO_BANK/${commitmentId}`,
    );
  });

  it('refuses a Wallet to Bank link whose id is not the commitment UUID', () => {
    for (const id of ['not-a-uuid', '1936E1A3385B45BFB18FDCEABBD5F8', 'W2B-0001']) {
      const resolved = resolveTransactionHistoryLink({ type: 'WALLET_TO_BANK', id }, journal());
      expect(resolved.available).toBe(false);
      if (!resolved.available) expect(resolved.reason).toMatch(/We could not find the bank transfer for this record\./i);
    }
  });

  it('reports unavailable for products without a history mapping', () => {
    for (const type of ['CUSTOMER_FUNDING', 'INBOUND_FUNDING', 'CASH_OUT_EXECUTION']) {
      const resolved = resolveTransactionHistoryLink({ type, id: 'x' }, journal());
      expect(resolved.available).toBe(false);
    }
  });

  it('reports unavailable when no source transaction is linked', () => {
    expect(resolveTransactionHistoryLink(null, journal()).available).toBe(false);
  });

  it('keeps unavailable feedback plain and silent about foreign records (B03)', () => {
    const unsupported = resolveTransactionHistoryLink(
      { type: 'INBOUND_FUNDING', id: 'x' },
      journal(),
    );
    const missing = resolveTransactionHistoryLink(undefined, journal());
    for (const resolved of [unsupported, missing]) {
      expect(resolved.available).toBe(false);
      if (resolved.available) continue;
      // No internal vocabulary, identifiers, or hints about records the caller cannot see.
      expect(resolved.reason).not.toMatch(/inbound funding|_|UUID|not found|does not exist/i);
      expect(resolved.reason).toMatch(/[.!]$/);
    }
  });
});

describe('Agent Funding detail requires both reads (B03)', () => {
  it('names the missing scope for a single-entitlement session', () => {
    expect(missingHistoryScopes('AGENT_FUNDING', ['transaction.view'])).toEqual(['ledger.view']);
    expect(missingHistoryScopes('AGENT_FUNDING', ['ledger.view'])).toEqual(['transaction.view']);
    expect(missingHistoryScopes('AGENT_DEFUNDING', [])).toEqual([
      'transaction.view',
      'ledger.view',
    ]);
  });

  it('allows a session holding both reads and every other product on transaction.view alone', () => {
    expect(missingHistoryScopes('AGENT_FUNDING', ['transaction.view', 'ledger.view'])).toEqual([]);
    expect(missingHistoryScopes('WALLET_TRANSFER', ['transaction.view'])).toEqual([]);
    expect(missingHistoryScopes('BANK_TO_WALLET', ['transaction.view'])).toEqual([]);
  });
});
