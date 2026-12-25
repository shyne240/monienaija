import { ApiError } from '../services/api-client';

const WORDS: Record<string, string> = {
  LIMIT_MIN_AMOUNT_NOT_MET: 'This amount is too small to send.',
  LIMIT_MAX_AMOUNT_EXCEEDED: 'This is more than you can send at once.',
  LIMIT_DAILY_AMOUNT_EXCEEDED: 'This would pass the amount you can send in one day.',
  LIMIT_WEEKLY_AMOUNT_EXCEEDED: 'This would pass the amount you can send in one week.',
  LIMIT_MONTHLY_AMOUNT_EXCEEDED: 'This would pass the amount you can send in one month.',
  LIMIT_YEARLY_AMOUNT_EXCEEDED: 'This would pass the amount you can send in one year.',
  LIMIT_DAILY_COUNT_EXCEEDED: 'You have made all the transfers allowed for today.',
  LIMIT_FIRST_DAY_EXCEEDED: 'A new account can only send a small amount in the first 24 hours.',
  CUSTOMER_DAILY_OUTBOUND_LIMIT_EXCEEDED: 'This would pass the amount you can send in one day.',
};

/**
 * The server stops a transfer at a limit before it moves any money, so this is a clear "no" and never
 * an unknown outcome. Returns what to tell the customer, or null when it was not a limit.
 */
export function limitRefusal(error: unknown): string | null {
  if (!(error instanceof ApiError) || (error.status !== 422 && error.status !== 400)) return null;
  const code = [error.responseError, error.code].find(
    (value) => value && (value.startsWith('LIMIT_') || value in WORDS),
  );
  // Missing or broken limit settings are our fault, not the customer's amount.
  if (!code || /MISSING|INVALID|FAILED/.test(code)) return null;
  return `${WORDS[code] ?? 'This would pass one of your limits.'} Nothing was sent. Try a smaller amount.`;
}
