import {
  DEFAULT_ROW_WINDOW,
  describeRowWindow,
  describeServerCap,
  pageRows,
} from '../src/services/settlement-reconciliation/row-window';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ rowNumber: i + 1 }));

describe('pageRows — every in-memory row is reachable', () => {
  it('defaults to a 12-row window and says so', () => {
    expect(DEFAULT_ROW_WINDOW).toBe(12);
    const page = pageRows(rows(31), { offset: 0, limit: DEFAULT_ROW_WINDOW });
    expect(page.rows).toHaveLength(12);
    expect(page.total).toBe(31);
    expect(page.hasNext).toBe(true);
    expect(page.hasPrev).toBe(false);
    expect(describeRowWindow(page)).toBe('Showing rows 1–12 of 31.');
  });

  it('reaches rows past the first window', () => {
    const page = pageRows(rows(31), { offset: 12, limit: DEFAULT_ROW_WINDOW });
    expect(page.rows[0]).toEqual({ rowNumber: 13 });
    expect(page.rows.at(-1)).toEqual({ rowNumber: 24 });
    expect(page.hasPrev).toBe(true);
    expect(page.hasNext).toBe(true);
  });

  it('reaches the final row of the list', () => {
    const page = pageRows(rows(31), { offset: 24, limit: DEFAULT_ROW_WINDOW });
    expect(page.rows.at(-1)).toEqual({ rowNumber: 31 });
    expect(page.hasNext).toBe(false);
    expect(describeRowWindow(page)).toBe('Showing rows 25–31 of 31.');
  });

  it('states that everything is visible when nothing is hidden', () => {
    const page = pageRows(rows(7), { offset: 0, limit: DEFAULT_ROW_WINDOW });
    expect(describeRowWindow(page)).toBe('Showing all 7 rows.');
  });

  it('holds a report with more than 12 rows in full', () => {
    // The regression this guards: a 41-row report used to be unreachable past row 20.
    const all = new Set<number>();
    const total = 41;
    let offset = 0;
    for (let guard = 0; guard < 20; guard += 1) {
      const page = pageRows(rows(total), { offset, limit: DEFAULT_ROW_WINDOW });
      page.rows.forEach((r) => all.add(r.rowNumber));
      if (!page.hasNext) break;
      offset = page.offset + DEFAULT_ROW_WINDOW;
    }
    expect(all.size).toBe(total);
    expect(Math.max(...all)).toBe(total);
  });

  it('clamps an offset past the end back onto the last page', () => {
    const page = pageRows(rows(31), { offset: 9999, limit: 12 });
    expect(page.offset).toBe(24);
    expect(page.rows).toHaveLength(7);
  });

  it('handles an empty list without claiming a row range', () => {
    const page = pageRows([], { offset: 0, limit: 12 });
    expect(page.rows).toHaveLength(0);
    expect(page.firstVisible).toBe(0);
    expect(page.lastVisible).toBe(0);
    expect(describeRowWindow(page)).toBe('No rows.');
  });

  it('respects a raised page size', () => {
    const page = pageRows(rows(31), { offset: 0, limit: 50 });
    expect(page.rows).toHaveLength(31);
    expect(page.hasNext).toBe(false);
    expect(describeRowWindow(page)).toBe('Showing all 31 rows.');
  });

  it('never returns more rows than exist', () => {
    expect(pageRows(rows(3), { offset: 0, limit: 100 }).rows).toHaveLength(3);
  });
});

describe('describeServerCap — the API limit is stated, not implied', () => {
  it('says nothing when the payload is complete', () => {
    expect(describeServerCap(31, 31)).toBeNull();
    expect(describeServerCap(5, 40)).toBeNull();
  });

  it('names the cap and the shortfall when the payload was truncated', () => {
    const message = describeServerCap(900, 500);
    expect(message).toMatch(/caps this read at 500 rows/);
    expect(message).toMatch(/400 of 900 cannot be shown here/);
  });

  it('the named preview cap is distinguishable from the UI window', () => {
    // 200 accepted rows, 25 returned by the preview sample: paging cannot cross that gap.
    expect(describeServerCap(200, 25)).toMatch(/caps this read at 25 rows/);
  });
});
