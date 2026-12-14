# ARENA 20 — Bounded proposal (v2, corrected): bank recipient identity (bank + account) and separate saving preference

**Status: PROPOSAL ONLY — nothing in this document has been applied. No migration has run, no schema
column has been added, no API field has been changed. Approval is required before any step executes.**

**Revision note (v2):** supersedes v1. Corrected per owner review: (1) identity is enforced on
**every future write**, not merely preflighted once; (2) index locking and migration-runner
behavior stated as they actually are (no non-blocking claim, no per-statement-resume claim);
(3) uniqueness reviewed **across beneficiary types** with explicit intended behavior and
type-safe duplicate lookups; (4) rollback corrected to the old index's real scope (all live
types, all statuses, no automatic merge/delete); (5) the saving-preference backfill claim is
now qualified and must be dataset-verified, and the `saved_at` rollback is documented as
data-lossy rather than unconditionally safe.

Companion to `DESIGN-RECONCILIATION.md` §4. Two independent decisions are proposed here:

1. **Bank recipient identity** must be `(bank, account number)` — account-number-only uniqueness is an
   implementation blocker for the approved To Banks journey (the same account number at two different
   banks is a legitimate, distinct destination). Identity uses an **authoritative canonical bank
   identifier only** — never a display name.
2. **Saving preference must be separate from beneficiary eligibility/status.** A transfer whose Save
   option is off must **never** suspend, deactivate, or otherwise alter an existing saved beneficiary.
   (The previously observed "Save OFF → SUSPENDED after success" behavior is explicitly rejected and
   must not be implemented.)

---

## Part A — Bank + account identity (bounded, additive migration)

### A.1 Current state (verified against migrations, entity and services)

- `src/migrations/1785753600013-CreateCustomerBeneficiaries.ts` creates
  `uq_customer_beneficiaries_customer_destination`:
  `UNIQUE (customer_id, normalized_destination_identifier) WHERE deleted_at IS NULL` — no
  `beneficiary_type` or institution component. Two bank rows with the same account number for the
  same customer collide even when the banks differ. The predicate excludes **only** `deleted_at`:
  it therefore also constrains `SUSPENDED` and `PENDING` rows, and covers **every** beneficiary
  type (`INTERNAL_CUSTOMER`, `BANK_ACCOUNT`, `MOBILE_MONEY`, `CASH_AGENT`, agent-lane rows).
- `destination_institution VARCHAR(200)` exists and is **nullable**. What is actually written:
  - `BankBeneficiaryCreationService.persistBeneficiary` (G10/G11) inserts the **canonical
    directory code** (`bank.bankCode` from `BankingDirectoryService.findOneByCode`, after
    `trim().toUpperCase()` and `^[A-Z0-9]{3,20}$` shape check; creation additionally requires
    `status='ACTIVE'` and `nip_supported=true`). This path is already identity-correct.
  - `createResolvedWalletBeneficiary` inserts the constant `'MONIE_NAIJA'` for internal wallet
    rows (not a bank; exempt from bank-identity enforcement).
  - The generic path (`customer-beneficiary.controller` →
    `customer-beneficiary.service.createBeneficiary` via `CreateCustomerBeneficiaryDto`) accepts
    **any** `beneficiary_type` including `BANK_ACCOUNT`, and `destinationInstitution` is an
    optional **free-text field ≤200 chars with only length normalization** — no directory check,
    no shape check. **This is the identity hole**: a display name or arbitrary text can be stored
    as the institution of a `BANK_ACCOUNT` row.
- The authoritative directory is the `banks` table
  (`src/migrations/1785753600003-CreateExpandedFinancialProducts.ts`):
  `uq_banks_bank_code UNIQUE (bank_code)` + `chk_banks_code CHECK (bank_code ~ '^[A-Z0-9]{3,20}$')`.
  `bank_name` / `short_name` are presentation fields served by
  `BankingDirectoryService.listForSelfService` — **display names are never identity**.
