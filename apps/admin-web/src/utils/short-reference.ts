const LONG_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * References are shown as plain numbers. Older records carry the same number behind the letters MN
 * and extra zeros. Records that only have a long
 * system ID show six digits worked out from it: always the same six for the same record.
 */
export function shortReference(value: string | null | undefined): string {
  if (!value) return '';
  const old = /^MN(\d{6,})$/i.exec(value.trim());
  if (old) return old[1]!.replace(/^0+(?=\d)/, '').padStart(6, '0');
  if (/^(sha256:)?[0-9a-f]{40,}$/i.test(value))
    return sixDigitsFrom(value.replace(/^sha256:/, '').toLowerCase());
  return value.replace(LONG_ID, (id) => sixDigitsFrom(id.toLowerCase()));
}

/** A fresh six-digit number for something staff open, so nobody has to make one up. */
export function newSixDigitNumber(): string {
  const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
  return String(100000 + (value % 900000));
}

/** Six digits that always come out the same for one record, for records with only a long code. */
export function sixDigitsFrom(value: string): string {
  let sum = 0;
  for (const char of value) sum = (sum * 31 + char.charCodeAt(0)) % 900000;
  return String(100000 + sum);
}
