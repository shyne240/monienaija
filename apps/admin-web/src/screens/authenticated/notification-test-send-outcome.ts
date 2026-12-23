/**
 * Classifies a controlled test-send response into refused-before-dispatch vs. uncertain.
 *
 * The decision uses structured backend error codes (the `message` field of the error body)
 * and the HTTP class, never HTTP 400 alone. Backend anchors (src/admin/admin-notification-provider.controller.ts):
 *  - Authorization runs before any action: 401/403 are refusals before dispatch.
 *  - Provider-configuration gates throw BadRequest with a structured code before the quota
 *    reservation and before `provider.send`.
 *  - Quota exhaustion throws 429 `NOTIFICATION_TEST_RATE_LIMITED` before `provider.send`.
 *  - A failed quota reservation surfaces as a generic 500. The code cannot prove that nothing
 *    was sent from the response alone, so it stays UNCERTAIN (conservative).
 *  - Anything after `provider.send` (a FAILED result, a thrown provider error, or a failed
 *    post-send audit) may have reached the provider, so it stays UNCERTAIN.
 */

export const PRE_DISPATCH_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'EMAIL_PROVIDER_DISABLED',
  'SMS_PROVIDER_DISABLED',
  'PROVIDER_NOT_CONFIGURED',
  'PROVIDER_ENCRYPTION_KEY_MISSING',
  'CONSOLE_FORBIDDEN_IN_PRODUCTION',
  'NOTIFICATION_TEST_RATE_LIMITED',
  'READ_ONLY_PRINCIPAL',
]);

export type TestSendClassification =
  | { kind: 'SENT' }
  | { kind: 'REFUSED_BEFORE_DISPATCH'; code: string }
  | { kind: 'UNCERTAIN'; reason: string };

export interface TestSendErrorLike {
  status?: number;
  message?: string;
}

export function classifyTestSendError(
  err: TestSendErrorLike | null | undefined,
): TestSendClassification {
  const status =
    typeof err?.status === 'number' &&
    Number.isSafeInteger(err.status) &&
    err.status >= 100 &&
    err.status <= 599
      ? err.status
      : undefined;
  // Only a structured code is read back; arbitrary message text is never echoed as a code.
  const rawCode = typeof err?.message === 'string' ? err.message.trim() : '';
  const code = /^[A-Z][A-Z0-9_]*$/.test(rawCode) ? rawCode : '';

  if (status === undefined) {
    return { kind: 'UNCERTAIN', reason: 'no HTTP response (network error or timeout)' };
  }
  if (status === 401 || status === 403) {
    return { kind: 'REFUSED_BEFORE_DISPATCH', code: code || `HTTP_${status}` };
  }
  if (status === 429 && code === 'NOTIFICATION_TEST_RATE_LIMITED') {
    return { kind: 'REFUSED_BEFORE_DISPATCH', code };
  }
  if (status === 400 || status === 422) {
    if (PRE_DISPATCH_REFUSAL_CODES.has(code)) {
      return { kind: 'REFUSED_BEFORE_DISPATCH', code };
    }
    return { kind: 'UNCERTAIN', reason: `HTTP ${status} with unrecognised code "${code}"` };
  }
  return { kind: 'UNCERTAIN', reason: `HTTP ${status}` };
}

export function classifyTestSendResponse(
  data: { status?: string } | null | undefined,
): TestSendClassification {
  if (data?.status === 'SENT') return { kind: 'SENT' };
  const recorded =
    typeof data?.status === 'string' && /^[A-Z][A-Z0-9_]*$/.test(data.status)
      ? data.status
      : 'missing or unrecognised';
  return { kind: 'UNCERTAIN', reason: `provider result ${recorded} after dispatch` };
}
