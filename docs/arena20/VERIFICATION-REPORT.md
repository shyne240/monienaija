# Arena 20 — Bounded Verification Report: Bank Identity & Saving (v2)

Date: 2026-12-13 · Branch `arena/3be49e6b-monienaija` (base
`4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`, working tree `8322d2a4`,
uncommitted — nothing pushed, merged, or deployed).

Scope: seven-point bounded verification of the approved v2 implementation
(identity = owner + canonical bank code + account number; non-bank namespace
unchanged; constraints/service validation agree; duplicate resolution on full
identity with name-only 409 mapping; saving never touches eligibility/status;
Save OFF never unsaves; no automatic merge/delete; no invented bank records).
Bank confirmation/execution remained disabled throughout.

## 1. Backfill evidence — intent-gated; unknown rows unclassified

- Source scan found exactly three `CREATED` history writers; all record
  metadata `{type, reference}` only. Generic creation history proves creation,
  **not** saving intent — so it cannot classify rows.
- Migration `1785753601400` backfills only rows whose `CREATED` history carries
  an explicit intent marker (`metadata.saved = true`). No pre-v2 writer emits
  it → **zero pre-existing rows backfilled, by design.** All pre-existing rows
  stay `saved_at = NULL`. Nothing cleared, merged, deleted, or reclassified;
  no existing Saved entry silently removed.
- Isolated test 6.1 proves both directions: bare-CREATED → NULL, unknown →
  NULL, marker row → backfilled (mechanism), unknown-count reported, status and
  verification intact.
- **Compatibility impact → owner decision:** legacy rows read `saved = false`;
  user-visible impact today is **zero** (no consumer filters on `saved` — full
  inventory in the companion Compatibility Decision Note). Grandfathering and
  intent inference are explicitly **not** performed.

## 2. Saving PATCH — owner-scoped, structurally preference-only

