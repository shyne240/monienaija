# ARENA 20 — Combined-Candidate Compatibility Disposition (lab-local, experimental)

Status: experimental reconciliation in the isolated lab only (/tmp/mig-lab, detached at
ec68ce1f + candidate files). NOTHING here is committed to the Customer branch or the
build candidate. Migration compatibility ≠ governance acceptance; PR #116 / 7921721e
remains INCOMPLETE, FAIL-CLOSED, NOT FOR MERGE; Arena 23 approval-to-revocation journey
remains unfinished (1303 = storage foundation only).

## 1. Source verification addendum

1302 blob vs Arena 18 reviewed head ebd2f7c1181fead5bebbaf863ace7fc157e1c6e9:
- 1302 was ADDED at 45ad1af8 (blob 8721213658304020030c7fb00e7e74984b151c2b) and amended
  during review (blob 6af6b58471ca3ab40b1231f9238b3cad087c355e at ebd2f7c1, which is the
  current tip of origin/arena/18-workforce-role-assignment-governance).
- Delta 45ad1af8 -> ebd2f7c1 for the migration file is FORMATTING ONLY (class declaration
  line-wrap); semantically identical.
- The lab's 1302 file hash-objects to 6af6b58471ca3ab40b1231f9238b3cad087c355e — the lab
  carries the REVIEWED FINAL REVISION (equivalence to ebd2f7c1 CONFIRMED; differs from the
  45ad1af8 add-commit blob only by the review formatting change).
- 1303 lab blob 149624b4baca4ecbd6b32ab0f7d5149cac8812e4 == blob at 7921721e CONFIRMED.
- Arena 18's reviewed head also adds 'WorkforceRoleAssignmentSlotGovernance1785753601302'
  to its migration-chain historical-upgrade list (+1 line), i.e. the reviewed owner
  expectation already contains 1302; Arena 23's spec adds 1303 to the same list.

## 2. Complete enumeration of failed assertions (pre-reconciliation)

Unit run (EXIT=1,38/41 passed) —3 failures:
U1. inventory "contains the complete published migration inventory": expected 197, got 199
    (count pin, line 328).
U2. inventory "ends at …": at(-10) expected CustomerOneToOneNotifications1785753601301,
    got CreateCustomerIdentityGlobalScope1785753601303 (tail position shift +2).
U3. arena23 containment unit "catalogues issuance for SUPER_ADMIN only": AUTHORIZATION_FUNCTION_SEED
    lacks functionCode 'customer.credentials.issue' (catalogue/seed difference).

PG batch 1 (runId rfc6c53c46acd, EXIT=1) —4 failures:
P1. migration-chain "applies 0500 after 0400 …": exact-name list missing
    WorkforceRoleAssignmentSlotGovernance1785753601302 and
    CreateCustomerIdentityGlobalScope1785753601303 (name pin).
P2–P4. arena23 containment integration "denies TREASURY/RISK_FRAUD/SUPER_ADMIN before mutation":
    expected 403, got 503 (behavioral — see §4).

PG batch 2 (runId r143836d8bba3, EXIT=1) —3 failures:
P5. stage10 "10-11 …": applied.at(-22) expected …00813, got …00900 (suffix-window position
    shift +2 —1302/1303 fall inside the asserted window).
P6. stage8 "11. upgrades …": same suffix-window shift at(-22).
P7. identity-renumber "upgrades … new 0809 identity": baseRun length expected 196, got 198
    (count pin 197-1 vs 199-1).

Follow-on pin in the same identity-renumber test after U/P7 was repaired:
P8. inventory count query expected '197', got '199' (line 227).

TOTAL ENUMERATED FAILED ASSERTIONS: 8 distinct assertions (U1–U3, P1–P8) across 12 failing
test executions (some assertions repeat across suites: none were hidden; every failing
suite was re-run to exhaustion).

## 3. All 11 diverged files (Customer version kept in the lab pass 1)

