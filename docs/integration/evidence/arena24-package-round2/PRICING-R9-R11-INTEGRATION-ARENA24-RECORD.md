# Arena 24 integration of Arena 33 R9–R11 (Pricing continuation)

Date: 2026-12-16 (UTC). Branch: `arena/2e7ff539-monienaija`. Local commits only. No push, no remote merge, no grant, no provider activation, no deployment. No proposal was approved or executed. No real messages were sent.

## 1. Revisions

| Item | Revision |
|---|---|
| Starting Arena 24 HEAD | `95e95abcf5f652f1ae95c3392fe1e534f1fd61a6` |
| Arena 33 published head fetched (`origin/arena/68f7b849-monienaija`) | `c80d0c53e10863dd753f170ef18558954c155aa9` |
| Integration merge (`--no-ff`) | `6b12b43` |
| Records commit (this record and stale-wording corrections) | see `git log`; recorded in the Drive handoff |
| Remote tip (unchanged; not pushed) | `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` |

Arena 33 R9–R11 commits merged, in order: `621fcda` (R9 backend product validation), `dbee772` (R10 limit-rule client validation), `c90eed7` (product-catalogue guard order and description normalisation), `c80d0c5` (R11 Arena 17 review fixes and unclassified-suite record). The earlier tip `621fcda` is superseded by `c80d0c5`.

## 2. Source overlap review

- R8 (`1bc3835`) was already merged here (`5f02cd4`). R9–R11 are based on `1bc3835`.
- Files changed by R9–R11 relative to `1bc3835`: 15 files (`src/authorization/route-policy-registry.ts`, `src/product-catalog/*`, `test/product-catalog-validation.integration.spec.ts`, `test/v1-commercial-02-product-catalogue.integration.spec.ts`, `apps/admin-web/src/screens/authenticated/commercial-authoring-contract.ts`, `CommercialAuthoringDrawer.tsx`, `apps/admin-web/__tests__/m2-commercial-authoring-*`, `apps/admin-web/tools/pricing-editor-capture.cjs`, three Arena 33 records).
- None of those files had changed on this branch since `1bc3835`. The intersection is empty. `git merge-tree` reported 0 conflicts.
- After the merge, `git diff c80d0c5 HEAD` is empty for all of those paths: the R9–R11 content is byte-identical to the Arena 33 head.
- R8 was not duplicated: the merge adds only the commits after `1bc3835`.

## 3. Independent review (Arena 21)

Arena 21 completed an independent review of `c80d0c5` with no blocking findings:

- Limit-rule client validation verified.
- Product authorization before DTO validation verified.
- Description/fingerprint consistency and legacy refusal verified.
- All 23 failing Admin Web tests reproduce identically at baseline and head (re-verified in section 4).

This record cites the review as Arena 21's. Arena 24 has verified the same points by its own checks in section 4 and 5. Arena 24 has not accepted the review on Arena 21's behalf.

## 4. Automated checks at the integrated head

Backend (repo root, `6b12b43`, disposable PostgreSQL 18.4 embedded on `127.0.0.1:5440`, fresh data directory outside the repository):

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx nest build` | exit 0 |
| `npx eslint` on `src/product-catalog`, route-policy registry, and the two catalogue integration specs | exit 0 |
| Integration (real HTTP/PG): `product-catalog-validation`, `v1-commercial-02-product-catalogue`, `commercial-stored-request-details-execution` | 3/3 suites, 27/27 tests |
| Unit: `product-governance`, `route-policy` (multiple), `commercial-rule-governance`, `governed-action`, `product-catalog` | 11/11 suites, 122/122 tests |

Admin Web (`apps/admin-web`, `6b12b43`):

| Check | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vite build` (output outside the repository) | exit 0 |
| Full Jest, head | 7 failed suites, 1 skipped, 164 passed (171 of 172); 23 failed tests, 7 skipped, 1,745 passed, 1,775 total |
| Full Jest, baseline `95e95ab` (same `node_modules`, `src/` and `apps/admin-web` extracted with `git archive`) | 7 failed suites, 1 skipped, 164 passed (171 of 172); 23 failed tests, 7 skipped, 1,741 passed, 1,771 total |
| Failing suite names, head vs baseline | identical (7 suites; `diff` empty) |
| Failing test names, head vs baseline | identical (7 names in common; `diff` empty) |