- Duplicate detection today (three sites, none type-scoped):
  1. `customer-beneficiary.service.ts` wallet create — `findOne({ ownerId, normalizedDestinationIdentifier })`
     (≈L96);
  2. `customer-beneficiary.service.ts` generic create — `findOne({ customerId, normalizedDestinationIdentifier })`
     (≈L237);
  3. `bank-beneficiary-creation.service.ts` — raw SQL
     `WHERE customer_id=$1 AND normalized_destination_identifier=$2 AND deleted_at IS NULL`
     (no type, no institution);
  all answer `409 "A beneficiary for this destination already exists"`, and the catch-all
  unique-violation handlers conflate destination collisions with reference collisions.
  `normalized_destination_identifier` is normalized as trim + lowercase + strip of
  spaces/parentheses/hyphens (`normalizeDestination`, service ≈L744).
- In-repo precedent for type-scoped bank identity: the legacy `beneficiaries` table carries
  `uq_beneficiaries_duplicate UNIQUE (customer_id, bank_code, account_number, type)` and
  `chk_beneficiaries_bank_code CHECK (bank_code ~ '^[A-Z0-9]{3,20}$')` (migration 0003).

### A.2 Intended behavior and enforcement on every future write (not a one-time preflight)

**Intended identity (defined):**

- **Canonical bank identifier** = `banks.bank_code` (institution-governed, unique, shape-checked).
  `bank_name`, `short_name`, account-name text and any caller-supplied prose are presentation
  only and can never serve as identity or as part of a uniqueness key.
