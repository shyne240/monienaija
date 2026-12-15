# Arena33 Pricing R7 — P19 & P17 Receipt, Return Reload & Refusal Acceptance Record

**Lane:** Arena33 — Admin Web Pricing & limits (P-series)
**Date:** 2026-12-15
**Branch:** `arena/68f7b849-monienaija` *(committed locally at `d46d9eeb24d2d4b0ae9966ca8d290feb9fae83e6` and continued/published at `fecdab826b2c185d60cffa57004174330c2c71e6` on `origin/arena/68f7b849-monienaija`; no merge, deployment, grants, or activation)*
**Base commit (`HEAD^`):** `c06fd4461e2c395f79d80501ca08eccbb956a828` (published on `origin/arena/68f7b849-monienaija`)
**Master records untouched:** `CURRENT-INDEX.md`, `docs/integration/arena24/FRAME-CONFORMANCE.csv`, `docs/integration/arena24/frame-conformance-overlay.json`, and shared shell files.
**Sanitization note:** `AGENTS.md` is absent locally and on Drive. Zero passwords, tokens, session IDs, `.env` values, raw PII, scripts, source files, or build artifacts are included.

---

## 1. Defect Found at `c06fd446` & Minimal Fix Applied

Live browser acceptance against `c06fd446` showed that both **P19 (`Products`)** and **P17 (`Commissions`)** kept the maker receipt open after proposal submission and reloaded the registry list on `Back to products` / `Back to rules`, **but dropped the receipt and displayed no pending-proposal status anywhere on the registry screen** (unlike `Fees`' `lastFeeProposal` and `Rewards`' `RewardProposalPanel`). Operators had to reopen the product or commission rule and scroll down to `Change history` to confirm the persisted `REQUESTED` proposal.

**Minimal delegated-file fix (`apps/admin-web/src/screens/authenticated/CommercialRulesScreen.tsx` only):**
- Retain the submitted subpage proposal summary (`approvalId`, `actionType`, `resourceType`, `resourceId`, `status`) on `onRequested` for `products` and `commissions`.
- On `Back to products` / `Back to rules` (and on clicking the registry `Refresh` button while the banner is present), reload the registry **and** re-verify the exact `approvalId` via the existing read-only `GET /internal/commercial-configuration/change-history?actionType=<ACTION>&resourceId=<ID>` endpoint (`historyQuery`, already authorized by `product.view` / `commission_rule.view`).
- Render a compact `role="status"` banner (`data-testid="last-subpage-proposal"`) above the filters showing `Pending proposal` (when `REQUESTED`), `StatusBadge`, `approvalId`, `resourceType · resourceId`, server-verified timestamp, `Open checker reference` (for `commissions`, reusing `commissionRef`), and `Dismiss` (bumping a sequence counter so late responses cannot resurrect a dismissed banner).
- Honest failure/create handling: if `resourceId` is `null` (new-resource create), do not call `change-history` (backend requires non-empty `resourceId`); if `change-history` rejects or omits `approvalId`, display an explicit non-verified error message rather than claiming confirmation.
- No backend changes, no new endpoints, no new grants, no shared-shell edits.

## 2. Live Browser Acceptance (Disposable Local PostgreSQL 18.4, Real API, Zero Approvals/Executions)

Environment: local PostgreSQL 18.4 (`data/pgdata`, gitignored), `scripts/local-dev-api-server.js` (compiled `dist/main.js`), Vite (`127.0.0.1:5173`), Playwright + `@sparticuz/chromium` 153 at `1440×1000`.
Roles used: `FINANCE_PREPARER` (`finance-preparer@monienaija.local`, intended maker role; holds `product.modify` + `commission_rule.modify`, lacks `privileged:approve` / `privileged:execute`) and `FINANCE_AUDITOR` (`finance-auditor@monienaija.local`, read-only).
Console errors: **`0`**. No proposals were approved, rejected, or executed. No disabled product/provider was enabled.

