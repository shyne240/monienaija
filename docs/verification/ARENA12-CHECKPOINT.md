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

### Browser: SOLVED — real Chromium 158 runs

`playwright install chromium` cannot reach `cdn.playwright.dev`, no browser exists in
`~/.cache/ms-playwright`, and `apt-get` cannot reach `deb.debian.org`. But the **npm registry is
reachable**, so:

```sh
npm pack @sparticuz/chromium          # 78 MB: bin/chromium.br + bin/al2023.tar.br
# brotli-decompress chromium.br -> /tmp/chromium-sparticuz   (227 MB, Chromium 158.0.8127.0)
# brotli-decompress al2023.tar.br, untar -> /tmp/al2023/lib  (12 NSS/NSPR libs)
LD_LIBRARY_PATH=/tmp/al2023/lib /tmp/chromium-sparticuz --version    # Chromium 158.0.8127.0
```

Verified: `playwright-core@1.63` drives it with
`chromium.launch({ executablePath: '/tmp/chromium-sparticuz' })`.
**Every browser run must export `LD_LIBRARY_PATH=/tmp/al2023/lib`.**

## Exact next step

1. Rebuild the admin bundle from this merged tree (`ADMIN_WEB_API_BASE_URL=/api/v1`, wiped outDir)
   and start the harness; rebuild a fresh fixture DB from the merged migrations and reseed the 11
   roles (the old harness on :4611 serves a *pre-merge* bundle and must be restarted).
2. Port the Tier 3 walkthrough from jsdom to **real Chromium** with the binary above. Keep all 15
   existing assertions and add the acceptance the owner asked for:
   - find the customer by **business reference** (not a UUID),
   - see **which evidence is missing or expired** in words a staff member can act on,
   - see **who must act next** without copying technical IDs,
   - **reopen** the case and prove the saved result is still correct.
3. Push; let **PR #64's** existing CI cover the new SHA (do not open a second PR).
4. Report: pushed SHA, browser results, CI links, remaining blockers.

## Standing constraints

- No default evidence lifetime. Tier 3 stays blocked without an approved, effective policy
  (`EVIDENCE_LIFETIME_POLICY_MISSING`); the production validity period is the owner's decision.
- Synthetic lifetimes are test-only and visibly labelled as such.
- Self-approval refused even for `SUPER_ADMIN`.
- PR stays **draft and unmerged**.
