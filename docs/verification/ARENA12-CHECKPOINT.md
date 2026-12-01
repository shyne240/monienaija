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

## DONE since the last checkpoint

**Real-Chromium acceptance: 13/13, reproduced on consecutive runs.** Evidence:
`docs/integration/evidence/arena12-tier3/tier3-chromium-walkthrough.json` (DB `monienaija_t40`,
Chromium 158 bundled via `@sparticuz/chromium`). The run navigates by **business reference**
(`a12-t3-positive`), passes through Customer 360 into the KYC workspace, and proves promotion,
self-approval refusal, expired/superseded/pending/unverified refusals, the commercial-configuration
refusal, and that the saved result survives a **full page reload**.

Product changes made for it:
- `Tier3AddressReviewPanel` now leads with *next step + who acts*, keeps raw action constants only as
  a trailing audit reference, and renders a `tier3-address-evidence-state` summary describing exactly
  which evidence is missing/expired and who must act.
- New read endpoint `GET …/customers/:id/address-verification/evidence` (`KycAddressVerificationService.evidenceFor`),
  reading through the SAME governed reader the tier engine uses. It reports the newest attempt even
  when unusable, and only marks `usable` when the outcome is `VERIFIED`.
- `arena12-tier3-address-fixture.ts` reseeds **in place** (a customer delete is blocked by a trigger
  that requires institution enrolments to be closed, and ~30 tables RESTRICT it); it now also restores
  profile, residential address, primary contact and a current assessment, which a reset used to drop.

## Where this stands

`cf888519` is pushed and clean; PR **#64** is **draft, unmerged**, base `arena/5-main-web-integration`.
CI: 7/8 jobs pass. `Backend (real PostgreSQL integration)` for run `46702871149` has been
`in_progress` for ~2 hours with no new step — it looks stalled at "Run the real-PostgreSQL
integration suites", not failing. Treat it as a CI blocker to report, not a code failure; the same
suites were run green locally (see below).

Verified locally at this revision:
- `arena12-tier3-*` + `kyc-fixture-contract` + `tier2-tier3-ceiling-coverage`: **26/26**.
- Whole migration family on the merged base (181 identities): **70/70**; `production-readiness` 8/8.
- Real Chromium: **13/13**, twice consecutively. jsdom: 15/15.
- Root and admin-web `tsc`, prettier, eslint: clean.

## Exact next unfinished step

Two acceptance details the owner asked for are not yet covered by the Chromium run:

1. **Find by NAME as well as business reference.** The run searches `a12-t3-positive` only; add a
   pass that types the customer's display name (`Arena 12 Tier 3`) and confirms the same case opens.
2. **Reopen with a SECOND authorized session.** The current reopen reuses the approver's browser
   context (reload + fresh navigation). Close that context, sign in as a *different* authorised
   principal in a brand-new context, find the customer again, and confirm the lifetime, evidence,
   request and `LEVEL_3` all persist.

After that: re-run the Chromium walkthrough twice (reproducibility), `tsc`/prettier, commit, push,
and let the same PR's CI cover it. No second PR. Script-only change — no bundle rebuild needed.

## Where this stands

Pushed `3783b168`; PR **#64** is updated, **draft**, **unmerged**, base `arena/5-main-web-integration`.
CI: 7 of 8 jobs pass; `Backend (real PostgreSQL integration)` was still running when the turn ended
(it also runs the repo's own Chromium/PostgreSQL acceptance steps).

**Result of the real-Chromium acceptance: 13/13, reproduced on consecutive runs.**
`docs/integration/evidence/arena12-tier3/tier3-chromium-walkthrough.json`.
The jsdom walkthrough remains 15/15 on the same bundle.

## Exact next step

1. Read the outcome of `Backend (real PostgreSQL integration)` for run `46694054919`. If it failed,
   check whether the failure is the known `mission-22a-fastify-dependency` load flake (unrelated) or
   a real regression from `evidenceFor`/the new endpoint; fix only the latter.
2. If it needs a change, commit, re-push, and let the same PR re-run. Do **not** open a second PR.
3. Report in chat: pushed SHA, the 13/13 browser result, CI links, remaining blockers.

## Files Arena 12 owns (for the B02 customer-activation work)

Arena 12 does **not** modify any shared Customer 360 or registration file. Verified against the
integration base:

- **Not touched:** `apps/admin-web/src/screens/authenticated/Customer360Workspace.tsx`,
  `CustomerRegistrationWizard.tsx`, `CustomerRegistrationReviewPanel.tsx`,
  `CustomerProofOfAddressPanel.tsx`, `CustomerTier3ReadinessPanel.tsx`, `CustomerDirectoryScreen.tsx`,
  and everything under `src/customer-registration/`, `src/customer-onboarding/`, `src/customer/`.
- **Owned by Arena 12** (safe for B02 to avoid, but they are Tier 3/KYC files, not activation files):
  - `src/kyc-verification/*` (address verification, evidence lifetime, tier 3 upgrade, tier module,
    tier evidence reader, workforce review, `kyc.types`)
  - `src/migrations/1785753601000-KycAddressEvidenceAndLifetime.ts`
  - `src/authorization/{authorization.service,authorization.types,governed-action.registry,privileged-action-approval.service}.ts`
  - `apps/admin-web/src/screens/authenticated/{Tier3AddressReviewPanel.tsx,ComplianceScreen.tsx}`
  - `apps/admin-web/src/services/{tier3-address-api.ts,api-client.ts}`
  - `scripts/arena12-tier3-*.{ts,cjs}`

The only shared-file edit is `ComplianceScreen.tsx`, and it is confined to keeping the dossier
mounted across a refresh (a `keepDossier` flag) plus hosting the panel.

## Standing constraints

- No default evidence lifetime. Tier 3 stays blocked without an approved, effective policy
  (`EVIDENCE_LIFETIME_POLICY_MISSING`); the production validity period is the owner's decision.
- Synthetic lifetimes are test-only and visibly labelled as such.
- Self-approval refused even for `SUPER_ADMIN`.
- PR stays **draft and unmerged**.
