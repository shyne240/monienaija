# Arena33 — R10 Limit-Rule Client Authoring Validation Record

Date: 2026-12-16 (UTC)
Branch: arena/68f7b849-monienaija
Base commit (published R9 replacement, untouched): 621fcdacf51b6e9247d1c04f57faec35152c057b
Note on base commit: 621fcdacf51b6e9247d1c04f57faec35152c057b is the published R9 replacement commit on origin/arena/68f7b849-monienaija (replacing unrecoverable 8e3cf4c6b992d1a84397fa7c493dc8367acd70ee). All R9 files remain completely unmodified.
Scope status: Local commit only. No push, no merge, no grants, no provider activation, no deployment.

## 1. Objective and Contract Alignment

Closes the avoidable limit-rule authoring validation round-trips documented in R8 (PRICING-R8-F1-VALIDATION-AND-REVIEW-RECONCILIATION-ARENA33-RECORD.md), where blank or incomplete limit-rule create forms reached the backend and returned HTTP 400 (specifically missing product, currency, dimension, and effectiveFrom).

Contract rules matched against existing backend DTO, governance, and service code without inventing defaults or altering backend behavior:
- CreateLimitRuleDto (src/limit-catalog/dto/create-limit-rule.dto.ts)
- UpdateLimitRuleDto (src/limit-catalog/dto/update-limit-rule.dto.ts)
- LimitCatalogController (src/limit-catalog/limit-catalog.controller.ts)
- LimitCatalogService (src/limit-catalog/limit-catalog.service.ts)
- LimitRuleGovernanceService.createPayload (src/limit-catalog/limit-rule-governance.service.ts) — explicitly requires effectiveFrom on governed creation (HTTP 400 BAD_REQUEST when omitted) despite @IsOptional() on CreateLimitRuleDto.

Exact client validation rules implemented in validateLimitAuthoringValues(values, mode):
- limitProfileCode (create only, immutable on modify): required, trimmed/uppercased, matches ^[A-Z0-9_]{3,80}$. Remains in the request path, omitted from body. authoringPath left untouched to preserve the existing contract test with 'standard tier'.
- product (create, or modify when !== undefined): required, trimmed/uppercased, matches ^[A-Z0-9_][A-Z0-9_.-]{1,79}$ (max 80 chars).
- currency (create, or modify when !== undefined): required, trimmed/uppercased, matches ^[A-Z]{3}$.
- dimension (create, or modify when !== undefined): required, must be in LIMIT_DIMENSIONS; MIN_AMOUNT_PER_TX cannot be unlimited.
- direction (optional): when supplied, must be in LIMIT_DIRECTIONS (INCOMING, OUTGOING, BOTH).
- channel (optional): when supplied, trimmed length <= 30.
- limitValueMinor / limitValueCount / isUnlimited:
  - limitValueMinor format validated whenever supplied: whole non-negative integer, up to 18 digits (^\d{1,18}$).
  - limitValueCount format validated whenever supplied: whole safe integer 0..1000000000.
  - When isUnlimited === true: rejects both amount and count values unconditionally (even if dimension is MIN_AMOUNT_PER_TX) and permits omitting values on governed modify.
  - When not unlimited and dimension is a count dimension (DAILY_COUNT, WEEKLY_COUNT, MONTHLY_COUNT, YEARLY_COUNT): rejects amount limit and requires count limit. Preserves exact substrings "count dimension and must not carry an amount" and "requires a value".
  - When not unlimited and dimension is an amount dimension: rejects count limit and requires amount limit. Preserves exact substrings "amount dimension and must not carry a count" and "requires a value".
- effectiveFrom: required valid date/time on create; optional on modify (keeps stored value when omitted/blank) and validated when supplied.
- effectiveTo (optional): when supplied, must be a valid date/time strictly greater than effectiveFrom.
- priority (optional): whole safe integer 0..100000 (rejects decimals and non-numeric strings).
- reason (create and modify): required, trimmed length 1–500 characters.

Additional defect caught and fixed during regression testing:
- Existing unlimited limit-rule modification: CommercialAuthoringDrawer now preserves record.isUnlimited === true into both validateLimitAuthoringValues and buildModifyPayload (without emitting an unrequested isUnlimited field in the PATCH body), and buildAuthoringPayloadForMode skips validateLimitDimensionBalance when values.isUnlimited === true. Previously, modifying priority/reason on an existing unlimited limit rule was blocked by DAILY_AMOUNT requiring a value.

