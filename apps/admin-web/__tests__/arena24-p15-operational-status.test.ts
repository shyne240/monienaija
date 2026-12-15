import { operationalStatus } from '../src/screens/authenticated/commercial-registry-contract';

const at = Date.parse('2026-12-15T12:00:00Z');
const row = (over: Record<string, unknown>) => ({
  isActive: true,
  effectiveFrom: '2026-12-15T08:00:00.000Z',
  effectiveTo: null,
  ...over,
});

describe('P15 combined operational meaning', () => {
  it('applies only when the flag is on and the window contains the instant', () => {
    expect(operationalStatus(row({}), at)).toBe('Active and in date window');
  });
  it('a date-effective rule with the flag off is never applied', () => {
    expect(operationalStatus(row({ isActive: false }), at)).toBe('Not applied: flag off');
  });
  it('a flag-on rule that starts later is scheduled, not applied', () => {
    expect(operationalStatus(row({ effectiveFrom: '2026-12-16T00:00:00.000Z' }), at)).toBe(
      'Not applied yet: starts later',
    );
  });
  it('a flag-off rule that starts later reports the flag, which is the blocking fact', () => {
    expect(
      operationalStatus(row({ isActive: false, effectiveFrom: '2026-12-16T00:00:00.000Z' }), at),
    ).toBe('Not applied: flag off');
  });
  it('an ended window is not applied', () => {
    expect(operationalStatus(row({ effectiveTo: '2026-12-15T11:00:00.000Z' }), at)).toBe(
      'Not applied: window ended',
    );
  });
  it('an impossible window is never applied', () => {
    expect(operationalStatus(row({ effectiveTo: '2026-12-15T07:00:00.000Z' }), at)).toBe(
      'Not applied: window unavailable',
    );
  });
});
