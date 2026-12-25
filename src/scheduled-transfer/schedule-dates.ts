export type ScheduleFrequency = 'ONCE' | 'WEEKLY' | 'MONTHLY';

const DAY = 86_400_000;
const parse = (value: string) => new Date(`${value}T00:00:00Z`);
const format = (date: Date) => date.toISOString().slice(0, 10);

/** Today by the clock in Lagos, which is always one hour ahead of UTC. */
export const lagosToday = (now: Date): string => format(new Date(now.getTime() + 3_600_000));

export function isCalendarDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(parse(value).getTime()) &&
    format(parse(value)) === value
  );
}

/**
 * The first payment day after `after`, or null when there is none left. Monthly payments keep the
 * day they started on; a month too short for it uses its last day, and the next month goes back.
 * Days that passed while the service was off are not paid all at once afterwards.
 */
export function nextPaymentDay(
  frequency: ScheduleFrequency,
  startsOn: string,
  after: string,
): string | null {
  if (startsOn > after) return startsOn;
  if (frequency === 'ONCE') return null;
  const start = parse(startsOn);
  if (frequency === 'WEEKLY') {
    const weeks = Math.floor((parse(after).getTime() - start.getTime()) / (7 * DAY)) + 1;
    return format(new Date(start.getTime() + weeks * 7 * DAY));
  }
  const end = parse(after);
  let months =
    (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + end.getUTCMonth() - start.getUTCMonth();
  for (; ; months += 1) {
    const year = start.getUTCFullYear();
    const month = start.getUTCMonth() + months;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const day = format(new Date(Date.UTC(year, month, Math.min(start.getUTCDate(), last))));
    if (day > after) return day;
  }
}
