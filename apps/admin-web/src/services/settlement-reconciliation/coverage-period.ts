/**
 * Coverage-period derivation for a provider settlement report, and the display formatter for the
 * period-recorded-vs-requested window.
 *
 * Why this exists: the reconciliation workspace records the *requested* window
 * (`periodStart`/`periodEnd` on the import) but never showed the *actual* coverage of the file that
 * was supplied. Staff therefore could not tell whether the requested window and the report's real
 * coverage agreed, which is the first question anyone asks before trusting a reconciliation.
 *
 * This module derives coverage from the report's own row timestamps and is deliberately honest about
 * the two cases where coverage cannot be established:
 *
 *   1. The report carries no row timestamps at all  → `UNAVAILABLE`.
 *   2. The report is a summary/statement envelope whose rows do not individually carry a date
 *      (Monnify settlements are keyed by `settlementTime` on the batch, not per row) → also
 *      `UNAVAILABLE`, because inferring a period from them would be a guess.
 *
 * It never falls back to the requested window. Echoing the request back as if it were the report's
 * coverage is exactly the false assurance this change exists to remove.
 */

export type CoveragePeriodStatus = 'SINGLE_INSTANT' | 'RANGE' | 'UNAVAILABLE';

export interface CoveragePeriod {
  readonly status: CoveragePeriodStatus;
  /** Earliest observed row instant, ISO-8601 UTC. Null when `UNAVAILABLE`. */
  readonly start: string | null;
  /** Latest observed row instant, ISO-8601 UTC. Null when `UNAVAILABLE`. */
  readonly end: string | null;
  /** How many rows contributed a usable timestamp. Zero when `UNAVAILABLE`. */
  readonly observedRowCount: number;
  /** Human-readable reason coverage could not be established. Null when available. */
  readonly reason: string | null;
}

export interface CoveragePeriodRow {
  readonly occurredAt?: string | null;
  readonly settledAt?: string | null;
}

const NO_TIMESTAMP_REASON =
  'This report carries no per-row timestamp, so its coverage period cannot be established. Check the provider portal for the file’s stated period before relying on this reconciliation.';

function parseInstant(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Derives the actual coverage of a report from its rows.
 *
 * `occurredAt` is preferred; `settledAt` is used when a row has no occurrence timestamp, because for
 * a settlement file the settlement instant is the row's real period anchor. When a row carries both,
 * the occurrence instant wins — it is when the money moved, not when the batch was cut.
 */
export function deriveCoveragePeriod(rows: readonly CoveragePeriodRow[]): CoveragePeriod {
  let min: number | null = null;
  let max: number | null = null;
  let observed = 0;

  for (const row of rows) {
    const ms = parseInstant(row.occurredAt) ?? parseInstant(row.settledAt);
    if (ms === null) continue;
    observed += 1;
    if (min === null || ms < min) min = ms;
    if (max === null || ms > max) max = ms;
  }

  if (min === null || max === null || observed === 0) {
    return {
      status: 'UNAVAILABLE',
      start: null,
      end: null,
      observedRowCount: 0,
      reason: NO_TIMESTAMP_REASON,
    };
  }

  return {
    status: min === max ? 'SINGLE_INSTANT' : 'RANGE',
    start: new Date(min).toISOString(),
    end: new Date(max).toISOString(),
    observedRowCount: observed,
    reason: null,
  };
}

/** UTC, minute precision — enough to compare a file against a requested window without noise. */
export function formatPeriodInstant(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
  );
}

/** One-line rendering of the coverage, used in the summary strip. */
export function formatCoveragePeriod(coverage: CoveragePeriod): string {
  if (coverage.status === 'UNAVAILABLE') return 'Not stated by the report';
  if (coverage.status === 'SINGLE_INSTANT') return formatPeriodInstant(coverage.start);
  return `${formatPeriodInstant(coverage.start)} → ${formatPeriodInstant(coverage.end)}`;
}

/**
 * Compares the report's actual coverage against the window the operator asked for, so a mismatch is
 * visible rather than silent. Returns a short, factual label.
 */
export function compareCoverageToRequested(
  coverage: CoveragePeriod,
  requestedStart: string | null,
  requestedEnd: string | null,
): string {
  if (coverage.status === 'UNAVAILABLE') {
    return requestedStart || requestedEnd
      ? 'A window was requested, but the report states no period to compare it against.'
      : 'No window requested and the report states no period.';
  }
  if (!requestedStart && !requestedEnd) {
    return 'No window was requested; this is the report’s own coverage.';
  }

  const start = parseInstant(coverage.start);
  const end = parseInstant(coverage.end);
  const reqStart = parseInstant(requestedStart);
  const reqEnd = parseInstant(requestedEnd);

  const beforeRequested =
    reqStart !== null && start !== null && start < reqStart ? 'starts before' : null;
  const afterRequested = reqEnd !== null && end !== null && end > reqEnd ? 'ends after' : null;

  if (beforeRequested || afterRequested) {
    const parts = [beforeRequested, afterRequested].filter(Boolean).join(' and ');
    return `Report ${parts} the requested window — review before relying on the comparison.`;
  }
  return 'Report coverage falls inside the requested window.';
}
