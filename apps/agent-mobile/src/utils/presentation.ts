/**
 * Presentation helpers — agent-mobile reuses the customer-mobile convention.
 * Deliberately presentation-only: formats server-provided minor units for display.
 * Reuses existing pattern rather than duplicating logic.
 */
const NAIRA = '₦';

export function formatMinor(minor: string | number | null | undefined): string {
  if (minor === null || minor === undefined || minor === '') return '—';
  const value = Number(minor);
  if (!Number.isFinite(value)) return '—';
  return `${NAIRA}${(value / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export { formatNairaFromMinor } from './format';

/**
 * Mask phone-length digit runs in display/share text (board 07 / archive READ-ME:
 * no unmasked private data in shareable receipts). A run of 9+ digits (allowing
 * spaces/hyphens/a leading +) becomes `080 *** 0099` — first 3 + last 4 kept so
 * the party stays recognisable. Shorter runs (6-digit transfer numbers, years,
 * formatted amounts with separators) are untouched. Display-only: exact values
 * remain in route params and API requests.
 */
export function maskPhoneLikeDigits(text: string): string {
  return text.replace(/\+?\d[\d\s-]{7,}\d/g, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 9) return match;
    return `${digits.slice(0, 3)} *** ${digits.slice(-4)}`;
  });
}
