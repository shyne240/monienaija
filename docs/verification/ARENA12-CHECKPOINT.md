# Arena 12 — checkpoint

Branch: `arena/2aa91943-monienaija` (base `arena/5-main-web-integration`, branched from `460d911f`).
PR: **#64**, draft, base `arena/5-main-web-integration`, left **unmerged**.

## Last completed steps

1. Tier 3 address-evidence workflow finished; 15/15 jsdom checks against the real built Admin Web
   bundle, real HTTP and real workforce sessions. Evidence:
   `docs/integration/evidence/arena12-tier3/tier3-walkthrough.json`.
2. Commits `83f27479` and `f931d455` pushed (the CI lint failure at `npm run lint` is fixed, and the
   any-of role gate plus the two new governed actions are covered by tests).
3. CI for `f931d455` was green on every job that had finished, and the PR was reported
   `CONFLICTING` only because the integration branch advanced to `d0d16b2a` (Arena 9, migration
   `1785753600920-BankingCredentialProfiles`).

## In flight right now

The merge of `d0d16b2a` is **committed** (`0d382dd6`) together with the follow-up assertion fixes
(`45bc6580`), and the whole migration family is green at that tree (see below). The next unfinished
step is the **real-Chromium** acceptance the owner asked for; the sandbox has no runnable browser
(see "Browser" below).

### Verified at `45bc6580` (all against disposable DBs, run id `a12m*`)

- `migration-inventory` + `migration-chain`: 20/20 — 181 identities, head `1785753601000`.
- `arena5-consolidation` + `banking-reconciliation`: 8/8 (fresh install 181, upgrade legs 0920+1000).
- Whole migration family together: **70/70**, 7 suites.
- `stage8`, `stage10`, `migration-0804`, `migration-identity-renumber`: 45/45 after the fixes.
- `production-readiness` + `v1-release-01-...-migration-sync`: 8/8.
- `arena12-tier3-address-evidence` + `kyc-fixture-contract` + `tier2-tier3-ceiling-coverage`:
  **26/26** on the merged tree.

### Merge resolutions (for the record)

All conflicts resolved and committed:

- Everything that names the schema head keeps `1785753601000` / `KycAddressEvidenceAndLifetime`,
  because `0920` (Arena 9) sorts *before* `1000` (Arena 12); both apply, in that order.
- Migration counts go **180 → 181** and the "last N identities" offsets shift by one
  (`migration-inventory.spec.ts`, `banking-reconciliation-migration-upgrade.integration.spec.ts`,
  `arena5-consolidation-migration-upgrade.integration.spec.ts`).
- `test/migration-chain.integration.spec.ts` had an **auto-merged hunk that silently dropped
  `BankingCredentialProfiles1785753600920`** from the expected upgrade list; restored by hand.
  Types did not catch this — only running the suite did.
- Four more upgrade legs (`stage8`, `stage10`, `migration-0804`, `migration-identity-renumber`)
  still assumed a 180-identity chain; fixed in `45bc6580`.

## Exact next step

1. `npx tsc --noEmit` (already clean before the last edit), `npx prettier --check`, `npx eslint`.
2. Run the migration integration suites against a disposable DB and confirm 181 identities:
   `migration-inventory`, `migration-chain`, `arena5-consolidation-migration-upgrade`,
   `banking-reconciliation-migration-upgrade`, `stage8-`, `stage10-`, `migration-0804-`,
   `migration-identity-renumber-`, `a8-`, `a19-`, `a20-`, `production-readiness`.
   Invocation: `PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes PG_TEST_RUN_ID=<^[a-z][a-z0-9]{3,15}$>
   DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=monienaija DB_PASSWORD=monienaija-pw NODE_ENV=test
   node -r ./test/support/mission-25c-network-guard.cjs ./node_modules/jest/bin/jest.js
   --config jest.integration.config.js --runInBand <specs>`
   (`PG_TEST_RUN_ID` must be lower-case alphanumeric, 4–16 chars, **no hyphens**.)
3. Re-run the Tier 3 integration + fixture-contract pair and the Tier 3 walkthrough **only if** the
   merged tree changes its result; the existing evidence is tied to this same Tier 3 revision.
4. Commit the merge, push, and let the existing PR #64 CI run cover it (do not open a second PR).
5. Report: pushed SHA, browser results, CI links, blockers.

## Standing constraints

- No default evidence lifetime. Tier 3 stays blocked without an approved, effective policy
  (`EVIDENCE_LIFETIME_POLICY_MISSING`); the production validity period is the owner's decision.
- Synthetic lifetimes are test-only and labelled as such.
- Self-approval refused even for `SUPER_ADMIN`.
- PR stays **draft and unmerged**.
