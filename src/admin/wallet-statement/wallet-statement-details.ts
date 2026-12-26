import { sanitizeNarration } from './wallet-statement.format';
import type { StatementQueryRunner } from './wallet-statement-transaction-type';

/** What the product records say about one posting: its short reference and who it was with. */
export interface StatementEntryDetail {
  readonly reference: string | null;
  readonly description: string | null;
}

/**
 * Read from the records that produced each posting, never guessed from the journal text. `$2` is
 * the wallet the statement is for, which decides whether a transfer reads "To" or "From".
 */
const DETAIL_SQL = `
WITH wanted AS (SELECT unnest($1::uuid[]) AS journal_id)
SELECT t.journal_id::text AS journal_id, t.payment_reference::text AS reference,
       CASE WHEN t.source_wallet_id=$2::uuid THEN 'To' ELSE 'From' END AS way,
       p.display_name::text AS name, t.narration::text AS note
  FROM transfers t JOIN wanted w ON w.journal_id=t.journal_id
  JOIN wallet_accounts o ON o.id=CASE WHEN t.source_wallet_id=$2::uuid
                                      THEN t.destination_wallet_id ELSE t.source_wallet_id END
  LEFT JOIN customer_profiles p ON p.customer_id::text=o.customer_id AND p.is_active
UNION ALL
SELECT w.journal_id::text, wd.payment_reference::text,
       CASE WHEN w.journal_id=fc.reservation_journal_id THEN 'To' ELSE 'Returned, transfer to' END,
       COALESCE(cb.display_name,cb.nickname)::text, wd.narration::text
  FROM financial_commitments fc
  JOIN wanted w ON w.journal_id IN (fc.reservation_journal_id,fc.resolution_journal_id)
  LEFT JOIN external_operations eo ON eo.id=fc.external_operation_id
  LEFT JOIN withdrawals wd ON wd.id=eo.resource_id
  LEFT JOIN financial_commitment_destinations d ON d.commitment_id=fc.id
  LEFT JOIN customer_beneficiaries cb ON cb.id=d.beneficiary_id
UNION ALL
SELECT r.journal_id::text, COALESCE(r.short_reference,r.reference)::text, 'Money added', NULL, NULL
  FROM customer_funding_requests r JOIN wanted w ON w.journal_id=r.journal_id
UNION ALL
SELECT n.journal_id::text, n.number::text,
       CASE j.metadata->>'canonicalService' WHEN 'CASH_IN' THEN 'Cash paid in' WHEN 'CASH_OUT' THEN 'Cash taken out'
            ELSE CASE j.metadata->>'direction' WHEN 'FUND' THEN 'Float added' ELSE 'Float returned' END END,
       NULL, NULL
  FROM agent_payment_numbers n JOIN wanted w ON w.journal_id=n.journal_id
  JOIN ledger_journals j ON j.id=n.journal_id`;

export async function statementEntryDetails(
  runner: StatementQueryRunner,
  journalIds: readonly string[],
  walletId: string,
): Promise<ReadonlyMap<string, StatementEntryDetail>> {
  const ids = [...new Set(journalIds)];
  if (ids.length === 0) return new Map();
  const rows = ((await runner.query(DETAIL_SQL, [ids, walletId])) ?? []) as Array<{
    journal_id: string;
    reference: string | null;
    way: string;
    name: string | null;
    note: string | null;
  }>;
  return new Map(
    rows.map((row) => {
      const who = row.name?.trim() ? `${row.way} ${row.name.trim()}` : null;
      const text = who ?? (/^(To|From|Returned)\b/.test(row.way) ? null : row.way);
      return [
        row.journal_id,
        {
          reference: row.reference,
          description: sanitizeNarration([text, row.note?.trim()].filter(Boolean).join(': ')),
        },
      ];
    }),
  );
}
