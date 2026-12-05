/**
 * Transaction type for a statement row, taken from the record that caused the posting.
 *
 * ## Where the type comes from
 *
 * A ledger journal does not carry a product type of its own. What it does carry — in some cases — is
 * a link from the business record that produced it: a `transfers` row names its journal, a
 * `financial_commitment` names its reservation and resolution journals, an inbound funding receipt
 * names the journal it credited. Cash postings record their own source in the journal metadata
 * (`canonicalService`), and a reversal records itself (`reversal_of_journal_id`).
 *
 * This module reads exactly those records, and nothing else. It never guesses from the narration,
 * never looks at the reference prefix, and never reads the debit/credit direction as if direction
 * were type: a credit can be a cash deposit, a bank deposit, an agent funding or a reversal, so
 * direction alone would be a fabricated answer. A row whose source records no type prints
 * "Type not recorded.", which is the honest statement that the platform did not record one.
 *
 * The lookup mirrors the source list Transaction History already reports (see
 * `transaction-history.controller.ts`): the same tables, the same literals, the same predicates.
 * Where a journal is recorded by more than one source — the schema mostly forbids it, and a unique
 * index covers the common case — the alphabetically first recorded type wins, so the output is
 * deterministic rather than dependent on row order.
 */

/** Readable labels for the recorded type codes. Codes are the platform's stable machine values. */
export const TRANSACTION_TYPE_LABELS: Readonly<Record<string, string>> = {
  CASH_IN: 'Cash deposit',
  CASH_OUT: 'Cash withdrawal',
  CASH_TO_CASH: 'Cash to cash',
  WALLET_TRANSFER: 'Wallet transfer',
  WALLET_TO_BANK: 'Bank withdrawal',
  BANK_TO_WALLET: 'Bank deposit',
  CUSTOMER_FUNDING: 'Customer funding',
  AGENT_FUNDING: 'Agent funding',
  AGENT_DEFUNDING: 'Agent defunding',
  REVERSAL: 'Reversal',
};

/**
 * What a row prints when no record establishes a type. A full stop is part of the copy: it reads as
 * a sentence on the document, not as a missing field the reader should try to interpret.
 */
export const TRANSACTION_TYPE_NOT_RECORDED = 'Type not recorded.';

/**
 * The recorded type code, or the label for a row that has none.
 *
 * A recorded but unmapped code is not dropped and not invented: it is printed as a readable form of
 * the code the platform actually stored, so a new product shows up under its own name instead of
 * silently joining the rows we could not classify.
 */
export function transactionTypeLabel(recorded: string | null | undefined): string {
  if (recorded === null || recorded === undefined) return TRANSACTION_TYPE_NOT_RECORDED;
  const code = recorded.trim().toUpperCase();
  if (code === '') return TRANSACTION_TYPE_NOT_RECORDED;
  const label = TRANSACTION_TYPE_LABELS[code];
  if (label) return label;
  const words = code.toLowerCase().replace(/[_-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Recorded type for each journal id, from the records that name it.
 *
 * Every branch is restricted to the requested ids, so the read costs one indexed lookup per source
 * and never scans a product table. A journal that no source names simply does not appear in the
 * result, which the caller renders as "Type not recorded." — absence of a record is not an error.
 */
export const RECORDED_TRANSACTION_TYPE_SQL = `
WITH wanted AS (SELECT unnest($1::uuid[]) AS journal_id),
recorded AS (
  SELECT t.journal_id AS journal_id, 'WALLET_TRANSFER'::text AS type
    FROM transfers t JOIN wanted w ON w.journal_id = t.journal_id
   WHERE t.journal_id IS NOT NULL
  UNION ALL
  SELECT c.journal_id, 'CASH_TO_CASH'
    FROM cash_to_cash_transfers c JOIN wanted w ON w.journal_id = c.journal_id
   WHERE c.journal_id IS NOT NULL
  UNION ALL
  SELECT c.claim_journal_id, 'CASH_TO_CASH'
    FROM cash_to_cash_transfers c JOIN wanted w ON w.journal_id = c.claim_journal_id
   WHERE c.claim_journal_id IS NOT NULL
  UNION ALL
  SELECT j.id, j.metadata->>'canonicalService'
    FROM ledger_journals j JOIN wanted w ON w.journal_id = j.id
   WHERE j.metadata->>'canonicalService' IN ('CASH_IN', 'CASH_OUT')
     AND j.reversal_of_journal_id IS NULL
  UNION ALL
  SELECT fc.reservation_journal_id, 'WALLET_TO_BANK'
    FROM financial_commitments fc JOIN wanted w ON w.journal_id = fc.reservation_journal_id
   WHERE fc.reservation_journal_id IS NOT NULL
  UNION ALL
  SELECT fc.resolution_journal_id, 'WALLET_TO_BANK'
    FROM financial_commitments fc JOIN wanted w ON w.journal_id = fc.resolution_journal_id
   WHERE fc.resolution_journal_id IS NOT NULL
  UNION ALL
  SELECT r.journal_id, 'BANK_TO_WALLET'
    FROM inbound_funding_receipts r JOIN wanted w ON w.journal_id = r.journal_id
   WHERE r.journal_id IS NOT NULL AND r.status = 'CREDITED'
  UNION ALL
  SELECT b.credit_journal_id, 'BANK_TO_WALLET'
    FROM banking_inbound_payments b JOIN wanted w ON w.journal_id = b.credit_journal_id
   WHERE b.credit_journal_id IS NOT NULL
  UNION ALL
  SELECT r.journal_id, 'AGENT_FUNDING'
    FROM agent_float_funding_receipts r JOIN wanted w ON w.journal_id = r.journal_id
   WHERE r.journal_id IS NOT NULL
  UNION ALL
  SELECT r.journal_id, 'CUSTOMER_FUNDING'
    FROM customer_funding_requests r JOIN wanted w ON w.journal_id = r.journal_id
   WHERE r.journal_id IS NOT NULL
  UNION ALL
  SELECT r.journal_id,
         CASE r.direction WHEN 'FUND' THEN 'AGENT_FUNDING' ELSE 'AGENT_DEFUNDING' END
    FROM agent_funding_requests r JOIN wanted w ON w.journal_id = r.journal_id
   WHERE r.journal_id IS NOT NULL
)
SELECT journal_id::text AS journal_id, MIN(type) AS type
  FROM recorded
 WHERE type IS NOT NULL
 GROUP BY journal_id
`;

/** Minimal shape of the query runner this module needs; keeps the unit tests free of TypeORM. */
export interface StatementQueryRunner {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

/** Resolves the recorded type code for each of `journalIds`, omitting journals nothing recorded. */
export async function recordedTransactionTypes(
  runner: StatementQueryRunner,
  journalIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(journalIds.filter((id) => typeof id === 'string' && id.length > 0))];
  if (ids.length === 0) return new Map();
  const rows = (await runner.query(RECORDED_TRANSACTION_TYPE_SQL, [ids])) as Array<{
    journal_id: string;
    type: string;
  }>;
  return new Map(rows.map((row) => [row.journal_id, row.type]));
}
