# Arena33 Pricing R9 — Backend Product-Validation Closure (F1 API Half)

Lane: Arena33 — Admin Web Pricing & limits (P-series) plus explicitly assigned bounded backend follow-up
Date: 2026-12-15 (UTC)
Branch: arena/68f7b849-monienaija (local commit only; NO push, merge, grants, activation, or deployment)
Parent commit (published tip on origin/arena/68f7b849-monienaija): 1bc383580f8eaaafd31cf4bb03792ba1a0e1788f
Sanitization note: Zero secrets, credentials, tokens, `.env` values, raw PII, build artifacts, or scratch scripts are included. All integration tests ran against a freshly initialized disposable embedded PostgreSQL 18.4 cluster with `mission-25c-network-guard.cjs` blocking all non-loopback network egress.

## 1. F1 Status After R9

- Client validation (R8, `1bc38358`): FIXED and browser-verified.
- API request-time validation (R9, this commit): FIXED and verified with real HTTP + PostgreSQL (`ValidationPipe` with `transform: true, whitelist: true, forbidNonWhitelisted: true` and `GlobalExceptionFilter`).
- Execute-time / service validation (R9, this commit): FIXED and verified — silent policy defaults removed from `ProductCatalogService.createProduct` (`currency`, `productScope`, `status`, `configurationStatus`).

## 2. Changes (7 Files Total — Bounded to `src/product-catalog/` & Tests)

- `src/product-catalog/dto/create-product.dto.ts` (new):
  - Decorated `class-validator` / `class-transformer` DTO for `POST /api/v1/internal/products` and `POST /api/v1/internal/products/changes/:approvalId/execute-create`.
  - Required fields (no `@IsOptional`): `code` (trim+upper, `PRODUCT_CODE_PATTERN`), `name` (trim, 1–160), `domain` (`ProductDomain`), `currency` (trim+upper, `/^[A-Z]{3}$/`), `productScope` (`ProductScope`), `status` (`ProductStatus`), `configurationStatus` (`ProductConfigurationStatus`), `reason` (trim, 1–500).
  - Optional fields: `description` (`@IsOptional`, nullable, trim, string <= 500), `enabled` (`@ValidateIf(v !== undefined)` + `@IsBoolean()` — rejects `null` and non-booleans; omitted stays fail-closed `false`).
- `src/product-catalog/dto/update-product.dto.ts` (new):
  - Decorated DTO for `PATCH /api/v1/internal/products/:code` and `POST /api/v1/internal/products/changes/:approvalId/execute-modify`.
  - Immutable fields (`code`, `currency`, `productScope`) intentionally excluded so `forbidNonWhitelisted: true` rejects attempts to submit them.
  - Non-nullable mutable fields (`name`, `domain`, `status`, `enabled`, `configurationStatus`) use `@ValidateIf(v !== undefined)` so `null` and malformed values are rejected while omitted fields preserve valid partial updates.
  - Nullable `description` permits `null` to clear; `version` requires strict integer >= 1 (no implicit string coercion); `reason` requires trimmed 1–500 chars.
- `src/product-catalog/product-catalog.controller.ts` (edited):
  - Replaced plain TypeScript interfaces `ProductCreateBody` / `ProductUpdateBody` with `CreateProductDto` / `UpdateProductDto` on `create`, `executeCreate`, `update`, and `executeModify`.
  - Removed empty-string coercions (`?? ''`) from `buildCreateCommand`.
  - Enforced `PRODUCT_CODE_PATTERN` in `normalizeCode(code)` on `PATCH /internal/products/:code` before any approval insert.
  - Preserved `requireWorkforce`, `requireFunction(..., 'product.modify')`, `requireReason` defense-in-depth, and `CommercialRuleGovernanceService` maker/checker flow.
- `src/product-catalog/product-catalog.service.ts` (edited):
  - Made `currency`, `productScope`, `status`, and `configurationStatus` required on `ProductCreateInput`.
  - Removed silent defaults `?? 'NGN'`, `?? ProductScope.V1`, `?? ProductStatus.ACTIVE`, and `?? ProductConfigurationStatus.NOT_CONFIGURED` from `createProduct`.
  - Validated all required fields, `description` (`normalizeDescription`: string <= 500 or null/undefined), and `enabled` (boolean or undefined) before the duplicate-existence query.
  - Preserved fail-closed `enabled: input.enabled ?? false`, partial `updateProduct` semantics (with `normalizeDescription`), pessimistic-write version checks, and audit recording.
- `test/product-catalog-validation.integration.spec.ts` (new):
  - Real-HTTP + real-PostgreSQL suite with `ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })`, `GlobalExceptionFilter`, real `A2WorkforceSessionService`, real `A2FinanceRoleAssignment`, and zero mocked governance/auth/DB.
  - Covers: reason-only & incomplete creates (`400`, 0 approvals/products); invalid supplied modify fields, immutable fields, bad `:code`, and non-whitelisted fields (`400`, 0 approvals); complete synthetic maker create + lowercase normalization + fail-closed `enabled: false` + independent approval/execution; valid partial modify + stale-version `409` + permissions (`401`/`403`/self-approval `403`); malformed legacy `APPROVED` proposals (both reason-only blank and missing-defaults) rejected at HTTP DTO (`400`), rejected with caller-supplied defaults (`403 FINGERPRINT_MISMATCH`), and rejected directly via `governance.executeChange` + `service.createProduct` (`400`, transaction rolled back, approval stays `APPROVED`, 0 products written).
