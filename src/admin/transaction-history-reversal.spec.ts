import {
  HISTORY_SQL,
  HISTORY_LIST_SQL,
  reversalProjection,
} from './transaction-history.controller';

/**
 * N7 — a governed reversal must be visible in Transaction History without rewriting the
 * business status.
 *
 * These are contract tests over the SQL the history read is built from, plus the two projections
 * the controller selects. They deliberately do not pretend to be a database test: the behaviour
 * pinned here is *which* relationship is used, *which* fields exist, and *who* may receive the
 * journal identity. The end-to-end proof that the rows come out right runs in real Chromium
 * against disposable PostgreSQL; see the evidence pack.
 */
describe('N7 reversal indication — the relationship', () => {
  test('the reversal is derived from ledger_journals.reversal_of_journal_id', () => {
    // The authoritative relationship. Not a status column, not a heuristic on descriptions.
    expect(HISTORY_SQL).toContain('j.reversal_of_journal_id = ANY(s.journals)');
    expect(HISTORY_LIST_SQL).toContain('j.reversal_of_journal_id = ANY(s.journals)');
  });

  test('at most one reversal is joined per business row', () => {
    // `uq_ledger_journals_reversal_of` allows one reversal per journal. The LIMIT makes that
    // explicit so a future relaxation of the index cannot fan out duplicate history rows.
    for (const sql of [HISTORY_SQL, HISTORY_LIST_SQL]) {
      expect(sql).toMatch(/ORDER BY j\.posted_at DESC, j\.id DESC LIMIT 1/);
    }
  });

  test('the reversal is joined, never substituted for the business row', () => {
    // A LEFT JOIN keeps one row per business operation. An inner join would delete from the
    // history every transaction that was never reversed — the opposite of the requirement.
    expect(HISTORY_SQL).toContain('FROM scoped s LEFT JOIN LATERAL');
    expect(HISTORY_LIST_SQL).toContain('FROM scoped s LEFT JOIN LATERAL');
  });
});

describe('N7 reversal indication — status is preserved', () => {
  test('no source rewrites the business status of a reversed transaction', () => {
    // The governed reversal must not turn COMPLETED into REVERSED anywhere in the read model.
    // If this ever appears, history has started reporting a ledger fact as a transfer outcome.
    for (const sql of [HISTORY_SQL, HISTORY_LIST_SQL]) {
      expect(sql).not.toMatch(/status\s*=\s*'REVERSED'/i);
      expect(sql).not.toContain("'REVERSED'::text AS status");
    }
  });

  test('`reversed` is published as a separate boolean beside the status', () => {
    for (const includeInvestigation of [true, false]) {
      expect(reversalProjection(includeInvestigation)).toContain(
        '(reversal.reversal_journal_id IS NOT NULL) AS reversed',
      );
      expect(reversalProjection(includeInvestigation)).toContain(
        'reversal.reversal_posted_at AS "reversedAt"',
      );
    }
  });

  /**
   * Regression: the projection is spliced onto `... FROM reversal`, so every column it names
   * must be reachable from that relation.
   *
   * An earlier revision qualified these columns as `rev.` — the LATERAL's own alias — and every
   * history read failed at runtime with PostgreSQL 42P01 "missing FROM-clause entry for table
   * rev". Unit tests that only searched the projection string for its own text passed anyway,
   * so the assertion is made against the READ statement the caller actually issues.
   */
  test('the projection only names columns the read relation actually exposes', () => {
    for (const includeInvestigation of [true, false]) {
      const projection = reversalProjection(includeInvestigation);
      const read = `SELECT ${projection} FROM reversal`;
      const qualified = [...projection.matchAll(/\b([a-z_]+)\.([a-z_]+)/g)];
      expect(qualified.length).toBeGreaterThan(0);
      for (const [, relation] of qualified) {
        // `FROM reversal` exposes exactly this one relation; nothing else is in scope.
        expect(relation).toBe('reversal');
      }
      expect(read).not.toMatch(/\brev\./);
    }
  });

  test('the reversal CTE exposes the columns the projection reads', () => {
    for (const sql of [HISTORY_SQL, HISTORY_LIST_SQL]) {
      // The aliases the outer SELECT depends on must exist in the CTE definition.
      expect(sql).toMatch(/rev\.id AS reversal_journal_id/);
      expect(sql).toMatch(/rev\.posted_at AS reversal_posted_at/);
    }
  });
});

describe('N7 reversal indication — ledger identity is gated', () => {
  test('the list projection never carries a reversal journal id', () => {
    // The list is read by every `transaction.view` holder. It gets the fact, not the uuid.
    expect(reversalProjection(false)).not.toContain('reversalJournalId');
    expect(reversalProjection(true)).toContain(
      'reversal.reversal_journal_id AS "reversalJournalId"',
    );
  });

  test('the detail projection is the only one that names the reversal journal', () => {
    // Detail is where `ledger.view` is enforced (and re-checked in the controller).
    expect(reversalProjection(true)).toContain('reversalJournalId');
    expect(reversalProjection(false)).not.toContain('reversalJournalId');
  });
});

describe('N7 reversal indication — institution scoping is untouched', () => {
  test('scope is applied before the reversal join, so a reversal cannot widen it', () => {
    for (const sql of [HISTORY_SQL, HISTORY_LIST_SQL]) {
      // `scoped` must be computed from the business row's institution, and the reversal join
      // must consume `scoped` — never the other way round.
      expect(sql).toContain('scoped AS (SELECT * FROM history h WHERE');
      expect(sql.indexOf('scoped AS (SELECT * FROM history h WHERE')).toBeLessThan(
        sql.indexOf('FROM scoped s LEFT JOIN LATERAL'),
      );
      expect(sql).toContain('workforce_institution_assignments');
    }
  });

  test('the reversal journal lookup carries no independent scope predicate', () => {
    // Deliberate: the reversal is reachable only through a business row the caller could already
    // see. It must not become a second, independently scoped listing of ledger journals.
    const lookup = HISTORY_SQL.slice(
      HISTORY_SQL.indexOf('FROM scoped s LEFT JOIN LATERAL'),
      HISTORY_SQL.indexOf(') rev ON true'),
    );
    expect(lookup).toContain('ledger_journals');
    expect(lookup).not.toContain('workforce_institution_assignments');
    expect(lookup).not.toContain('institution_id');
  });
});
