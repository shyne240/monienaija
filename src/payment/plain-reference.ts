/**
 * How a reference is shown: a plain number. Earlier records carry the same number behind the letters
 * MN and extra zeros (MN000107, MN000000000092); the stored value never changes, only what is shown.
 */
export function plainReference<T extends string | null | undefined>(reference: T): T | string {
  const match = /^MN(\d{6,})$/i.exec(reference?.trim() ?? '');
  return match ? match[1]!.replace(/^0+(?=\d)/, '').padStart(6, '0') : reference;
}
