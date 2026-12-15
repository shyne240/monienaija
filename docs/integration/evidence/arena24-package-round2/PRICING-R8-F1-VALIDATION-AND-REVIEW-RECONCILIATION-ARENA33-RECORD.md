# Arena33 Pricing R8 — F1 Product Create Validation, Limit-Rule Inspection & Arena21 Review Reconciliation

**Lane:** Arena33 — Admin Web Pricing & limits (P-series)
**Date:** 2026-12-15
**Branch:** `arena/68f7b849-monienaija` (**local commit only; NO push authorized for this correction**)
**Base commit (`HEAD^`):** `fecdab826b2c185d60cffa57004174330c2c71e6` (published tip on `origin/arena/68f7b849-monienaija`, continuing `d46d9eeb` and `c06fd446`)
**Review register reconciled:** Arena21 Independent Review Register (`Pricing R6`, `c06fd446`) — `1BmSX-MffHlRhLOWyD9Ao4BDLfpb2N2YoyxFMmSuPf4o`
**Master records untouched:** `CURRENT-INDEX.md`, `docs/integration/arena24/FRAME-CONFORMANCE.csv`, `docs/integration/arena24/frame-conformance-overlay.json`, shared shell files, and all backend files under `src/`.
**Sanitization note:** Zero passwords, tokens, session IDs, `.env` values, raw PII, build artifacts, or scratch scripts are included. All browser runs used disposable local PostgreSQL 18.4 (`data/pgdata`, gitignored) with synthetic data only. Zero proposals were approved, rejected, or executed.

---

## 1. F1 Defect Reproduction on `fecdab82` (Before Fix)

Against unmodified `fecdab826b2c185d60cffa57004174330c2c71e6` (`FINANCE_PREPARER`, real local API + PostgreSQL 18.4, `1440×1000`):
- Opened **Products → New product** (P19 create mode), left all seven required fields blank (`code`, `name`, `domain`, `currency`, `productScope`, `status`, `configurationStatus`), entered only `Reason`, and clicked `Submit for approval`.
- Because `CommercialAuthoringDrawer.tsx` put `noValidate` on `<form>` and `buildAuthoringPayload('products', ...)` emitted only present fields without checking requiredness, the UI sent a reason-only `POST /api/v1/internal/products` request.
- Because `ProductCreateBody` in `src/product-catalog/product-catalog.controller.ts` is a plain TypeScript interface (not a `class-validator` DTO), global `ValidationPipe` did not reject it. The backend returned `201` and persisted a junk `REQUESTED` proposal:
  - **Approval ID:** `e41b9f74-4db1-43a6-a289-5eb3673499b4`
  - **Action / Resource:** `PRODUCT_MODIFY` · `PRODUCT` · `resource_id: null`
  - **Persisted status:** `REQUESTED` (`approved_at: null`, `consumed_at: null`, `requested_at: 2026-12-15T20:15:47.726Z`)
  - **Persisted `policy.requestDetails`:** `{"code":"","name":"","domain":"","reason":"SYN F1 REPRO baseline reason-only product proposal (do not approve)","description":null}` (`currency`, `productScope`, `status`, and `configurationStatus` omitted; execute-time `ProductCatalogService.createProduct` would silently default them to `NGN`, `V1`, `ACTIVE`, `NOT_CONFIGURED`)
  - **Capture:** `assets/r8/P19-f1-repro-baseline-1440x1000.png` (kept strictly as before-fix defect evidence; never approved or executed).

## 2. Minimal Client-Side Fix (Delegated Pricing Files Only)

1. **`apps/admin-web/src/screens/authenticated/commercial-authoring-contract.ts`**
   - Added exported `validateProductAuthoringValues(values, mode)` mirroring `AUTHORING_FIELDS.products`, `src/product-catalog/product-catalog.enums.ts`, and `src/product-catalog/product-catalog.service.ts` without inventing defaults or policy values:
     - `create` requires all 7 catalogue fields plus `reason`:
       - `code`: required, trimmed uppercased, `/^[A-Z0-9_]{3,80}$/` (`PRODUCT_CODE_PATTERN`)
       - `name`: required, trimmed non-empty, `≤ 160` characters
       - `domain`: required, one of `CUSTOMER`, `AGENT`, `AGGREGATOR`, `FINANCE`, `SUPPORT`, `PLATFORM`
       - `currency`: required, trimmed uppercased, `/^[A-Z]{3}$/`
       - `productScope`: required, one of `V1`, `V2`
       - `status`: required, one of `ACTIVE`, `DISABLED`, `DEPRECATED`
       - `configurationStatus`: required, one of `CONFIGURED`, `NOT_CONFIGURED`, `DISABLED`
       - `reason`: required, `1–500` characters
     - `modify` preserves partial updates of mutable fields while rejecting blank/oversized `name` or invalid enum values when supplied (`code`, `currency`, `productScope` remain `IMMUTABLE_ON_MODIFY`).
     - Optional `description` and `enabled` are untouched (zero fabricated defaults).
   - Validated in form display order (`code`, `name`, `domain`, `currency`, `productScope`, `status`, `configurationStatus`, `reason`) via internal `buildAuthoringPayloadForMode(domain, values, mode)` called by both `buildAuthoringPayload` (`create`) and `buildModifyPayload` (`modify`).
