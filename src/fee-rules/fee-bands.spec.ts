import { FeeRuleCalculatorService } from './fee-rule-calculator.service';
import { feeBandFor, parseFeeBands } from './fee-bands';

const PRICE_LIST = [
  { upToMinor: '500000', flatFeeMinor: '1000' },
  { upToMinor: '5000000', flatFeeMinor: '2500' },
  { upToMinor: null, percentageBps: 10 },
];

describe('fee by amount range', () => {
  const fee = (amount: string, vatBps: number | null = 0) =>
    new FeeRuleCalculatorService().compute({
      currency: 'NGN',
      principalAmountMinor: amount,
      resolution: {
        status: 'RESOLVED',
        productCode: 'WALLET_TO_BANK',
        currency: 'NGN',
        evaluatedAt: new Date(),
        rule: {
          ruleId: 'r',
          ruleVersion: 1,
          flatFeeMinor: null,
          percentageBps: null,
          minimumFeeMinor: null,
          maximumFeeMinor: null,
          amountBands: parseFeeBands(PRICE_LIST),
          vatBps,
          effectiveFrom: new Date(),
          effectiveTo: null,
          priority: 1,
          customerClassCode: null,
          agentClassId: null,
          institutionId: null,
        },
      },
    });

  it.each([
    ['1', '1000'],
    ['500000', '1000'], // exactly ₦5,000 is still "up to ₦5,000"
    ['500001', '2500'], // one kobo more is the next range
    ['5000000', '2500'],
    ['5000001', '5000'], // 0.1%, rounded down
  ])('charges %s kobo a fee of %s', (amount, expected) => {
    expect(fee(amount).feeMinor).toBe(expected);
  });

  it('adds VAT on the fee of the range and records which range was used', () => {
    const decision = fee('600000', 750);
    expect(decision).toMatchObject({ feeMinor: '2500', vatMinor: '187', totalMinor: '602687' });
    expect(decision.ruleRefs).toEqual([
      expect.objectContaining({
        flatFeeMinor: '2500',
        percentageBps: null,
        amountBand: { upToMinor: '5000000', flatFeeMinor: '2500', percentageBps: 0 },
      }),
    ]);
  });

  it.each([
    ['no ranges', []],
    ['not a list', 'x'],
    ['a last range that ends', [{ upToMinor: '100', flatFeeMinor: '1' }]],
    ['an open range in the middle', [{ upToMinor: null }, { upToMinor: null }]],
    [
      'ranges out of order',
      [
        { upToMinor: '200', flatFeeMinor: '1' },
        { upToMinor: '200', flatFeeMinor: '2' },
        { upToMinor: null, flatFeeMinor: '3' },
      ],
    ],
    ['a negative fee', [{ upToMinor: null, flatFeeMinor: '-1' }]],
    ['more than 100%', [{ upToMinor: null, percentageBps: 10001 }]],
    ['a fraction of a kobo', [{ upToMinor: null, flatFeeMinor: 1.5 }]],
  ])('refuses %s', (_name, value) => {
    expect(() => parseFeeBands(value)).toThrow();
  });

  it('covers every amount', () => {
    const bands = parseFeeBands(PRICE_LIST)!;
    expect(feeBandFor(bands, 10n ** 18n).upToMinor).toBeNull();
  });
});
