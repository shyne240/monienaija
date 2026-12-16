/**
 * Presentation-only money formatting (Agent Mobile §2: the client never
 * computes fees/commissions/balances — it only formats server-provided minor
 * units for display, identical to customer-mobile's `balanceMinor / 100`
 * convention).
 */
export function formatNairaFromMinor(balanceMinor: string): string {
  const minor = Number.parseInt(balanceMinor, 10);
  if (!Number.isFinite(minor)) {
    return '₦0.00';
  }
  const naira = minor / 100;
  return `₦${naira.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * naira text input → kobo string (presentation-layer unit conversion only,
 * mirroring customer-mobile's `*100` convention; no fees/limits/logic here).
 * Returns null for empty/zero/<=0 or >2 decimal places.
 * Examples: "2500" -> "250000", "2,500.50" -> "250050", "0" -> null.
 */
export function parseNairaInputToMinor(input: string): string | null {
  const cleaned = input.replace(/[,₦\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const naira = Number(cleaned);
  if (!Number.isFinite(naira) || naira <= 0) return null;
  const kobo = Math.round(naira * 100);
  if (!Number.isSafeInteger(kobo) || kobo <= 0) return null;
  return String(kobo);
}

/** Non-secret idempotency key generated once per transaction attempt. */
export function newIdempotencyKey(prefix: string): string {
  const rand = Math.abs(Math.floor(Math.random() * 0xffffffff))
    .toString(16)
    .padStart(8, '0');
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

/** "HH:MM" local clock reading used for "Updated at" freshness indicators. */
export function formatUpdatedAt(timestamp: number): string {
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * "Today, 10:12 AM" / "Yesterday, 09:47 AM" / "12 Mar, 09:47 AM" for the Recent activity strip.
 *
 * Presentation only. Deliberately relative-but-explicit: "Today" is far easier to scan on a
 * dashboard than a bare date, while the day is spelled out so nothing is ambiguous across
 * midnight.
 */
export function formatActivityTimestamp(iso: string): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfThen = new Date(
    then.getFullYear(),
    then.getMonth(),
    then.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfThen) / 86_400_000);
  const time = then.toLocaleTimeString('en-NG', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  if (dayDiff === 0) return `Today, ${time}`;
  if (dayDiff === 1) return `Yesterday, ${time}`;
  const date = then.toLocaleDateString('en-NG', { day: '2-digit', month: 'short' });
  return `${date}, ${time}`;
}
