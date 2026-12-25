import { isPhoneReadOnlyAllowed } from '../src/services/phone-read-only';
// These flags are fixed when the bundle is built, so the suite only means something with them set.
const flagged = process.env.EXPO_PUBLIC_PHONE_REGISTRATION_TEST === '1';

(flagged ? describe : describe.skip)('isolated full-registration preview', () => {
  it('allows test completion, registration status and session lifecycle', () => {
    for (const route of [
      'customers/registration-sessions/test-complete',
      'customers/registration-sessions/status',
      'customers/sessions',
      'customers/sessions/logout',
    ])
      expect(isPhoneReadOnlyAllowed('POST', route)).toBe(true);
  });
  it('still refuses real KYC, direct transfers and general credential changes', () => {
    for (const route of [
      'customers/registration-sessions/customer-kyc/verification',
      'customers/me/transfers',
      'customers/me/pin',
      'customers/credentials/rotate',
    ])
      expect(isPhoneReadOnlyAllowed('POST', route)).toBe(false);
  });
});
