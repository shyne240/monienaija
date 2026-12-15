# N02 and N09 rendered comparison (this batch)

Scope: layout comparison of N02 (Event catalogue and triggers, Events tab) and N09 (Deliveries and receipts, Deliveries tab) against the approved design frames. Layout is a separate axis from functional acceptance; this note makes no claim that either frame conforms.

Environment: admin-web dev server on the working tree at local commit `4ac4ea5` (on top of `52bb16a`). Disposable local stack, synthetic fixture data, SUPER_ADMIN, 1440x1000, headless Chromium. Normal sign-in form, normal navigation, tab clicks only. Zero non-GET requests recorded.

Evidence used (saved locally; not yet verified from signed-out Drive access):
- Approved: `N02.png` and `N09.png` from the approved N-series package (`/tmp/vis3/n-approved/`, extracted from the untracked full-size design archive).
- Live: `SUPER_ADMIN-01-Events.png` and `SUPER_ADMIN-02-Deliveries.png` in `/tmp/vis3/n-live-ev/`, captured by the read-only harness `n_capture.cjs`.

## N02 Event catalogue and triggers

| Aspect | Approved frame | Live (4ac4ea5) | Status |
| --- | --- | --- | --- |
| Heading and copy | "Event catalogue & triggers", "Select the actual event, then inspect channel gates and template context." | "Event Catalogue & Triggers" under an "EVENT GOVERNANCE" kicker, with governance and configuration-stage callouts above | Deviation (wording and framing) |
| Top navigation | Eight sections, Events active | Eight approved sections, Events active (aligned in this batch) | Aligned |
| Filter row | One search field, one "Transactional / security" class select, one "All channels" select | Search, "Delivery Class" select, "Trigger Governance" select, Reset filters, count line | Deviation (filter set differs; already recorded) |
| Table columns | Event, Recipient, Saved gate, Effective state, one action | Event, Recipient, Saved gate, Effective state, Actions | Aligned (column set) |
| Saved gate values | "SMS enabled", "Separate security policy" | "Event: ENABLED / SMS saved: ENABLED" style values | Deviation (value vocabulary) |
| Effective state | "Depends on provider and consent" / "Not arbitrary push campaign" | "SMS only, configuration gate only" | Deviation (wording) |
| Gate-is-not-delivery note | Present, one callout | Present in the copy above the table | Aligned in meaning |
| Page-level action | "Propose event change" button, footer | Not present at page level; per-row "Inspect" and the proposal entry are used | Deviation (already recorded) |
| Horizontal scroll | Not shown | Actions column can scroll horizontally at 1440px | Deviation (already recorded) |

Assessment: the table and gate semantics are present and the top navigation now matches. The remaining deviations are wording, filter set, the page-level proposal entry and the horizontal scroll. None are removed functions. Layout status stays `partial`.

## N09 Deliveries and receipts

| Aspect | Approved frame | Live (4ac4ea5) | Status |
| --- | --- | --- | --- |
| Heading | "Delivery history", "Inspect a recorded outcome; do not turn an unknown result into a new send." | "Deliveries & receipts", with "Opening this view does not retry or send notifications." | Deviation (wording and framing) |
| Top navigation | Deliveries active | Deliveries active under the aligned top-level tabs | Aligned |
| Filter row | Search by event or reference, "All outcome states", "All permitted channels" | Status, Channel, Recipient Type, Event Type, Recipient ID (UUID), Apply / Clear, rows per page | Deviation (filter set differs; already recorded) |
| Table columns | Event / reference, Channel, Destination, State, Inspect | Not visible in the captured page: the capture shows the summary cards and filters; the single loaded row is below the fold | Not compared |
| State badges | "Sent / simulated", "Unknown" badges per row | Summary cards: SENT, FAILED / DEAD, UNKNOWN / PENDING, Retried; state is not a per-row badge in the table | Deviation (already recorded: state in inspector, not table) |
| Recorded-state note | "SENT, FAILED, SKIPPED, UNKNOWN and DEAD retain distinct meanings. No manual resend is invented." | Summary cards count each state separately; copy says the view "does not retry or send notifications" | Aligned in meaning; wording differs |
| Summary cards | Not in the frame | Total matching records, current-page counts by state, retried count | Additional (retained) |

Assessment: the live screen adds summary cards and an explicit no-retry statement that the frame does not show, and it keeps the distinct state meanings. The table rows are not visible in the captured viewport, so the per-row comparison is not made in this batch. N09 layout stays `partial`; the row-level comparison needs a full-page capture of the loaded row.

## Not claimed

- No frame conforms. Layout is `partial` for both.
- No deviation was fixed in this batch for N02 or N09. The overlay records the deviations.
- The per-row Deliveries comparison and the Inspect drawer are not captured here.
- Signed-out Drive access for the saved captures is not verified in this document; see the batch record.
