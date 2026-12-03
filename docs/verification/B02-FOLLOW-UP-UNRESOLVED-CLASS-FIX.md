# Arena 1 — Customer class labels: one effective class, stated once, everywhere

**Status:** fixed on `arena/e65d6cbb-monienaija`. Draft PR open, unmerged.
**Base:** integration tip `a58454d0c1164912252eccde715fe8cc50ead0cf` (merge of PR #70).
**Spec:** `docs/verification/B02-FOLLOW-UP-UNRESOLVED-CLASS.md`.

## The reported defect

On one Customer 360 Overview, for the same customer in the same response:

- **Class of service** card: `Unresolved class`.
- **Registration review**, a few centimetres below: `Customer class: STANDARD — Standard (TIER_DEFAULT)`.

## Root cause (confirmed live, not inferred)

Two surfaces answered two different questions through two different resolution paths.

| Surface | Reader | Precedence |
| --- | --- | --- |
| Class of service card | `GET /internal/customers/:id/class` → `CustomerClassResolverService.resolveOuter` | live `customer_class_assignments` row **only** |
| Registration review | `GET /internal/customers/:id/registration-review` → `CustomerActivationReadinessService.resolveEffectiveClass` | live assignment **then** the APPROVED tier default for the verified tier |

A customer that is tier-approved but not yet activated has **no assignment row** — activation is what
commits one (`CustomerService.assertActivationConfigurationInManager`). So the card had nothing to
resolve while the review had the approved tier default, and each surface was correct about its own
question. The card's "nothing selected" state was written in the customer's own vocabulary
(`Unresolved class`), which reads as a contradiction.

The same defect existed in the positive case too: for a customer with a class in force, the card
printed a bare `Premium (PREMIUM)` with no statement of **where the class came from**, so an
operator could not tell a staff decision from a tier default.

## Why the fix is not in `resolveOuter`

`resolveOuter` is the contract Arena 3 consumes for limit `SEGMENT` targeting and approved class
pricing, and `assignInManager` reads the live assignment row for `expectedVersion` optimistic
locking. Adding a tier-default fallback there would return a phantom row
(`assignmentId: ''`, `assignmentVersion: 0`), corrupting that contract. The projection is therefore
a **separate read** (`resolveEffectiveInManager`), and `resolveOuter` is unchanged.

## What changed

1. **`CustomerClassResolverService.resolveEffectiveInManager` / `resolveEffectiveOuter`** — the
   staff-facing projection: live assignment first, then the APPROVED tier default for the verified
   tier. It reuses `isUsableCustomerClass` for the usability predicate (the tier-default service's
   own reader locks `FOR UPDATE`, which is wrong for a read-only projection, so the unlocked read
   mirrors its predicate instead of calling it). `null` when neither step resolves.
2. **`GET /internal/customers/:id/class`** now returns that projection, and additionally reports
   `resolution` (`ASSIGNMENT` | `TIER_DEFAULT`) and `explicitStaffAssignment` (true only for
   `MANUAL` / `SWITCH` / `BACKFILL`). Permissions are unchanged (`customer.view`, same principal
   types); the route is still a read.
3. **`CustomerClassAssignmentPanel`**:
   - headline names the **effective class and its provenance** —
     `Currently: Standard (STANDARD) — tier default`;
   - a second line states **who** put it in force — for a tier default,
     "Applied automatically from the approved tier default. Staff have made no explicit assignment
     for this customer.";
   - `Unresolved class` is kept **only** for the genuine case, worded
     `Unresolved class — no class is in force for this customer`;
   - the control's placeholder is now `No class selected for reassignment`, so the selector speaks
     about the control rather than about the customer;
   - a final sentence answers the operator's real question — **whether any action is needed on
     class assignment**:
     "No action needed for class assignment: the tier default applies automatically, and it is what
     activation will commit. Reassign the class only if this customer needs a different one." when
     the class comes from the tier default; "No action needed for class assignment: this class was
     chosen deliberately and is in force." for an explicit assignment; and "Action needed for class
     assignment: assign a class before this customer can transact under a configured class." only
     for the genuinely unresolved state. Every variant names its scope, because a bare
     "No action needed" reads as "nothing is left to do for this customer" when it only ever meant
     "this customer's class is settled".
4. **Refresh coupling.** Verification found a live second route to the same contradiction: a staff
   switch made on the card updated the card while the registration review kept the previous class
   until the page was left and re-entered. The panel now reports an accepted change upwards
   (`onClassChanged`), and `Customer360Workspace` reloads the panels that resolve the class — the
   same mechanism already used for lifecycle and verification changes. A refused switch deliberately
   does **not** claim a change.

5. **The tier-default flag now says what it means.** The review used to append
   `· Eligible for verified tier` / `· Not eligible for verified tier` to the customer's class,
   which reads as a verdict on the customer. It is not one. `prioritise`/`resolve` in
   `CustomerEffectiveConfigurationService` computes `eligibleForVerifiedTier` from a single
   question: *is this class the `APPROVED` row of `customer_tier_default_classes` for the
   customer's verified tier?* It is `null` when the tier is outside `LEVEL_1..LEVEL_3` or when the
   tier has no mapping row at all, and it is computed only for display. A repo-wide search finds
   **no other reader** — nothing in financial eligibility, activation readiness, permissions,
   `resolveClassCode`, limit SEGMENT targeting or transaction admission consumes it, and
   `customer_tier_default_classes` is read for enforcement only to *choose* a tier default and to
   commit it at activation. Customer classes are documented as independent of KYC tier
   (`1785753600805-CreateCustomerClasses`), and a class the flag marks as non-default is still a
   fully usable class: `resolveClassCode` passes any `enabled`/`ACTIVE`/`CONFIGURED` class
   straight into `segmentCodes` for limit targeting. So the flag is a **tier-default statement, not
   a restriction**, and it is now worded as one:
   `· The approved tier default for this tier` / `· Not the approved tier default for this tier`,
   with `null` staying silent rather than guessing. Because it is a tier-default statement it is
   also **not** an action item — the customer's class needs no attention in either case, which is
   exactly why step 3 scopes its "no action needed" to class assignment rather than to the record.

Deliberately unchanged: class resolution precedence, assignment/permission enforcement
(`customer.manage_classes`, read-only principal refusal, `expectedVersion` locking), the audit
event, activation readiness, eligibility and lifecycle behaviour. No migration.

## Verification

Real Chromium (`HeadlessChrome/153`) against the production Admin Web bundle and the real Nest
application on a **disposable PostgreSQL** database (`monienaija_class_disposable`, 181
migrations), with three subjects built through real product paths:

| Subject | Record | State |
| --- | --- | --- |
| tier default | `cls-tier-default` | ACTIVE, tier `LEVEL_1` approved, **no** assignment row — class only from the approved tier default |
| explicit | `cls-explicit` | ACTIVE, staff switched to `PREMIUM` through `POST .../class` |
| none | `cls-none` | no assignment row and no applicable tier default — genuinely unresolved |

Before (base source, `pre-fix-repro.json`):

| Subject | Card | Review |
| --- | --- | --- |
| tier default | `Unresolved class` | `STANDARD — Standard (TIER_DEFAULT)` |
| explicit | `Premium (PREMIUM)` | `PREMIUM — Premium (SWITCH)` |
| none | `Unresolved class` | `No class assigned` |

After (`result.json`, each record reopened and re-read):

| Subject | Card | Review | Action guidance on the card |
| --- | --- | --- | --- |
| tier default | `Currently: Standard (STANDARD) — tier default` | `STANDARD — Standard (TIER_DEFAULT) · The approved tier default for this tier` | `No action needed for class assignment` — tier default applies automatically |
| explicit | `Currently: Premium (PREMIUM) — staff switch` | `PREMIUM — Premium (SWITCH) · Not the approved tier default for this tier` | `No action needed for class assignment` — chosen deliberately |
| none | `Unresolved class — no class is in force for this customer` | `No class assigned` | `Action needed for class assignment: assign a class` |

Reopen agreement: every subject returned byte-identical text on the second visit. Zero page errors.
The browser check also asserts the action guidance, so a card that names a class yet implies action
is needed (or vice versa) fails the run.
An in-place switch from `PREMIUM` to `BUSINESS` moved **both** sections together
(`... — staff switch` ↔ `BUSINESS — Business (SWITCH)`), which is the regression that step 4 fixes.

### Test runs

- Admin Web unit suite: **121 suites passed, 1 skipped; 1274 tests passed, 7 skipped** — includes
  8 tests in `apps/admin-web/__tests__/customer-class-assignment.test.tsx` (tier default named and
  attributed, explicit assignment attributed to staff, unresolved kept for the genuine case, the
  action guidance per state and **scoped to class assignment**, switch triggers reload, refusal
  does not) and a new review-panel test pinning the tier-default wording: a non-default class must
  read `Not the approved tier default for this tier`, the old `Not eligible for verified tier`
  string must be gone, the panel must never say `ineligible` / `must be reassigned`, and `null`
  stays silent.
- Backend unit suite: **326 suites, 3811 tests passed**.
- PostgreSQL integration: `customer-class-http` **3/3** (new test asserts the `/class` answer and
  the review's `defaults.customerClass` agree for the same customer, and that `null` is returned
  only when neither step resolves), `customer-class`, `customer-class-route-policy`,
  `customer-tier-default-approval`, `customer-class-backfill` **28/28**,
  `v1-customer-onboarding-02/03` **25/25** — activation behaviour unchanged.
- `tsc --noEmit` clean in both projects; `nest build` and `vite build` clean.

### Reproduce

```
# disposable database, real stack, production bundle
DB_NAME=monienaija_class_disposable CLASS_FIXTURE_CONFIRM=disposable-database \
  CLASS_ADMIN_EMAIL=... CLASS_ADMIN_PASSWORD=... node scripts/class-labels-fixture.cjs
B02_BASE_URL=http://127.0.0.1:4801 CLASS_ADMIN_EMAIL=... CLASS_ADMIN_PASSWORD=... \
  node scripts/class-labels-browser-check.cjs          # add --repro to record without asserting
```

Both scripts take credentials from the environment only; no credential is committed.

## Residual note for the owning stream

`GET /internal/customers/:id/class/history` still lists only assignment rows, so for a
tier-default-only customer it reads "No assignments recorded" while the headline names a class.
That is truthful — no assignment exists yet — but it is the same decision-state/effective-state
split in a different vocabulary. Recorded here rather than changed, to keep this PR to the reported
defect.
