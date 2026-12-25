import { isPhoneReadOnlyAllowed } from '../src/services/phone-read-only';

describe('OTP-only preview (run with read-only and OTP flags set before Jest)', () => {
  it('permits exactly the registration phone challenge steps', () => {
    for (const route of ['start', 'otp', 'otp/verify']) {
      expect(isPhoneReadOnlyAllowed('POST', `/customers/registration-sessions/${route}`)).toBe(
        true,
      );
    }
  });
  it('keeps financial, credential, KYC and completion mutations blocked', () => {
    for (const route of [
      'customers/me/transfers',
      'customers/me/pin',
      'customers/registration-sessions/credentials',
      'customers/registration-sessions/complete',
      'customers/registration-sessions/customer-kyc/verify',
    ]) {
      expect(isPhoneReadOnlyAllowed('POST', route)).toBe(false);
    }
    expect(isPhoneReadOnlyAllowed('DELETE', 'customers/me')).toBe(false);
  });
});
