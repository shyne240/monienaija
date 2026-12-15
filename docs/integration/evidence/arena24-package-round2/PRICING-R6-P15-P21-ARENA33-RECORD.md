# Arena33 Pricing & Limits — R6 P15–P21 Reconciliation & Handoff Record

**Lane:** Arena33 (Admin Web Pricing and limits, P-series)
**Baseline commit:** `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` (source branch `arena/2e7ff539-monienaija`)
**Working branch:** `arena/68f7b849-monienaija`
**Date:** 2026-12-15
**Master files untouched:** `CURRENT-INDEX.md`, `docs/integration/arena24/FRAME-CONFORMANCE.csv`, `docs/integration/arena24/frame-conformance-overlay.json`

## Summary of Scoped Arena33 Changes

All edits are strictly inside delegated Pricing files and tests. Zero edits were made to Arena24-owned shared shell/navigation/design-system files (`one-shell.css`, `Layout.tsx`, `WorkspaceDrawer.tsx`, `primitives.tsx`, `workflow-states.tsx`, `navigation-access.ts`).

1. **`apps/admin-web/src/screens/authenticated/CommercialRulesScreen.tsx`**
   - Added `editorPageOpen` alongside `ruleDetailOpen` (`subpageOpen = ruleDetailOpen || editorPageOpen`).
   - Omitted parent `.mn-cfg` header, `CommercialApplyPanel`, and `.mn-cfg__aside` (`Configuration workflow`) when any P15–P21 detail or editor page is open, restoring them on Back/Close.
   - Omitted `.commercial-tabs` when any P16–P19 editor page is open (tabs remain visible on P15/P20/P21 saved rule detail pages, matching approved navigation).
   - Omitted `RewardProposalPanel` while P18 (`Reward rule editor`) or P21 (`Reward rule details`) is open so proposals never push the active page below the fold.
   - Omitted the sibling `Limit rules` registry while P16 (`Configure a limit profile`) is open.
   - Fixed P19 (`products`) maker receipt retention: `onRequested` now keeps the verified `Proposal recorded` receipt open until the operator clicks `Back to products`, then reloads the Products registry via `pendingPageReloadRef`.
   - Upgraded `FeeRuleDetailPage` (P15) to `<h1>`, wrapped `Exact API conversion` and `No policy invented` in bordered white `.fee-rule-detail__side-card` containers, and kept `"Propose a governed change"` (did not invent unsupported `"Prepare governed change"`).
   - Upgraded `CommercialRuleDetailPage` (P20/P21) from single-column to two-column composition matching P15 and approved P20/P21 renders: `<h1>` heading, clean stacked fact rows, collapsible `Technical identifiers & request context` disclosure containing `Rule ID`, boundary note, `Open saved commission rule` (P20), and stored fields, plus right-hand white **`No estimated policy`** card (`Use recorded configuration only`).
   - Upgraded `LimitProfileEditorDrawer` (`presentation="page"`, P16) to full-width two-column layout: `<h1>Configure a limit profile</h1>`, `Profile & rule editor` card with 2-column field grid, inline `Separate configuration and assignment` callout, `Profile to create` / `Changes to save` review section, and right-hand white `Actual policy` card (did not invent unsupported `"Save preview"`).
2. **`apps/admin-web/src/screens/authenticated/CommercialAuthoringDrawer.tsx`**
   - Added `<h2>Rule-specific draft</h2>` inside `.commercial-editor-page__draft` on P17–P19 page mode.
   - Placed `Exact payload before approval` callout inside the left draft card above validation/actions, keeping `After application` strictly in the right side column outside the form.
   - Added `noValidate` on `<form>` and widened client validation error matching (`choose a product`) so missing reason/product produces an explicit `role="alert"` inline validation banner with zero writes across P17–P19 and fees.
   - Changed P19 page header back label to `Back to products`.
3. **`apps/admin-web/src/screens/authenticated/fee-rule-detail.css`** & **`commercial-authoring.css`**
   - Styled `.fee-rule-detail__side-card`, `.fee-rule-detail__terms` hairline fact rows, single-line footer button (`flex-shrink: 0; white-space: nowrap`), `.limit-profile-page__fields` (`align-items: start`, uniform 38px inputs/selects), and full-width `.commercial-editor-page` two-column layout without double padding.
