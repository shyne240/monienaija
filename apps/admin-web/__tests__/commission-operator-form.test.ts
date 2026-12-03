import {
  commissionDraft,
  commissionField,
  reviewCommission,
} from '../src/screens/authenticated/commission-operator-form';
import { AUTHORING_FIELDS } from '../src/screens/authenticated/commercial-authoring-contract';

const input = {
  productCode: 'CASH_TO_WALLET',
  currency: 'NGN',
  recipientType: 'AGENT',
  calculationBasis: 'PRINCIPAL',
  calculationModel: 'PERCENTAGE',
  effectiveFrom: '2026-01-15T11:00:00.000Z',
  priority: '0',
  percentageBps: '1.25',
  reason: 'Synthetic rate',
};
const saved = { ...input, version: 3, priority: 0, percentageBps: 125 };
test('percent and explicit priority zero round-trip; presentation names never enter the governed body', () => {
  expect(reviewCommission({ ...input, names: { agent: 'Example' } })).toEqual({
    ...input,
    percentageBps: 125,
    priority: 0,
  });
  expect(commissionDraft(saved)).toMatchObject({ percentageBps: '1.25', priority: '0' });
  expect(
    reviewCommission(
      { ...commissionDraft(saved), percentageBps: '0.00', reason: 'Set zero' },
      saved,
    ),
  ).toEqual({ percentageBps: 0, reason: 'Set zero', version: 3 });
  expect(() => reviewCommission({ ...commissionDraft(saved), reason: 'Unchanged' }, saved)).toThrow(
    /at least one/,
  );
});
test('fixed NGN, foreign minor units and flat plus percentage do not go through floats', () => {
  const fixed = { ...input, calculationModel: 'FIXED', flatCommissionMinor: '90071992547409.91' };
  expect(reviewCommission(fixed)).toMatchObject({ flatCommissionMinor: '9007199254740991' });
  expect(reviewCommission(fixed)).not.toHaveProperty('percentageBps');
  expect(
    commissionDraft({ ...fixed, flatCommissionMinor: '9007199254740991' }).flatCommissionMinor,
  ).toBe(fixed.flatCommissionMinor);
  expect(
    reviewCommission({ ...fixed, currency: 'USD', flatCommissionMinor: '250' }).flatCommissionMinor,
  ).toBe('250');
  expect(
    reviewCommission({
      ...fixed,
      calculationModel: 'FLAT_PLUS_PERCENTAGE',
      flatCommissionMinor: '0',
    }),
  ).toMatchObject({ flatCommissionMinor: '0', percentageBps: 125 });
});
test.each(['', '0.001', '1e2', '100.01', '-1'])(
  'rejects missing or unrepresentable percent %p',
  (value) => expect(() => reviewCommission({ ...input, percentageBps: value })).toThrow(),
);
test('permit one target only and keep read-only zeroes out of unchanged PATCH terms', () => {
  expect(() => reviewCommission({ ...input, agentId: 'a', agentClassId: 'c' })).toThrow(
    /one target/,
  );
  const record = { ...saved, percentageBps: 0, isActive: true };
  expect(commissionDraft(record)).toMatchObject({ percentageBps: '0.00', priority: '0' });
  expect(reviewCommission({ ...commissionDraft(record), isActive: false }, record)).toEqual({
    version: 3,
    isActive: false,
    reason: input.reason,
  });
  expect(() => reviewCommission({ ...input, priority: '1.5' })).toThrow();
});
test('model-specific fields and basis match the registry mechanics', () => {
  const field = (k: string) => AUTHORING_FIELDS.commissions.find((f) => f.key === k)!;
  expect(commissionField(field('flatCommissionMinor'), input)).toBeNull();
  expect(commissionField(field('percentageBps'), input)?.label).toBe('Commission rate (%)');
  expect(commissionField(field('calculationBasis'), { calculationBasis: 'NET' })?.hint).toMatch(
    /subtract the evidenced fee/i,
  );
  expect(() =>
    reviewCommission({
      ...input,
      calculationModel: 'PERCENTAGE_MIN_MAX',
      minimumCommissionMinor: '1.02',
      maximumCommissionMinor: '1.01',
    }),
  ).toThrow(/exceed/);
});