1. src/authorization-catalogue/authorization-catalogue.seed.ts — catalogue/seed difference (U3).
2. src/authorization/route-policy-registry.ts — behavioral (P2–P4 root cause, §4).
3. src/customer-app/customer-app.controller.ts — diverged; no failing assertion in exercised
   suites (routes under test live in customer-authentication.controller, which is
   same-baseline and carries the branch's guard wiring).
4. src/customer-app/dto/rotate-initial-customer-credential.dto.ts — diverged; not exercised
   by the failing assertions.
5. src/production/production-readiness.service.ts — diverged; not exercised by failing
   assertions (production-readiness.spec.ts PASSED with the Customer version).
6. test/arena4-customer-journey.integration.spec.ts — diverged; suite PASSED (17/17) with
   the Customer version + candidate chain.
7. test/migration-chain.integration.spec.ts — name pin (P1).
8. test/migration-identity-renumber-upgrade.integration.spec.ts — count pins (P7, P8).
9. test/migration-inventory.spec.ts — count/tail pins (U1, U2).
10. test/stage10-recovery-migration.integration.spec.ts — position pin (P5).
11. test/stage8-financial-engine-migration.integration.spec.ts — position pin (P6).

## 4. Containment failures — classification (after inspecting the actual combined contract)

ROOT CAUSE (established by code inspection, not guesswork):
- Arena 23's design has TWO barriers for legacy credential mutations:
  barrier 1 = explicit route-policy DENY block in route-policy-registry.ts (branch delta,
  purely additive: legacyCredentialWrites regex list returning allowedPrincipalTypes: []
  → policy evaluation denies with 403);
  barrier 2 = CredentialMutationContainmentGuard on the controller, which BY DESIGN throws
  ServiceUnavailableException (503) for every non-GET mutation ("Temporary fail-closed
  containment … must not be removed").
- Pass-1 lab assembly classified route-policy-registry.ts and the catalogue seed as
  "diverged → keep Customer version", which dropped barrier 1 (and the seed entry the
  guard/policy chain depends on). Requests then fell through to barrier 2 → 503 instead
  of the spec-asserted 403.

DISPOSITION: neither an incorrectly assembled candidate nor a regression, and not a
guard-weakening situation — it was an INCOMPLETE companion-code assembly (purely additive
branch hunks omitted) producing a layered-barrier status-code difference. The refusal was
fail-closed in both variants (credential row unchanged in every failure). Notably the
branch's own guard is what produced the 503 — the guard itself was present and untouched.

## 5. Lab-local reconciliation performed (experimental; NOT on any transportable ref)

Source merges (purely additive / tightening branch hunks applied to the lab copies only):
S1. authorization-catalogue.seed.ts: inserted the branch's 'customer.credentials.issue'
    function seed + nowAssign('SUPER_ADMIN', … EXECUTE) (verbatim branch delta).
S2. route-policy-registry.ts: inserted the branch's73-line legacyCredentialWrites deny
    block before the "Customer App — self routes" anchor (verbatim branch delta).
S3. route-policy-registry.ts: applied the branch's issuance-policy tightening
    (allowedPrincipalTypes ['OPERATOR','SERVICE','PRIVILEGED'] → ['OPERATOR','PRIVILEGED'],
    + requiredFunctions ['customer.credentials.issue'], + minimumAssurance 'MFA').
Containment guard untouched; no assertion removed or weakened; every spec keeps its
original 403 + no-mutation expectations.

Expectation updates (only after inspecting the combined contract; lab copies only):
E1. inventory count 197 → 199; tail expectedHead-first list gains 1303 then 1302 between
    1400 and 1301 (U1, U2).
E2. chain historical-upgrade list gains the 1302 and 1303 entries after 1301 (P1) — matches
    BOTH owners' reviewed specs (Arena 18 reviewed head adds 1302; Arena 23 adds 1303).
E3. stage10/stage8 suffix windows: entries -22..-10 renumbered to -24..-12 and
    at(-11)=1302, at(-10)=1303 inserted; -9..-1 unchanged (P5, P6).
E4. identity-renumber: 196 → 198 (199-1) and inventory count '197' → '199' (P7, P8).

## 6. Post-reconciliation results (all in the lab, disposable namespaced DBs, PG 18.4)

UNIT_BATCH: EXIT=0 — 5 suites, 43/43 tests passed
  (migration-inventory, arena23 credential-containment unit, customer-credential-mfa-freshness,
   protected-authority-opt-in, zz-candidate-ledger evidence spec).
PG_BATCH_A: 8 suites — 7 passed; the single failure was the second identity-renumber pin
  (P8), fixed by E4.
PG_BATCH_B (identity-renumber re-run): EXIT=0 — 6/6.
FINAL PG STATE: 8/8 suites green — chain 20/20, protected-authority-boundary 4/4,
  arena23-global-scope-storage 10/10, arena23-credential-containment 5/5 (original403
  assertions intact), arena4-customer-journey 17/17, identity-renumber 6/6,
  stage10 13/13, stage8 11/11. Combined with the unit batch: 129 tests green,
  zero remaining failures. tsc -p tsconfig.build.json --noEmit EXIT=0 after source merges.

CONTAINMENT PRESERVED: guard unchanged (still a hard 503 second barrier); deny block ADDS
the first barrier; runtime INSERT on protected tables still false;1303 triggers/policies
unchanged (re-verified by the ledger spec in the unit batch).

## 7. Cross-owner decisions isolated (NOT executed anywhere transportable)

D1. Whether the Customer lineage adopts the branch's additive catalogue seed entries.
D2. Whether the Customer lineage adopts the branch's additive route-policy deny block and
    issuance-policy tightening.
D3. Whether the Customer lineage ever adopts 1302/1303 — and with it the five spec pin
    updates (inventory, chain, stage10, stage8, identity-renumber).
D4. The remaining non-failing divergences (customer-app.controller, rotate dto,
    production-readiness.service, arena4 spec) stay Customer-owned as-is.
None of D1–D4 were applied to arena/3be49e6b-monienaija (already transported) or to the
Customer build candidate. Arena 23 unfinished governance stays out of the Customer branch.

## 8. Replay inputs (lab preserved at /tmp/mig-lab — do not delete until findings are retained)

- Worktree: git worktree add --detach /tmp/mig-lab ec68ce1f (+ copied 1302/1303,24
  same-baseline M-files from 7921721e,7 A-files, node_modules symlink, .env).
- Env for PG runs: NODE_ENV=test DB_HOST=127.0.0.1 PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes
  PG_TEST_RUN_ID=<valid id>, network guard preload.
- Unit: node -r ./test/support/mission-25c-network-guard.cjs ./node_modules/jest/bin/jest.js
  <spec…> --runInBand
- PG: npm run test:pg -- <spec…>
- Evidence spec: test/zz-candidate-ledger.spec.ts (lab-only).
- Observed exit codes: static inventory 0; tsc 0; unit pass-1 1 (38/41); PG batch1 1;
  PG batch2 1; ledger 0; post-reconciliation unit 0 (43/43); PG batch3 1 (7/8, P8);
  PG batch4 0 (6/6).
- Two pre-existing mn_it_* scratch databases from unrelated earlier runs remain on the
  shared server untouched; all of this task's run IDs left zero databases behind.
