import { isPhoneReadOnlyAllowed } from '../src/services/phone-read-only';

// These flags are fixed when the bundle is built, so the suite only means something with them set.
const flagged =
  process.env.EXPO_PUBLIC_PHONE_READ_ONLY === '1' && process.env.EXPO_PUBLIC_PHONE_OTP_TEST === '1';

(flagged ? describe : describe.skip)(
  'OTP-only preview (run with read-only and OTP flags set before Jest)',
  () => {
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
  },
);