2. **`apps/admin-web/src/screens/authenticated/CommercialAuthoringDrawer.tsx`** & **`commercial-authoring.css`**
   - Runs `validateProductAuthoringValues(values, mode)` before any request on `domain === 'products'`; blocks submission with zero network calls when any error exists.
   - Displays **both** per-field inline errors (`aria-invalid="true"`, `aria-describedby`, `#8f261e` error text under each field) **and** the summary `role="alert"` banner; clears a field's error as the operator edits it.
   - Widened error-bucket classifier (F5) to include `must match`, `should not be empty`, and `choose a customer class` so client validation and class-validator refusals consistently land in `.commercial-authoring__validation`.
   - Kept `noValidate` so custom inline feedback behaves identically in Chrome and jsdom without browser-specific bubbles hiding missing fields.

## 3. Related Limit-Rule Path Inspection (Empirical Behavior, Not Assumed Identical)

Live check on `fecdab82` via `Limit catalogue → New limit rule` (`CommercialAuthoringDrawer`, `domain="limits"`, `presentation="drawer"`, `noValidate` present):

| Case | Client Action | Request Sent | Server Response | Proposal Persisted? | UI Message Bucket |
|---|---|---|---|---|---|
| A: All fields blank + `Reason` | Blocked by `authoringPath('limits', 'create')` | None (`0` writes) | — | No | `.commercial-authoring__validation`: `"A limit profile code is required to create a limit rule."` |
| B: `Limit profile code` + `Reason` only (`product`, `currency`, `dimension`, `effectiveFrom` blank) | Passed client builder (`put()` omitted blanks; `validateLimitDimensionBalance` exited early because `!dimension`) | `POST /api/v1/internal/limit-profiles/SYN_NONEXISTENT_PROFILE/rules` (`{"reason":"...","isActive":true}`) | **`400 VALIDATION_ERROR`** (`CreateLimitRuleDto` enforced by NestJS `ValidationPipe`) | **No** | `.commercial-authoring__validation` (matched `must be`) |
| C: Profile + `product` + `currency` + `dimension` + amount + `Reason`, blank `effectiveFrom` | Passed client builder | `POST /api/v1/internal/limit-profiles/SYN_NONEXISTENT_PROFILE/rules` | **`400 BAD_REQUEST`** (`LimitRuleGovernanceService.createPayload`: `"effectiveFrom is required for a governed limit-rule creation"`) | **No** | `.commercial-authoring__validation` (matched `is required`) |

