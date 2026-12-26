import { phoneKey } from '../src/services/secure-storage';

describe('names used in the phone secure store', () => {
  test('a name with a colon becomes one the phone accepts', () => {
    const name = phoneKey('pending_bank_withdrawal_intent:3f2c-11');
    expect(name).toBe('pending_bank_withdrawal_intent.3f2c-11');
    expect(name).toMatch(/^[\w.-]+$/);
  });

  test('two customers never share a saved transfer', () => {
    expect(phoneKey('pending:a-1')).not.toBe(phoneKey('pending:a-2'));
  });
});
