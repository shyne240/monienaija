const LONG_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** MN references are shown whole; older records that only have a long system ID show its first 8 characters. */
export function shortReference(value: string | null | undefined): string {
  if (!value) return '';
  return value.replace(LONG_ID, (id) => id.slice(0, 8).toUpperCase());
}
