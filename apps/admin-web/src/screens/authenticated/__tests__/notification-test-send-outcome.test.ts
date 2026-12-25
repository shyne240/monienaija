import {
  classifyTestSendError,
  classifyTestSendResponse,
  PRE_DISPATCH_REFUSAL_CODES,
} from '../notification-test-send-outcome';

describe('controlled test-send error classification', () => {
  it('refuses before dispatch for each structured pre-dispatch backend code', () => {
    for (const code of PRE_DISPATCH_REFUSAL_CODES) {
      const result = classifyTestSendError({ status: 400, message: code });
      expect(result).toEqual({ kind: 'REFUSED_BEFORE_DISPATCH', code });
    }
  });

  it('refuses the disabled-provider gate that the backend throws before quota and send', () => {
    expect(classifyTestSendError({ status: 400, message: 'EMAIL_PROVIDER_DISABLED' })).toEqual({
      kind: 'REFUSED_BEFORE_DISPATCH',
      code: 'EMAIL_PROVIDER_DISABLED',
    });
  });

  it('does not treat HTTP 400 alone as a refusal when the code is unrecognised', () => {
    const result = classifyTestSendError({ status: 400, message: 'Unknown field: foo' });
    expect(result.kind).toBe('UNCERTAIN');
  });

  it('refuses authorization denials (401/403), which run before any action', () => {
    expect(classifyTestSendError({ status: 403, message: 'FUNCTION_MISSING' }).kind).toBe(
      'REFUSED_BEFORE_DISPATCH',
    );
    expect(classifyTestSendError({ status: 401, message: 'Invalid workforce session' }).kind).toBe(
      'REFUSED_BEFORE_DISPATCH',
    );
  });

  it('refuses quota exhaustion only with the structured 429 code', () => {
    expect(
      classifyTestSendError({ status: 429, message: 'NOTIFICATION_TEST_RATE_LIMITED' }).kind,
    ).toBe('REFUSED_BEFORE_DISPATCH');
    expect(classifyTestSendError({ status: 429, message: 'Too many requests' }).kind).toBe(
      'UNCERTAIN',
    );
  });

  it('keeps a generic 500 uncertain, because a failed reservation cannot be proven from the response', () => {
    expect(classifyTestSendError({ status: 500, message: 'Internal server error' }).kind).toBe(
      'UNCERTAIN',
    );
  });

  it('keeps a network failure (no HTTP response) uncertain', () => {
    expect(classifyTestSendError({ message: 'Failed to fetch' }).kind).toBe('UNCERTAIN');
    expect(classifyTestSendError(undefined).kind).toBe('UNCERTAIN');
  });

  it('keeps a post-dispatch FAILED result uncertain, because the provider may have accepted it', () => {
    expect(classifyTestSendResponse({ status: 'FAILED' }).kind).toBe('UNCERTAIN');
    expect(classifyTestSendResponse({ status: 'SENT' }).kind).toBe('SENT');
    expect(classifyTestSendResponse(undefined).kind).toBe('UNCERTAIN');
  });
});
