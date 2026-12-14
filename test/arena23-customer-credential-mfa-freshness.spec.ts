import { isCustomerCredentialMfaFresh } from '../src/authorization/customer-credential-mfa-freshness';

describe('issuance MFA freshness timestamp predicate (not authorization)', () => {
  const now = new Date('2026-12-12T12:00:00.000Z');
  it.each([
    [0, true],
    [300_000, true],
    [300_001, false],
    [-1, false],
    [-60_000, false],
  ])('age %i milliseconds yields %s', (age, expected) => {
    expect(isCustomerCredentialMfaFresh(new Date(now.getTime() - age), now)).toBe(expected);
  });
  it('rejects missing, malformed, and invalid timestamps', () => {
    for (const value of [undefined, null, '2026-12-12T12:00:00Z', new Date('invalid')]) {
      expect(isCustomerCredentialMfaFresh(value, now)).toBe(false);
    }
    expect(isCustomerCredentialMfaFresh(now, new Date('invalid'))).toBe(false);
  });
});
