import { isPhoneReadOnlyAllowed } from '../src/services/phone-read-only';

const id = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const journeys: Array<[string, string]> = [
  ['POST', '/customers/me/transfer-quotes'],
  ['POST', `/customers/me/transfer-quotes/${id}/confirm`],
  ['POST', '/customers/me/banking/account-enquiry'],
  ['POST', '/customers/me/banking/beneficiaries/bank-accounts'],
  ['PATCH', `/customers/me/banking/beneficiaries/${id}`],
  ['POST', '/customers/me/withdrawal-commitments'],
  ['POST', '/customers/me/beneficiaries'],
  ['PATCH', `/customers/me/beneficiaries/${id}`],
  ['POST', '/customers/me/support/tickets'],
  ['POST', `/customers/me/support/tickets/${id}/messages`],
  ['POST', '/customers/me/transaction-pin/change'],
  ['POST', '/customers/me/password'],
  ['PATCH', '/customers/me/profile'],
  ['PATCH', `/customers/${id}/preferences`],
  ['POST', '/customers/credential-recovery/challenges'],
  ['POST', '/customers/credential-recovery/challenges/verify'],
  ['POST', '/customers/credential-recovery/complete'],
];
const flagged = process.env.EXPO_PUBLIC_PHONE_JOURNEYS_TEST === '1';

// Expo inlines EXPO_PUBLIC_* at transform time, so the open half runs only with the flags set.
(flagged ? describe : describe.skip)('test build customer journeys', () => {
  it.each(journeys)('opens %s %s', (method, path) => {
    expect(isPhoneReadOnlyAllowed(method, path)).toBe(true);
    expect(isPhoneReadOnlyAllowed(method, `${path}/more`)).toBe(false);
    expect(isPhoneReadOnlyAllowed('DELETE', path)).toBe(false);
  });
  it.each([
    '/customers/me/transfers',
    '/customers/me/activation',
    '/customers/me/kyc/verification',
    '/customers/me/kyc/consent',
    '/customers/me/banking/virtual-account',
    '/customers/me/push-tokens',
    `/customers/${id}/risk-profile`,
    '/customers/me/support/tickets/not-a-ticket/messages',
  ])('keeps POST %s closed', (path) => {
    expect(isPhoneReadOnlyAllowed('POST', path)).toBe(false);
  });
});

it('is inert in a normal build', () => {
  if (process.env.EXPO_PUBLIC_PHONE_READ_ONLY === '1') return;
  expect(isPhoneReadOnlyAllowed('POST', '/customers/me/activation')).toBe(true);
});
