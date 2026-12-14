# ARENA 20 — Combined Migration Experiment Evidence (sanitized)

Scope: PART A of ARENA 20. Experimental combined-lineage assembly ONLY — this evidence does NOT
propose merging PR #116, does NOT renumber anything, and does NOT constitute governance
acceptance. Migration compatibility ≠ governance acceptance; Arena 23's approval-to-revocation
journey remains unfinished (1303 is storage foundation only).

## 1. Sources (machine-verified SHAs)

SOURCE_BASE
4e30e508ce405fdf19986cebc0d8f8ba6e1f440e

SOURCE_CUSTOMER_HEAD_BEFORE_TASK
ec68ce1f3b242ebaa9dfb8033816c14227e1aedd

SOURCE_ARENA23_BRANCH
refs/remotes/origin/arena/122e86c9-monienaija = 7921721e7322959bf792b1a0b0881d469304751d
(subject: "INCOMPLETE — FAIL-CLOSED — NOT FOR MERGE OR ACTIVATION"; PR #116 scope verified,
never merged; authorized refspec fetch only)

SOURCE_ARENA18_1302
refs/remotes/origin/arena/18-workforce-role-assignment-governance commit 45ad1af8
(migration 1785753601302-WorkforceRoleAssignmentSlotGovernance.ts added there)

MIGRATION_SOURCES_VERIFIED
- 1300/1301 blobs byte-identical between Customer HEAD and 7921721e.
- Dependencies present in Customer inventory: 1785753600052, 1785753600501 (protected roles
  monienaija_authority_core / monienaija_runtime NOLOGIN NOINHERIT, protected_authority schema,
  privileged_action_approvals, approval_digest), 1785753600502, 1785753600300.
- Candidate = Customer's 197 + Arena 18's 1302 + Arena 23's 1303 = 199 migrations.

## 2. Assembly (isolated worktree, outside the Customer branch)

LAB = /tmp/mig-lab — `git worktree add --detach /tmp/mig-lab ec68ce1f` (detached, disposable).
No file from the lab is committed to the Customer candidate.

Companion-code compatibility matrix (45 files of 7921721e vs Customer HEAD):
- 24 M-files clean-apply (Customer lineage had no divergent changes on them; branch version
  taken in the lab): admin controller, privileged-action-approval.service,
  protected-authority.actions/service, customer-authentication controller/service, 20 auth DTOs,
  test/protected-authority-boundary.integration.spec.ts.
- 7 new A-files (no conflict): credential-mutation-containment.guard,
  customer-credential-mfa-freshness, 5 arena23-* unit/integration specs, migration 1303.
- 11 DIVERGED files (both lineages changed them): kept CUSTOMER version in the lab —
  authorization-catalogue.seed.ts, route-policy-registry.ts, customer-app.controller.ts,
  rotate-initial-customer-credential.dto.ts, production-readiness.service.ts,
  test/{arena4-customer-journey, migration-chain, migration-identity-renumber-upgrade,
  migration-inventory, stage10-recovery-migration, stage8-financial-engine-migration} specs.
  Applying branch versions would silently rewrite this lineage's code — NOT done.

## 3. Static + type checks (native exit codes)

CHECK_STATIC_INVENTORY
count=199; unique ids; unique names; lexicographically sorted;
positions 1301@187, 1302@188, 1303@189, 1400@190, 1401@191, 2000@192, 2006@198;
contiguous 1301 -> 1302 -> 1303 -> 1400; head 1785753602006-InstallationBindingSecret.ts
EXIT=0

CHECK_TSC_BUILD
npx tsc -p tsconfig.build.json --noEmit (in lab)
EXIT=0

## 4. Test runs (disposable namespaced DBs only; PG 18.4 at 127.0.0.1)

All runs used NODE_ENV=test, DB_HOST=127.0.0.1, PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes,
a validated PG_TEST_RUN_ID, and the network-guard preload. Every scratch database
(mn_it_*_<runId>_*) was dropped by the harness afterwards — verified zero leftovers for this
task's run IDs. Two pre-existing mn_it_* databases from unrelated earlier runs were observed
and left untouched. No shared or persistent database was migrated.

