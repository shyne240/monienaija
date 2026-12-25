import {
  buildAuthoringPayload,
  buildModifyPayload,
} from '../src/screens/authenticated/commercial-authoring-contract';
import {
  bpsToPercentInput,
  integerInput,
  minorToNairaInput,
  nairaToMinor,
  percentToBps,
} from '../src/utils/fee-operator-values';
import {
  FEE_TIME_ZONES,
  feeWallTimeToInstant,
  instantToFeeWallTime,
} from '../src/utils/fee-operator-time';

describe('fee form units', () => {
  test.each([
    ['50', '5000', '50.00'],
    ['0.29', '29', '0.29'],
    [' .5 ', '50', '0.50'],
    ['00001.02', '102', '1.02'],
    ['90071992547409.93', '9007199254740993', '90071992547409.93'],
    ['92233720368547758.07', '9223372036854775807', '92233720368547758.07'],
  ])('₦%s → %s kobo → %s in the input', (text, minor, display) => {
    expect(nairaToMinor(text)).toBe(minor);
    expect(minorToNairaInput(minor)).toBe(display);
  });

  test.each([
    [50, '0.50'],
    [25, '0.25'],
    [1, '0.01'],
    [750, '7.50'],
    [10000, '100.00'],
  ] as const)('%i stored bps reopens as %s percent and converts back exactly', (bps, display) => {
    expect(bpsToPercentInput(bps)).toBe(display);
    expect(percentToBps(display)).toBe(bps);
  });

  test('missing fields stay blank; explicit zero rate, amount and priority stay visible', () => {
    for (const missing of [null, undefined, '  ']) {
      expect(minorToNairaInput(missing)).toBe('');
      expect(bpsToPercentInput(missing)).toBe('');
      expect(integerInput(missing)).toBe('');
    }
    expect(nairaToMinor('')).toBeUndefined();
    expect(percentToBps('  ')).toBeUndefined();
    for (const zero of [0, '0']) {
      expect(minorToNairaInput(zero)).toBe('0.00');
      expect(bpsToPercentInput(zero)).toBe('0.00');
      expect(integerInput(zero)).toBe('0');
    }
    expect(nairaToMinor('0.00')).toBe('0');
    expect(percentToBps('0')).toBe(0);
  });

  test.each(['0.005', '2.000', '1e2', '-1', '3.2xyz', '1,000.00', 'NaN'])(
    'refuses %s rather than rounding or partial parsing',
    (invalid) => {
      expect(() => nairaToMinor(invalid)).toThrow();
      expect(() => percentToBps(invalid)).toThrow();
    },
  );

  test('refuses invalid wire integers and out-of-range values', () => {
    expect(() => minorToNairaInput(Number.MAX_SAFE_INTEGER + 1)).toThrow(/exact integer/);
    expect(() => nairaToMinor('92233720368547758.08')).toThrow(RangeError);
    expect(() => bpsToPercentInput(5.5)).toThrow();
    expect(() => bpsToPercentInput(10001)).toThrow(RangeError);
    expect(() => percentToBps('100.01')).toThrow(RangeError);
    expect(() => integerInput('1.5')).toThrow();
  });
});

