# ARENA 24 ownership manifest and handoff

Status: the Admin Web snapshot below was pushed as a fast-forward. This manifest and the handoff record are local commits only, pending a separate authorisation to push them. Nothing was merged, deployed, granted, activated or notified.

## 1. Revision and state at handoff

| Item | Value |
|---|---|
| Branch | `arena/2e7ff539-monienaija` (status `active`) |
| Branch base | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` (`arena/5-main-web-integration`) |
| Remote before this push | `55bf2f823be274d1354e0b86ff91d4892e85a681` |
| Published HEAD (pushed) | `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` |
| Push | normal fast-forward `55bf2f8..2259c26`, no force. Remote ref verified with `git ls-remote` = `2259c262…` |
| Pre-rewrite tip | `d66e9ce28218570455a55702b6e9916fc9c7c93a` (unpublished, rewritten for the reason in section 2) |
| Tracked tree at handoff | clean (`git status`, no tracked changes). `tsc --noEmit` exit 0 at `2259c26`. |
| Untracked, not committed | `approved-renders/cfg/`, `google_drive/`, repo-root `pg-otp-crack.cjs`, `pg-otp-list.cjs`, `pg-otp-set-any.cjs`, `pg-otp-set.cjs`, `pg-run-c17.cjs`, `pg-run.cjs`. None is part of this handoff. Do not commit them without a separate review. |

## 2. Pre-push inspection of the 282 unpublished commits

- Scope: 282 commits, 565 files. Paths: `docs/integration` 378, `apps/admin-web` 152, `design-proposals/arena24` 29, `src/` 2, `scripts/` 3, `.gitignore` 1.
- Authors: 276 by `shyne240`, 6 by agent identities. No other arena branch's commits are present in the range.
- Binaries: 283 PNG files, about 55.6 MiB, all under `docs/integration/evidence/arena24-package-round2` and `design-proposals/arena24/assets`. They are evidence and approved references. Source stays in GitHub. These images are not published in Drive by this handoff; see section 5.
- `.gitignore`: adds ignore rules for `design-proposals/arena24/{node_modules,out,revision,impl}/`. No build output is tracked.
- Secrets: an added-line scan found literal fixture passwords and the dev database password in 11 paths that this branch introduced. They were in arena24 evidence tools (`check_comm.py`, `exec_comm.py`, `maker_comm.py`, `p12-usage-run.cjs`, `p15-fee-readback.cjs`, `p19-products-read.cjs`, `p19.py`, `p20-p21-details-read.cjs`, `pricing-tabs-walk.cjs`, `reward.py`) and `G06-G07-LIVE-ACCEPTANCE.cjs.txt`. **Action taken:** the unpublished range `55bf2f8..HEAD` was rewritten locally with an index filter. Each literal was replaced with an environment read (`MN_<ROLE>_PASSWORD`, `MN_DB_PASSWORD`). Python files gained `import os`. Added-line scan after the rewrite: 0 literal hits. The changed Python files compile (`py_compile`), and the changed JS files parse (`node --check`).
- Other pattern scan of added lines (private keys, cloud keys, JWTs, connection strings with passwords, bearer tokens, GitHub and Stripe-style tokens): 0 hits. Two `token: '…'` hits are test-fixture values (`'t'`, `'fixture'`), not credentials.
- **Pre-existing, not introduced by this push:** 89 files in the base commit `aa6e706` (and therefore already on the remote before this push) contain literal fixture passwords, for example under `docs/V1`, `docs/archive`, `scripts/` and `test/support`. They were not rewritten here because they predate this branch and rewriting base history is outside this handoff. **Owner action required:** remove them from the working tree and rotate any fixture credential that was ever used outside a disposable environment.
- Unrelated owners' work: not excluded from this branch. The range contains no other arena branch's commits, so there was nothing to exclude without rewriting history.

## 3. Ownership map

Retained by the lead: shared shell, navigation, typography, reusable components, Notifications, and final integration.

Delegated, with the files, shared dependencies, tests and remaining work as of the last recorded state:

### Arena 33: Pricing and limits (P-series)

- Module files: `apps/admin-web/src/screens/authenticated/CommercialRulesScreen.tsx` (registry, fee rule page, commission and reward pages, limit profile page), `fee-rule-detail.css`, `CommercialAuthoringDrawer.tsx`, `CommercialApplyPanel.tsx`, `CommercialPreviewPanel.tsx`, `CommercialProposalDiff.tsx`, `CommercialConfigChrome.tsx`, `commercial-authoring-contract.ts`, `commercial-registry-contract.ts`, `commercial-preview-contract.ts`, `commercial-*.css`, `FeeCatalogueField.tsx`, `FeeClassTargetField.tsx`, `fee-operator-form.ts`, `components/FeeTerms.tsx`, `components/RewardTerms.tsx`, `screens/authenticated/RewardProposalPanel.tsx`, `components/CommercialApprovalInbox.tsx`, `components/AppliedFeeCard.tsx`.
- Shared dependencies (do not edit without lead coordination): `design-system/WorkspaceDrawer.tsx`, `design-system/primitives.tsx`, `design-system/workflow-states.tsx`, `one-shell.css` (shell geometry), `navigation-access.ts` (role gates).
- Existing tests: `m2-commercial-catalogue`, `m2-commercial-authoring-surfaces`, `m2-commercial-authoring-contract`, `commercial-apply-panel`, `commercial-apply-refresh`, `commercial-decision-refresh`, `fee-operator-workflow`, `fee-operator-helpers`, `applied-fee-cards`, `reward-authoring-drawer`, `reward-proposal-panel`, `reward-proposal-contract`, `reward-terms`, `reward-operator-form`, `arena24-p13-reason-removal-payload`, `arena24-p15-operational-status`, `arena24-p15-window-state`, `arena24-p16-limit-profile-editor`, `arena24-p17-p19-editor-page`, `arena24-p21-reward-window-details`, `arena24-p12-agent-usage-panel`, `limit-diagnostics-contract`, `admin-batch-03-limit-diagnostics`.
- UAT evidence: `docs/integration/arena24/UAT-RECORD.md` rows 1–18; R5 record `PRICING-R5-P15-P21-RECORD.md`; P17–P19 records `P17-P19-RECONCILIATION.md`, `P17-P18-PAGE-COMPOSITION.md`; read-back `PRICING-P15-P21-READBACK.md`.
- Recorded state (R5, tested at `3fb3fff`, all partial): P15 partial, P16 partial, P17 partial, P19 partial, P20 partial, P21 partial. Pixel metrics are in the R5 record.
- Remaining work: P18 recapture at the current revision (last checked at `6e1719f`). P16 "Actual policy" card and "Save preview" are unsupported; do not add them. P17 and P19 registry chrome vs approved frames. P15 "Prepare governed change" stays a design limitation (the supported control is "Propose a governed change"). P20/P21 governed read-back and the exact authorisation request, which was not written this round and was not submitted. CSV (round 4) lists Pricing as 19 partial, 2 visually unverified, 0 conform; R5 results are not yet reflected in the CSV.

### Arena 34: Support, Risk and Institutions

- Module files: `SupportTicketsScreen.tsx`, `RiskFraudScreen.tsx`, `ComplianceCaseDrawer.tsx`, `KycProviderManagementScreen.tsx`, `KycTierPolicyManagementScreen.tsx`, `InstitutionDirectoryScreen.tsx`, `InstitutionWorkspaceScreen.tsx`, `InstitutionRelationshipTabs.tsx`, `TransactionHistoryScreen.tsx` (F02 link), `TransactionObservabilityScreen.tsx` (F01).
- Shared dependencies: `components/ApprovalEvaluationInbox.tsx`, `components/SystemHealthPanels.tsx`, `workforce` shared states (`X01`–`X08`, not yet assessed), `navigation-access.ts`.
- Existing tests: `m2-support-lifecycle`, `admin-batch-02-support-approvals`, `m2-compliance-redesign`, `m2-compliance-workspaces`, `kyc-governance`, `workforce-compliance-fraud-support-operational`, `a4-institution-console`, `a18-institution-enrolment-execution`, `customer-institution-panel`, `f01-transaction-trace-composition`, `transaction-history-link-navigation`, `transaction-history-workspace`, `transaction-observability`, `finance-transaction-history-link`, `settlement-preview-institution-label`.
- UAT evidence: UAT rows 17–18 (F02 link and return, maker and checker roles); F01/F02 records in `CURRENT-INDEX.md`; F02 captures.
- Remaining work by frame (CSV, round 4): Support 10 frames (1 partial, 1 visually unverified, 8 not assessed). Risk and identity 10 frames (3 partial, 1 visually unverified, 6 not assessed). Institutions 5 frames (1 visually unverified, 4 not assessed). F01 is partial (category tabs instead of a type select; no Customer-or-Agent selector). F02 is partial (8.79% whole-frame difference, shell chrome). Shared states X01–X08 are not assessed.

### Arena 35: Customer and Agent C/G conformance

- Module files: `Customer360Workspace.tsx`, `CustomerDirectoryScreen.tsx`, `CustomerRegistrationWizard.tsx`, `CustomerRegistrationReviewPanel.tsx`, `CustomerPersonalInformationPanel.tsx`, `CustomerProofOfAddressPanel.tsx`, `CustomerClassesScreen.tsx`, `CustomerAllowancePanel.tsx`, `CustomerTier3ReadinessPanel.tsx`, `CustomerRecordSearchScreen.tsx`, `CustomerDraftOverviewCards.tsx`, `CustomerFormFields.tsx`, `customer-*.css`, `AgentNetworkScreen.tsx`, `AgentClassesScreen.tsx`, `AgentFundingPanel.tsx` and related `AgentFunding*` files, `AgentLimitAssignmentFlow.tsx`, `AgentLimitUsagePanel.tsx`, `components/AgentClassAssignmentPanel.tsx`, `components/CustomerClassAssignmentPanel.tsx`, `components/CustomerConfigurationRecoveryPanel.tsx`.
- Shared dependencies: `design-system/amount.tsx`, `components/StructuredData.tsx`, `components/agent-*.css`, `customer-masking.ts`.
- Existing tests: about 108 tests cover customer, agent, C01, C15 and G01 (for example `customer-360`, `customer-classes-screen`, `customer-registration-wizard`, `customer-proof-of-address`, `customer-personal-information`, `g01-agent-directory-layout`, `m2-agent-workspaces`, `agent-classes-and-cash-to-cash-operations`, `agent-funding-panel`).
- UAT evidence: UAT rows 1–13 (live backend evidence). Captures for C01, C15 and G01 in the R4 batch record.
- Remaining work by frame (CSV, round 4): Customers 31 frames (28 visually unverified, 3 partial; the "Customers conform" claim is withdrawn in the index). Agents 27 frames (11 partial, 2 visually unverified, 14 not assessed). Access (U/W series) 10 frames, 9 not assessed and 1 partial; not delegated, retained by the lead pending assignment.

### Retained by lead: shell, notifications, final integration

- Shared shell: `one-shell.css` (a superseded 272px rule remains at line 6, to be removed), `one-dashboard.css`, navigation.
- Notifications N01–N25 (Administration group): `NotificationManagementScreen.tsx`, `NotificationOperationsScreen.tsx`, `NotificationAudienceStatus.tsx`, `components/NotificationTemplateWorkspace.tsx`, `components/notification-workspaces.css`, and the `m2-notification-*` and `notification-*` tests. Round-4 notification pixel batch: `PRICING-NOTIFICATION-PIXEL-BATCH-R4.md` (all over threshold; no conformance claimed).
- Arena 21 existing assessment: the repository holds an acceptance note for the Customer 360 one-to-one SMS slice (`docs/integration/arena-21-customer-notifications-acceptance.md`, 2026-12-10) and a design note (`docs/arena-21-customer-notifications-design.md`). It is not an independent N01–N25 assessment. It is reused as a reference only; no duplicate audit has been created.
- Final integration: the frame-conformance CSV and the live index must be regenerated after delegated batches land.

## 4. Known gaps that cross module lines

- Shared-shell residual: sidebar about 6.8–7.4% and top bar about 10.9–11.3% over threshold in every compared frame. The superseded 272px declaration remains in `one-shell.css`.
- The frame-conformance CSV is at the round-4 totals (0 conform, 57 partial, 43 visually unverified, 68 not assessed). It must be regenerated after R5 and after the delegated batches.
- Pre-existing literal fixture passwords in 89 base files (section 2).

## 5. Publication status of evidence

- Drive (anyone-with-link reader, not discoverable): 12 R5 files, listed in `CURRENT-INDEX.md`. The R5 record document was verified signed out. PNG links were not verified signed out because the fetch tool returned HTTP 500.
- This handoff's sanitised evidence (this manifest and the handoff record) is uploaded separately; see the handoff reply for the exact Drive links.