Field-level UI and UX behavior in CommercialAuthoringDrawer:
- Inline per-field errors with aria-invalid="true", aria-describedby pointing to -error IDs, and summary role="alert" rendered before any HTTP request is issued.
- Zero write requests sent on invalid or incomplete forms.
- Editing a field clears its error; switching dimension clears coupled limitValueMinor/limitValueCount errors; editing effectiveFrom clears coupled effectiveTo errors.
- No defaults invented (only pre-existing isActive checkbox behavior preserved on create).
- Valid partial modifications remain accepted with optimistic-concurrency version binding and limitProfileCode stripped.
- Maker/checker semantics preserved; no proposals approved or executed.

## 2. Exact Source Manifest (SHA-256)

Files modified (5 delegated Pricing files; 0 R9 files, 0 shared shell, 0 backend, 0 master tracker edits):
- 0f082bf8740e91f09d1f598b16a9db9542460f87d4f945fc784e155f84ecd7fe  apps/admin-web/src/screens/authenticated/commercial-authoring-contract.ts
- 09d291ade004d54a7790b1cb96a413b2d64dd0c1249182774c2c0733a5a3541c  apps/admin-web/src/screens/authenticated/CommercialAuthoringDrawer.tsx
- 43dfe92419035994fade26117b38047711bd44c2c1c1554e43a74417973041cd  apps/admin-web/__tests__/m2-commercial-authoring-contract.test.ts
- 0ab3e46f98d474da0f13b546bec547077dbdc92738c7cd7ff225c1f6d35b2d92  apps/admin-web/__tests__/m2-commercial-authoring-surfaces.test.tsx
- f8f30ecb2a34d9fd7c5403389cc9c739579055e49b2ee512093aaee1e114c1ec  docs/integration/evidence/arena24-package-round2/tools/pricing-editor-capture.cjs

Diff stat across the 5 modified files: +639 / -5 lines.
R9 verification (git diff 621fcdacf51b6e9247d1c04f57faec35152c057b against src/product-catalog/, test/product-catalog-validation.integration.spec.ts, test/v1-commercial-02-product-catalogue.integration.spec.ts, and PRICING-R9-BACKEND-PRODUCT-VALIDATION-ARENA33-RECORD.md): ZERO DIFF.

## 3. Automated Checks (apps/admin-web)

- npx tsc --noEmit: PASS (exit 0)
- Aggregate Jest (6 suites, --maxWorkers=2 --no-coverage):
  - __tests__/m2-commercial-authoring-contract.test.ts: PASS
  - __tests__/m2-commercial-authoring-surfaces.test.tsx: PASS
  - __tests__/m2-commercial-catalogue.test.tsx: PASS
  - __tests__/arena24-p15-p21-composition.test.tsx: PASS
  - __tests__/arena24-p17-p19-editor-page.test.tsx: PASS (pre-existing React act() warnings on FeeCatalogueField/loadHistory only)
  - __tests__/fee-operator-helpers.test.ts: PASS
  - Total: 6/6 suites passed, 136/136 tests passed, 0 failures.
- npm run build (vite build): PASS (exit 0, 444 modules transformed, dist built in 5.95s; pre-existing >500 kB chunk warning).

New regression tests added:
- m2-commercial-authoring-contract.test.ts:
  - R8 Cases A/B/C blank/incomplete create without invented defaults
  - Invalid patterns, enums, channel length, decimal/negative values, inverted effective window, priority bounds, blank reason
  - Explicit zero values (limitValueCount: 0, priority: 0) with omitted optionals
  - Dual-error count-dimension with amount-only feedback
  - Valid partial modify omitting create-only required fields and stripping limitProfileCode
  - Invalid/cleared mutable fields on modify
  - Unlimited rule modify acceptance, MIN_AMOUNT_PER_TX rejection, and value rejection even with MIN_AMOUNT_PER_TX
- m2-commercial-authoring-surfaces.test.tsx:
  - Incoherent limit dimension inline + alert verification, aria-invalid checks, zero writes, and clearing coupled errors on dimension change
  - Full R8 Cases A/B/C interactive drawer flow with aria-invalid/aria-describedby assertions, window inversion refusal, coupled effectiveTo clearing on effectiveFrom edit, and zero ApiClient.post/patch calls
  - Unlimited rule modify submission preserving maker/checker PATCH payload with version and omitting limitProfileCode

