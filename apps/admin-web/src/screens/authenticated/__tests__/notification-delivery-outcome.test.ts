import { describeDeliveryOutcome } from '../notification-delivery-outcome';

describe('delivery outcome classification', () => {
  it('SENT is accepted by provider and never claims handset receipt', () => {
    const v = describeDeliveryOutcome('SENT');
    expect(v.classification).toBe('ACCEPTED');
    expect(v.meaning).toMatch(/The company accepted the message\. We cannot tell if the phone received it\./i);
    expect(v.providerCallRecordedAsNotMade).toBe(false);
  });

  it('FAILED is never presented as proof that nothing was sent', () => {
    const v = describeDeliveryOutcome('FAILED');
    expect(v.classification).toBe('FAILED');
    expect(v.meaning).toMatch(/not proof that nothing was sent/i);
    expect(v.providerCallRecordedAsNotMade).toBe(false);
  });

  it('UNKNOWN is an unconfirmed outcome, not a confirmed failure', () => {
    const v = describeDeliveryOutcome('UNKNOWN');
    expect(v.classification).toBe('UNKNOWN');
    expect(v.recoveryNote).toMatch(/Do not send another/);
    expect(v.recoveryNote).toMatch(/not a confirmed failure/);
    expect(v.providerCallRecordedAsNotMade).toBe(false);
  });

  it('DEAD and LOST are terminal and unconfirmed, never "nothing sent"', () => {
    for (const s of ['DEAD', 'LOST']) {
      const v = describeDeliveryOutcome(s);
      expect(v.classification).toBe('TERMINAL_UNCONFIRMED');
      expect(v.providerCallRecordedAsNotMade).toBe(false);
    }
  });

  it('only SKIPPED and PENDING record that no provider call was made', () => {
    expect(describeDeliveryOutcome('SKIPPED').providerCallRecordedAsNotMade).toBe(true);
    expect(describeDeliveryOutcome('PENDING').providerCallRecordedAsNotMade).toBe(true);
  });

  it('an unrecognised status is treated as unknown and never as nothing sent', () => {
    const v = describeDeliveryOutcome('SOMETHING_NEW');
    expect(v.classification).toBe('UNKNOWN');
    expect(v.providerCallRecordedAsNotMade).toBe(false);
  });

  it('a missing status is unknown', () => {
    expect(describeDeliveryOutcome(undefined).classification).toBe('UNKNOWN');
    expect(describeDeliveryOutcome(null).classification).toBe('UNKNOWN');
  });

  it('normalises case and whitespace', () => {
    expect(describeDeliveryOutcome(' unknown ').classification).toBe('UNKNOWN');
  });
});
