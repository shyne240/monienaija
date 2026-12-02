# B02 — Staff activation in Customer 360 and registration review

- **Task:** B02 — make Customer 360 and the registration review show the true staff activation state
- **Status:** Fixed, proved in a real browser, pinned by tests
- **Branch:** `arena/e65d6cbb-monienaija`
- **Base:** `644433a1baafb9b93968bef61ed846499637009c` — the exact tip of `arena/5-main-web-integration`
  (`git ls-remote origin refs/heads/arena/5-main-web-integration` returned that SHA before any edit)
- **Evidence:** `docs/integration/evidence/b02-activation/` (`b02-browser-result.json`, `api-calls.json`,
  `fixture.json`, `kyc-handoff.json`, `shots/01`–`14`)
- **Re-verified on the integration tree:** merge commit `215ba0d94747e42cd32b935c66afd232ca5aa909`
  (tree `bc5c241f973ef98d3b3fdc99f1baded39de9cbfe`) — this branch merged onto integration tip
  `b752d9223ff389fd68349d0ca3b6de5e71ddf5c3`, which carries Arena 4's #62 (workforce directory) and
  Arena 12's #64 (Tier 3 address evidence & lifetime). See §7.

## 1. The defects, as reproduced

Reproduced in real Chromium (`HeadlessChrome/153`) against the real Nest `AppModule` on a fully
migrated disposable PostgreSQL, with the production Admin Web bundle served from one origin.

| #   | Defect                                                                 | What staff saw                                                                                                                                                                       | What the server actually said                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **ACTIVE customer still labelled "Ready to activate"**                 | After a successful activation the Registration review badge read `Ready to activate` while the lifecycle chips above it read `Active`.                                               | `registration-review` returns `activatable: true` — a flag that only ever describes the _pre-explained_ requirements, and never flips to "done" once the lifecycle transition has happened.                                                                                 |
| 2   | **Contradictory readiness beside an ACTIVE chip**                      | The Onboarding → Readiness card read `Not ready · 1 outstanding readiness item` on the same ACTIVE record.                                                                           | `/onboarding-readiness` is the _onboarding workflow_ projection (`customer_active` + profile + address + document + agreements + tasks), not the activation decision. A verified-KYC activation with no address/document on file correctly leaves that workflow incomplete. |
| 3   | **The lifecycle row contradicted the header**                          | The review's own `Lifecycle status` row read `DRAFT` while the header said `Active`, because the panel was never re-fetched after the transition.                                    | The write succeeded; only the dependent panels were stale.                                                                                                                                                                                                                  |
| 4   | **The actionable reason for a refusal was hidden**                     | An unverified-phone refusal rendered as `The status change was blocked by a customer lifecycle rule.`                                                                                | `PATCH /customers/:id` answered `400 Customer activation requires a verified primary phone`. The workspace collapsed every `400` into one generic lifecycle sentence.                                                                                                       |
| 5   | **"Outstanding" mixed the customer's own steps into staff activation** | `Account activated by MonieNaija — Outstanding` and `Wallet provisioned — Outstanding` appeared under the same heading as genuine blockers, so an ACTIVE customer looked unfinished. | Wallet provisioning is the customer's claim journey; staff activation never performs it.                                                                                                                                                                                    |

Defects 1–5 are one product bug: the screen had one flag for three different questions — _is staff
activation complete_, _is the customer eligible for financial activity_, and _what does the customer
still owe_.

## 2. The fix

Client-side only, in the two screens the task owns. No lifecycle, tier, claim, configuration or
authorization rule was changed; no endpoint, migration or fixture behaviour was altered.

### `CustomerRegistrationReviewPanel.tsx`

- `deriveStaffActivationReadiness(review)` answers the three questions from the payload the server
  already returns — no second source of truth:
  - **`ACTIVE`** when `customerStatus === 'ACTIVE'` (lifecycle status is the only authority);
  - **`READY_TO_ACTIVATE`** when every pre-activation requirement is met;
  - **`BLOCKED`** / **`UNCONFIRMED`** otherwise, with `UNCONFIRMED` reserved for `UNAVAILABLE` reads
    so an unreadable dependency is never shown as a pass _or_ a refusal.
