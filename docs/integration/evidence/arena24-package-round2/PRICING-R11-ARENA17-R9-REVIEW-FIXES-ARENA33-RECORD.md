# Pricing R11 — Arena17 R9 Review Corrections and R10 Recovery Record (Arena33)

Date: 2026-12-16
Branch: `arena/68f7b849-monienaija` (local commits only; not pushed, not merged, not deployed)
Published R9 remote base: `621fcdacf51b6e9247d1c04f57faec35152c057b` (tree `d0e9b91cfe1b187a204676a941654bceb77cd6de`)
Arena17 review source: Drive file `1BJb17zHRJbCHYqnGgjEfzhALjkLCBhit`

## 1. Commit Lineage Disclosure (Sandbox Restart Recovery)

- Prior unpushed local R10 commit `db41bd5152293b8eea86656affaef7cdeaaaf1cc` was absent from `.git` after sandbox restart (`git cat-file -t` failed); `/tmp/r10-limit-captures/` was also cleared on restart.
- All 6 persisted R10 workspace files survived intact with unchanged SHA-256 hashes.
- After fetching `origin/arena/68f7b849-monienaija` at `621fcdacf51b6e9247d1c04f57faec35152c057b`, those 6 exact R10 files (zero unrelated diffs vs `621fcda`) were re-committed as tree-identical local replacement commit `d81df41c9135b594f71811788a06231667c57498` (parent `621fcdacf51b6e9247d1c04f57faec35152c057b`, tree `ead8556251fb6c84cbd0d9a88127212c2c01e055`, `+777/-5`, unpushed).
- All 6 R10 files remain completely untouched by the R9 review corrections commit stacked on top of `d81df41`.
- Existing R10 record Google Doc `1iRAbo0EuASXdx0cEiG6ha4p1eHsZw-qFOtu0R1j_zmc` was NOT duplicated.

## 2. Arena17 Findings Addressed

### Finding P2 — Authorization-before-validation ordering on product catalogue mutations

- Root cause: Global `ValidationPipe` executes before handler-level `requireFunction('product.modify')`, and `/api/v1/internal/products` in `src/authorization/route-policy-registry.ts` declared no `requiredFunctions`, allowing non-read-only workforce principals lacking `product.modify` (such as `ADMINISTRATOR`) to receive `400 VALIDATION_ERROR` details before `403`.
- Bounded fix (`src/authorization/route-policy-registry.ts`): For the 4 mutating routes only (`POST /api/v1/internal/products`, `PATCH /api/v1/internal/products/:code`, `POST /api/v1/internal/products/changes/:approvalId/execute-create`, `POST /api/v1/internal/products/changes/:approvalId/execute-modify`), normalized trailing slashes for policy matching and set `requiredFunctions: ['product.modify']` plus `auditDeniedWorkforceFunction: true`.
- Guard behavior: `RuntimeAccessGuard` now enforces authentication (`401`), read-only write refusal (`403`), and `product.modify` entitlement (`403 Authorization denied: FUNCTION_MISSING`, audited as `AUTHORIZATION_DECISION` / `DENIED`) before `ValidationPipe` runs. `GET` routes remain without `product.modify` so read-only roles holding `product.view` retain read access. Existing `product.modify` grants (`FINANCE_PREPARER` INITIATE, `FINANCE_CONTROLLER` APPROVE) were not modified.

### Finding P3 — Blank-description normalization consistency and legacy approval safety

- Root cause: `CreateProductDto` and `UpdateProductDto` trimmed whitespace-only strings to `""` before fingerprinting, whereas `ProductCatalogService.normalizeDescription()` persisted `""` as `null`.
- Bounded fix (`src/product-catalog/dto/create-product.dto.ts` and `src/product-catalog/dto/update-product.dto.ts`): Added `normalizeDescription()` helper returning `null` for empty or whitespace-only strings, trimmed text for non-empty strings, `undefined` unchanged (preserving omitted fields on `PATCH`), explicit `null` unchanged (clearing description on `PATCH`), and non-string values unchanged so `@IsString()` rejects them with `400`.
- Legacy safety: Already-approved payloads whose stored fingerprint used `description: ""` or `"   "` fail closed at execution with `403 FINGERPRINT_MISMATCH` and remain `APPROVED` and unconsumed; approved payloads are never silently altered.

## 3. Regressions Added (`test/product-catalog-validation.integration.spec.ts`)

1. Real-HTTP/PG P2 regression: Sends malformed bodies on all 4 mutating routes as unauthenticated (`401`), `FINANCE_AUDITOR` read-only (`403`, non-`VALIDATION_ERROR`), and `ADMINISTRATOR` non-read-only lacking `product.modify` (`403 FUNCTION_MISSING`, non-`VALIDATION_ERROR`, audited in `audit_events` as `AUTHORIZATION_DECISION`/`DENIED`). Confirms `GET /api/v1/internal/products` still returns `200` for `FINANCE_AUDITOR`, authorized maker `FINANCE_PREPARER` still gets `400 VALIDATION_ERROR` with zero approvals persisted, and total table counts stay unchanged.
2. Real-HTTP/PG P3 regression:
   - Create with `description: "   "` stores `requestDetails.description === null`, matches fingerprint computed with `description: null` (`48c4381d4a3ed8a284bd44cf4d7f5dac5dda4a704fe728a0edd576b8004d69a3`), executes cleanly when replayed with `description: "   "`, and persists `null`.
   - Non-string `description: 123` on `PATCH` is rejected with `400` and persists zero approvals.
   - `PATCH` with `"  Initial description  "` persists `"Initial description"`.
   - Partial `PATCH` omitting `description` has `'description' in stored.policy.requestDetails === false` and preserves `"Initial description"`.
   - `PATCH` with `description: "   "` stores `null` and executes cleanly when replayed with `description: ""`, clearing DB value to `null`.
   - Legacy `APPROVED` proposal fingerprinted with `description: ""` (and matching `enabled: undefined`) fails closed with `403 FINGERPRINT_MISMATCH` on both `""` and `null` replays, stays `APPROVED`, and creates zero products.

