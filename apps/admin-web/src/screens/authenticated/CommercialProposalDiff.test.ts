/**
 * Approved frame P05 — the checker's CURRENT / PROPOSED comparison.
 *
 * The risk this pins: a checker approves what they were shown. If the table renders "₦0.00" for an
 * unconfigured field, or "50" for a 0.50% rate, they approve something different from the payload.
 */
import { formatCommercialValue, isChanged, type DiffRow } from './CommercialProposalDiff';

const row = (over: Partial<DiffRow>): DiffRow => ({
  label: 'Field',
  current: null,
  proposed: null,
  kind: 'text',
  ...over,
});

describe('formatCommercialValue — money', () => {
  it('renders the frame\u2019s own worked pair as naira', () => {
    // Frame P05 shows ₦20.00 → ₦25.00 for flatFeeMinor 2000 → 2500.
    expect(formatCommercialValue(2000, 'money')).toBe('₦20.00');
    expect(formatCommercialValue(2500, 'money')).toBe('₦25.00');
  });

  it('never renders an unconfigured amount as zero', () => {
    // Zero is a real price. "Unconfigured is not zero" is an explicit pack invariant.
    expect(formatCommercialValue(null, 'money')).toBe('Not configured');
    expect(formatCommercialValue(undefined, 'money')).toBe('Not configured');
    expect(formatCommercialValue('', 'money')).toBe('Not configured');
  });

  it('still renders a genuine zero as a zero', () => {
    expect(formatCommercialValue(0, 'money')).toBe('₦0.00');
  });

  it('respects a non-NGN currency', () => {
    expect(formatCommercialValue(2500, 'money', 'USD')).toBe('USD 25.00');
  });
});

describe('formatCommercialValue — rate', () => {
  it('renders basis points as a percentage, matching the frame', () => {
    // Frame P05 shows 50 bp as "0.50%", on both sides.
    expect(formatCommercialValue(50, 'rate')).toBe('0.50%');
    expect(formatCommercialValue(100, 'rate')).toBe('1.00%');
  });

  it('does not report an unconfigured rate as 0.00%', () => {
    expect(formatCommercialValue(null, 'rate')).toBe('Not configured');
  });

  it('renders a configured zero rate as zero', () => {
    expect(formatCommercialValue(0, 'rate')).toBe('0.00%');
  });
});

describe('formatCommercialValue — instant', () => {
  it('renders an ISO instant in WAT as the frame does', () => {
    // "14 Dec 2026 · 09:00" WAT is 08:00 UTC.
    expect(formatCommercialValue('2026-12-14T08:00:00.000Z', 'instant')).toBe(
      '14 Dec 2026 · 09:00 WAT',
    );
  });

  it('crosses the date boundary correctly rather than reusing UTC', () => {
    // 23:30 UTC is 00:30 WAT the NEXT day.
    expect(formatCommercialValue('2026-12-14T23:30:00.000Z', 'instant')).toBe(
      '15 Dec 2026 · 00:30 WAT',
    );
  });

  it('does not invent an instant when none is configured', () => {
    expect(formatCommercialValue(null, 'instant')).toBe('Not configured');
  });

  it('returns an unparseable value as-is rather than fabricating a date', () => {
    expect(formatCommercialValue('not-a-date', 'instant')).toBe('not-a-date');
  });
});

describe('formatCommercialValue — boolean and text', () => {
  it('renders booleans as words', () => {
    expect(formatCommercialValue(true, 'boolean')).toBe('Yes');
    expect(formatCommercialValue(false, 'boolean')).toBe('No');
  });

  it('renders text as given', () => {
    expect(formatCommercialValue('Wallet transfer', 'text')).toBe('Wallet transfer');
  });
});

describe('isChanged', () => {
  it('treats an absent current value as a change against a real proposal', () => {
    expect(isChanged(row({ current: null, proposed: 2500 }))).toBe(true);
  });

  it('treats two absent values as unchanged', () => {
    expect(isChanged(row({ current: null, proposed: null }))).toBe(false);
    expect(isChanged(row({ current: undefined, proposed: null }))).toBe(false);
  });

  it('detects a genuine value change', () => {
    expect(isChanged(row({ current: 2000, proposed: 2500 }))).toBe(true);
  });

  it('treats an identical value as unchanged', () => {
    expect(isChanged(row({ current: 50, proposed: 50 }))).toBe(false);
  });

  it('compares the raw value, not the formatted string', () => {
    // 50 and "50" format identically; they are the same value and must not read as a change.
    expect(isChanged(row({ current: 50, proposed: '50' }))).toBe(false);
  });

  it('does not treat zero and absent as the same value', () => {
    // This is the distinction the whole unconfigured/zero rule rests on.
    expect(isChanged(row({ current: 0, proposed: null }))).toBe(true);
  });
});
