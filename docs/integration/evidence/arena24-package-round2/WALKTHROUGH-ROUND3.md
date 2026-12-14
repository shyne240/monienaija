# ARENA 24 — complete-package continuation round (walkthrough evidence)

**Revision tested:** HEAD **`01b1bab`** (branch `arena/2e7ff539-monienaija`, status `active`).
Local commits only — nothing pushed, merged, deployed, activated or granted. Base `aa6e706`.

**Mode:** real backend integrated — the real local API (`scripts/local-dev-api-server.js`) against
the disposable embedded PostgreSQL, no route interception. Every destination below was driven in a
real Chromium through the normal login entry point. **No real write to a persistent backend was
attempted** (forbidden in this sandbox); write-side operations are verified at the wire level in
jest and their read/refusal states live.

**Seeded fixture (disclosed):** `scripts/local-dev-seed-compliance-support.js` (guard
`LOCAL_DEV_SEED_CONFIRM=disposable-local-database`) created 5 synthetic customers, 5 compliance/
fraud cases and 3 support tickets. The screens were then driven against those real rows.

---

## 1. Customer directory → Customer 360 → review (C01, C02, C03, C05)

| Step | Result |
|---|---|
| C01 Directory | 5 synthetic customers from real `GET /internal/customers`; tabs, filters, pagination, empty state; 0 console errors |
| C02 Customer 360 | opened in place; real record Zainab Ibrahim; badges; profile/KYC/readiness/class/configuration/wallet/transactions/notifications |
| C03 Personal information | rendered |
| C05 Proof of Address | honest "Access restricted" + "Not configured" (no fabricated evidence) |

Defect fixed: class-of-service reassignment form collapsed onto one line → flex-row layout
(`197b1df`). 91/91 customer tests pass.

## 2. Agent record summary (G02, G03)

Agent record drawer driven live as AGENT_NETWORK_MANAGER against the real Agent directory. Adds the
frame's three leading facts as a summary band — wallet balance, lifecycle, class — read-only from
already-loaded data (`b1c65c7`). Unread balance reads "not read from the ledger yet", never zero.
Strengthened a stale-position test that assumed the balance appeared once. Real values:
`NGN 0.00`, `ACTIVE`, class name.

## 3. Finance — investigation, ledger, reconciliation (F07, F08, F09, F12, F13)

Driven as FINANCE_AUDITOR.

- **F07** Ledger record search returned 3 real POSTED journals; 11-account chart returned.
- **F08** Inspect → Journal Audit & Compensations with real posting lines, accounting unit, reversal
  state. Defect fixed: Chart of Accounts Balance column was clipped ("Bal uns") in the split panel
  → wrapping account name + sized narrow columns + un-stuck Details + removed false scroll hint
  (`aaccac1`).
- **F09** Governed reversal honestly unavailable to a read-only principal, naming
  `FINANCE_PREPARER` / `FINANCE_CONTROLLER`; no write attempted.
- **F12** Independent Reconciliation & Breaks Desk — 5 tabs, internal-boundary note.
- **F13** General Trial Balance — REPORTED BALANCED; debits = credits = NGN 5,325,050 exact minor
  units; per-account trial balance.

"Balance unavailable · NGN" on ledger accounts is correct: the accounts API response carries no
`balanceMinor` (verified by capturing the response), so no fabricated zero is shown.

## 4. Support (S01, S02)

Driven as CUSTOMER_SERVICE against 4 real tickets.
- **S01** queue with filters, counts, assignee selection; disclosure "Queue controls follow the API".
- **S02** both composer modes verified live: unticked → "Customer-visible reply — the customer will
  be able to read this"; ticked → "Internal note — Visible to operators only — never sent to the
  customer, and not a reply." Wire-level assertion of `body.isInternal = true` in
  `m2-support-lifecycle.test.tsx` (17/17).

## 5. Risk & identity / compliance (K01, K02, K04, K05)

Driven as COMPLIANCE.
- **K01** KYC assessment review — 4 real customers across REJECTED/PENDING/MANUAL_REVIEW.
- **K02** KYC decision workspace — 12 sections incl. Tier 3 address evidence (honest blocked state),
  consent & verification, dossier, attempts, permission-bounded evidence, policy & provider context,
  decision form.
- **K04** Compliance case lookup — 3 real cases, counts/filters, authorized-category note.
- **K05** Case record — status & resolution, assignment, structured evidence, comments, immutable
  history.

## 6. Platform / administration (N01, W01, W06, W08, F16)

Live sweep as SUPER_ADMIN: Notification administration (7 rows), Workforce Overview & Support
Provisioning (11 rows), Audit & Security Events, System Health (9 checks), Monnify Banking
credentials — all render with 0 console errors. Empty tables are honest (0 rows in the disposable
DB), not errors.

---

## Conformance tracking (four separate axes per frame)

`docs/integration/arena24/FRAME-CONFORMANCE.csv` — 168 approved frames. Each row records
**layout/interaction**, **API wiring**, **browser acceptance + evidence type**, and **remaining
contract dependency** separately. Heading/copy changes never mark a substantially different layout
complete. Current tallies after this round:

- layout/interaction: 31 partial · 12 conforms · 125 not-assessed
- API wiring: 30 wired-read · 7 wired-write · 131 not-assessed
- browser acceptance: 37 driven · 131 not-driven
- evidence type: 36 real-backend · 1 jest · 131 none

## Dependency register (#2–#8)

`docs/integration/arena24/DEPENDENCY-REGISTER.md` — for each of #2–#8: the exact missing contract,
the affected frames and the next owner. A missing contract blocks the **operation**; the honest
unavailable state around it is the conforming presentation of a conditional frame. No contract was
invented.

## Regression

Full admin-web jest suite re-run in six batches after the code changes (`197b1df`, `b1c65c7`,
`aaccac1`): **149 passed / 1 skipped suites, 1585 passed, 0 failed, 7 skipped**. `tsc --noEmit`
clean.

## Funding-queue drawer (resolved)

The unreachable `funding-inbox-detail` drawer was confirmed **redundant** (every field is on the
reachable `AgentFundingDetail` path, which also carries the verification panel and two-step
approve-then-execute framing the drawer lacked) and removed with its obsolete state, helper, styles
and import (`a302968`). Re-verified live: "Inspect details" still opens the C2 detail.