## 4. Verification Results (All Executed on Disposable Local PostgreSQL 18.4)

- Root `npx tsc --noEmit`: PASS
- Root `npm run build` (`nest build`): PASS
- Root `npx eslint` on all 4 modified files: PASS (0 errors/warnings)
- Unit suites (`product-governance|route-policy`): 9/9 suites, 98/98 tests PASS
- `test/product-catalog-validation.integration.spec.ts` (real HTTP + PG 18.4): 6/6 tests PASS (`18.414s`)
- `test/v1-commercial-02-product-catalogue.integration.spec.ts` (real PG 18.4): PASS
- `test/commercial-stored-request-details-execution.integration.spec.ts` (real HTTP + PG 18.4): PASS
- `apps/admin-web` `npx tsc --noEmit`, `npx jest --testPathPattern='m2-commercial|pricing'` (3/3 suites, 89/89 tests), `npm run build`: PASS
- Note on unrequested full Admin Web run: An initial run using Jest 29 with the wrong plural flag (`--testPathPatterns`) executed all 171 suites (`163 passed, 7 failed, 1 skipped`; `1723 passed, 23 failed, 7 skipped` tests). Those 7 failing suites are **unclassified**: baseline reproduction on `621fcdacf51b6e9247d1c04f57faec35152c057b` was not performed, so they are not attributed as pre-existing. Zero R9/R10 files were changed in `apps/admin-web` by this R11 fix.

## 5. Changed Files (R9 Review Fix Commit, Stacked on `d81df41`)

- `src/authorization/route-policy-registry.ts` (`+15`)
- `src/product-catalog/dto/create-product.dto.ts` (`+14/-2`)
- `src/product-catalog/dto/update-product.dto.ts` (`+18/-2`)
- `test/product-catalog-validation.integration.spec.ts` (`+233`)
- `docs/integration/evidence/arena24-package-round2/PRICING-R11-ARENA17-R9-REVIEW-FIXES-ARENA33-RECORD.md` (this file)

R10 files untouched (SHA-256 verified against `d81df41`).

## 6. Regenerated R10 Limit-Rule Capture Set (Pending One-Per-Reply Drive Uploads)

Because `/tmp/r10-limit-captures/` was cleared on sandbox restart, all 5 screenshots and `manifest.json` were freshly regenerated against the exact tree-identical R10 files via `pricing-editor-capture.cjs r10 --skip-walk --verify-limit-refusals` against disposable PG 18.4 (`limit_rules=1`, `approvals=0`, `consoleErrors: []`, `writes: []`) and visually inspected. They are staged outside Git in `.tmp-r10-upload/` for one-per-reply upload to Drive folder `1gaShA_QjceB1sIDuaFs587lr9ltPQ1Tj`.

- `LIMIT-RULE-r10-manifest.json` (2869 B, SHA-256 `929a038fbeab9c70384ac4f3c0f8e332475e8fb9ea977af7197b093d8050817e` — identical to original manifest hash)
- `LIMIT-RULE-r10-caseA-blank-refusal-1440x1000.png` (230031 B, SHA-256 `4f904c7024ee7ecfd4d3884044caa86fb7e5fed20fe6ea9a20de2920aca9b208`)
- `LIMIT-RULE-r10-caseB-profile-only-refusal-1440x1000.png` (218248 B, SHA-256 `d245731e4373c7a31c601cc589b4409de0ef35d9ca9c2da0398982b160b4c869`)
- `LIMIT-RULE-r10-caseC-missing-effectiveFrom-1440x1000.png` (209974 B, SHA-256 `1b5b381233622d7fa458b1039b9abee2b3e7f69bfff57492b0c266de16c68cca`)
- `LIMIT-RULE-r10-mismatch-refusal-1440x1000.png` (218435 B, SHA-256 `1cac259bbc918046a62caef3e7e3f70cfd3cd4ed8ac5622db512bfe749294787`)
- `LIMIT-RULE-r10-modify-missing-reason-1440x1000.png` (214688 B, SHA-256 `614528ba4572c7f6ab471d756de8d181e185c6f41b1dd5a56f68a9ca7cc35f5f`)

Note: PNG byte hashes differ slightly from the wiped pre-restart `/tmp` PNGs due to browser runtime re-rendering; all 5 refusal states and visual layouts were freshly inspected and verified.

## 7. Operational Boundary

- No push, no merge, no deployment, no grant changes, no provider activation, no unrelated controller refactors.
- Preserved unapplied proposals untouched (`e41b9f74-4db1-43a6-a289-5eb3673499b4`, `5b57a3db-d87e-4dae-940e-06a2fc5adb44`).
- Temporary `.env`, `data/embedded-pg`, `/tmp/pw-r10`, `/tmp/sp-libs`, and running processes were cleaned up after verification.
