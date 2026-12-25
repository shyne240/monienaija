import { isPhoneReadOnlyAllowed } from '../src/services/phone-read-only';
describe('isolated full-registration preview', () => {
  it('allows test completion, registration status and session lifecycle', () => {
    for (const route of [
      'customers/registration-sessions/test-complete',
      'customers/registration-sessions/status',
      'customers/sessions',
      'customers/sessions/logout',
    ])
      expect(isPhoneReadOnlyAllowed('POST', route)).toBe(true);
  });
  it('still refuses real KYC, payments, beneficiaries and general credential changes', () => {
    for (const route of [
      'customers/registration-sessions/customer-kyc/verification',
      'customers/me/transfers',
      'customers/me/beneficiaries',
      'customers/me/pin',
      'customers/credentials/rotate',
    ])
      expect(isPhoneReadOnlyAllowed('POST', route)).toBe(false);
  });
});