4. **`apps/admin-web/__tests__/arena24-p15-p21-composition.test.tsx`** (new)
   - Tests P15 Chrome suppression/restoration, P20/P21 two-column `No estimated policy` + role gating + disclosure contents, P16 page isolation + `Actual policy` outside form + no `Save preview`, P18 suppression + `Exact payload before approval` inside draft + blank-reason `role="alert"` with zero writes, and P19 receipt retention + registry reload on `Back to products`.
5. **`docs/integration/evidence/arena24-package-round2/tools/pricing-editor-capture.cjs`**
   - Fixed P16 scroll target (`/^Configure a limit profile$/`), fixed P21 strict heading match (`/^Reward rule details$/`, preventing false match on `RewardProposalPanel`), added P15 and P18 to `TARGETS`, checked forbidden text (`Your reward proposals`, `Approved change · apply`, `Configuration workflow`), checked `<details>` DOM text for `Rule ID`, and added a standalone Playwright fallback when `/tmp/ui/lib.cjs` is absent.

## Verification Distinction (Fixtures vs. API vs. Browser vs. Unit)

| Layer | Evidence | Outcome | Notes |
|---|---|---|---|
| TypeScript & production build | `apps/admin-web`: `npx tsc --noEmit && npm run build` | PASS | 0 TS errors; Vite built 546 modules cleanly |
| Unit / component (mocked API) | Jest `--testPathPattern='commercial|fee|reward|limit|pricing|arena24-p' --maxWorkers=2` | PASS (28/28 suites, 289/289 tests) | Includes new `arena24-p15-p21-composition.test.tsx` (5/5) and `m2-limit-assignment.test.tsx` (22/22); existing harmless `act(...)` warnings remain in `arena24-p17-p19-editor-page.test.tsx`, `m2-limit-assignment.test.tsx`, and `agent-limit-safety.test.tsx` *(F6 correction: R6 originally printed backslash-escaped pipes `\|`, which match 0 files under Jest 30; plain `|` reproduces 28/28, 289/289.)* |
| Live local backend + browser (disposable PG 18.4, `scripts/local-dev-api-server.js`, Playwright + `@sparticuz/chromium` 153 at 1440×1000) | `assets/r6/P15-r6-1440x1000.png`–`P21-r6-1440x1000.png`, `P18-r6-refusal-bottom-1440x1000.png` | PASS (7/7 captured, `writes: []`, `consoleErrors: []`) | Normal nav from `finance-preparer@monienaija.local` (all 7 frames) and `finance-auditor@monienaija.local` (read-only gating: `proposeDisabled: true` on P15/P20/P21, `createProfileCount: 0` on P16). P18 blank-review refusal returned visible `role="alert"`: `"Choose a product, currency and effective start."` with 0 writes. |
| Data provenance of live R6 captures | Local disposable PostgreSQL 18.4 (`data/pgdata`, gitignored) | Synthetic local fixtures | Seeded 11 roles via `scripts/local-dev-seed-11-roles.js` plus 2 products, 1 fee rule, 1 commission rule, and 1 reward rule strictly for read-only visual QA (`local-visual-qa`). No prior governed approval chains were replayed. *(F2 provenance note: the R6 auditor, refusal, and console-error checks ran in a temporary script not committed in R6; R8 upgrades `tools/pricing-editor-capture.cjs` to reproduce console, auditor, P18 refusal, and P19 blank/incomplete refusal checks directly from the repo.)* |
| Prior governed API chains (inherited from baseline `2259c26`, NOT replayed) | See `P18-P19-CLOSEOUT.md`, `P16-LIMIT-PROFILE.md`, `PRICING-R5-P15-P21-RECORD.md` | Inherited | P17 `df50a279…`, P18 `5b581dc7…`/`cb616304…`, P19 `1e3e516e…`, P16 `SYN_P16_MXOLV4EU` v2 remain authoritative API-write records. |