### Validation & Refusal Paths (Zero Unintended Writes)

| Case | Result | Writes |
|---|---|---:|
| P19 (`Products` → `BILL_PAYMENT`) blank reason | Inline `role="alert"`: `"A reason of 1–500 characters is required for a governed change."` (`assets/r7/P19-r7-refusal-1440x1000.png`) | `0` |
| P17 (`Commissions` → `03cc96e2-...`) blank reason | Inline `role="alert"`: `"A reason of 1–500 characters is required for a governed change."` | `0` |
| P17 unchanged terms (`Priority` unchanged) | Inline `role="alert"`: `"Change at least one commission term before submitting."` | `0` |
| `FINANCE_AUDITOR` on `Products` & `Commissions` | `New product`, `Propose a governed change`, `New commission`, and `Propose a governed change` all `disabled: true` | `0` |

### Exact Request Statuses & Persisted Synthetic Proposal State

| Run | Frame | Request | Status | Approval ID | Resource | Persisted DB Status |
|---|---|---|---:|---|---|---|
| Baseline (`c06fd446`) | P19 | `PATCH /api/v1/internal/products/BILL_PAYMENT` | `200` | `b7ea9bb7-b683-419c-b8e1-d36ef17f45ab` | `PRODUCT · BILL_PAYMENT` | `REQUESTED` (`approved_at: null`, `consumed_at: null`, `2026-12-15T19:43:04.512Z`) |
| Baseline (`c06fd446`) | P17 | `PATCH /api/v1/internal/commission-rules/03cc96e2-7329-45f3-b315-4507eb79d88c` | `200` | `948aaaef-b101-4286-8b2d-02ec95ea17c9` | `COMMISSION_RULE · 03cc96e2-7329-45f3-b315-4507eb79d88c` | `REQUESTED` (`approved_at: null`, `consumed_at: null`, `2026-12-15T19:44:28.426Z`) |
| Post-fix (R7) | P19 | `PATCH /api/v1/internal/products/BILL_PAYMENT` | `200` | `1e719865-1476-4c08-97cc-36195871cc6a` | `PRODUCT · BILL_PAYMENT` | `REQUESTED` (`approved_at: null`, `consumed_at: null`, `2026-12-15T19:46:53.977Z`) |
| Post-fix (R7) | P17 | `PATCH /api/v1/internal/commission-rules/03cc96e2-7329-45f3-b315-4507eb79d88c` | `200` | `94dcf976-c1ac-4f40-9c95-7cc52930e52c` | `COMMISSION_RULE · 03cc96e2-7329-45f3-b315-4507eb79d88c` | `REQUESTED` (`approved_at: null`, `consumed_at: null`, `2026-12-15T19:48:26.045Z`) |

### Post-Fix Return/Reload Verification