- The heading badge is now `Activated` / `Ready to activate` / `Activation blocked` /
  `Cannot be confirmed` — never `Ready to activate` on an ACTIVE customer.
- A three-answer strip above the detail grid:
  **Staff activation** (`Complete` / `Not yet done` / `Not possible yet` / `Cannot be confirmed`, with
  the next action), **Eligible for financial activity** (from `financialEligibility`, the same gate
  the money-movement services call), and **Still owed by the customer** (`Wallet setup`, explicitly
  described as the customer's own claim journey).
- `account_active` and `wallet` are excluded from the _staff activation blockers_ list but stay in
  the requirements table, so the panel still shows exactly what the customer's own activation view
  shows.
- The panel keeps its deliberate read-only contract: still no activation control, still points at
  the governed `PATCH /api/v1/customers/:id` route.

### `Customer360Workspace.tsx`

- **Dependent panels refresh on success.** After a confirmed transition the overview projection is
  re-read (`registration-review`, `phone-verification`, `onboarding-readiness`, `eligibility`,
  wallets, transactions), so the review, class of service and readiness cards match the new status
  immediately instead of showing the pre-activation snapshot.
- **Refusals explain themselves and name the next action.** A `400` whose message is about the
  verified primary phone renders the phone reason, the route to fix it (Personal information &
  contact → send the one-time code → verify), and `Nothing was changed`. Other `400`s keep the
  lifecycle-rule wording; `409 ACTIVATION_CONFIGURATION_INCOMPLETE` keeps the server's own missing
  products; `409` conflicts, `401/403/404` and unconfirmed outcomes each name their own next action.
  A refusal also re-reads the panels, so a stale optimistic view cannot survive it.
- **Readiness card stops contradicting the header.** It reads `Onboarding complete` /
  `Activated — onboarding steps remaining` / `Not activated yet` and states that the remaining items
  are onboarding workflow steps, not barriers to the activation that already happened.
- **The confirm dialog names the real prerequisites** — verified primary phone, approved KYC
  evidence, configured fees and limits — and says that activation creates no wallet, no sign-in and
  no transaction credential. When the review already knows the phone is unverified, the dialog says
  activation will be refused _before_ the attempt.
- **Success message** states that staff activation is complete and that wallet/claim setup stay with
  the customer, and that this step created neither.
- The Activate action disappears the moment the record is ACTIVE (it always did — it is derived from
  `customer.status`); the refresh makes the surrounding panels agree with it.

## 3. Rules preserved

- **Lifecycle:** `DRAFT → ACTIVE` still requires the server's own verification. The UI gains no
  transition; `customer.status` remains the only activation authority.
- **Tier:** tier is still read from the verified assessment (`verifiedTier`), and the effective
  configuration still resolves fees/limits from the governing rule set. Tier 2's own approved
  profile governs its own ceilings — unchanged.
- **Claim:** nothing in the change issues a passcode, PIN, session or wallet; the claim journey
  stays outside staff surfaces, and the panel says so.
- **Authorization:** the panel still requires `customer.view`; activation still requires
  `customer.activate`; every read goes through the same endpoints with the same functions.

## 4. Reproduction and acceptance

Both runs use the same stack: disposable PostgreSQL (embedded PostgreSQL 18.4) created and migrated
for this run, `scripts/tier1-admin-web-fixture.ts` for the tier/commercial baseline,
`scripts/b02-activation-fixture.ts` for the B02 synthetic prerequisites, the production Admin Web
bundle served with `/api/*` reverse-proxied to the real `AppModule`, and real Chromium driven by
Playwright.

```bash
# 1. disposable database + migrations + workforce accounts
node scripts/embedded-pg.js                       # EMBEDDED_PG_CONFIRM_DISPOSABLE=yes
DB_NAME=monienaija_t1 npx typeorm-ts-node-commonjs migration:run -d src/config/data-source.ts
npm run build
DB_NAME=monienaija_t1 node scripts/local-dev-seed-admin.js
DB_NAME=monienaija_t1 LOCAL_DB_CONFIRMED_ISOLATED=yes \
  LOCAL_DEV_SEED_CONFIRM=disposable-local-database node scripts/local-dev-seed-11-roles.js

# 2. the bundle, the API and the synthetic prerequisites
(cd apps/admin-web && ADMIN_WEB_API_BASE_URL=/api/v1 npx vite build --outDir /tmp/tier1-admin-dist)
DB_NAME=monienaija_t1 TIER1_FIXTURE_CONFIRM=disposable-database \
  npx ts-node --transpile-only scripts/tier1-admin-web-fixture.ts
DB_NAME=monienaija_t1 B02_FIXTURE_CONFIRM=disposable-database \
  npx ts-node --transpile-only scripts/b02-activation-fixture.ts
DB_NAME=monienaija_t1 NODE_ENV=development node scripts/tier1-admin-web-server.cjs /tmp/tier1-admin-dist

# 3. the real-browser acceptance (the driver names the captured evidence itself)
B02_BASE_URL=http://127.0.0.1:4501 node scripts/b02-activation-browser-acceptance.cjs
```

`scripts/b02-activation-fixture.ts` refuses to run unless `DB_NAME` looks disposable and
`B02_FIXTURE_CONFIRM=disposable-database` is set. It is idempotent: it rewinds only what staff
activation itself writes (lifecycle status, the `TIER_DEFAULT` assignment, wallets) and re-asserts
the synthetic prerequisites.

### Synthetic prerequisites (clearly labelled)

| Subject          | Reference              | Business name                           | Tier                | Phone                           | Purpose     |
| ---------------- | ---------------------- | --------------------------------------- | ------------------- | ------------------------------- | ----------- |
| Unverified phone | `b02-unverified-phone` | `B02 Synthetic Unverified Phone Stores` | LEVEL_1             | `+2348099100001` **unverified** | the refusal |
| Tier 1 eligible  | `b02-tier1-eligible`   | `B02 Synthetic Tier One Traders`        | LEVEL_1             | `+2348099100002` verified       | activation  |
| Tier 2 eligible  | `b02-tier2-eligible`   | `B02 Synthetic Tier Two Logistics`      | LEVEL_2 (BVN + NIN) | `+2348099100003` verified       | activation  |

Every row is synthetic and every value is labelled `B02 Synthetic …`. The customers are **not**
flagged `is_synthetic` because the activation gate refuses synthetic customers outright — the label
is carried by the name, the reference and the reserved phone range instead, and the run is confined
to a database whose name matches the disposable pattern.

### Browser results — 8 checks, all passing

1. **Real workforce session** — signed in through the normal login form.
2. **Found from the Customers menu by BUSINESS NAME** — `B02 Synthetic Tier One Traders` typed into
   the directory search returned the business row and opened Customer 360 on that business.
3. **Found from the Customers menu by BUSINESS REFERENCE** — `b02-tier2-eligible` did the same.
4. **Unverified-phone draft refused, with reason and next action, and still DRAFT** —
   `PATCH /api/v1/customers/:id` refused `400`; staff were told:
   _"This customer was not activated. Activation needs one verified primary phone number, and this
   customer does not have one yet. Next action: open Personal information & contact, send the
   one-time code to the primary phone and verify it, then activate again from this screen. Nothing
   was changed — the customer is still DRAFT."_ The server record and the re-opened screen both said
   `DRAFT`, and the Activate action stayed available for the retry. Screenshot `05`.
5. **Tier 1 activation, every view agreeing** — `Ready to activate` → `PATCH` → `200 ACTIVE`;
   immediate screen: chips `Active`, review `Activated`, **Staff activation `Complete`**,
   **financial activity `Yes`**, **still owed by the customer `Wallet setup`**, no Activate action,
   readiness card `Onboarding complete`. Hard refresh: identical. Fresh authorized session:
   identical. `GET registration-review`: `customerStatus=ACTIVE`. `0` wallets. Screenshots `06`–`09`.
6. **Tier 2 activation, every view agreeing** — the same sequence at Tier 2 (its own approved profile
   and ceiling). Screenshots `10`–`13`.
7. **Staff activation alone created no wallet and no customer credential** — before the run:
   wallets `0`, transaction PINs `0`, customer sign-ins `0`, claim-issued credentials `0`; after both
   activations the staff wallet read returns `0` wallets for each customer.
8. **The same claim read from the rows, not from the staff API** — the driver queries the disposable
   database directly before and after the run. Both activated customers end with `0` wallet rows,
   `0` transaction PINs, `0` `customer-api` sessions and `0` `customer-api` credentials, `ACTIVE` in
   the `customers` row, and each gained exactly **one** active `TIER_DEFAULT` class assignment and
   exactly **one** `STATUS_UPDATED` audit row. The refused draft gained no audit row, no class
   assignment, and is still `DRAFT`.

The audit and assignment counts are measured as a **delta against a pre-run baseline**, because the
fixture is deliberately re-runnable: `rewind()` returns a previously activated customer to `DRAFT`
and deactivates its assignment but keeps its audit trail — that history is the point of an audit
trail, so absolute counts drift by one per re-run while the behaviour under test does not.

The driver also asserts the review panel is read at least twice per customer (proving the dependent
panels were re-read, not left stale), that no page error occurred, and it fails rather than skips if
any of it is missing.

## 5. Tests pinning the behaviour

`apps/admin-web/__tests__/customer-registration-review-panel.test.tsx` (5 new cases):
lifecycle status — not `activatable` — is the decision; an ACTIVE customer never reads
`Ready to activate`; the customer-owned wallet step is reported separately from activation blockers;
financial eligibility is answered independently; a genuinely blocked draft stays blocked and names
what must be resolved.

`apps/admin-web/__tests__/customer-360-workspace.test.tsx` (3 new cases): the unverified-phone
refusal names the phone reason and the next action and never the generic lifecycle sentence; a
non-phone `400` keeps the lifecycle wording rather than blaming the phone; activation refreshes the
dependent panels, removes the Activate action and keeps Suspend.

Full suites: `apps/admin-web` **1175 passed / 7 skipped** (`npm test`), backend `npm run build` and
`tsc --noEmit` clean.

## 6. Scope and coordination

Touched files (all administrative-web surfaces and B02-owned tooling):

- `apps/admin-web/src/screens/authenticated/CustomerRegistrationReviewPanel.tsx`
- `apps/admin-web/src/screens/authenticated/Customer360Workspace.tsx`
- `apps/admin-web/src/screens/authenticated/customer-registration-review.css`
- `apps/admin-web/src/screens/authenticated/customer-management.css`
- the three test files above
- `scripts/b02-activation-fixture.ts`, `scripts/b02-activation-browser-acceptance.cjs`
- `docs/integration/evidence/b02-activation/`, this document

No file from Arena 12's draft #64 or Arena 4's draft #62 was modified (their file lists are disjoint
from the above), and no backend, migration, lifecycle, tier, claim or authorization code changed.