- **Two identity namespaces per owner:**
  - `BANK_ACCOUNT`: identity = `(owner, bank_code, normalized account number)` — index B;
  - every non-bank type combined: identity = `(owner, normalized identifier)` — index A
    (unchanged from today's behavior inside that set).
- **Cross-namespace sharing is permitted and intended**: an internal-wallet receiving number may
  equal a bank account number for the same owner; they are different destinations and must not
  collide. Same-namespace behavior (same bank + same account → 409; same non-bank identifier →
  409) is unchanged.

**Continuous enforcement (the preflight alone is explicitly insufficient):**

1. **Database, every write:** add a stored generated column and two constraints so the schema
   itself refuses non-canonical bank identity on any insert/update path (raw SQL included):

   ```sql
   ALTER TABLE customer_beneficiaries
     ADD COLUMN destination_bank_code TEXT
       GENERATED ALWAYS AS (CASE WHEN beneficiary_type = 'BANK_ACCOUNT'
                                 THEN destination_institution END) STORED,
     ADD CONSTRAINT fk_customer_beneficiaries_bank_identity
       FOREIGN KEY (destination_bank_code) REFERENCES banks(bank_code),
     ADD CONSTRAINT chk_customer_beneficiaries_bank_identity_required
       CHECK (beneficiary_type <> 'BANK_ACCOUNT' OR destination_bank_code IS NOT NULL);
   ```

   - Non-bank rows generate `NULL` → FK vacuously satisfied (wallet constant never touches it).
   - `BANK_ACCOUNT` rows: `destination_institution` must be non-null **and** must equal an
     existing `banks.bank_code`; free text, display names, blank and `NULL` all fail.
   - Rollout: add the FK `NOT VALID` first (existing rows unchecked, **new writes already
   enforced**), remediate A.3 rows, then `VALIDATE CONSTRAINT`. The CHECK is added `NOT VALID`
   the same way if pre-remediation data exists.
2. **Service, every write path:** the generic create/update surfaces must, when
   `type = 'BANK_ACCOUNT'`, resolve `destinationInstitution` through
   `BankingDirectoryService.findOneByCode` and reject anything that is not an ACTIVE directory
   code (`400`), in addition to the schema constraints. The bank-beneficiary-creation path
   already performs this check and stays as-is. DTO gains an explicit pattern constraint
   (`^[A-Z0-9]{3,20}$`) so shape errors fail validation before any query.
3. **Existing rows (one-time, but as a gate — not as the control):** preflight query against the
   target dataset:

   ```sql
   SELECT id, customer_id, agent_id, destination_institution, created_at
     FROM customer_beneficiaries
    WHERE deleted_at IS NULL AND beneficiary_type = 'BANK_ACCOUNT'
      AND (destination_institution IS NULL
           OR btrim(destination_institution) = ''
           OR NOT EXISTS (SELECT 1 FROM banks b
                           WHERE b.bank_code = upper(btrim(customer_beneficiaries.destination_institution))));
   ```

   Expected `0` before `VALIDATE CONSTRAINT`. Each offending row is remediated by a reviewed
   step: re-derive the code from the creation-time audit/beneficiary-history record, or re-run
   the provider account enquiry and re-verify the beneficiary. **If only a display name exists,
   the row is not guessed into an identity** — it is re-resolved or held out of enforcement by
   explicit review. The disposable round-3 database was destroyed (see
   `FIXTURE-DEVIATION-RECORD.md`, preservation failure), so this query must run against the
   real target dataset before rollout; code review alone cannot certify row contents.

### A.3 Index change with the actual lock impact, runner behavior and deployment assumptions

```sql
-- (A) non-bank rows: identity stays account/identifier-only
CREATE UNIQUE INDEX uq_customer_beneficiaries_customer_destination_nonbank
  ON customer_beneficiaries (customer_id, normalized_destination_identifier)
  WHERE deleted_at IS NULL AND beneficiary_type <> 'BANK_ACCOUNT';

-- (B) bank rows: identity is bank + account number
CREATE UNIQUE INDEX uq_customer_beneficiaries_customer_bank_destination
  ON customer_beneficiaries (customer_id, normalized_destination_identifier, destination_institution)
  WHERE deleted_at IS NULL AND beneficiary_type = 'BANK_ACCOUNT';

DROP INDEX uq_customer_beneficiaries_customer_destination;
```

**Locking — stated as it actually is (v1's "non-blocking" phrasing was wrong):**

- Plain `CREATE INDEX` (no `CONCURRENTLY`) acquires a **SHARE lock on the table**: concurrent
  `INSERT`/`UPDATE`/`DELETE` are **blocked for the entire index build**; reads continue. The
  lock is held **until the enclosing transaction commits**.
- **Migration transaction behavior (verified in this repository):** `database.config.ts` does
  not set `migrationsTransactionMode`, and the TypeORM CLI default in the installed version is
  `transaction: "all"` (`MigrationRunCommand.js`: `dataSource.options.migrationsTransactionMode
  ?? "all"`); the local boot harnesses also run `runMigrations({ transaction: 'all' })`
  (`scripts/arena20-boot-api.cjs:163`, `scripts/b01-real-session-browser.cjs:120`). Therefore:
  **all pending migrations run in one transaction**, the SHARE locks above (and every lock taken
  earlier in the run) are held until that **single commit**, and any failure rolls back the
  **entire run** — no partial index state survives.
- **No per-statement resume exists and v1's claim of it is withdrawn.** On failure the whole
  run rolls back; a re-run re-executes the entire pending set from the first pending migration.
  The only idempotency available is at whole-migration granularity (and the p2p rehearsal script
  asserts exactly that: a second `runMigrations` returns `[]`).
- **`CONCURRENTLY` alternative (separate reviewed change, not part of this migration):** it
  cannot run inside a transaction (PostgreSQL rejects it in a transaction block), so it requires
  a runner path with transactions disabled (`-t none` / `transactional: false`); it takes
  `SHARE UPDATE EXCLUSIVE` (does not block writes) but can leave an **invalid** index behind if
  interrupted, which must be detected and dropped before retry. Do not mix it into this
  transactional migration.
- **Deployment assumptions:** the table is expected to be small (per-customer recipient lists),
  so the write pause equals a short index build — but that is an assumption to **measure**
  (`pg_total_relation_size`, row count) and schedule into a maintenance window, not a property
  to assert. Ordering inside the migration (create A, create B, drop old) keeps the old index
  present until both new ones exist; with `transaction: "all"` the ordering also means the old
  index is dropped in the same transaction that created the replacements.

### A.4 API compatibility and type-correct duplicate resolution

- **Request shapes unchanged.** `POST` create already carries `destinationInstitution`; no field
  is renamed or removed (it becomes *required and canonical* for `BANK_ACCOUNT` per A.2). `GET`
  list/projection fields are unchanged (`bankCode` continues to mirror `destination_institution`).
- **Every duplicate lookup becomes explicitly type-scoped** so it can never match — or return —
  the wrong type or wrong bank:
  - `BANK_ACCOUNT` lookups add `beneficiary_type = 'BANK_ACCOUNT' AND destination_institution = <canonical code>`;
  - non-bank lookups add `beneficiary_type <> 'BANK_ACCOUNT'`;
  - fetch-and-reuse (`409` → return existing row) keys on the **full identity tuple** of its
    namespace (bank lookups include the bank code; they can only ever return a `BANK_ACCOUNT`
    row of the same bank);
  - the same type filters apply to all three current lookup sites (service ×2, raw SQL ×1).
- **Error mapping:** unique-violation handlers distinguish which constraint fired
  (`uq_…_destination_nonbank`, `uq_…_bank_destination`, `uq_…_reference`) so a reference
  collision is never reported as a destination collision and vice versa.
- Outcomes: same bank + same account → `409` → existing fetch-and-reuse (response contract
  unchanged); same account + different bank → **no conflict**, second row created (the blocker
  this migration removes); bank identifier equal to a wallet identifier → **no conflict**
  (intended, A.2); non-bank duplicates → identifier-only, exactly as today. Error semantics,
  status codes, idempotency-key behavior and owner-binding triggers otherwise untouched.

### A.5 Rollback — corrected scope (v1 understated it)

- **The old index covers all live beneficiary types and all non-deleted statuses.** Recreating
  it therefore rejects **every** pair of live rows sharing `normalized_destination_identifier`
  — not only cross-bank pairs. The down-step conflict check must enumerate **all** categories
  the old index would refuse, across the whole table:

  1. bank rows with the **same account number at different banks** (permitted under B);
  2. **cross-type** pairs — a `BANK_ACCOUNT` row and any non-bank row with the same identifier
     (permitted by the A/B split, previously blocked);
  3. any same-identifier pair within a type that somehow exists (should be impossible under
     A/B, but the check must not assume it — the old index must be proven buildable, not
     presumed buildable).

  ```sql
  SELECT normalized_destination_identifier,
         array_agg(DISTINCT beneficiary_type ORDER BY beneficiary_type) AS types,
         array_agg(DISTINCT destination_institution) AS institutions,
         count(*) AS live_rows
    FROM customer_beneficiaries
   WHERE deleted_at IS NULL
   GROUP BY customer_id, normalized_destination_identifier
  HAVING count(*) > 1;
  ```

  (grouped per owner; expected `0` rows overall before the old index can be recreated.)
- **Suspending a row does not resolve a conflict.** The index predicate excludes only
  `deleted_at`, so `SUSPENDED` rows still occupy the unique key. "Suspend one of the pair" is
  **not** a remediation for rollback.
- **No automatic merge or deletion — ever.** The down migration aborts with the conflicting
  pairs listed; resolution is a reviewed human decision per pair (customer edits/retires one
  destination through governed flows, or the pair is accepted and rollback is forgone).
  Automatically merging or deleting beneficiary records to force the old index back is
  explicitly forbidden in every variant of this proposal.
- **Code-first rollback** (unchanged from v1): revert the service changes first — old code's
  identifier-only duplicate check keeps working against the new indexes; it may 409 on a
  legitimate cross-bank pair created in the window but never writes inconsistent data.
- Because Part B's `saved_at` (if approved) is independent, it does not affect this rollback —
  and vice versa (see B.5 for why Part B's rollback is **not** unconditionally safe).

### A.6 Regression tests (to be written with the migration; must pass before merge)

1. Same account number at **two different banks** → both rows persist, both list, both verify.
2. Same account number at the **same bank**, second create → `409`, fetch-and-reuse returns the
   existing row **of that same bank** (response shape unchanged).
3. Bank create whose identifier equals an existing **non-bank** row's identifier → permitted;
   non-bank create likewise permitted; each duplicate lookup returns only its own type
   (**wrong-type fetch is a test failure**).
4. `BANK_ACCOUNT` create with `destinationInstitution` as display name / free text / `NULL` /
   unknown code → rejected at DTO validation, service validation **and** schema (raw-SQL insert
   also fails) — four negative cases.
5. Migration pre-flight: seeded offending rows (blank, non-canonical, not-in-`banks`) abort
   `VALIDATE CONSTRAINT` / are listed by the A.2 query; after reviewed remediation validation
   succeeds.
6. Owner-binding trigger still blocks field mutation after creation (unchanged).
7. Soft-deleted row does not block re-creating the same (bank, account) destination.
8. Down migration: aborts while **any** category-1/2/3 pair above exists (including pairs
   involving `SUSPENDED` rows — the suspension case is an explicit test); succeeds only at zero
   pairs; a fixture asserting **no automatic merge/delete occurred** during the abort
   (row counts and ids byte-identical before/after the failed down run).
9. Client contract: `GET /customers/me/beneficiaries` and the banking list keep their exact
   field sets; `bankCode` still mirrors `destination_institution`.

---

## Part B — Separate saving preference (additive; transfers never touch eligibility/status)

### B.1 Problem

The table has no saving-preference field: `status` (`PENDING/ACTIVE/SUSPENDED/DELETED`), `verified`,
`nickname`, `deleted_at` only, and the list endpoints return **all** non-deleted rows. Any behavior
that encodes "not saved" as a status change necessarily corrupts eligibility — the rejected
"Save OFF → SUSPENDED after success" is exactly that corruption. A transfer must never suspend an
existing saved beneficiary because its Save option is off.

### B.2 Proposed schema change and the backfill claim — now qualified (v1 over-claimed)

```sql
ALTER TABLE customer_beneficiaries ADD COLUMN saved_at TIMESTAMPTZ;
-- Conditional, after verification (see below):
UPDATE customer_beneficiaries SET saved_at = created_at WHERE saved_at IS NULL AND <verified-rows>;
```

- Nullable, additive: no existing query breaks; `saved_at IS NULL` means "not saved" for
  post-change rows and "unverified legacy" until the backfill runs.
- **No status transition is part of this change.** `SUSPENDED` remains reserved for genuine
  eligibility suspensions decided by their existing governed paths.

**Verification of the v1 claim "every existing row came from an explicit save flow":**

- **Code-level audit (done):** production creation paths into `customer_beneficiaries` are all
  explicit API actions — customer wallet create (`customer-beneficiary-me.controller` →
  `createResolvedWalletBeneficiary`), agent wallet create (`agent-beneficiary-me.controller`),
  generic create (`customer-beneficiary.controller` → `createBeneficiary`), and bank create
  (`BankBeneficiaryCreationService.persistBeneficiary`). The partner funding-target service only
  **reads** beneficiaries (`getBeneficiary`) and does not create them. **However**, rehearsal and
  test harnesses also insert rows directly (`scripts/p2p-migration-rehearsal.cjs:74`, numerous
  `test/*.integration.spec.ts` fixtures).
- **Dataset-level verification (NOT done, and cannot be assumed):** the round-3 disposable
  database was destroyed (preservation failure, `FIXTURE-DEVIATION-RECORD.md`), and code review
  cannot prove what any target dataset contains. The claim is therefore **not** accepted as a
  blanket premise. Before the backfill runs on any dataset:

  ```sql
  SELECT beneficiary_type, reference, count(*), min(created_at), max(created_at)
    FROM customer_beneficiaries
   WHERE deleted_at IS NULL AND saved_at IS NULL
   GROUP BY 1, 2 ORDER BY 1, 2;   -- classify: API-created vs rehearsal/test-shaped rows
  ```

  plus a cross-check against `beneficiary_history` (`CREATED` actions and their actors).
- **Conditional backfill rule:** only rows **confirmed** to come from explicit save flows get
  `saved_at = created_at`. Rows that cannot be confirmed are left `NULL` and flagged for an
  owner decision on their meaning ("legacy/unknown — excluded from Saved" vs "legacy/unknown —
  included"), recorded in the migration notes. **The unverified blanket backfill from v1 is
  withdrawn.**

### B.3 API compatibility

- `POST` create gains optional `saveRecipient?: boolean`, **default `true`** (existing clients keep
  today's behavior without changes). `true` → `saved_at = now()`; `false` → `saved_at = NULL`.
  This is the transfer-flow Save toggle: **it only decides whether a newly created row is saved;
  it never modifies an existing row's `saved_at`, `status`, or `verified`.**
- `PATCH` (existing owner-bound field mutation path) gains optional `saved?: boolean` that touches
  **only** `saved_at` (set `now()` / `NULL`), bumping `version` like any other write. It cannot
  change `status`.
- List projections add one additive field: `saved: boolean` (`saved_at IS NOT NULL`). Existing
  fields are untouched.
- Saved section semantics: a recipient appears under **Saved** iff `saved = true AND status =
  'ACTIVE' AND deleted_at IS NULL`. Recent/eligibility/verification rules are unchanged.
- **Transfer execution never reads or writes `saved_at` as an eligibility condition** and never
  writes `status`. Save preference is presentation/bookkeeping only.

### B.4 Existing-data handling

- Run the B.2 verification, then the conditional backfill for confirmed rows only.
- No index is required for v1 (list is per-customer and small); if Saved filtering needs one later:
  `CREATE INDEX ... ON customer_beneficiaries (customer_id, saved_at) WHERE deleted_at IS NULL`
  is a separate additive migration.

### B.5 Rollback — corrected: NOT unconditionally safe (v1's claim withdrawn)

Dropping `saved_at` has two real costs that v1 glossed over:

1. **Data loss:** preference information is destroyed unless it is exported first. Required
   order: revert code (clients stop sending `saveRecipient`/`saved`; server ignores the fields)
   → **export `saved_at` (and the id/owner columns) to a reviewed artifact with a recorded
   checksum** → only then drop the column. The export is the only recoverable copy of which
   recipients were unsaved.
2. **Compatibility — unsaved recipients reappear:** rows created with `saveRecipient: false`
   are indistinguishable from saved ones once `saved_at` is gone. Old code / old clients (which
   have no `saved` concept) will present those recipients again wherever they present
   beneficiaries at all — a previously-hidden unsaved recipient **reappears**. This is an
   expected, documented consequence of rollback, not a bug to discover later; product must
   accept it explicitly as part of approving any rollback.

Because of (1) and (2), **rollback of Part B is not called "safe at any time"** — it is a
data-lossy, compatibility-affecting operation with a mandatory export step, to be executed only
after code revert and with the reappear-effect acknowledged. Part A and Part B rollbacks remain
independent of each other.

### B.6 Regression tests (to be written with the change)

1. Transfer created with `saveRecipient: false` → **existing** beneficiary keeps `status='ACTIVE'`
   and its previous `saved_at`; no `SUSPENDED` row is ever produced by a transfer.
2. New recipient created with `saveRecipient: false` → row exists, `saved=false`, `status` per
   verification flow (ACTIVE after verification), absent from the Saved section.
3. `saveRecipient` omitted → default saves (backward compatible).
4. `PATCH {saved:false}` flips only `saved_at`; `status`/`verified` byte-identical before/after.
5. `PATCH {saved:true}` restores Saved-section membership without re-verification.
6. Saved section predicate: `saved && ACTIVE` only; suspended/inactive rows never appear even when
   `saved=true`.
7. Execution/quote endpoints behave identically for saved and unsaved recipients (no eligibility
   coupling).
8. Owner-binding trigger still prevents mutating destination fields; `saved` toggle remains allowed
   for the owner.
9. Concurrent transfer + toggle: no lost update on `status` (toggle writes only `saved_at`+version).
10. Backfill verification: a fixture row that is **not** attributable to an explicit save flow is
    left `NULL` by the conditional backfill (never silently marked saved).
11. Rollback drill: dropping `saved_at` without the export step is blocked by the runbook check;
    with export, the exported artifact checksums correctly and the reappear-effect note is part
    of the rollback report.

---

## Explicit non-goals

- No bank execution wiring is added while either decision is unapproved (the To Banks journey's
  amount/review/PIN stages remain presentation-only, fixture-labeled, with confirmation disabled).
- No fee, limit, identity, refund, or provider policy changes.
- No Aggregator functionality.
- No row is suspended, deactivated, or deleted by any Save-off behavior — in any proposal variant.
- **No beneficiary row is ever merged or deleted automatically to force any migration or
  rollback to succeed — in any proposal variant.**

---

*Prepared for owner review together with `BANK-IDENTITY-SAVING-PROPOSAL.md` history: v1 is
superseded by this v2; both remain unapproved. Companion: `FIXTURE-DEVIATION-RECORD.md` (round
classification; capture-database preservation failure — the reason row-level verification in
A.2/B.2 must run against a live dataset).*

---

## Status addendum (2026-12-14) — approval/version distinction, recorded evidence only

*This section is appended; the submission text above is preserved unaltered as the
historical review snapshot. Nothing in this addendum changes any code, gate, or database
behaviour.*

**Resolved distinction — two different scopes, two different approval states:**

1. **Bank identity + separate saving preference (the two decisions proposed in v1/v2
   above) — APPROVED and APPLIED.**
   - Version: **v2** (supersedes v1; v1 never approved).
   - Implementation landed at commit `55b1ac19` (migrations `1785753601400` +
     `1785753601401`, `setSavedPreference` routes, fixture surfaces) and is described in
     the recorded evidence as **"the approved v2 implementation"** — Drive document
     *"Arena20 — Bounded Verification Report (Bank Identity & Saving v2)"* (2026-12-13),
     whose scope line also records that **"Bank confirmation/execution remained disabled
     throughout."**
   - Corroborating records: `SAVED-COMPATIBILITY-NOTE.md` ("Per owner direction this
     cycle…"), and the production-acceptance gap report §2, which lists **bank
     identity/saving among the approved surfaces** with guard diffs EMPTY vs `55b1ac19`.
   - The header of this document ("PROPOSAL ONLY — nothing applied") and the closing line
     ("both remain unapproved") are the **submission-snapshot text from before that
     approval**; they are superseded for identity+saving by the records above and must not
     be read as negating the applied state.

2. **Bank confirmation/execution (F06 Confirm → withdrawal-commitments) and the O11
   integrated journey capture — NOT APPROVED, NOT WIRED.**
   - Evidence: the bounded verification report scope and §9 ("no bank/financial
     execution"); `STATE-PROGRESS.md` items 2 and 4 and the O11 row ("do not add a third
     route and do not enable bank execution"); the gap report's remaining-gap row 2
     (owner action: explicit approval of the execution step unlocks F06 execution + O11
     capture); this document's *Explicit non-goals*.
   - **Approval of the identity/saving scope must not be read — by inference — as
     approval of execution.** Execution requires its own explicit owner approval, which
     has not been recorded. Until then Confirm stays disabled, the chooser keeps exactly
     its two approved routes, and O11 stays Partial.

### Authorization update (2026-12-14) — bank execution authorized for the To Banks journey

Owner direction (recorded verbatim in substance): *"Bank execution implementation is now
authorized within the approved To Banks journey. This supersedes the earlier 'execution not
approved' implementation blocker."* — This **supersedes the "NOT APPROVED / NOT WIRED"
conclusion of section 2 above for the F06 Confirm → withdrawal-commitment execution step
only.** Scope limits unchanged: production activation, real-money transactions and
deployment remain unauthorized; the chooser keeps exactly its two approved routes; no third
route; identity/saving semantics (v2, parts A/B) unchanged; execution goes only through the
existing withdrawal-commitment endpoint with its PIN binding, limits, fee re-binding,
idempotency and registered execution authority — never around an unavailable provider and
never with an invented result. O11 integrated capture remains an acceptance activity
separate from this implementation authorization.
