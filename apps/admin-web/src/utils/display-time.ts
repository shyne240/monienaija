/**
 * Dates and times as staff read them, always on Lagos time: "25 Dec 2026, 14:05".
 * The office clock must not change with the settings of the computer the page is opened on.
 */
type TimeInput = string | number | Date | null | undefined;

const DATE: Intl.DateTimeFormatOptions = {
  timeZone: 'Africa/Lagos',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};

function read(value: TimeInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function lagosDateTime(value: TimeInput): string {
  const date = read(value);
  if (!date) return 'Not recorded';
  const day = date.toLocaleDateString('en-GB', DATE);
  const time = date.toLocaleTimeString('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${day}, ${time}`;
}

export function lagosDate(value: TimeInput): string {
  const date = read(value);
  return date ? date.toLocaleDateString('en-GB', DATE) : 'Not recorded';
}
