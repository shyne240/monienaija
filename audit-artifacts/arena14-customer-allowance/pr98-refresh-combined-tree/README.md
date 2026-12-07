# Arena 14 allowance acceptance — refreshed PR #98 review tree

This is the refreshed screenshot set from the conflict-free review composition of PR #98 head
`0b2ac29fffcd91235e7065e442034d728ccf99ce` with the then-live integration tip / PR #96 merge
`9bd9a9ea6a5cb2071c298fc62f01c1dfba8ba6c6`. PR #98 was still draft and unmerged during this run.

## Verification

The full isolated real-browser / disposable-PostgreSQL suite passed: **1 suite, 3 tests passed, 0
failed, 0 skipped** (114.531 seconds). The runner created a marker-guarded socket-only disposable
PostgreSQL cluster. The browser was HeadlessChrome 153 via Playwright; the staff session was a real
read-only `FINANCE_AUDITOR` (`customer.view` + `limit.view`) login.

The read resolved `WALLET_TRANSFER · OUTGOING` at 5,000,000 minor units daily and 10 transactions.
The fresh window showed committed usage of 1,234,500 minor units / 1 transaction and reserved usage
of 2,345,600 minor units / 1 transaction, leaving 1,419,900 minor units and 8 transactions. At
Africa/Lagos midnight (`2026-12-07T23:00:00.000Z`), the new window reset while prior usage remained
retained and was no longer counted. The separate shared outbound policy remained `NOT_ENFORCED`.
The other-institution customer returned a redacted 404.

The first two suite cases also passed: independent staff sessions reached the expected proposal
stop, and a fresh deployment accepted/reopened the reviewed decision. The final case exercised the
allowance panel in Customer 360 against the disposable database. The now-verified Vite readiness
reset in the isolated acceptance harness is part of the review changes; it prevents a previous
process's readiness log from satisfying a newly restarted listener.

## Screenshots

- `00-staff-directory-customer-row.png` — sanitized directory entry.
- `01-allowance-before-usage.png` — resolved product limits and zero usage.
- `02-allowance-used-and-reserved.png` — committed and in-flight amounts/counts.
- `03-allowance-after-lagos-reset.png` — new Lagos window with prior-window usage excluded.

The machine-readable result is [`acceptance-result.json`](acceptance-result.json). The earlier
screenshots at the parent directory are the historical baseline; they are not represented as this
refresh.
