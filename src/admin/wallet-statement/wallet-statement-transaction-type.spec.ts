import {
  RECORDED_TRANSACTION_TYPE_SQL,
  TRANSACTION_TYPE_LABELS,
  TRANSACTION_TYPE_NOT_RECORDED,
  recordedTransactionTypes,
  transactionTypeLabel,
} from './wallet-statement-transaction-type';

describe('statement transaction type', () => {
  describe('labels come from the recorded code, never from the row', () => {
    test('every recorded product code has a readable label', () => {
      expect(transactionTypeLabel('CASH_IN')).toBe('Cash deposit');
      expect(transactionTypeLabel('CASH_OUT')).toBe('Cash withdrawal');
      expect(transactionTypeLabel('CASH_TO_CASH')).toBe('Cash to cash');
      expect(transactionTypeLabel('WALLET_TRANSFER')).toBe('Wallet transfer');
      expect(transactionTypeLabel('WALLET_TO_BANK')).toBe('Bank withdrawal');
      expect(transactionTypeLabel('BANK_TO_WALLET')).toBe('Bank deposit');
      expect(transactionTypeLabel('CUSTOMER_FUNDING')).toBe('Customer funding');
      expect(transactionTypeLabel('AGENT_FUNDING')).toBe('Agent funding');
      expect(transactionTypeLabel('AGENT_DEFUNDING')).toBe('Agent defunding');
      expect(transactionTypeLabel('REVERSAL')).toBe('Reversal');
    });

    test('a row with no recorded type says so, and says it the same way every time', () => {
      for (const missing of [null, undefined, '', '   ']) {
        expect(transactionTypeLabel(missing)).toBe(TRANSACTION_TYPE_NOT_RECORDED);
        expect(transactionTypeLabel(missing)).toBe('Type not recorded.');
      }
    });

    test('the recorded code is normalised, not case-matched', () => {
      expect(transactionTypeLabel('cash_in')).toBe('Cash deposit');
      expect(transactionTypeLabel(' Wallet_Transfer ')).toBe('Wallet transfer');
    });

    test('a recorded type we have no label for keeps its own name instead of the fallback', () => {
      expect(transactionTypeLabel('PENSION_TOP_UP')).toBe('Pension top up');
      expect(transactionTypeLabel('PENSION_TOP_UP')).not.toBe(TRANSACTION_TYPE_NOT_RECORDED);
      expect(transactionTypeLabel('SOMETHING')).toBe('Something');
    });

    test('the label set has no empty values and no fallback masquerading as a product', () => {
      for (const [code, label] of Object.entries(TRANSACTION_TYPE_LABELS)) {
        expect(label.trim()).not.toBe('');
        expect(label).not.toBe(TRANSACTION_TYPE_NOT_RECORDED);
        expect(code).toBe(code.toUpperCase());
      }
    });
  });

  describe('the lookup reads only records that name the journal', () => {
    const runner = (rows: Array<{ journal_id: string; type: string }>) => {
      const calls: Array<{ sql: string; parameters?: unknown[] }> = [];
      return {
        calls,
        query: (sql: string, parameters?: unknown[]) => {
          calls.push({ sql, parameters });
          return Promise.resolve(rows);
        },
      };
    };

    test('an empty statement reads nothing', async () => {
      const fake = runner([]);
      expect(await recordedTransactionTypes(fake, [])).toEqual(new Map());
      expect(fake.calls).toHaveLength(0);
    });

    test('the ids are de-duplicated and passed as one uuid array', async () => {
      const fake = runner([{ journal_id: 'a', type: 'CASH_IN' }]);
      const types = await recordedTransactionTypes(fake, ['a', 'a', '', 'b']);
      expect(fake.calls).toHaveLength(1);
      expect(fake.calls[0]!.parameters).toEqual([['a', 'b']]);
      expect(fake.calls[0]!.sql).toBe(RECORDED_TRANSACTION_TYPE_SQL);
      expect(types.get('a')).toBe('CASH_IN');
    });

    test('a journal no record names is simply absent from the result', async () => {
      const fake = runner([{ journal_id: 'a', type: 'WALLET_TRANSFER' }]);
      const types = await recordedTransactionTypes(fake, ['a', 'b']);
      expect(types.get('a')).toBe('WALLET_TRANSFER');
      expect(types.has('b')).toBe(false);
    });

    test('the query names its sources rather than inferring from the journal', () => {
      // Guard against a future edit that starts guessing: the SQL must read business records and the
      // journal's own recorded metadata, and must never look at narration, reference or direction.
      expect(RECORDED_TRANSACTION_TYPE_SQL).toContain('FROM transfers');
      expect(RECORDED_TRANSACTION_TYPE_SQL).toContain('financial_commitments');
      expect(RECORDED_TRANSACTION_TYPE_SQL).toContain('inbound_funding_receipts');
      expect(RECORDED_TRANSACTION_TYPE_SQL).toContain("metadata->>'canonicalService'");
      expect(RECORDED_TRANSACTION_TYPE_SQL).not.toMatch(/description\s*(=|ILIKE)/i);
      expect(RECORDED_TRANSACTION_TYPE_SQL).not.toMatch(/reference\s*(LIKE|ILIKE)/i);
    });
  });
});
