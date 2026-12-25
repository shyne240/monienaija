/** Display-only grouping. Invalid text remains invalid rather than being silently reinterpreted. */
export function formatEditableAmount(raw: string): string {
  if (!raw) return '';
  const match = /^(\d*)(\.\d*)?$/.exec(raw);
  if (!match) return raw;
  return `₦${match[1].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${match[2] ?? ''}`;
}

/**
 * Translate one edit of the displayed amount to its ungrouped decimal string and caret.
 * Only grouping characters already present, or a well-formed pasted amount, are stripped.
 * Unexpected text is retained so decimal validation rejects it rather than changing value.
 */
export function editDisplayedAmount(
  previous: string,
  next: string,
  key?: string,
  selection?: { start: number; end: number },
) {
  let start = 0;
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++;
  let suffix = 0;
  while (
    suffix < previous.length - start &&
    suffix < next.length - start &&
    previous[previous.length - 1 - suffix] === next[next.length - 1 - suffix]
  )
    suffix++;
  const removed = previous.slice(start, previous.length - suffix);
  const inserted = next.slice(start, next.length - suffix);
  let candidate = next;
  let cursor = next.length - suffix;
  if (selection && selection.start < selection.end && selection.end <= previous.length) {
    cursor = Math.max(0, next.length - (previous.length - selection.end));
  }
  if (
    removed === ',' &&
    !inserted &&
    (!selection || selection.start === selection.end) &&
    (key === 'Backspace' || key === 'Delete')
  ) {
    if (key === 'Backspace' && /\d/.test(previous[start - 1] ?? '')) {
      candidate = previous.slice(0, start - 1) + previous.slice(start + 1);
      cursor = start - 1;
    } else if (key === 'Delete' && /\d/.test(previous[start + 1] ?? '')) {
      candidate = previous.slice(0, start) + previous.slice(start + 2);
      cursor = start;
    }
  }
  // Pasting malformed currency/grouping or other symbols must not silently become a valid amount.
  const insertsFormatting = /[₦,]/.test(inserted);
  const validPastedAmount = /^₦?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?$/.test(next);
  const previousValid = /^₦(?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d*)?$/.test(previous);
  const previousHasInvalidFormatting = /[₦,]/.test(previous) && !previousValid;
  const invalidFormatting =
    (insertsFormatting || previousHasInvalidFormatting) && !validPastedAmount;
  const unformat = (v: string) => (invalidFormatting ? v : v.replace(/[₦,]/g, ''));
  const raw = unformat(candidate);
  const logicalCaret = unformat(candidate.slice(0, cursor)).length;
  const display = formatEditableAmount(raw);
  let displayCaret = 0;
  let counted = 0;
  while (displayCaret < display.length && counted < logicalCaret) {
    if (invalidFormatting || !/[₦,]/.test(display[displayCaret])) counted++;
    displayCaret++;
  }
  // Place a beginning-of-number cursor after the currency prefix, never inside it.
  if (!invalidFormatting && logicalCaret === 0 && display.startsWith('₦')) displayCaret = 1;
  return { raw, caret: displayCaret };
}
