# Arena 20 — Test Summaries (bounded verification, bank identity & saving)

Environment: disposable databases only (embedded/loopback test PostgreSQL;
per-suite `mn_it_*` namespaces created and dropped by the harness). Shared and
production database access was never used. No bank execution. No push, merge,
or deployment. Run logs retained in the verification session; summaries below.

## 1. Isolated suite (primary verification)

Command pattern: `KYC_ISOLATED_CONFIRM_DISPOSABLE=yes node scripts/run-isolated-kyc-tests.js "arena20-(bank-identity-saving|credential-compat)"`

- **Result: 2 suites / 39 tests PASS, exit 0.**
  - `test/arena20-bank-identity-saving.isolated-pg.test.ts` — 33 tests PASS
    (includes: 4.7 concurrent preference+status both-persist; 6.1 intent-gated
    backfill with unknown-row reporting; 9.1 HTTP bank-create persists
    row+history+audit; 9.2 in-transaction failure rolls back every write;
    9.3 replay succeeds exactly once then 409 with no duplicates; 8.2 down/up
    roundtrip retains `saved_at`).
  - `test/arena20-credential-compat.isolated-pg.test.ts` — 6 tests PASS
    (Arena 23 credential handoff suite; re-run only as part of the combined
    pattern, no behavior changes).
- Static gates after final edits: `tsc --noEmit` 0 errors, ESLint 0 errors,
  Prettier clean.

## 2. Unit suite

- `test/customer-beneficiary.service.spec.ts` — **5/5 PASS** (re-run after
  `setSavedPreference` and the pessimistic-lock change; targeted re-run with
  cause, not a broad rerun).

## 3. Affected integration suites (point 4)

Runner: `scripts/run-pg-integration-tests.js` with `NODE_ENV=test`,
loopback `DB_HOST`, `PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes`,
`PG_TEST_BATCH_SIZE=4`, `PG_TEST_CONCURRENCY=1`, `PG_TEST_MAX_OLD_SPACE_MB=2560`.
Fourteen affected files (suites that seed `BANK_ACCOUNT`, exercise beneficiary
lists, or catalogue migrations).

### Run 1 — run id `r50ecfe667339`, 468.6 s, 4 batches

- Suites: **12 passed, 1 failed, 1 skipped**; tests 195 passed / 1 failed /
  1 skipped (197 total). Memory failures 0, timeouts 0, unexplained crashes 0.
- Passed (12): `financial-commitment-initiation`, `b11-wallet-to-bank-investigation`,
  `arena12-customer-outbound-limits`, `a6-settlement-lifecycle`,
  `v1-bank-commission-runtime`, `wallet-to-bank-lifecycle`,
  `transaction-history-browser-matrix`, `agent-bank-transfer-commitment`,
  `banking-mobile-journeys`, `bank-transfer-commercial-settlement`,
  `v1-hardening-01-customer-beneficiary`, `a23-customer-app`.
- Skipped (1): `transaction-history-mixed-volume` — pre-existing env gate
  (`HISTORY_MIXED_VOLUME` not set in run 1), unrelated to this change.
- Failed (1): `migration-0804-owner-authority` — catalogue assertion expected
  the published migration tail's newest entry to be `1300`; received `1401`.
  Expected consequence of adding published migrations; category
  `MIGRATION_CATALOGUE` (not a behavioral failure).

### Fix + targeted re-run — run id `r094db8c0f267`, 287.0 s, 1 batch

- Catalogue test updated to a table-driven expected tail with `1401`/`1400`
  prepended; every original entry preserved verbatim.
- Re-ran the two outstanding files only (specific cause: one assertion fix,
  one env-gated suite enabled) with `HISTORY_MIXED_VOLUME=yes`:
  **2 passed, 0 failed, exit 0** (`migration-0804-owner-authority`,
  `transaction-history-mixed-volume` — the latter executed for 272.8 s, i.e.
  the gated corpus actually ran).

### Net affected-suite result

**All 14 affected integration suites pass** across the two runs. No broad
rerun was performed.

## 4. Combined migration run (isolated checkout)

- `migration:show` (fresh disposable DB): 189 pending, including 1301, 1302,
  1400, 1401 (and no 1303 file — unavailable in inspected refs).
- `migration:run`: **exit 0**; all four available chain members executed in
  one transaction; 1401 VALIDATE confirmed after 1400 NOT VALID.
- `migration:show` after: **0 pending, 189 executed = 189 files**; timestamps
  unique (189/189); inventory order `1300 → 1301 → 1302 → 1400 → 1401`.
- Database dropped after assertions; worktree retained as evidence.

## 5. Credential-file integrity (point 7)

- `sha256sum -c docs/arena20/handoff/arena23-credential-files.sha256` →
  **16/16 OK** (hash-based verification, not mtimes).
- `git diff --stat` over the same 16 paths → only Arena 23's recorded changes
  (14 tracked files, +579/−123; compat suite untracked as recorded).
  **Zero modifications from this task.** Credential files were not edited,
  committed, or uploaded anywhere.

## 6. Exclusions

- No push, merge, deployment, APK distribution, or bank/financial execution.
- No shared/production database migration or query.
- No broad test rerun; targeted re-runs above each had a specific cause.
