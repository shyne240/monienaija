import type { DataSource } from 'typeorm';

export const PROVIDER_RECOVERY_REASON =
  'Confirmed bank transfer settlement requires governed provider recovery, not a generic journal reversal';

/** Same persisted fact at inspection, maker request and transactional checker execution. */
export async function requiresProviderRecovery(
  reader: Pick<DataSource, 'query'>,
  journalId: string,
): Promise<boolean> {
  const rows = await reader.query<Array<{ id: string }>>(
    `SELECT id FROM external_settlements
      WHERE journal_id=$1 AND decision='SETTLE' AND status='POSTED'
        AND lifecycle_state='SETTLED' AND reversal_journal_id IS NULL
      LIMIT 1`,
    [journalId],
  );
  return rows.length > 0;
}