The 23 failures are pre-existing and are the same tests at baseline and head. The R11 record's "UNCLASSIFIED" label for these seven suites is superseded by this section (the label came from an unscoped run with a wrong Jest flag, not from a baseline). They are not caused by R9–R11. The total-test difference (1,775 against 1,771) is the four tests added by R9–R11.

## 5. Browser verification through normal navigation

Stack: disposable PostgreSQL 18.4 on `127.0.0.1:5440`, freshly migrated (186 migrations applied) and seeded with the eleven fixture accounts from `scripts/local-dev-seed-11-roles.js`. Local dev API launcher on `127.0.0.1:3150` with the template's workforce role configuration. Admin Web Vite dev server on `127.0.0.1:5173` with dev auth mock off. Sign-in as `FINANCE_PREPARER`, using the fixture password read at runtime from the seed script. Harness: `tools/pricing-editor-capture.cjs r9int --verify-refusals --verify-limit-refusals` (exit 0). No product-create proposal was created (`--verify-product-create` not used). No proposal was approved or executed.

| Surface (navigation) | Result | Writes |
|---|---|---|
| Limit catalogue > New limit rule, case A (all blank) | Field errors on limit profile code, product, currency, dimension, effective from; summary alert. Receipt not shown. | 0 |
| Limit catalogue > New limit rule, case B (profile only) | Field errors on product, currency, dimension, effective from. | 0 |
| Limit catalogue > New limit rule, case C (missing effective from) | Field error on effective from. | 0 |
| Limit catalogue > New limit rule, mismatch and window (DAILY_COUNT with amount; effective until before from) | Field errors on limit value minor, count limit, effective until. | 0 |
| Products > New product, reason-only and incomplete (product-create refusal, client side) | Field errors on code, name, domain, currency, product scope, status, configuration status; summary alert. | 0 |
| Reward rules > new rule, blank (P18) | Summary alert; field refusal. | 0 |
| Console errors | none | — |

Captures (1440×1000) were inspected individually. None shows a UUID or other identifier. They are published in `pricing-r9-r11/` with `SHA256SUMS.txt`.

Server-side product-create refusal (400 on missing required fields, and authorization before validation) is evidenced by the integration suite in section 4, not by the browser. The browser run shows UI-side refusal only.

Walk result: P16, P17, P18 and P19 editors captured with no missing labels. The P15, P20 and P21 walk steps did not capture: each timed out waiting for the "View details" button (30 s, same selector) in the harness run. P15 is fixture-blocked: the disposable database has `fee_rules` = 0 (fresh seed), and this was not repaired by creating a governed rule. P20 and P21 were not diagnosed; the same selector failure is recorded and their cause is not verified. This is neither a verified regression nor a verified absence of regression.

## 6. Remaining acceptance gaps

- Governed P19 acceptance (checker approval, executor apply, 409 stale-version refusal, malformed-response path) is still not verified in Arena 24's integrated shell.
- Server-side product-create refusal has no browser evidence (integration evidence only).
- P15, P20 and P21 browser walk steps not captured ("View details" timeout; P15 fixture-blocked by missing fee rules; P20/P21 not diagnosed).
- Admin Web: 23 pre-existing failing tests remain, identical at baseline. They are not classified by this integration and should be triaged separately.
- Arena 21 review is the reviewer's record; Arena 24 has not accepted it as its own acceptance.
- Arena 34 and Arena 35 are not integrated and their pending status is preserved.
- Shared-shell focus-scroll finding (sticky command bar overlap at 1024px and 1440px) and `admin-shell.css` review remain open.
- Layout and visual conformance for the affected pricing frames is not claimed by this record. CSV rows are unchanged.

## 7. Checks not run

- Full `npm test` (backend, default suite) and the full backend integration batch were not run in this round; only the affected backend suites listed above were run.
- Customer, agent and staff capability boundaries and Notifications suites were not re-run here. They are unaffected by R9–R11 files.