- **P19 maker receipt (`assets/r7/P19-r7-receipt-1440x1000.png`):** PASS — receipt remained open displaying `Proposal recorded`, `1e719865-1476-4c08-97cc-36195871cc6a`, `PRODUCT_MODIFY`, `PRODUCT · BILL_PAYMENT`, `REQUESTED`, plus `Change history` below.
- **P19 `Back to products` (`assets/r7/P19-r7-after-back-1440x1000.png`):** PASS — fired `GET /api/v1/internal/products?page=1&limit=20` (`200`) and `GET /api/v1/internal/commercial-configuration/change-history?actionType=PRODUCT_MODIFY&resourceId=BILL_PAYMENT` (`200`); rendered `[data-testid="last-subpage-proposal"]` with `Confirmed in change history (REQUESTED)`. Reopening `BILL_PAYMENT` showed the live description unchanged (`"Synthetic local QA bill payment product"`) and both `REQUESTED` proposals in `Change history`.
- **P17 maker receipt (`assets/r7/P17-r7-receipt-1440x1000.png`):** PASS — receipt remained open after 2-step `Review commission proposal` → `Submit for approval`, displaying `MAKER RECEIPT`, `Open proposal for checker`, and `Change history`.
- **P17 `Back to rules` (`assets/r7/P17-r7-after-back-1440x1000.png`):** PASS — fired `GET /api/v1/internal/commission-rules?page=1&limit=20` (`200`) and `GET /api/v1/internal/commercial-configuration/change-history?actionType=COMMISSION_RULE_MODIFY&resourceId=03cc96e2-7329-45f3-b315-4507eb79d88c` (`200`); rendered `[data-testid="last-subpage-proposal"]` with `Confirmed in change history (REQUESTED)` and `Open checker reference` (`#commission/proposal/94dcf976-c1ac-4f40-9c95-7cc52930e52c`).
- **Live PostgreSQL records unchanged:** `products.BILL_PAYMENT` remained `version: 2`, `enabled: true`, `configuration_status: 'CONFIGURED'`, `status: 'ACTIVE'`, original description. `commission_rules.03cc96e2-...` remained `priority: 10`, `version: 3`, `is_active: true`.
- **Hard reload honesty:** Verified `page.reload()` resets React state and returns to `/` (`bannerSurvivesHardReload: false`). **In-memory receipt and banner do NOT survive hard reload**; persisted proposals remain stored in PostgreSQL and reappear in `Change history` when reopening the product or rule.

## 3. Affected Checks Only (Final Aggregate Run)

After applying the R7b operator-usability update (readable proposal type, persisted status, next actor, `Copy reference`, collapsed `Diagnostics` `<details>`, and honest create-mode unavailability notice) and the `PRODUCT_MODIFY` selector scoping fix in `arena24-p15-p21-composition.test.tsx`:

- `apps/admin-web`: `npx tsc --noEmit` → exit `0`.
- `apps/admin-web`: `npx jest --testPathPattern='arena24-p15-p21-composition|arena24-p17-p19-editor-page|commercial-authoring|commercial-rules' --maxWorkers=2 --no-coverage` (single aggregate run, all four suites together): **`4 passed, 4 total` suites, `73 passed, 73 total` tests** (`11.812 s`).
  - `PASS __tests__/m2-commercial-authoring-surfaces.test.tsx`
  - `PASS __tests__/arena24-p17-p19-editor-page.test.tsx` (pre-existing non-failing React `act(...)` warnings remain)
  - `PASS __tests__/m2-commercial-authoring-contract.test.ts`
  - `PASS __tests__/arena24-p15-p21-composition.test.tsx` (`0` `act(...)` warnings; includes modify, create-mode `resourceId: null`, `change-history` `403` error honesty, and P17 return/reload tests)
- `apps/admin-web`: `npm run build` (`vite build`) → PASS (`546` modules, `5.79s`).

## 4. R7b Continuation — Operator-Usability Banner & Create-Mode Live Check

Preserved commit `d46d9eeb24d2d4b0ae9966ca8d290feb9fae83e6` and layered a follow-up local correction:
- **Banner copy & hierarchy (`CommercialRulesScreen.tsx`):**
  - Leads with readable proposal type (`New product proposal`, `Product change proposal`, `New commission rule proposal`, `Commission rule change proposal`), `StatusBadge`, and who acts next (`"Next: an independent Finance Controller reviews and decides this proposal. Live configuration has not changed."` for `REQUESTED`).
  - Adds a `Copy reference` action (clipboard write with textarea fallback, verified `"Copied"` in live Chromium).
  - Moves `approvalId`, `actionType`, `resourceType`, and `resourceId` (`"Not assigned yet"` when `null`) into a collapsed `<details>` titled `Diagnostics` (`open === false` by default).
