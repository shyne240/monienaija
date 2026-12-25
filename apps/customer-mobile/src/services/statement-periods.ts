export type StatementChoice = 'THIS_MONTH' | 'LAST_MONTH' | 'THREE_MONTHS' | 'THIS_YEAR' | 'CUSTOM';

const iso = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month, day));
  return date.toISOString().slice(0, 10);
};

/** Ready-made statement periods, by the calendar on the customer's phone. */
export function statementPeriods(
  now: Date,
): Record<Exclude<StatementChoice, 'CUSTOM'>, { from: string; to: string }> {
  const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const today = iso(year, month, day);
  return {
    THIS_MONTH: { from: iso(year, month, 1), to: today },
    LAST_MONTH: { from: iso(year, month - 1, 1), to: iso(year, month, 0) },
    THREE_MONTHS: { from: iso(year, month - 2, 1), to: today },
    THIS_YEAR: { from: iso(year, 0, 1), to: today },
  };
}
