const LONG_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * References are shown as plain numbers. Older records carry the same number behind the letters MN
 * and extra zeros; records that only have a long system ID show its first 8 characters.
 */
export function shortReference(value: string | null | undefined): string {
  if (!value) return '';
  const old = /^MN(\d{6,})$/i.exec(value.trim());
  if (old) return old[1]!.replace(/^0+(?=\d)/, '').padStart(6, '0');
  if (/^(sha256:)?[0-9a-f]{40,}$/i.test(value))
    return value
      .replace(/^sha256:/, '')
      .slice(0, 8)
      .toUpperCase();
  return value.replace(LONG_ID, (id) => id.slice(0, 8).toUpperCase());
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
