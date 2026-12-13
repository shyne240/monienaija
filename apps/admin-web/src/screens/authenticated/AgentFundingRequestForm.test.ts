/**
 * Approved frame B2 — naira ↔ minor-unit conversion.
 *
 * The frame exists partly because a silent naira/kobo error is a hundred-fold error. These cases
 * pin the conversion at the boundaries where a naive `parseFloat(value) * 100` goes wrong.
 */
import { minorToNaira, nairaToMinor } from './AgentFundingRequestForm';

describe('nairaToMinor', () => {
  it('converts whole naira', () => {
    expect(nairaToMinor('50000')).toBe('5000000');
    expect(nairaToMinor('1')).toBe('100');
  });

  it('converts kobo exactly, where floating point would drift', () => {
    // parseFloat('0.29') * 100 === 28.999999999999996 -> Math.round hides it, truncation does not.
    expect(nairaToMinor('0.29')).toBe('29');
    expect(nairaToMinor('0.07')).toBe('7');
    expect(nairaToMinor('1234.56')).toBe('123456');
  });

  it('treats a single decimal place as tens of kobo', () => {
    expect(nairaToMinor('10.5')).toBe('1050');
    expect(nairaToMinor('10.05')).toBe('1005');
  });

  it('strips thousands separators and a leading naira symbol', () => {
    expect(nairaToMinor('50,000')).toBe('5000000');
    expect(nairaToMinor('₦50,000.00')).toBe('5000000');
  });

  it('rejects more than two decimal places rather than rounding them away', () => {
    expect(nairaToMinor('10.005')).toBeNull();
  });

  it('rejects text, negatives and empty input instead of coercing them to zero', () => {
    for (const bad of ['', '  ', 'abc', '-5', '1e5', '1.2.3', '.']) {
      expect(nairaToMinor(bad)).toBeNull();
    }
  });

  it('never emits a leading zero that would change the numeric value', () => {
    expect(nairaToMinor('050000')).toBe('5000000');
  });
});

describe('minorToNaira', () => {
  it('formats grouped naira with two decimals', () => {
    expect(minorToNaira('5000000')).toBe('₦50,000.00');
    expect(minorToNaira('18450000')).toBe('₦184,500.00');
    expect(minorToNaira('29')).toBe('₦0.29');
    expect(minorToNaira('100')).toBe('₦1.00');
  });

  it('reports unreadable minor units rather than printing a wrong amount', () => {
    expect(minorToNaira('12.5')).toBe('—');
    expect(minorToNaira('abc')).toBe('—');
  });

  it('round-trips with nairaToMinor', () => {
    for (const naira of ['0.29', '125', '50000', '1234.56']) {
      const minor = nairaToMinor(naira);
      expect(minor).not.toBeNull();
      const back = minorToNaira(minor as string).replace(/[₦,]/g, '');
      expect(Number(back)).toBeCloseTo(Number(naira), 2);
    }
  });
});