## Pixel Comparison vs. Approved Renders (1440×1000, threshold 24, `writes: []`)

| Frame | R5/R4 Total % | R5/R4 Content % | R6 Total % | R6 Content % (x≥267, y≥64) | Structural status |
|---|---:|---:|---:|---:|---|
| P15 | 9.06% | 6.86% | 9.26% | 8.35% | 2-col white cards, `<h1>`, apply panel & workflow aside omitted; single-line footer button |
| P16 | 8.81% | 7.02% | 9.93% | 9.23% | Mis-scroll fixed; 2-col layout, uniform 38px inputs/selects, tabs & sibling `Limit rules` omitted, `Actual policy` right card |
| P17 | 11.76% | 9.22% | 10.69% | 10.28% | Tabs/apply/aside omitted; `Rule-specific draft` + `Exact payload before approval` in draft card |
| P18 | (R4 top) | 7.87% | 10.20% | 9.63% | Recaptured live; `RewardProposalPanel` omitted; refusal `role="alert"` verified with 0 writes |
| P19 | 11.55% | 8.87% | 10.42% | 9.86% | Tabs/apply/aside omitted; `Back to products`; maker receipt retained (Jest-verified) |
| P20 | 9.14% | 6.88% | 8.21% | 7.03% | Upgraded to 2-col with `No estimated policy` right card; diagnostics collapsed |
| P21 | 10.32% | 8.68% | 8.02% | 6.77% | Capture bug fixed; upgraded to 2-col with `No estimated policy` right card; `RewardProposalPanel` omitted |

*Note:* R6 pixel counts reflect live rendered content (`Name unavailable with your current access` on P15, real multi-line field hints, and exact shared-shell font metrics vs. compact approved mock cards). No frame is claimed pixel-`conform` because shared-shell chrome (`SHELL-RECONCILIATION-R4.md`, Arena24-owned) and deliberate design/truthfulness differences remain.

## Intentional Limitations & Supported Alternatives (Not Invented)

- **P15 `"Prepare governed change"`**: Not supported; kept `"Propose a governed change"`.
- **P16 `"Save preview"`**: No backend save-preview endpoint exists; kept direct audited `limit.modify` save note.
- **P17–P19 `"Shared independent-review pattern"`**: Not added; existing workflow stages and maker-checker boundary note remain authoritative.
- **P20–P21 `"Open rule-specific editor"`**: Replaced by entitled `"Propose a governed change"` routing directly to P17/P18 page mode.
- **Eligibility / approval / execution / transaction separation**: Preserved across every screen; rule definitions never claim accrued commission, issued reward cashback, or live transaction outcomes.

## Dependency Requests for Arena24 (Shared Files Not Edited)

1. **Shared shell residual (`one-shell.css`, `Layout.tsx`)**: Sidebar/top-bar ~6.9% / ~11.2% diff vs. approved renders (see `SHELL-RECONCILIATION-R4.md`), plus superseded 272px rule at `one-shell.css` line 6.
2. **Backend/authority gaps (`DEPENDENCY-REGISTER.md` #2–#8)**: Unchanged; no backend changes were made in this lane.
3. **Master crosswalk merge**: Arena24 may ingest `PRICING-R6-FRAME-RESULTS-ARENA33.csv` into `docs/integration/arena24/FRAME-CONFORMANCE.csv` and `CURRENT-INDEX.md`.
4. **Pre-existing literal fixture passwords**: Per manifest, 89 pre-existing base files in `aa6e706` still contain literal fixture passwords; Arena33 added zero credential literals to any committed file or artifact.

## Re-run Notes

- Local backend and browser verification used `embedded-postgres` (`start-pg-temp.js`), `scripts/prepare-pg-test-env.js --create-if-missing`, `scripts/local-dev-seed-11-roles.js`, `scripts/local-dev-api-server.js`, `apps/admin-web` Vite dev server, and `@sparticuz/chromium` 153 (with `al2023.tar.br` extracted to `/tmp/al2023/lib`) + `playwright` 1.63.
- Do **not** commit `.env`, `data/`, or `dist/`.