- `test/v1-commercial-02-product-catalogue.integration.spec.ts` (edited):
  - Caller audit found only this suite plus `ProductCatalogController` called `createProduct`. Updated tests 04, 05, 06, 10, and 14 to supply explicit required catalogue fields and assert omitting `currency`, `productScope`, `status`, or `configurationStatus` throws `400`.
- `docs/integration/evidence/arena24-package-round2/PRICING-R9-BACKEND-PRODUCT-VALIDATION-ARENA33-RECORD.md` (this file).

## 3. Existing Caller Audit

- `ProductCatalogService.createProduct`: called only by `src/product-catalog/product-catalog.controller.ts` (production) and `test/v1-commercial-02-product-catalogue.integration.spec.ts` (tests 04, 05, 06, 14). `ProductCatalogSeedService` writes directly from `PRODUCT_CATALOG_SEED`, where every entry already supplies all fields explicitly.
- `ProductCatalogService.updateProduct`: called only by `src/product-catalog/product-catalog.controller.ts` (production) and `test/v1-commercial-02-product-catalogue.integration.spec.ts` (tests 07, 08, 09, 14, 15).
- Admin Web `commercial-authoring-contract.ts` and `CommercialApprovalInbox.tsx` already supply all 7 required create fields + `reason`, omit `enabled` when unchecked, emit `description: null` when cleared, and strip `code`/`currency`/`productScope` on `modify`.

## 4. Verification Results (Network Egress Blocked via `mission-25c-network-guard.cjs`)

- `npm run build` (`nest build`): PASS (exit 0).
- `npx tsc --noEmit`: PASS (exit 0).
- `npx eslint` on all 6 touched/new TypeScript files: PASS (exit 0, 0 warnings).
- Unit tests (`commercial-rule-governance.service.spec.ts`, `governed-action.registry.spec.ts`, Jest 30 `--testPathPatterns`, `--maxWorkers=1`): PASS — 2/2 suites, 24/24 tests (11.465 s).
- Real-HTTP/PG `test/product-catalog-validation.integration.spec.ts` (`--runInBand`, disposable PG 18.4): PASS — 1/1 suite, 4/4 tests (16.956 s).
- Real-PG `test/v1-commercial-02-product-catalogue.integration.spec.ts` (`--runInBand`, disposable PG 18.4): PASS — 1/1 suite, 16/16 tests (38.668 s).
- Real-HTTP/PG `test/commercial-stored-request-details-execution.integration.spec.ts` (`--runInBand`, disposable PG 18.4): PASS — 1/1 suite, 5/5 tests (16.603 s).

## 5. Remaining Compatibility Concerns & Boundaries

- Pre-existing legacy API callers omitting `currency`, `productScope`, `status`, or `configurationStatus` on `POST /api/v1/internal/products` (or direct `createProduct` callers omitting them) now receive `400` instead of silent defaults (`NGN`, `V1`, `ACTIVE`, `NOT_CONFIGURED`).
- Pre-existing malformed `REQUESTED`/`APPROVED` proposals (including unapplied R8 test artifact `e41b9f74-4db1-43a6-a289-5eb3673499b4`) are permanently non-executable by design: direct replay returns `400 VALIDATION_ERROR`, supplying defaults returns `403 FINGERPRINT_MISMATCH`, and direct service execution throws `400`.
- Lowercase legacy `code` or `currency` values stored in an already-approved pre-R9 proposal will be uppercased by `@Transform` on replay, causing a fail-closed `403 FINGERPRINT_MISMATCH` rather than silently altering the approved value. New requests normalize once at request time before fingerprinting.
- `enabled` remains optional on create (fail-closed `false` when omitted) to stay compatible with the Admin Web unchecked checkbox and existing `pr27-commercial-browser-walkthrough` expectations.
- `ProductCatalogController` performs `requireWorkforce` / `requireFunction` inside handler methods rather than a method-level NestJS guard. Because NestJS runs global `ValidationPipe` before handler bodies, unauthenticated calls still return `401` (from the global auth guard), while authenticated-but-unauthorized principals sending invalid DTO bodies receive `400` before `403` (matching `LimitCatalogController`). Valid bodies from unauthorized principals still return `403`. Moving authorization to a decorator/guard is a separate cross-controller hardening topic, not changed here.
- `CommercialRuleGovernanceService.requestChange` itself remains unchanged (validation lives in per-controller DTOs per repo convention).
- `test/pr27-commercial-browser-walkthrough.integration.spec.ts` was not re-run in full in this backend-only task; its product authoring flow already fills all 7 required fields explicitly and omits `enabled`.
- No push, merge, grants, activation, provider dispatch, or deployment performed.