## 4. Normal-Navigation Browser Verification (Playwright + Headless Chromium)

Environment:
- Disposable local PostgreSQL 18.4 (embedded-postgres, loopback 127.0.0.1:5432, migrations applied, stopped and data directory deleted after run)
- Local dev API server (127.0.0.1:3000, workers disabled, stopped after run)
- Admin Web Vite dev server (0.0.0.0:5173, proxying /api/v1, stopped after run)
- Disposable local fixture credentials used strictly via environment variables (no credentials stored in source, commits, or evidence)
- One synthetic limit_rules fixture row seeded strictly inside the disposable DB (CUSTOMER_SHARED_OUTBOUND / WALLET_TRANSFER / NGN / DAILY_AMOUNT / 500000 / v1) to exercise the modify drawer

Harness: docs/integration/evidence/arena24-package-round2/tools/pricing-editor-capture.cjs r10 --skip-walk --verify-limit-refusals
Navigation path: Authenticated as finance-preparer@monienaija.local, navigated to Products & pricing -> Limit catalogue -> New limit rule (and Limit rules -> View details -> Propose a governed change).

Results:
- caseA (all blank + reason only):
  - invalidFields: limitProfileCode, product, currency, dimension, effectiveFrom
  - receiptVisible: false, writes: []
- caseB (profile code + reason only):
  - invalidFields: product, currency, dimension, effectiveFrom
  - receiptVisible: false, writes: []
- caseC (profile + product + currency + dimension + amount + reason, blank effectiveFrom):
  - invalidFields: effectiveFrom
  - receiptVisible: false, writes: []
- mismatchAndWindow (DAILY_COUNT with amount 500000 and effectiveTo equal to effectiveFrom):
  - invalidFields: limitValueMinor, limitValueCount, effectiveTo
  - receiptVisible: false, writes: []
- modifyMissingReason (existing rule modify drawer with cleared reason):
  - profileDisabled: true, productValue: WALLET_TRANSFER, invalidFields: reason
  - writes: []
- consoleErrors: []
- Total writes across all scenarios: [] (0)
- Post-run disposable DB verification: limit_rules count = 1 (fixture only), customer_approval_decisions = 0, privileged_action_approvals = 0.
- Preserved unapplied proposals e41b9f74-4db1-43a6-a289-5eb3673499b4 and 5b57a3db-d87e-4dae-940e-06a2fc5adb44 untouched. No proposals approved or executed.

Visual inspection (1440x1000 screenshots, inspected directly):
- All 5 screenshots rendered cleanly with red invalid input borders, legible inline error messages, amber summary role="alert" banner, zero clipping, and zero overlap.

Captured screenshot SHA-256 manifest:
- 1d338bb4238e48c93cd6a99ecdf4799c3972b035e045da08fa509fba6f4a6e02  LIMIT-RULE-r10-caseA-blank-refusal-1440x1000.png
- 27626aacfe5efe8bf4d2db5ed070f139dfabf11f62a978d34ae9bfe1635ff4d6  LIMIT-RULE-r10-caseB-profile-only-refusal-1440x1000.png
- b51ce77c4bc5377321a9083d0908b1cebe76c9f3f90c6452cb25bc1c0851edc4  LIMIT-RULE-r10-caseC-missing-effectiveFrom-1440x1000.png
- 66116cd3f62a6ca9a18389543b7aee15e8db53e7a93672530d56715a576b5898  LIMIT-RULE-r10-mismatch-refusal-1440x1000.png
- fdec88e9c42f9b582baa0f4a94c731fc52af10bc3c8d826f2efa4269ebb2bd7d  LIMIT-RULE-r10-modify-missing-reason-1440x1000.png
- 929a038fbeab9c70384ac4f3c0f8e332475e8fb9ea977af7197b093d8050817e  manifest.json

## 5. Hygiene and Cleanup

- All background processes stopped (Admin Web dev server, API server, disposable PostgreSQL).
- Ports 5432, 3000, and 5173 verified closed.
- Deleted ./data/embedded-pg, empty ./data, temporary .env, and temporary browser toolchain under /tmp/pw-r10 and /tmp/sp-libs.
- Secret scan on diff: clean (0 hits).
- Note on persistence: Unpushed local Git commits in this sandbox environment may not survive sandbox restarts; exact source SHA-256 manifest and sanitized evidence are uploaded to Google Drive folder 1gaShA_QjceB1sIDuaFs587lr9ltPQ1Tj.