Direct PostgreSQL query confirmed `0` rows created in `privileged_action_approvals` matching `SYN F1 LIMIT INSPECT%`. **Conclusion:** Unlike `products`, the `limits` create path **cannot** create junk `REQUESTED` proposals because `CreateLimitRuleDto` + `ValidationPipe` + `LimitRuleGovernanceService.createPayload` reject incomplete requests at request time. Residual client-side gap (outside F1's product fix): `limits` still fires avoidable HTTP `400` calls when `product`, `currency`, `dimension`, or `effectiveFrom` are blank, and a lone `should not be empty` message previously risked mis-bucketing (addressed by the F5 regex update).

## 4. Post-Fix Verification & Single Aggregate Checks

### Affected Type-Check, Jest & Build (`apps/admin-web`)
- `npx tsc --noEmit` → exit `0`.
- Single aggregate Jest run (plain `|` alternation, Jest 30):
  `npx jest --testPathPattern='arena24-p15-p21-composition|arena24-p17-p19-editor-page|commercial-authoring|commercial-rules|fee-operator-helpers' --maxWorkers=2 --no-coverage`
  → **`5 passed, 5 total` suites; `111 passed, 111 total` tests** (`15.646 s`).
  - `PASS __tests__/m2-commercial-authoring-contract.test.ts` (includes new F1 blank/incomplete/valid product create & partial/invalid product modify tests)
  - `PASS __tests__/m2-commercial-authoring-surfaces.test.tsx`
  - `PASS __tests__/arena24-p17-p19-editor-page.test.tsx` (pre-existing non-failing React `act(...)` warnings remain)
  - `PASS __tests__/arena24-p15-p21-composition.test.tsx` (includes new F1 blank/incomplete P19 create refusal test, fixed complete P19 create test asserting exact payload, and F3 zero-reload-before-Back assertions + P17 returns to registry list)
  - `PASS __tests__/fee-operator-helpers.test.ts`
- `npm run build` (`vite build`) → PASS (`546` modules, `5.80s`).

### Live Verification via Upgraded Committed Harness (`tools/pricing-editor-capture.cjs`)
Executed directly against disposable local PostgreSQL 18.4, `scripts/local-dev-api-server.js`, and Vite (`1440×1000`, `consoleErrors: []`, credentials via env vars only):
- **`--verify-refusals` (`FINANCE_PREPARER`, `0` unintended writes):**
  - `p18Blank`: `role="alert"` `"Choose a product, currency and effective start."`, `writes: []` (`assets/r8/P18-r8-refusal-1440x1000.png`).
  - `p19ReasonOnly`: `role="alert"` listing all 7 required product fields, `invalidFields: ["code","name","domain","currency","productScope","status","configurationStatus"]`, `receiptVisible: false`, `writes: []` (`assets/r8/P19-r8-blank-refusal-1440x1000.png`).
  - `p19Incomplete` (`ab-1`, `NG`, unset selects): `role="alert"` listing all 6 remaining invalid/missing fields, `writes: []`.
- **`--verify-product-create --confirm-synthetic-proposal=yes` (`SYN_F1_COMPLETE_CHECK`, `status: DISABLED`, `configurationStatus: NOT_CONFIGURED`, `enabled` unchecked):**
  - `POST /api/v1/internal/products` → **`201`**, `approvalId: 5b57a3db-d87e-4dae-940e-06a2fc5adb44`, `status: REQUESTED`, `actionType: PRODUCT_MODIFY`, `resourceType: PRODUCT`, `resourceId: null`.
  - Exact request body carried every chosen field (`code`, `name`, `description`, `domain`, `currency`, `productScope`, `status`, `configurationStatus`, `reason`) and omitted unchecked `enabled`.
  - Maker receipt stayed open (`assets/r8/P19-r8-complete-create-receipt-1440x1000.png`).
  - On `Back to products` (`assets/r8/P19-r8-complete-create-after-back-1440x1000.png`): `New product proposal · REQUESTED`, `"Registry confirmation is unavailable because this proposal has no resource ID yet. Next: an independent Finance Controller reviews and decides this proposal. Live configuration has not changed."`, `containsConfirmedInHistory: false`, collapsed `Diagnostics`, `Copy reference`, `Dismiss`.
  - Direct PostgreSQL query confirmed `SYN_F1_COMPLETE_CHECK` is **absent** from `products`, all 10 existing products are unchanged (`BILL_PAYMENT` v2), and both `e41b9f74-...` (baseline repro) and `5b57a3db-...` (complete synthetic check) sit at `REQUESTED` (`approved_at: null`, `consumed_at: null`).
- **`--verify-auditor` (`FINANCE_AUDITOR`, `0` writes, `consoleErrors: []`):**
  - `P15` (`Fee rules`): `createDisabled: true`, `proposeDisabled: true`
  - `P20` (`Commission rules`): `createDisabled: true`, `proposeDisabled: true`
  - `P21` (`Reward rules`): `createDisabled: true`, `proposeDisabled: true`
  - `P19` (`Products`): `createDisabled: true`, `proposeDisabled: true`
  - `P16` (`Limit catalogue`): `createProfileCount: 0`

## 5. Required Backend Follow-Up (Separate Defense Gap — NOT Edited Here)

Unowned backend files were intentionally left untouched. The owning backend lane should close request-time validation as defense-in-depth:
1. **`src/product-catalog/product-catalog.controller.ts`:**
   - Replace plain interfaces `ProductCreateBody` and `ProductUpdateBody` with decorated `class-validator` DTO classes (`CreateProductDto` / `UpdateProductDto`, mirroring `src/limit-catalog/dto/create-limit-rule.dto.ts` and `update-limit-rule.dto.ts`) so NestJS's global `ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })` (`src/main.ts`) enforces `@Matches(/^[A-Z0-9_]{3,80}$/)` on `code`, non-empty `≤160` char `name`, `@IsEnum(ProductDomain)` on `domain`, `@Matches(/^[A-Z]{3}$/)` on `currency`, `@IsEnum(ProductScope)` on `productScope`, `@IsEnum(ProductStatus)` on `status`, `@IsEnum(ProductConfigurationStatus)` on `configurationStatus`, optional `@IsBoolean()` on `enabled`, optional `description`, and `@IsNotEmpty()` / `@MaxLength(500)` on `reason` **before** `governance.requestChange(...)` persists any `REQUESTED` proposal.
   - Mirror `executeCreate` / `executeModify` with the same DTOs (plus `@IsInt() @Min(1)` `version` on update).
2. **`src/product-catalog/product-catalog.service.ts`:**
   - Review silent execute-time defaults in `createProduct` (`currency ?? 'NGN'`, `productScope ?? ProductScope.V1`, `status ?? ProductStatus.ACTIVE`, `configurationStatus ?? ProductConfigurationStatus.NOT_CONFIGURED`) so omitted required fields are rejected rather than executing with values the maker never selected.
3. **`src/authorization/commercial-rule-governance.service.ts`:**
   - Optional broader defense: document whether `requestChange` relies purely on per-controller DTO validation (current convention) or should also accept a caller-supplied payload validator callback so future interfaces cannot bypass `ValidationPipe`.

## 6. Arena21 Review Register Reconciliation (F1–F7)

| ID | Severity | Summary | Status at R8 | Exact Evidence |
|---|---|---|---|---|
| **F1** | P1 | `noValidate` allowed blank/incomplete P19 product create to submit reason-only `REQUESTED` proposal; `limits` inspected separately | **Client fixed & verified; backend defense documented** | Reproduced live (`e41b9f74-...`, `assets/r8/P19-f1-repro-baseline-1440x1000.png`); fixed in `commercial-authoring-contract.ts` + `CommercialAuthoringDrawer.tsx`; live zero-write refusal (`assets/r8/P19-r8-blank-refusal-1440x1000.png`); complete synthetic create (`5b57a3db-...`, `assets/r8/P19-r8-complete-create-after-back-1440x1000.png`); `limits` verified blocked at request time (`400`, `0` proposals persisted); backend follow-up in §5. |
| **F2** | P2 | R6 browser auditor/refusal/console claims not reproducible from committed `tools/pricing-editor-capture.cjs` | **Addressed** | `tools/pricing-editor-capture.cjs` rewritten standalone (no `/tmp/ui/lib.cjs`, env-only credentials) with `consoleErrors`, `--verify-refusals` (P18 + P19 F1), `--verify-auditor` (P15/P16/P19/P20/P21), and opt-in `--verify-product-create`. Executed live in R8 with output above. Provenance note added to `PRICING-R6-P15-P21-ARENA33-RECORD.md`. |
| **F3** | P2 | P19 receipt mocked-only, no zero-reload-before-Back check, P17 untested, commissions close path untested | **Addressed (R7 + R7b + R8)** | R7 (`d46d9eeb`) & R7b (`fecdab82`) verified real-browser P19/P17 submit → receipt → `Back` reload (`1e719865-...`, `94dcf976-...`, `d80c6084-...`, `40e4b585-...`). R8 adds Jest assertions confirming **0** registry GETs between submit and `Back` on both P19 and P17, and confirms P17 `Back to rules` lands on the registry list (not the detail page). |
| **F4** | P2 | `noValidate` regression invisible to jsdom & browser evidence | **Addressed** | Validation is now explicit contract/JS logic (`validateProductAuthoringValues`), so both Jest (`arena24-p15-p21-composition.test.tsx`, `m2-commercial-authoring-contract.test.ts`) and live Chromium (`tools/pricing-editor-capture.cjs --verify-refusals`) detect F1 identically. |
| **F5** | P3 | Error-bucket regex missed `choose a customer class` / `should not be empty` | **Addressed** | Widened regex in `CommercialAuthoringDrawer.tsx` to include `must match`, `should not be empty`, and `choose a customer class`. *(Note: R8 live limit Case B also confirmed multi-message `CreateLimitRuleDto` errors already matched `must be`.)* |
| **F6** | P3 | R6 RECORD printed backslash-escaped Jest alternation (`\|`) matching 0 files under Jest 30 | **Addressed** | Corrected `PRICING-R6-P15-P21-ARENA33-RECORD.md` to plain `|`. Also updated `PRICING-R7-RECEIPT-RETURN-ARENA33-RECORD.md` line 5 to reflect that `d46d9eeb`/`fecdab82` are published on `origin/arena/68f7b849-monienaija`. |
| **F7** | Info | `onEditorPageChange` has no in-repo consumer in `Layout.tsx` | **Acknowledged (no change)** | Consistent with shared-shell boundary; `Layout.tsx` is owned by Arena24 and untouched here. |

## 7. Boundaries (Do Not Overclaim)

- **Local commit only:** No push is authorized for this correction.
- **No backend changes:** Request-time DTO validation for `ProductCreateBody` / `ProductUpdateBody` remains open for the owning backend lane (§5).
- **Hard reload:** In-memory banner/receipt still resets on hard reload (`bannerSurvivesHardReload: false`, verified in R7); persisted proposals remain accessible via `Change history`.
- **Conformance unchanged:** No frame is promoted to `conform`; Arena24 owns master crosswalk/UAT/index records.
