/**
 * Case numbers are shown as digits only, the same digits Admin Web shows. Older cases carry a long
 * code, so six digits are worked out from it.
 */
export const shortCaseNumber = (reference: string): string => {
  const digits = /^SUP-(\d{6,})$/.exec(reference.trim())?.[1];
  if (digits) return digits;
  let sum = 0;
  for (const char of reference.trim()) sum = (sum * 31 + char.charCodeAt(0)) % 900000;
  return String(100000 + sum);
};
