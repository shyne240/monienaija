import {
  compareCoverageToRequested,
  deriveCoveragePeriod,
  formatCoveragePeriod,
  formatPeriodInstant,
} from '../src/services/settlement-reconciliation/coverage-period';

describe('deriveCoveragePeriod — the report states its own period', () => {
  it('derives a range from the earliest and latest dated row', () => {
    const coverage = deriveCoveragePeriod([
      { occurredAt: '2026-11-26T09:10:05.000Z' },
      { occurredAt: '2026-11-26T09:50:00.000Z' },
      { occurredAt: '2026-11-26T09:30:00.000Z' },
    ]);

    expect(coverage.status).toBe('RANGE');
    expect(coverage.start).toBe('2026-11-26T09:10:05.000Z');
    expect(coverage.end).toBe('2026-11-26T09:50:00.000Z');
    expect(coverage.observedRowCount).toBe(3);
    expect(coverage.reason).toBeNull();
  });

  it('reports a single instant when every row shares one timestamp', () => {
    const coverage = deriveCoveragePeriod([
      { occurredAt: '2026-11-26T09:10:05.000Z' },
      { occurredAt: '2026-11-26T09:10:05.000Z' },
    ]);

    expect(coverage.status).toBe('SINGLE_INSTANT');
    expect(coverage.start).toBe('2026-11-26T09:10:05.000Z');
    expect(coverage.end).toBe('2026-11-26T09:10:05.000Z');
  });

  it('falls back to the settlement instant when a row carries no occurrence time', () => {
    const coverage = deriveCoveragePeriod([
      { occurredAt: null, settledAt: '2026-11-26T18:00:00.000Z' },
      { occurredAt: null, settledAt: '2026-11-26T19:00:00.000Z' },
    ]);

    expect(coverage.status).toBe('RANGE');
    expect(coverage.start).toBe('2026-11-26T18:00:00.000Z');
    expect(coverage.end).toBe('2026-11-26T19:00:00.000Z');
  });

  it('prefers the occurrence instant over the settlement instant on the same row', () => {
    const coverage = deriveCoveragePeriod([
      { occurredAt: '2026-11-26T09:00:00.000Z', settledAt: '2026-11-27T09:00:00.000Z' },
    ]);

    expect(coverage.start).toBe('2026-11-26T09:00:00.000Z');
    expect(coverage.end).toBe('2026-11-26T09:00:00.000Z');
  });

  it('says so when the report carries no timestamps at all, rather than inventing a period', () => {
    const coverage = deriveCoveragePeriod([{ occurredAt: null, settledAt: null }, {}]);

    expect(coverage.status).toBe('UNAVAILABLE');
    expect(coverage.start).toBeNull();
    expect(coverage.end).toBeNull();
    expect(coverage.observedRowCount).toBe(0);
    expect(coverage.reason).toMatch(/This report has no dates on its lines, so we cannot tell which period it covers\. Check with the bank first\./i);
  });

  it('says so for an empty report', () => {
    expect(deriveCoveragePeriod([]).status).toBe('UNAVAILABLE');
  });

  it('ignores unparseable timestamps instead of producing an Invalid Date', () => {
    const coverage = deriveCoveragePeriod([
      { occurredAt: 'not-a-date' },
      { occurredAt: '2026-11-26T09:00:00.000Z' },
    ]);

    expect(coverage.status).toBe('SINGLE_INSTANT');
    expect(coverage.observedRowCount).toBe(1);
    expect(coverage.start).toBe('2026-11-26T09:00:00.000Z');
  });
});

describe('formatting the coverage', () => {
  it('formats instants in UTC at minute precision', () => {
    expect(formatPeriodInstant('2026-11-26T09:10:05.000Z')).toBe('2026-11-26 09:10 UTC');
  });

  it('renders a dash rather than a bogus date for missing or bad input', () => {
    expect(formatPeriodInstant(null)).toBe('—');
    expect(formatPeriodInstant('nonsense')).toBe('—');
  });

  it('states "not stated" rather than a blank when the report has no period', () => {
    expect(formatCoveragePeriod(deriveCoveragePeriod([]))).toBe('Not stated by the report');
  });

  it('renders a range as start → end', () => {
    const coverage = deriveCoveragePeriod([
      { occurredAt: '2026-11-26T09:00:00.000Z' },
      { occurredAt: '2026-11-26T10:30:00.000Z' },
    ]);
    expect(formatCoveragePeriod(coverage)).toBe('2026-11-26 09:00 UTC → 2026-11-26 10:30 UTC');
  });
});

describe('compareCoverageToRequested — coverage vs. the window staff asked for', () => {
  const coverage = deriveCoveragePeriod([
    { occurredAt: '2026-11-26T09:00:00.000Z' },
    { occurredAt: '2026-11-26T10:00:00.000Z' },
  ]);

  it('says the coverage falls inside the requested window when it does', () => {
    expect(
      compareCoverageToRequested(coverage, '2026-11-26T08:00:00.000Z', '2026-11-26T11:00:00.000Z'),
    ).toBe('Report coverage falls inside the requested window.');
  });

  it('flags coverage that starts before the requested start', () => {
    expect(
      compareCoverageToRequested(coverage, '2026-11-26T09:30:00.000Z', '2026-11-26T11:00:00.000Z'),
    ).toMatch(/Report starts before the requested window/);
  });

  it('flags coverage that ends after the requested end', () => {
    expect(
      compareCoverageToRequested(coverage, '2026-11-26T08:00:00.000Z', '2026-11-26T09:30:00.000Z'),
    ).toMatch(/Report ends after the requested window/);
  });

  it('flags both ends at once', () => {
    expect(
      compareCoverageToRequested(coverage, '2026-11-26T09:30:00.000Z', '2026-11-26T09:45:00.000Z'),
    ).toMatch(/Report starts before and ends after the requested window/);
  });

  it('does not compare against a window when none was requested', () => {
    expect(compareCoverageToRequested(coverage, null, null)).toMatch(/No window was requested/);
  });

  it('never claims agreement when the report states no period', () => {
    const unavailable = deriveCoveragePeriod([]);
    expect(compareCoverageToRequested(unavailable, '2026-11-26T08:00:00.000Z', null)).toMatch(
      /report states no period to compare it against/i,
    );
  });
});
