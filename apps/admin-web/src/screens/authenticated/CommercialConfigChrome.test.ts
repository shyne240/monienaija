/**
 * Approved frames P01–P07 — commercial configuration chrome.
 *
 * The conversion helpers carry the pack's sharpest warning: "₦25.00 = 2,500 kobo. 0.50% = 50 basis
 * points. Do not treat basis points as percent." A factor-of-100 error here would misprice every
 * rule an operator reads, so these are pinned exactly.
 *
 * The stage mapper is the other risk: overstating progress would let an operator believe a rule is
 * live when only a proposal exists.
 */
import {
  basisPointsToPercent,
  minorToNaira,
  stageFromApprovalStatus,
} from './CommercialConfigChrome';

describe('minorToNaira', () => {
  it('converts the pack\u2019s own worked example exactly', () => {
    // 2,500 kobo is ₦25.00 — not ₦2,500.00 and not ₦0.25.
    expect(minorToNaira('2500')).toBe('₦25.00');
  });

  it('pads amounts below one naira rather than shifting the decimal', () => {
    expect(minorToNaira('5')).toBe('₦0.05');
    expect(minorToNaira('50')).toBe('₦0.50');
    expect(minorToNaira('100')).toBe('₦1.00');
  });

  it('groups thousands', () => {
    expect(minorToNaira('5000000')).toBe('₦50,000.00');
    expect(minorToNaira('200000')).toBe('₦2,000.00');
  });

  it('handles negatives without losing the sign', () => {
    expect(minorToNaira('-2500')).toBe('-₦25.00');
  });

  it('returns null for unconfigured, never zero', () => {
    // "Unconfigured is not zero or unlimited" is an explicit pack invariant.
    expect(minorToNaira(null)).toBeNull();
    expect(minorToNaira(undefined)).toBeNull();
    expect(minorToNaira('')).toBeNull();
  });

  it('returns null for a non-integer string instead of guessing', () => {
    expect(minorToNaira('25.00')).toBeNull();
    expect(minorToNaira('not-a-number')).toBeNull();
  });

  it('labels a non-NGN currency rather than assuming naira', () => {
    expect(minorToNaira('2500', 'USD')).toBe('USD 25.00');
  });
});

describe('basisPointsToPercent', () => {
  it('converts the pack\u2019s worked example exactly', () => {
    // 50 basis points is 0.50%, never "50%".
    expect(basisPointsToPercent('50')).toBe('0.50%');
  });

  it('handles whole percents', () => {
    expect(basisPointsToPercent('100')).toBe('1.00%');
    expect(basisPointsToPercent('150')).toBe('1.50%');
    expect(basisPointsToPercent('10000')).toBe('100.00%');
  });

  it('handles zero as a real configured value', () => {
    expect(basisPointsToPercent('0')).toBe('0.00%');
  });

  it('returns null for unconfigured rather than reporting zero', () => {
    expect(basisPointsToPercent(null)).toBeNull();
    expect(basisPointsToPercent(undefined)).toBeNull();
    expect(basisPointsToPercent('')).toBeNull();
  });

  it('refuses a fractional string instead of rounding silently', () => {
    expect(basisPointsToPercent('50.5')).toBeNull();
  });
});

describe('stageFromApprovalStatus', () => {
  it('never claims a change is applied before it is', () => {
    for (const status of [
      'REQUESTED',
      'PENDING',
      'APPROVED',
      'REJECTED',
      'EXPIRED',
      null,
      undefined,
    ]) {
      expect(stageFromApprovalStatus(status)).not.toBe('saved');
    }
  });

  it('maps an approved-but-unapplied change to Apply, not Saved', () => {
    // The pack calls this out: "Prevent Approved being misread as already effective."
    expect(stageFromApprovalStatus('APPROVED')).toBe('apply');
  });

  it('maps a requested change to Independent review', () => {
    expect(stageFromApprovalStatus('REQUESTED')).toBe('review');
    expect(stageFromApprovalStatus('PENDING')).toBe('review');
  });

  it('reaches Saved only on a genuinely applied status', () => {
    expect(stageFromApprovalStatus('APPLIED')).toBe('saved');
    expect(stageFromApprovalStatus('EXECUTED')).toBe('saved');
    expect(stageFromApprovalStatus('CONSUMED')).toBe('saved');
  });

  it('is case-insensitive', () => {
    expect(stageFromApprovalStatus('applied')).toBe('saved');
  });

  it('falls back to the earliest stage for anything unrecognised', () => {
    // Conservative by design: unknown progress must not read as progress.
    expect(stageFromApprovalStatus('SOMETHING_NEW')).toBe('prepare');
  });
});

describe('verified conversions (batch11 P03/P04)', () => {
  it('does not guess a currency or lose precision on large basis points', () => {
    expect(minorToNaira('2500', 'NG')).toBeNull();
    expect(minorToNaira('2500', '')).toBeNull();
    expect(minorToNaira(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
    expect(basisPointsToPercent('123456789012345678')).toBe('1,234,567,890,123,456.78%');
    expect(basisPointsToPercent('-0')).toBe('0.00%');
    expect(stageFromApprovalStatus(42 as never)).toBe('prepare');
  });
});
