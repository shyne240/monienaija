/** The entry/display zone is always explicit. Only the ISO instant belongs in the proposal. */
export const FEE_TIME_ZONES = ['Africa/Lagos', 'UTC'] as const;
export type FeeTimeZone = (typeof FEE_TIME_ZONES)[number];

const lagosOffset = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Lagos',
  numberingSystem: 'latn',
  timeZoneName: 'longOffset',
});

function offsetAt(ms: number, zone: FeeTimeZone): number {
  if (zone === 'UTC') return 0;
  if (zone !== 'Africa/Lagos') throw new RangeError('Choose Africa/Lagos or UTC.');
  const label = lagosOffset.formatToParts(ms).find((part) => part.type === 'timeZoneName')?.value;
  if (label === 'GMT') return 0;
  // ICU's English longOffset, including seconds for historical offsets.
  const parts = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(label ?? '');
  if (!parts) throw new Error('Cannot determine the Africa/Lagos offset; use UTC.');
  const seconds = Number(parts[2]) * 3600 + Number(parts[3]) * 60 + Number(parts[4] ?? 0);
  return seconds * (parts[1] === '-' ? -1000 : 1000);
}

/** Expand a datetime-local value to millisecond precision, rejecting rollover rather than guessing. */
function fullClock(text: string): string {
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(text);
  if (!parts || text.startsWith('0000-'))
    throw new Error('Enter a date and time, to at most milliseconds.');
  const clock = `${parts[1]}:${parts[2] ?? '00'}.${(parts[3] ?? '').padEnd(3, '0')}`;
  const iso = `${clock}Z`; // Validate the calendar fields, not a time in the browser's zone.
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== iso) {
    throw new Error('Enter a valid calendar date and time.');
  }
  return clock;
}

function fourDigitYearIso(ms: number): string {
  const date = new Date(ms);
  if (date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) {
    throw new RangeError('Time outside the field’s four-digit year range.');
  }
  return date.toISOString();
}

/** Call only for an actual wall-time edit. Blank is not "now" and does not clear a saved PATCH field. */
export function feeWallTimeToInstant(input: string, entryZone: FeeTimeZone): string | undefined {
  const text = input.trim();
  if (text === '') return undefined;
  const wall = fullClock(text);
  if (entryZone === 'UTC') return `${wall}Z`;
  const asUtc = Date.parse(`${wall}Z`);
  // Check offsets on either side of a Lagos transition. Accept only an instant whose offset
  // actually maps it back to this wall time; never guess across a skipped/repeated clock hour.
  const day = 86_400_000;
  const offsets = new Set([offsetAt(asUtc - day, entryZone), offsetAt(asUtc + day, entryZone)]);
  const matches = [...offsets]
    .map((offset) => asUtc - offset)
    .filter((ms) => ms + offsetAt(ms, entryZone) === asUtc);
  if (matches.length !== 1)
    throw new Error('This Lagos time is missing or ambiguous; enter it in UTC.');
  return fourDigitYearIso(matches[0]);
}

/** Projection only: changing displayZone must re-render from the same stored instant, never reparse the old clock. */
export function instantToFeeWallTime(
  instant: string | null | undefined,
  displayZone: FeeTimeZone,
): string {
  const text = instant?.trim();
  if (!text) return '';
  const parts = /^(.+?)(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(text);
  if (!parts) throw new Error('A stored schedule must include Z or an explicit UTC offset.');
  const ms = Date.parse(fullClock(parts[1]) + parts[2]);
  const wall = fourDigitYearIso(ms + offsetAt(ms, displayZone)).slice(0, -1);
  // Shorten whole minutes for the input, but never discard non-zero seconds or milliseconds.
  return wall.replace(/\.000$/, '').replace(/(T\d{2}:\d{2}):00$/, '$1');
}
