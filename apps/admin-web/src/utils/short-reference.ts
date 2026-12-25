const LONG_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * References are shown as plain numbers. Older records carry the same number behind the letters MN
 * and extra zeros; records that only have a long system ID show its first 8 characters.
 */
export function shortReference(value: string | null | undefined): string {
  if (!value) return '';
  const old = /^MN(\d{6,})$/i.exec(value.trim());
  if (old) return old[1]!.replace(/^0+(?=\d)/, '').padStart(6, '0');
  return value.replace(LONG_ID, (id) => id.slice(0, 8).toUpperCase());
}
