# Arena 34 integration handoff — Support, Risk & Institutions

**Date:** 2026-12-15 (UTC)

**Branch:** `arena/dcf6c215-monienaija` (**active**)

**Handoff type:** documentation/evidence handoff; local Git commit plus sanitized Drive publication; no push, merge, deployment, or permission grant.

## Executive result

- Reviewed the official approved PNGs for all 25 owned targets: Support S01–S10, Risk & identity K01–K10, and Institutions I01–I05. The complete package contains 168 new/revised frames; these targets are its actual `proposed/` renders, not P15–P21 images from the older local `approved-renders/` directory.
- Recorded element-level differences, evidence identity, and limitations in the published [Arena34 approved-render comparison](https://docs.google.com/document/d/1y1sqH6WcpprelPaxiY2DuE7BVp-EzHZM/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true). This is separate from workflow UAT. It does not claim that all 25 have a like-for-like live screenshot, does not report pixel-diff metrics, and does not promote any formal conformance status.
- **No application code or formal conformance tracker was changed in this handoff.** The visual differences seen are structural or state-sequencing differences in shared workspaces; no isolated visual correction was clearly safe without changing a workflow, scope, or authority boundary.
- No accepted journey was repeated. No KYC assessment, customer fixture, provider request, policy change, grant, customer-visible message, institution lifecycle/affiliation write, finance transaction, or money movement was made.

## Revision and baseline identities

These identifiers have different roles and are intentionally listed separately:

| Identity | Full SHA | Meaning |
|---|---|---|
| Arena branch fork parent | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` | Commit named by the current branch note; also the historical/source-review reference named by the package handoff. |
| Arena24 design/source baseline | `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` | Recorded baseline for this Arena 34 work; its parent is `72447e6f59acce9ffeb20a7306386b52e46658a6`. |
| Tested implementation revision | `463f8a1ee4036d44ac623608ff7451f1b3ef9672` | Shared workflow-state integration and acceptance harness; parent `514e453b663a4781e0526bb0195c88aea8d3e15b`. Existing UAT records the tests against this exact source tree. |
| Preserved pre-handoff HEAD | `830bc78350e2d74c221bc175a8154ed3e46ad44c` | Current HEAD before this documentation-only handoff; immediate parent `0d58938675c1897515d0e616133e994ef11b56f7`. |
| Documentation handoff parent | `830bc78350e2d74c221bc175a8154ed3e46ad44c` | The comparison and handoff are committed directly on this preserved HEAD in a local documentation-only commit; it has not been pushed. |

The design-package notes also distinguish the later source-inspection reference `6596545b04603886e56e165e9aef566228640de5` from the historical reference above. Neither is substituted for the tested product revision `463f8a1ee4036d44ac623608ff7451f1b3ef9672`.

The current working code paths match the tested revision: a targeted `git diff 463f8a1..830bc78` over application source, package manifests, and the Arena 34 harness is empty. The commits after `463f8a1` add sanitized evidence and documentation only: the Drive-sharing record, this approved-frame comparison, and this handoff.

## Unpublished changes and file manifest

The following four implementation/evidence commits are the unpublished range after the recorded Arena24 baseline and before this handoff commit. They remain local on the current branch; no push was made.

### `514e453b663a4781e0526bb0195c88aea8d3e15b` — parent `2259c262be2f8a026d18a5edf35ee63d8dbc0cee`
Restores the Support ticket row selector to “View” after a navigation-label rename:

- `apps/admin-web/__tests__/admin-batch-02-support-approvals.test.tsx`
- `apps/admin-web/__tests__/m2-support-lifecycle.test.tsx`
- `apps/admin-web/__tests__/workforce-compliance-fraud-support-operational.test.tsx`

### `463f8a1ee4036d44ac623608ff7451f1b3ef9672` — parent `514e453b663a4781e0526bb0195c88aea8d3e15b`
Shared workflow-state integration, tests, and the Arena 34 harness:

- `apps/admin-web/src/design-system/__tests__/workflow-states.test.tsx`
- `apps/admin-web/src/screens/authenticated/RiskFraudScreen.tsx`
- `apps/admin-web/src/screens/authenticated/SupportTicketsScreen.tsx`
- `apps/admin-web/src/screens/authenticated/TransactionHistoryScreen.tsx`
- `scripts/arena34-real-backend-acceptance.cjs`

The Transaction History change is inherited from this earlier commit. No Finance UI, fixture, or transaction change was made in this handoff turn; no additional Arena24-owned Finance presentation change is proposed.

### `0d58938675c1897515d0e616133e994ef11b56f7` — parent `463f8a1ee4036d44ac623608ff7451f1b3ef9672`
Adds the existing sanitized UAT pack:

- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/01-support-assignment-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/02-support-resolution-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/03-institution-lifecycle-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/04-risk-fraud-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/05-kyc-tier-policy-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/06-finance-empty-history-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/07-kyc-provider-readiness-sanitized.png`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/UAT-2026-12-15.md`

### `830bc78350e2d74c221bc175a8154ed3e46ad44c` — parent `0d58938675c1897515d0e616133e994ef11b56f7`
Records Drive-sharing verification in:

- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/UAT-2026-12-15.md`

### New handoff commit — parent `830bc78350e2d74c221bc175a8154ed3e46ad44c`
This local documentation-only commit contains:

- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/ARENA34-FRAME-COMPARISON-2026-12-15.md`
- `docs/integration/evidence/arena24-package-round2/arena34-real-backend/share-ready/ARENA34-HANDOFF-2026-12-15.md`

No test, application source, Finance, provider, policy, or database file is in this new manifest. This documentation-only commit is recorded in the local branch history and remains unpushed.

The untracked `.cache/`, `google_drive/`, and raw timestamped acceptance evidence directories are local review/test inputs and are intentionally excluded from Git and Drive. The untracked `scripts/.a34-probe.cjs` was reviewed and removed before staging because it contained inline local seeded-role credentials; it is absent from the handoff manifest and was not uploaded.

## Ownership and shared-dependency review

No repository `CODEOWNERS` file is present. The owner lanes below follow the user-assigned scope and the package inventory; the file/dependency map is from the current source tree. No shared shell or Finance code was changed in this handoff.

| Lane | Primary source surfaces | Shared dependencies / coordination boundary |
|---|---|---|
| Support S01–S10 | `SupportTicketsScreen.tsx`, `support-redesign.css` | Uses `PageHeader`, `ScrollRegion`, shared workflow states, `WorkspaceDrawer` / `WorkspaceFilterTabs`, and operational surface styles. A page-versus-drawer change affects the inbox, complaint, reply, receipt, and resolution states together; keep search/pagination, assignment, message visibility, and status writes intact. |
| K01–K03 and K04–K06 | `ComplianceScreen.tsx`, `RiskFraudScreen.tsx`, `ComplianceCaseDrawer.tsx` | Shares drawer, servicing-target selection, compliance-case helpers/styles, and auth scope. Non-FRAUD and FRAUD category limits must not be merged or widened. K01/K02/K03 also depend on evidence, policy, and customer-scoping semantics. |
| K07–K10 | `KycProviderManagementScreen.tsx`, `KycTierPolicyManagementScreen.tsx` | Shares `kyc-governance-api.ts`, `kyc-governance.css`, common fields/buttons/status primitives, and provider custody component. Exact policy values, provider secrets/custody, verification, and activation remain separate authority/contract gates. |
| I01–I05 | `InstitutionDirectoryScreen.tsx`, `InstitutionWorkspaceScreen.tsx`, `InstitutionRelationshipTabs.tsx` | Shares institution API, console support/hooks, design tokens, lifecycle and relationship tabs. Institution scope is server-enforced; I02–I04 are not to be enabled through UI or fixture changes without the prohibited grants. Preserve per-enrolment financial eligibility and per-relationship affiliation. |
| Shared shell / Finance boundary | `Layout.tsx`, design-system primitives, `TransactionHistoryScreen.tsx` | `TransactionHistoryScreen.tsx` received a shared-state update in the earlier `463f8a1ee4036d44ac623608ff7451f1b3ef9672` implementation commit. This handoff makes no further Finance presentation change and does not claim subject-specific Finance acceptance. |

## Approved-render comparison and visual disposition

The review used the corrected package inventory and the official ZIP `proposed/` targets. The ZIP hash and per-frame evidence classification are in the comparison report. All 25 references were viewed; only existing live captures were used. Some frames have a different state, a loading/result capture, or no frame-matched live image. The report explicitly marks those cases instead of calling a source inspection a screenshot comparison.

Material patterns observed:

- Support inbox/detail/resolution screens use an operational queue with a right-side drawer, while approved S01/S02/S08–S10 use compact inbox and dedicated full-page review/receipt compositions.
- The live KYC and case workspaces combine queue/lookup and long dossiers/drawers; the approved frames use customer-scoped summaries, separate review/receipt states, and conditional configuration panels.
- The institution capture for I01 is a loading state; I05 evidence is a reopened registered record, not the approved conditional create form. I02–I04 have no safe live screenshot because the prohibited grant is absent.
- No standalone visual token correction was supported. Reducing or regrouping these surfaces could hide current scope, policy/evidence, or workflow state. Therefore no code/UI correction was made. Formal visual status and workflow UAT remain separate.

### Formal frame-status snapshot (unchanged)

These are the current values in `docs/integration/arena24/FRAME-CONFORMANCE.csv`; the comparison did not update the overlay or CSV:

- **Support:** S01 `visual-unverified`; S02 `partial`; S03–S10 `not-assessed`.
- **Risk & identity:** K01 `visual-unverified`; K02 `partial`; K03 `not-assessed`; K04 `partial`; K05 `partial`; K06–K10 `not-assessed`.
- **Institutions:** I01 `visual-unverified`; I02–I05 `not-assessed`.

A read-only browser pass (for example K06 or K07–K10) is not a visual-conformance promotion. Conversely, a visual difference does not invalidate a separately recorded workflow result.

## Tested revisions and lane UAT

All code verification below is historical, not rerun during this handoff. The exact tested source revision recorded by the existing UAT is `463f8a1ee4036d44ac623608ff7451f1b3ef9672` (the test tree's parent `514e453b663a4781e0526bb0195c88aea8d3e15b` holds the Support selector test correction). Existing results:

- `node --check scripts/arena34-real-backend-acceptance.cjs` — passed.
- Jest shared workflow states — **10/10 passed**.
- Targeted workforce/compliance/fraud/support/operational and Transaction History suites — **41/41 passed**; a pre-existing asynchronous dashboard-widget cleanup emitted a React `act(...)` warning.
- `npx tsc --noEmit` — passed.
- `npm run build` — passed with Vite CJS API deprecation and large-chunk warnings.

The earlier UAT's checks are not promoted to full frame conformance:

| Lane / frames | Historical outcome | Boundaries |
|---|---|---|
| Support S01 | Pass in `20261215T190238500Z`; not repeated. | Historical local disposable-stack browser check; raw screenshot is not shared. |
| Support S03 | Assignment recovery passed in `20261215T192757081Z`. | This verifies an already-persisted unlinked workforce assignment with zero messages/deliveries; it is **not** the S03 customer-reply review/send frame. No assignment retry. |
| Support S08–S10 | Existing lifecycle recovery passed in `20261215T192639690Z`. | Resolved state was read back, unsupported reopen refused with 409 and unchanged version, fresh-context view reopened. No second resolve, message, customer/Agent link, or financial effect. This is not visual acceptance of all three screens. |
| Risk K01–K03 | K01/customer review screenshots exist; K01–K03 harness attempts failed before any assessment write. | K03 remains blocked until a verified, explicitly synthetic fixture exists. No KYC assessment was submitted. |
| Risk K04–K05 | Read-only case queue/drawer passed in `20261215T192029544Z`. | No comment, evidence, assignment, or status mutation. |
| Risk K06 | FRAUD-scoped queue/drawer read-only check passed in `20261215T192029544Z`. | No mutation. The formal frame layout status remains `not-assessed`. |
| Risk K07–K10 | Read-only unconfigured policy/provider checks passed in `20261215T192639690Z`. | Policy head version 0; none published/proposed; provider not activated; zero configuration-write requests. No provider interaction or credential input. |
| Institutions I01–I05 | Registration/reopen recovery passed in `20261215T192757081Z`. | This verifies the already-registered synthetic institution and an operations-list exclusion. It is not acceptance of all I01–I05 frames. No grant, lifecycle write, or affiliation write. I01's saved screenshot is still loading. |
| Institutions I02–I04 | Intentionally blocked. | No active institution workforce assignment; required grants are prohibited. No authority was manufactured. |
| Finance F01–F02 | Historical read-only empty-history and unknown-trace checks passed in `20261215T192639690Z`. | No approved transaction subject existed; no transfer, transaction, wallet, journal, or ledger fixture was made. Transaction-specific Finance acceptance remains open. |

## Harness failures and recoveries

All listed events are historical report records. They were inspected, not rerun. Recovery reused persisted synthetic records via read-only checks; no business records were duplicated to fix a selector.

| Run / failure | Resolution and current status |
|---|---|
| `20261215T190201077Z`: DB client-address assertion failed at the loopback check. | Later disposable-stack run `20261215T190238500Z` reported loopback DB `127.0.0.1:5433` and passed S01. Infrastructure assertion recovered; no current acceptance rerun. |
| `20261215T190231674Z`: browser target page/context/browser closed during startup. | Later run `20261215T190238500Z` completed the S01 browser check. Startup failure recovered operationally. |
| `20261215T190251289Z`: K01–K03 harness expected `/policy/i`; the UI instead required loading the customer's evidence dossier. | Not a KYC pass. The subsequent `20261215T190337454Z` attempt hit a disabled decision control. K03 remains unsubmitted; do not bypass the disabled control. |
| `20261215T192029544Z`: S08–S10 locator expected standalone `RESOLVED`; K07–K10 navigation item was hidden; I01–I05 locator expected lifecycle text before opening its tab; F01–F02 empty-state locator did not match. | Existing-record/read-only recoveries passed in `20261215T192639690Z` for S08–S10, K07–K10, and F01–F02, then in `20261215T192757081Z` for the persisted assignment and institution registration/reopen. No second business write was used to recover a screenshot/assertion. |
| `20261215T192639690Z`: S03 assignment assertion expected `agent_id`, while the workforce assignment is persisted separately; I01–I05 recovery did not open the Lifecycle & approvals tab before looking for guidance. | `20261215T192757081Z` read the existing `assigned_to` state in a fresh session (no retry) and opened the correct institution tab for recovery. Two recovered checks passed; 0 blocked/failed. This does not make S03 reply or all I01–I05 frame acceptance pass. |
| I02–I04 grant prerequisite. | Still blocked by task boundary. No retry, grant, or alternative authority was attempted. |

## Synthetic-customer fixture review — no tool approved for K03

The acceptance harness contains a fail-closed guard before the KYC assessment POST: it reads `customers.is_synthetic` for the selected ID and proceeds only when the value is exactly `true`; otherwise it raises `AcceptanceBlockedError` before submission. The historical reports recorded zero explicitly synthetic customers in the disposable stack. No assessment was sent.

The repository search did not identify a valid existing live-acceptance fixture tool:

- `test/support/kyc-test-fixtures.ts:createEligibleCustomer()` inserts the customer without explicitly setting `is_synthetic`; it cannot establish the required exact flag. `makeCustomerFinanciallyEligible()` and its contract tests are test helpers, not an approved live seed command.
- `test/kyc-fixture-contract.integration.spec.ts` obtains a dedicated run-namespaced database through `createIntegrationDataSource`; `test/support/pg-harness.ts` creates and owns `mn_it_*` databases. The explicit `is_synthetic=true` row in `customer-class-backfill.integration.spec.ts` is test data inside that isolated migration test, not a live-stack fixture.
- Existing executable candidates in `scripts/` that create customer rows (`local-dev-seed-compliance-support.js`, `class-labels-fixture.cjs`, `tier1-admin-web-fixture.ts`, `arena12-tier2-participant.ts`, `arena12-tier3-address-fixture.ts`, and `b02-activation-fixture.ts`) either set/insert non-synthetic customers or serve a different purpose. Some have disposable-name guards, but none establishes an approved K03 synthetic assessment subject. No candidate was run.

Accordingly, K03 fixture preparation was not attempted. Do not use a test-only fixture against the live acceptance database, change a non-synthetic customer's flag, seed a customer through ad-hoc SQL, or submit an assessment.

## Remaining gaps and guardrails

1. **Visual capture coverage:** S03–S07/S09, K02–K03/K10, and I02–I04 do not have frame-matched live captures; I01 is captured while loading and I05 is a saved result rather than the approved create form. The comparison report distinguishes these limitations.
2. **K03:** no verified existing synthetic-customer tool/record; assessment remains unsubmitted.
3. **I02–I04:** remain blocked wherever the prohibited institution assignment/grants are needed. Do not manufacture authority.
4. **K09/K10:** no policy values/approval or provider activation/custody evidence; do not write or contact a provider.
5. **Finance:** F01/F02 read-only checks do not close transaction-specific acceptance. Do not create a transaction or alter Arena24-owned Finance presentation without coordination.
6. **Accessibility/responsive/full-browser retest:** not run in this handoff. The earlier design package's static/prototype QA is not an application accessibility or device claim.
7. **Visual conformance:** no frame status was promoted. Layout mismatch findings are documented, not conformance claims.

## Sanitized Drive publication and signed-out verification

The existing folder is the publication target. The folder and both new documents have an `anyone` / `reader` link permission with discovery off; no sharing scope was widened and no notification was sent. The comparison was uploaded as `Arena34 approved-render comparison - Support Risk Institutions - 2026-12-15.md`; this handoff was uploaded as `Arena34 integration handoff - Support Risk Institutions - 2026-12-15.md`. Neither contains raw screenshots or record identifiers.

Before the latest handoff revision, a non-Drive-connector `fetch_page` call returned exports for both documents across three chunks without a sign-in/interstitial page. The Drive connector's `read_file_text` confirmed the first revised handoff, and a follow-on `update_file_content` accepted this later revision. However, subsequent `fetch_page` requests served a cached earlier export (showing the pre-update handoff text), so retrieval of the **latest** handoff bytes through that fetch surface is not established. Drive permission metadata shows Anyone/Reader with discovery disabled; this was not an independent external browser/private-session test. A folder-list fetch immediately after the comparison upload returned the earlier eight-file listing (likely stale); a later listing after the handoff upload showed all ten files, including both new documents. The existing sanitized UAT images remain the only images shared; raw timestamped captures/reports and downloaded ZIP/PDF package are not uploaded here.

Arena 34 comparison
```text
https://docs.google.com/document/d/1y1sqH6WcpprelPaxiY2DuE7BVp-EzHZM/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true
```

Arena 34 handoff (this document)
```text
https://docs.google.com/document/d/1K9GMDhqy7qx5KcVQZ8glpMos-jALYWPE/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true
```

Approved full-size render package (206 PNGs, including the 25 reviewed targets)
```text
https://drive.google.com/file/d/1_zUt-Ml9V5MF39ZOCMo9hdCRChA9e7WB/view?usp=drivesdk
```

Complete approved-package review folder
```text
https://drive.google.com/drive/folders/1QLj57pIbysk32G239gKe1dM3akRNK5sy
```

Existing sanitized evidence folder
```text
https://drive.google.com/drive/folders/17LJR7ilahbcA_lDQIGCXWzhzYoNaNdDm
```

Existing UAT walkthrough
```text
https://docs.google.com/document/d/1Nnb8Ceupvul4-lX-RG008q2uYhcp2bCl/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true
```

## Final execution boundary

This turn performed documentation/source review and Drive publication only. It ran no tests, browser journeys, seed scripts, database writes, KYC assessments, provider calls, policy writes, institution grants, messages, or transactions. The handoff commit is local to `arena/dcf6c215-monienaija`; no push, merge, deployment, or branch switch is authorized or performed.