## 7. Re-verification on the integration tree

Everything in §4 was re-run from scratch on a **merge of this branch onto the current integration
tip**, because two other streams landed in the same screens while this PR was open. The point of
this section is that the proof is not only true of a base commit that has since moved.

- Integration tip re-read immediately before merging: `b752d9223ff389fd68349d0ca3b6de5e71ddf5c3`
  (first-parent log: `0f7cce69` + "Merge pull request #64"). **The integration branch moved while
  this pass was running** (#64 landed mid-pass), so the tip was re-fetched and re-checked rather
  than assumed.
- Merge commit on this branch: `215ba0d94747e42cd32b935c66afd232ca5aa909`, tree
  `bc5c241f973ef98d3b3fdc99f1baded39de9cbfe`, parents `65db703b` (this branch) + `b752d922`.
  Conflict-free: `git diff --name-only` between the two parents touches **no** B02 file.

### The two cross-stream risks, and what was actually checked

Both of PR #64's changes that could plausibly have broken B02 are in the KYC review workspace, which
Customer 360 links into, and in `ApiError`, which the activation refusal path formats.

1. **`ApiError`/error formatting** — the refusal copy in §4 check 4 is produced by B02's own panel
   from the `400` message. It is re-asserted verbatim on the combined tree (check 4), so a change in
   how #64 surfaces errors would have failed the run. It did not.
2. **The Customer 360 → KYC handoff** — `onNavigate('kycQueue', customer.id)` →
   `ComplianceScreen mode="kyc" initialCustomerId`. A separate probe
   (`scripts/b02-kyc-handoff-probe.cjs`, evidence `kyc-handoff.json`, screenshot `14`) walks it in
   the real browser on the combined build: from Customer 360 on an **activated** Tier 1 record, the
   "Open KYC review" link still renders, the operational KYC workspace renders with the customer
   preselected, the back-to-customer affordance is present, and all eight KYC reads
   (`kyc-queue-summary`, `tier-reviews`, `/customers/:id/kyc`, `review-workspace/queue`,
   `review-workspace/customers/:id`, `.../tier3-upgrades`, `.../address-verification/evidence`,
   `.../address-verification/capabilities`) answer `200` with no page error — including the two
   address-evidence endpoints #64 added. Customer 360 on that record reads the true activation state
   against the post-#64 surface: **Staff activation `Complete` / `Activated. Lifecycle status is
ACTIVE.`**, lifecycle row `ACTIVE`, and a KYC summary card of `LEVEL_1 · APPROVED`.

### Results on the combined tree

- Fresh disposable database `monienaija_b02_disposable`, **181 migrations** executed, head
  `KycAddressEvidenceAndLifetime1785753601000` (i.e. the #64 migration set applied).
- Backend `npm run build` and `npx tsc --noEmit`: clean. Admin Web production bundle rebuilt.
- `B02 BROWSER ACCEPTANCE PASSED — 8 checks` (`b02-browser-result.json`).
- `PASS Customer 360 → KYC review handoff` (`kyc-handoff.json`).
- Screenshots `01`–`13` regenerated on the combined tree, plus `14-kyc-handoff-from-customer-360.png`.

### One issue found and fixed in the harness (not in the product)

The newly added row-level check initially failed on re-run: `Tier 1 must record exactly one
STATUS_UPDATED audit for this activation, got 2`. This was **not** a double write — the activation
wrote one row, and the second was the previous run's, preserved by `rewind()`. The assertion was
measuring an absolute total on a re-runnable fixture. The driver now reads the rows before it clicks
anything and asserts **deltas**, and additionally asserts `DRAFT` on all three records before the run,
so a fixture that failed to rewind fails loudly instead of silently skewing the counts. No product or
fixture behaviour was changed to make the check pass.

## 8. Operator wording, corrected after review of screenshots 05 and 07

The screenshots from §7 showed the three answers were still _inconsistent in vocabulary_, even
though each panel was individually true. Three defects, all presentation, all in the two B02 screens:

| #   | Defect                                                                                                                                                                                                                                  | Fix                                                                                                                                                                                                                                                                                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6   | The readiness card read **"Onboarding complete"** on an ACTIVE customer, directly above the review's **"Still owed by the customer: Wallet setup"**. One panel said everything was finished while another listed something outstanding. | Reads **"Staff activation complete"**, and names the open onboarding steps without implying the activation did not happen.                                                                                                                                                              |
| 7   | The requirements list was headed **"THE SAME LIST THE CUSTOMER SEES"** and included **"Account activated by MonieNaija"** — telling the customer to perform the one action only staff can perform, and the one already done             | Split into staff requirements and **"The customer's own steps"** (`data-testid="b02-customer-requirements"`). `account_active` is excluded from the customer's to-do list by `CUSTOMER_OWED_CODES`; the shared readiness service is still the single source and the order is unchanged. |
| 8   | The boundary note printed the raw route — _"The decision is taken on `PATCH /api/v1/customers/:id`"_ — to operators                                                                                                                     | Plain-language guidance: activation is taken via the **Activate** action on the Overview tab, is recorded in the audit trail and needs the lifecycle permission. No endpoint is rendered.                                                                                               |

No lifecycle, eligibility, claim, tier or authorization behaviour changed; no endpoint, payload,
migration or fixture changed. `customer.status` is still the only activation authority.

### Re-verification

Real Chromium against the disposable stack, rebuilt bundle:

- **`B02 BROWSER ACCEPTANCE PASSED — 8 checks`**, with four new assertions per activated customer:
  the readiness card is exactly `Staff activation complete` and never `Onboarding complete`; the
  staff activation step never appears in the customer's own list; the wallet step never appears in
  the staff list; and the guidance contains no `PATCH /api` string. All checked on the immediate
  view, after a hard refresh and in a fresh authorized session, and `readinessDetail`,
  `staffRequirements` and `customerRequirements` were added to the cross-view comparison.
- Draft refusal unchanged: same `400`, same copy, still `DRAFT`, Activate still offered.
- **KYC handoff probe: PASS** — 8 KYC reads, 0 failures.
- Admin Web: **1187 passed / 7 skipped**; `tsc --noEmit` clean; Prettier clean.

Screenshots `01`–`14` regenerated on this build. Google Drive copies replaced with the corrected set
(the superseded files were moved to trash so the shared folder holds only current material).

## 9. The activation summary states both outcomes

Reviewing screenshot `07` at `f2151442` found the heading was right but the text underneath still
contradicted the review beside it:

> **Staff activation complete**
> The customer is ACTIVE and **the onboarding workflow is complete**.
> Onboarding state: COMPLETED · **0 outstanding onboarding steps**

…while the review panel on the same screen read **"Still owed by the customer: Wallet setup"**.

The card was reading only `/onboarding-readiness` — the _onboarding workflow_ projection — which is
genuinely complete and genuinely has zero missing steps. The customer's claim step lives in the
registration review. Two truths from two endpoints, presented as if one refuted the other, and the
step count never said whose steps it was counting.

### Fix

The summary now combines the lifecycle decision with the customer's remaining step, derived from the
**same** `deriveStaffActivationReadiness(review).afterActivation` the review panel renders — no second
request, no second source of truth, so the two surfaces agree by construction:

> **Staff activation complete**
> Staff activation complete. The customer still needs to set up their wallet.
> Onboarding workflow (COMPLETED): 0 outstanding **staff** steps · 1 outstanding **customer** step

Every remaining count names whose steps it counts, and the old unattributed "outstanding onboarding
step" wording is gone. The customer phrase is built from the readiness result (`wallet` →
"set up their wallet"), so a different outstanding customer step would read as itself rather than as
a hard-coded wallet sentence.

### Re-verification

- Real Chromium, rebuilt bundle, disposable stack: **`B02 BROWSER ACCEPTANCE PASSED — 8 checks`**,
  with new assertions that the summary is exactly
  `Staff activation complete. The customer still needs to set up their wallet.`, that it never claims
  the onboarding workflow is complete, and that both counts are attributed. Asserted on the
  **immediate view after activation**, after a **hard refresh**, and in a **fresh authorized
  session** — `readinessCounts` was added to the cross-view comparison.
- `test/b02-readiness-detail` / `b02-readiness-counts` are the stable hooks.
- Admin Web: **1188 passed / 7 skipped**; `tsc --noEmit` clean.
- Lifecycle and eligibility behaviour unchanged.

### Not fixed here — recorded separately

The **"Unresolved class"** card beside **"STANDARD — Standard (TIER_DEFAULT)"** contradicts itself
the same way, but it belongs to the class-assignment surface, not B02. See
`docs/verification/B02-FOLLOW-UP-UNRESOLVED-CLASS.md`.

## 10. Final combined-build review (integration tip `7026f01d`, includes #69)

Final review of head `a637fe75` against the integration branch as it stands, built and tested in an
isolated checkout rather than the working tree.

- **Head reviewed:** `a637fe75a7b6a98fc427a290f6c9103f1a5a860c`
- **Base:** integration tip `7026f01de4e3e28d87a14198d1292e932adc3818` (was `b752d922` when §7 ran;
  #69 landed since)
- **Combined merge:** `9f72f80d`, **tree `ff41c9e6a33c6f424e47b5478576d24ffb5a6270`** — conflict-free.
  #69 rewrites `ComplianceScreen.tsx` and `Tier3AddressReviewPanel.tsx`, i.e. the KYC surface this
  branch hands off into, but it touches no B02 file.
- **Database:** fresh `monienaija_b02_final_disposable`, **181 migrations**, head
  `KycAddressEvidenceAndLifetime1785753601000`. Backend build + both `tsc --noEmit` clean.

### Results

- **`B02 BROWSER ACCEPTANCE PASSED — 8 checks`** on the combined tree: unverified-phone refusal,
  Tier 1 and Tier 2 activation, hard refresh and fresh authorized session, and the row-level
  no-credential proof. The visible summary on both tiers reads
  `Staff activation complete. The customer still needs to set up their wallet.` with
  `0 outstanding staff steps · 1 outstanding customer step`.
- **`PASS Customer 360 → KYC review handoff`** — the same customer is preselected, the back-link is
  present, and all eight KYC reads answer `200` against the post-#69 panel, including the two
  address-verification endpoints.

### Visible change versus the reviewed walkthrough

Exactly one screen changed: **`14` (the KYC handoff)**. #69 rewrote the Tier 3 address-evidence
section, which now reads with its own headings and actions — `Address provider route: Unavailable —
no active address verification provider`, `Approved evidence lifetime: NOT APPROVED — new checks
blocked`, and the "a Compliance approver (not the submitter)" note with an `Audit details` toggle.
The customer remains scoped (`Customer UUID` prefilled, 8 scoped reads) and the handoff still works.

Screens `05`–`13` are **visibly unchanged**: the text fields captured for every answer, badge,
readiness line and count comparison are byte-identical to the `a637fe75` run. Their PNG bytes differ
only because the fixtures allocate fresh UUIDs and timestamps per database, which appear in the
records on screen. No new screenshots were uploaded for them, per instruction.

### Still tracked separately

The **"Unresolved class"** versus **"STANDARD — Standard (TIER_DEFAULT)"** discrepancy is unchanged
and remains out of scope here — see `docs/verification/B02-FOLLOW-UP-UNRESOLVED-CLASS.md`. No file
touched by this branch relates to class assignment.

### Harness notes (no product impact)

- The isolated checkout needed `.env` copied in and the root + `apps/admin-web` `node_modules` linked
  before migrations/build would run; a worktree does not inherit either.
- `revert` of the generated `fixture.json` after seeding points the driver at the _previous_
  database's customer IDs. The fixture is idempotent by `reference`, so re-seeding rewrites the file
  with the correct IDs — which is what the final run used.

## 11. Integration advanced again during the exact-head CI review

While the exact-head CI run for `f3e175f5` was being dispatched, `arena/5-main-web-integration` moved
from `7026f01d` to **`a753867b`** (#67, "Fees: review, independently apply, and reopen the exact
rule"). Because the browser evidence in §10 was taken against `7026f01d`, the affected checks were
re-run against the new tip rather than assumed to still pass.

- **Branch head (unchanged):** `f3e175f59e53de994fb11b0c30bd2b98a7cc67ae`
- **Delta from the browser-tested commit `a637fe75`:** the verification document only — 52 added
  lines, 0 removed, no source, test, fixture or script file. Nothing the browser exercises changed.
- **New integration tip:** `a753867b325cf220ecbbb15ad9a3de2df14c0f87`
- **New combined merge:** `c77dd0ea`, **tree `2d799d863d0ccb8b3a9972355dd39ba4d9130675`** — conflict-free.
  #67 enters 54 files; **none** of them is a B02 screen, script or evidence file.

### Why this needed a re-run rather than an argument

#67's `App.tsx` change wraps the **entire authenticated tree** in a `FeeReferenceBoundary`:

```tsx
return isAuthenticated ? (
  <FeeReferenceBoundary>
    <Layout />
  </FeeReferenceBoundary>
) : (
  <LoginScreen />
);
```

Every B02 screen now renders inside it. The boundary only intercepts `#fee/proposal/…` and
`#fee/rule/…` hashes and otherwise returns its children unchanged, so overlap in file paths was never
the question — the question was whether the wrapper perturbs B02's screens and its handoff.

### Result on `a753867b`

- Fresh `monienaija_b02_a753_disposable`, **181 migrations**, head
  `KycAddressEvidenceAndLifetime1785753601000`; backend build and both `tsc --noEmit` clean.
- **`B02 BROWSER ACCEPTANCE PASSED — 8 checks`** — refusal, Tier 1, Tier 2, hard refresh, fresh
  authorized session, row-level no-credential proof.
- **`PASS Customer 360 → KYC review handoff`** — same customer preselected, back-link present, 8 KYC
  reads `200`.
- **No visible change:** every captured text field (badge, activation answer, financial answer,
  outstanding, lifecycle, readiness headline/detail/counts, customer requirements, boundary note,
  Activate presence) is **identical** to the `7026f01d` run in §10. No new screenshots were uploaded.