RUN_UNIT (jest: migration-inventory + arena23 credential-containment unit +
customer-credential-mfa-freshness + protected-authority-opt-in)
EXIT=1 — 38 passed, 3 failed of 41:
- FAIL inventory count pin: expected 197, received 199 (line 328 pin — expected incompatibility).
- FAIL inventory tail pin: at(-10) expected 1301, received 1303 (the +2 insert shifts tail
  positions — expected incompatibility).
- FAIL arena23 containment unit: AUTHORIZATION_FUNCTION_SEED lacks 'customer.credentials.issue'
  (branch adds it in the DIVERGED authorization-catalogue.seed.ts; Customer lineage kept its own
  version — owner reconciliation required, not silently patched).
All other 38 tests green, including mfa-freshness and protected-authority-opt-in.

RUN_PG_BATCH (runId rfc6c53c46acd; 4 integration suites, 120s-class budgets)
EXIT=1 overall; per suite:
- protected-authority-boundary.integration.spec.ts: PASS 4/4 (35.9s).
- arena23-global-scope-storage.integration.spec.ts: PASS 10/10 — 1303 storage applies and
  behaves correctly against the full candidate chain.
- migration-chain.integration.spec.ts: 19 passed / 1 failed of 20 — the full chain applied from
  empty (atomic, zero pending, ledger 199, seeds OK); the single failure is an exact-name
  historical-upgrade list pin that now (correctly, per candidate inventory) contains
  WorkforceRoleAssignmentSlotGovernance1785753601302 and
  CreateCustomerIdentityGlobalScope1785753601303 between 1301 and 1400.
- arena23-credential-containment.integration.spec.ts: 2 passed / 3 failed — three "denies X
  before mutation" assertions expected 403 but received 503 (fail-CLOSED: request refused,
  credential row unchanged; root cause = branch-side route-policy-registry /
  authorization-catalogue deltas absent from this lineage's diverged files).

RUN_LEDGER (lab-only evidence spec, lab-only scratch DB, dropped afterwards)
EXIT=0 — 2/2:
- PostgreSQL server_version 18.4; executedCount 199; ledgerCount 199; timestamps ascending;
  sequence at 1301..1400 =
  CustomerOneToOneNotifications1785753601301,
  WorkforceRoleAssignmentSlotGovernance1785753601302,
  CreateCustomerIdentityGlobalScope1785753601303,
  BankRecipientIdentityAndSavingPreference1785753601400.
- 1303 posture: both protected_authority tables OWNER monienaija_authority_core;
  monienaija_runtime INSERT privilege = false on both (REVOKE held); 5 triggers present
  (approval guard on privileged_action_approvals, grant guard, immutable guards, history
  recorder); 3 RESTRICTIVE policies customer_identity_global_runtime_{insert,update,delete}
  on public.privileged_action_approvals.
- 1302 posture: partial unique index uq_a2_finance_assignment_active_slot and check
  chk_a2_finance_assignment_version_positive present.

## 5. Recorded incompatibilities (owner reconciliation required — nothing silently fixed)

1. inventory count pin 197 vs candidate 199.
2. inventory tail position pins shift by exactly +2 after the 1302/1303 insert.
3. migration-chain exact-name historical-upgrade lists lack 1302/1303 entries.
4. authorization-catalogue.seed.ts diverged: branch adds function
   'customer.credentials.issue' + SUPER_ADMIN EXECUTE grant; Customer lineage does not have it.
5. route-policy-registry.ts diverged: branch adds explicit-deny policies for legacy credential
   mutations; Customer lineage's registry differs (148 insertions / 57 deletions between the
   two lineages) — containment integration returns 503 instead of 403 without them.
6. Five further test-spec divergences (arena4, identity-renumber, stage10, stage8, inventory)
   carry lineage-specific expectations.

None of these were renumbered, weakened, or overwritten. PR #116 / 7921721e remains
INCOMPLETE, FAIL-CLOSED, NOT READY FOR MERGE.

## 6. Containment posture (unchanged, fail-closed)

- No unlock/credential function was granted; runtime cannot INSERT into 1303's protected
  tables (verified false); approval-consumption guards active; down() of 1303 rejects
  (one-way); Arena 23's approval-to-revocation journey is NOT implemented (storage only).
- The candidate's 503 refusals are closed fail-safe refusals, not bypasses.

## 7. Prohibited actions (none performed)

No push; no merge; no renumbering; no weakened guards; no silent rewriting of others' code;
no shared/persistent database use; no deployment; no capability grants; no provider activation;
no real messages; lab excluded from the Customer candidate.