- New service primitive `setSavedPreference({type, id}, beneficiaryId,
  {saved, actor, version?})`: signature cannot carry status or verification
  fields; owner-scoped WHERE; `pessimistic_write` row lock (also added to
  `updateBeneficiary`'s lookup so preference and status writes serialize);
  no-op when unchanged; `SAVED_UPDATED` audit only; 404 missing/deleted; 409
  stale version.
- Dedicated routes `PATCH …/:beneficiaryId/saved` `{saved, version?}` on
  customer-me and agent-me reject any other field with 400.
- Existing status clients preserved: the me-surface PATCH status path still
  uses `updateBeneficiary` unchanged (saved rides along only when a status
  change is present); saved-only requests delegate to `setSavedPreference`.
- Isolated test 4.7 (both orders, `Promise.allSettled`): both operations
  fulfilled, **both effects persist** (status → SUSPENDED and the saved toggle
  applied), version 1 → 3, `verified` untouched.

## 3. Migration integration — exact available revisions

Chain target: 1301 → 1302 → 1303 → 1400 → 1401. Full provenance in the
companion Migration Provenance note; summary:

- **1301** `CustomerOneToOneNotifications1785753601301` at owner-stated
  revision `aa6e7069` — **confirmed** (blob `99a80b2c…410b3c`), including its
  required companion `notification-defaults-v3.ts` (blob `fa6a3e90…`), placed
  only in the isolated checkout.
- **1302** `WorkforceRoleAssignmentSlotGovernance1785753601302` from Arena 18's
  branch tip (blob `6af6b584…` = fix `45ad1af8` + CI-format-only `5e0d056a`).
- **1303 — unavailable in the refs inspected during this verification** (all
  refs fetched first; filename scans of every ref and of full history found no
  match). **Arena 23 reports 1303 as unpublished work.** No substitute or
  invented migration was created. Therefore **full combined-lineage acceptance
  of 1301 → 1302 → 1303 → 1400 → 1401 remains OPEN**, pending 1303's exact
  revision.
- **1400 / 1401** — this branch's additive migrations.
- Isolated combined checkout (detached `8322d2a4`, fresh disposable database,
  dropped after): `migration:show` 189 pending → `migration:run` **exit 0**
  (1301, 1302, 1400, 1401 executed in one transaction; 1401 VALIDATE after
  1400 NOT VALID) → re-show **0 pending, 189 executed = 189 files**; inventory
  order `1300 → 1301 → 1302 → 1400 → 1401`; timestamps unique 189/189; zero
  rows for the 1303 slot.
- Collision scan: all refs contain only `{1301, 1302}` in the
  `17857536013xx/14xx` range besides this branch's `1400/1401`; Arena 18 adds
  exactly `{1301, 1302}` beyond this branch; nothing exists between `1302` and
  `1400` on any inspected ref.

## 4. Affected integration suites — disposable databases

Fourteen affected suites, per-suite disposable databases on the loopback test
instance (shared/production never touched). Full detail in the Test Summaries
note.

- Run 1 (`r50ecfe667339`): **12 passed, 1 failed, 1 skipped** — the failure
  was the migration-catalogue tail assertion (newest was `1300`, now `1401`;
  expected consequence of adding published migrations), the skip was a
  pre-existing env-gated suite. 0 memory failures, 0 timeouts, 0 crashes.
- Fix + targeted re-run (`r094db8c0f267`, specific cause: assertion fix +
  enabling the gated suite): **2 passed, 0 failed, exit 0**.
- **Net: all 14 affected suites pass.** No broad rerun was performed.

## 5. Bank-creation history/audit — actual HTTP transaction

Isolated describe 9 (all pass):

- **9.1** real `POST /api/v1/customers/me/banking/beneficiaries/bank-accounts`
  → 201, with beneficiary row + `CREATED` history + audit
  (`previous_values` NULL, `new_values.bankCode/accountNumber`) persisted
  together.
- **9.2** failure inside the persist transaction (directory check passes; the
  directory row is removed during the mocked enquiry → FK violation at the
  insert) → ≥500 and **zero rows, zero histories, zero business audits**
  survive; counts unchanged. The authorization layer's `ALLOWED` decision
  audit survives by design (written before the handler, outside the business
  transaction) and is asserted as such.
- **9.3** replay after failure succeeds **exactly once** (1 row / 1 history /
  1 audit); a second identical POST → 409; counts stay 1 / 1 / 1.

## 6. `saved_at` on rollback — preserved

Migration `down()` retains `saved_at` (conflict gate fires first; only
identity objects are dropped). Verified by isolated test 8.2: full down/up
roundtrip leaves `saved_at` intact. Nothing was dropped; no export was needed
because no data-lossy operation was performed.

## 7. Protected credential files — hashes, not mtimes

`sha256sum -c docs/arena20/handoff/arena23-credential-files.sha256` →
**16/16 OK**. `git diff --stat` across the same 16 paths shows only Arena 23's
recorded work (14 tracked files, +579/−123; compat suite untracked as
recorded) — **zero modifications from this task.** Credential source and
patches remain in the authorized workspace/GitHub only; they were not
published to Drive.

## 8. Verification totals and gates

- Isolated: **2 suites / 39 tests PASS**, exit 0.
- Unit: `customer-beneficiary.service.spec` **5/5 PASS** (targeted re-run).
- Integration: **14/14 affected suites passing** across two runs.
- Combined migrations: exit 0, pending 0.
- Static: `tsc --noEmit` 0 errors, ESLint 0 errors, Prettier clean.

## 9. Standing prohibitions honored

No push, no merge, no deployment, no APK distribution, no bank/financial
execution, no shared/production database migration or query, no broad test
reruns, no grandfathering of legacy beneficiaries, no inferred saving intent,
no invented migration for the unavailable 1303 slot. Evidence labels and the
round-3 fixture classification remain unchanged.

## 10. Open items for the owner

1. **Backfill classification** (see Compatibility Decision Note): accept
   legacy `saved = false`, supply an authoritative intent source, or — only
   with explicit new approval — revisit grandfathering.
2. **Full combined-lineage acceptance** of 1301 → 1302 → **1303** → 1400 →
   1401 remains open until 1303's exact revision is provided (Arena 23:
   unpublished work).
3. Any future `saved`-filtering change to the Saved surfaces must follow the
   consumer inventory in the Compatibility Note, one consumer at a time, with
   explicit approval.
