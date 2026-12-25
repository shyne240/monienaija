import { isCalendarDate, lagosToday, nextPaymentDay } from './schedule-dates';

describe('scheduled payment days', () => {
  it('uses the Lagos calendar', () => {
    expect(lagosToday(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
    expect(lagosToday(new Date('2026-12-31T22:59:00Z'))).toBe('2026-12-31');
  });
  it('monthly keeps its day and returns to it after a short month', () => {
    expect(nextPaymentDay('MONTHLY', '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextPaymentDay('MONTHLY', '2027-01-31', '2027-02-28')).toBe('2027-03-31');
    expect(nextPaymentDay('MONTHLY', '2027-12-05', '2027-12-05')).toBe('2028-01-05');
    expect(nextPaymentDay('MONTHLY', '2028-01-30', '2028-02-10')).toBe('2028-02-29');
  });
  it('weekly keeps its weekday, and missed weeks are skipped', () => {
    expect(nextPaymentDay('WEEKLY', '2026-12-25', '2026-12-25')).toBe('2027-01-01');
    expect(nextPaymentDay('WEEKLY', '2026-12-25', '2027-01-20')).toBe('2027-01-22');
  });
  it('a single payment has no second day', () => {
    expect(nextPaymentDay('ONCE', '2027-01-05', '2027-01-01')).toBe('2027-01-05');
    expect(nextPaymentDay('ONCE', '2027-01-05', '2027-01-05')).toBeNull();
  });
  it('refuses days that do not exist', () => {
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('5 Jan')).toBe(false);
  });
});
