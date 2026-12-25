/**
 * Explicit, stateful paging over rows that are already in memory.
 *
 * Why this exists: two tables in the reconciliation workspace showed only a prefix of the rows they
 * held and gave no sign that they had done so — the import-detail table silently sliced to the first
 * 20 rows, and the preview lists rendered only a fixed prefix. A Finance operator reconciling a file
 * therefore could not see past that prefix and had no way to tell what they were missing.
 *
 * This module makes the truncation explicit and removable:
 *   - `pageSize` defaults to 12 (the window staff asked for) and can be raised.
 *   - `describeRowWindow` always states how many of how many are visible.
 *   - Every page the server actually returned is reachable, because paging happens over the full
 *     in-memory array rather than a fixed slice.
 *
 * It deliberately does NOT invent rows. When the server itself truncated the payload (`serverCap`),
 * the caller keeps reporting that separately — no paging here can reveal rows that were never sent.
 */

export interface RowWindow {
  readonly offset: number;
  readonly limit: number;
}

export interface RowWindowResult<T> {
  readonly rows: readonly T[];
  readonly offset: number;
  readonly limit: number;
  readonly total: number;
  /** True when rows exist outside the current window. */
  readonly hasPrev: boolean;
  readonly hasNext: boolean;
  /** 1-based index of the first visible row, 0 when there are no rows. */
  readonly firstVisible: number;
  /** 1-based index of the last visible row, 0 when there are no rows. */
  readonly lastVisible: number;
}

export const DEFAULT_ROW_WINDOW = 12;

export function pageRows<T>(rows: readonly T[], window: RowWindow): RowWindowResult<T> {
  const total = rows.length;
  const limit = Math.max(1, Math.floor(window.limit));
  const maxOffset = total === 0 ? 0 : Math.floor((total - 1) / limit) * limit;
  const offset = Math.min(Math.max(0, Math.floor(window.offset)), maxOffset);
  const visible = rows.slice(offset, offset + limit);

  return {
    rows: visible,
    offset,
    limit,
    total,
    hasPrev: offset > 0,
    hasNext: offset + limit < total,
    firstVisible: visible.length > 0 ? offset + 1 : 0,
    lastVisible: visible.length > 0 ? offset + visible.length : 0,
  };
}

/** Always-on transparency label. States the window even when nothing is hidden. */
export function describeRowWindow(
  page: Pick<RowWindowResult<unknown>, 'firstVisible' | 'lastVisible' | 'total'>,
): string {
  if (page.total === 0) return 'No rows.';
  if (page.firstVisible === 1 && page.lastVisible === page.total) {
    return `Showing all ${page.total} row${page.total === 1 ? '' : 's'}.`;
  }
  return `Showing rows ${page.firstVisible}–${page.lastVisible} of ${page.total}.`;
}

/**
 * States the server-side limit when the payload is shorter than the record count the server reported.
 * A number here means the client cannot reach the remainder however it pages, which is the honest
 * thing to say rather than implying a "next page" that will always be empty.
 */
export function describeServerCap(total: number, returned: number): string | null {
  if (returned >= total) return null;
  return (
    `The data contract caps this read at ${returned} row${returned === 1 ? '' : 's'}, so ` +
    `${total - returned} of ${total} cannot be shown here. Narrow the search or use the exported report.`
  );
}