describe('an explicit clock and a single scheduled instant', () => {
  const noon = '2026-12-15T12:00';

  test('noon Lagos is 11:00 UTC; noon UTC is 13:00 Lagos', () => {
    const lagosNoon = feeWallTimeToInstant(noon, 'Africa/Lagos');
    const utcNoon = feeWallTimeToInstant(noon, 'UTC');
    expect(lagosNoon).toBe('2026-12-15T11:00:00.000Z');
    expect(instantToFeeWallTime(lagosNoon, 'UTC')).toBe('2026-12-15T11:00');
    expect(utcNoon).toBe('2026-12-15T12:00:00.000Z');
    expect(instantToFeeWallTime(utcNoon, 'Africa/Lagos')).toBe('2026-12-15T13:00');
  });

  test('switch display zone across midnight and back without moving or truncating the instant', () => {
    const saved = '2026-12-31T23:04:05.007Z';
    for (const zone of [...FEE_TIME_ZONES, 'Africa/Lagos'] as const) {
      const displayed = instantToFeeWallTime(saved, zone);
      expect(displayed).toBe(
        zone === "UTC" ? '2026-12-31T23:04:05.007' : '2027-01-01T00:04:05.007',
      );
      expect(feeWallTimeToInstant(displayed, zone)).toBe(saved);
    }
  });

  test('accepts a stored explicit offset and a leap day; preserves fractional seconds', () => {
    const local = instantToFeeWallTime('2028-02-29T12:34:56.12+05:30', 'Africa/Lagos');
    expect(local).toBe('2028-02-29T08:04:56.120');
    expect(feeWallTimeToInstant(local, 'Africa/Lagos')).toBe('2028-02-29T07:04:56.120Z');
    expect(instantToFeeWallTime('2028-02-29T23:59:59Z', 'UTC')).toBe('2028-02-29T23:59:59');
  });

  test.each([
    '2026-02-29T12:00',
    '2026-12-15T24:00',
    '2026-12-15T12:60',
    '2026-12-15T12:00:00.1234',
    '2026-12-15',
  ])('refuses an invalid or unrepresentable clock: %s', (value) => {
    for (const zone of FEE_TIME_ZONES) {
      expect(() => feeWallTimeToInstant(value, zone)).toThrow();
      expect(() => instantToFeeWallTime(value + 'Z', zone)).toThrow();
    }
  });

  test('uses the named Lagos offset; never guesses between two instants or skips a clock gap', () => {
    expect(feeWallTimeToInstant('1914-01-10T12:45', 'Africa/Lagos')).toBe(
      '1914-01-10T12:15:00.000Z',
    );
    for (const wall of ['1905-06-30T23:55', '1919-09-01T00:15']) {
      expect(() => feeWallTimeToInstant(wall, 'Africa/Lagos')).toThrow(/This time is not clear\. Type it in UTC\./i);
    }
  });

  test('an open-ended schedule is not a year-9999 sentinel; an actual supported date still round-trips', () => {
    const end = feeWallTimeToInstant('9999-12-31T12:00', 'Africa/Lagos');
    expect(end).toBe('9999-12-31T11:00:00.000Z');
    expect(instantToFeeWallTime(end, 'Africa/Lagos')).toBe('9999-12-31T12:00');
    expect(() => instantToFeeWallTime('9999-12-31T23:00Z', 'Africa/Lagos')).toThrow(/year range/);
  });

  test('a wall time is not a stored instant and vice versa; blank never schedules now', () => {
    expect(() => instantToFeeWallTime(noon, 'UTC')).toThrow(/The saved date could not be read\./i);
    expect(() => feeWallTimeToInstant(noon + 'Z', 'Africa/Lagos')).toThrow();
    expect(feeWallTimeToInstant('  ', 'Africa/Lagos')).toBeUndefined();
    expect(instantToFeeWallTime(null, 'UTC')).toBe('');
    expect(instantToFeeWallTime(undefined, 'Africa/Lagos')).toBe('');
  });
});

describe('handoff to the existing maker contract (pure payloads, not an approval or a write)', () => {
  test('₦50 Wallet Transfer / Standard; 0% VAT vs an omitted rate and open end', () => {
    const payload = buildAuthoringPayload('fees', {
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      customerClassCode: 'STANDARD',
      reason: 'Synthetic fee example',
      flatFeeMinor: nairaToMinor('50.00'),
      percentageBps: percentToBps(''),
      vatBps: percentToBps('0.00'),
      priority: integerInput(0),
      effectiveFrom: feeWallTimeToInstant('2026-12-15T12:00', 'Africa/Lagos'),
      effectiveTo: feeWallTimeToInstant('', 'Africa/Lagos'),
    });
    expect(payload).toStrictEqual({
      productCode: 'WALLET_TRANSFER',
      currency: 'NGN',
      customerClassCode: 'STANDARD',
      reason: 'Synthetic fee example',
      flatFeeMinor: '5000',
      vatBps: 0,
      priority: 0,
      effectiveFrom: '2026-12-15T11:00:00.000Z',
    });
  });

  test('blank optional patch fields are omitted, not a zero or a clear instruction', () => {
    expect(
      buildModifyPayload(
        'fees',
        {
          flatFeeMinor: nairaToMinor(''),
          percentageBps: percentToBps(''),
          vatBps: percentToBps(''),
          priority: integerInput(null),
          effectiveTo: feeWallTimeToInstant('', 'UTC'),
          reason: 'Synthetic edit',
        },
        2,
      ),
    ).toStrictEqual({ reason: 'Synthetic edit', version: 2 });
  });

  test('unrelated active-flag edit keeps 50 bps, zero priority and the exact end; start is immutable', () => {
    const row = {
      percentageBps: 50,
      priority: 0,
      effectiveFrom: '2026-12-15T11:00:17.009Z',
      effectiveTo: '2027-01-01T00:00:00.001Z',
    };
    const display = instantToFeeWallTime(row.effectiveTo, 'Africa/Lagos');
    expect(
      buildModifyPayload(
        'fees',
        {
          percentageBps: percentToBps(bpsToPercentInput(row.percentageBps)),
          priority: integerInput(row.priority),
          effectiveFrom: row.effectiveFrom,
          effectiveTo: feeWallTimeToInstant(display, 'Africa/Lagos'),
          isActive: false,
          reason: 'Synthetic pause',
        },
        3,
      ),
    ).toStrictEqual({
      percentageBps: 50,
      priority: 0,
      effectiveTo: row.effectiveTo,
      isActive: false,
      reason: 'Synthetic pause',
      version: 3,
    });
  });

  test('a commission control still labelled in bps must not scale the saved 25 bps again', () => {
    expect(integerInput(25)).toBe('25');
    expect(
      buildModifyPayload(
        'commissions',
        { reason: 'Synthetic edit', percentageBps: integerInput(25), priority: integerInput(0) },
        1,
      ),
    ).toStrictEqual({ reason: 'Synthetic edit', percentageBps: 25, priority: 0, version: 1 });
  });
});
