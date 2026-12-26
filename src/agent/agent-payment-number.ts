import type { DataSource } from 'typeorm';

/**
 * The plain number people see for a cash-in, cash-out or float movement (000149). Looking it up must
 * never turn a finished payment into an error, so a failed look-up is simply no number.
 */
export async function agentPaymentNumber(
  db: DataSource,
  journalId: string | null | undefined,
): Promise<string | null> {
  if (!journalId) return null;
  try {
    const rows = await db.query<Array<{ number: string }>>(
      `SELECT number FROM agent_payment_numbers WHERE journal_id=$1`,
      [journalId],
    );
    return rows[0]?.number ?? null;
  } catch {
    return null;
  }
}
