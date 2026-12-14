# ARENA 24 — Finance investigation, ledger & reconciliation evidence

**Revision tested:** `aaccac1` (Chart of Accounts fix), driven against the real local API and
embedded PostgreSQL as **FINANCE_AUDITOR** with no route interception. Local commits only.

---

## Ledger & reversals (F07 / F08 / F09)

Signed in as FINANCE_AUDITOR → Finance → Ledger & reversals.

- **Ledger record search** (blank reference, 30-day window) returned **3 real POSTED journals**
  (`FLOAT-UI-1213`, `FLOAT-2026-1213-WUSE2`, `FUND-6d4af649-…`), with institution, source, status,
  exact naira total and posted date, each with an **Inspect** action.
- **Inspect** opened the **Journal Audit & Compensations** panel with real data: journal UUID,
  status `POSTED`, description, accounting unit `CUSTOMER_FUNDS`, institution, source transaction,
  reversal state `Original posting`, and double-entry posting lines (debit/credit per account).
- **Governed reversal (F09)** is honestly represented for a read-only principal: the panel states
  *"No reversal action available — this session holds only read-only catalogue roles, so it can
  inspect but never request a reversal"* and names the maker/checker roles
  (`FINANCE_PREPARER` / `FINANCE_CONTROLLER`). **No write was attempted.**
- **Chart of Accounts** returned the real 11-account chart. **Defect fixed (`aaccac1`):** the
  accounts table forced `min-width:680px` inside a ~600px split panel, clipping the Balance column
  ("Bal uns"). The account name now wraps, narrow columns size, Details is un-stuck, and the
  now-false horizontal-scroll hint was removed.
- **Honest value note:** the ledger-accounts API response carries no `balanceMinor` for accounts,
  so the screen renders "Balance unavailable · NGN" rather than a fabricated zero. Verified by
  capturing the real response; this is correct behaviour, not a defect.

## Reconciliation (F12 / F13)

Finance → Reconciliation = **Independent Reconciliation & Breaks Desk**, five tabs:

| Tab | State driven |
|---|---|
| Run Verification Audits | internal-matching panel + "Execute In-House Reconciliation Match" action |
| **General Trial Balance** | **REPORTED BALANCED**; `NGN / CUSTOMER_FUNDS` debits = credits = `NGN 5,325,050` (exact server minor units); per-account trial balance with closing balances |
| Finance Verification & Activity | tab present |
| External Evidence & Breaks | tab present |
| Provider Settlement Reports | tab present (FINANCE_AUDITOR holds ledger.view) |

The internal-verification-boundary note stands on every tab: these reports check internal
ledger/wallet relationships and do not establish external settlement.

**Exact-money convention:** the trial balance prints the exact server integer with the minor unit
explicit ("NGN 5,325,050 minor units"), matching the repository's exact-money display convention
(`utils/financial-display.ts`) and the F13 frame's "with currency and unit explicit" requirement —
deliberately no floating-point conversion.

## Regression

Full admin-web jest suite re-run in six batches after these commits:
**149 passed / 1 skipped suites, 1585 passed, 0 failed, 7 skipped.** `tsc --noEmit` clean.

## Not claimed

No finance **writes** (reversal request/execute, reconciliation run) were driven — real writes to
the persistent backend are forbidden in this sandbox; the read-side, the honest read-only
unavailability and the governed-role naming were verified.