- **Live R7b browser verification (`FINANCE_PREPARER`, disposable local PostgreSQL 18.4, `1440×1000`, `0` console errors, `0` approvals/executions):**
  - **P19 create mode (`SYN_R7_CREATE_CHECK`, `enabled: false`):** `POST /api/v1/internal/products` → **`201`**, `d80c6084-53d6-4ee6-a30c-155ebf65d64a` (`status: REQUESTED`, `actionType: PRODUCT_MODIFY`, `resourceType: PRODUCT`, `resourceId: null`). Maker receipt stayed open (`assets/r7/P19-r7b-create-receipt-1440x1000.png`). On `Back to products` (`assets/r7/P19-r7b-create-after-back-1440x1000.png`): `GET /api/v1/internal/products?page=1&limit=20` (`200`), **zero** `change-history` calls (`changeHistoryCalled: false`), banner displayed `"New product proposal · REQUESTED"`, `"Registry confirmation is unavailable because this proposal has no resource ID yet."`, **no** `"Confirmed in change history"`, **no** raw UUID visible while `Diagnostics` was collapsed, expanding `Diagnostics` showed `d80c6084-...` / `PRODUCT_MODIFY` / `PRODUCT` / `Not assigned yet`, and `Copy reference` changed to `"Copied"`. Direct PostgreSQL query confirmed `SYN_R7_CREATE_CHECK` is **absent** from `products`.
  - **P19 modify mode (`BILL_PAYMENT`):** `PATCH /api/v1/internal/products/BILL_PAYMENT` → **`200`**, `40e4b585-74f1-48af-946d-d5b6c3b4eefb` (`REQUESTED`, `2026-12-15T19:58:55.568Z`). On `Back to products` (`assets/r7/P19-r7b-modify-after-back-1440x1000.png`): `GET /api/v1/internal/commercial-configuration/change-history?actionType=PRODUCT_MODIFY&resourceId=BILL_PAYMENT` (`200`), banner displayed `"Product change proposal · REQUESTED"`, `"Confirmed in change history · requested 2026-12-15T19:58:55.568Z. Next: an independent Finance Controller reviews and decides this proposal. Live configuration has not changed."`, collapsed `Diagnostics`, and `Copy reference`. Direct PostgreSQL query confirmed `BILL_PAYMENT` stayed unchanged (`version: 2`, `enabled: true`, `ACTIVE`, original description) and both R7b proposals sit at `REQUESTED` (`approved_at: null`, `consumed_at: null`).

## 5. Remaining Boundaries & Observations (Do Not Overclaim)

- **Not exercised live in R7/R7b:** P17 create-mode (`POST /internal/commission-rules`) live submit (shares the exact same `resourceId === null` branch verified live on P19 create and covered by Jest); checker approval / executor apply (explicitly prohibited); malformed-response and `409` stale-version refusal paths.
- **Pre-existing observations (untouched, outside R7 fix scope):**
  1. Left sidebar active highlight stays on `Products` when switching to `Commissions` via the in-page tab (Arena24-owned shell routing).
  2. When opening a `View details` drawer first, entering the P19 editor, and clicking `Back to products` without submitting (cancel path), the underlying `View details` drawer remains open until explicitly closed.
  3. `CommercialProposalDiff` wraps `"Not configured"` inside the narrow `CURRENT` column in P17.
  4. `onOpenApprovals` is not wired from `RegistrySection` into page-mode `CommercialAuthoringDrawer` for P19.
  5. `Change history` rows inside `CommercialAuthoringDrawer` omit the `approvalId` string (only action, reason, and timestamp appear inside the editor; the new registry banner displays the full `approvalId`).
  6. Non-failing React `act(...)` warnings remain in `arena24-p17-p19-editor-page.test.tsx`.
- **Conformance claim unchanged:** No frame is promoted to `conform` here; Arena24 owns `frame-conformance-overlay.json`, `FRAME-CONFORMANCE.csv`, `UAT-RECORD.md`, and `CURRENT-INDEX.md`.
