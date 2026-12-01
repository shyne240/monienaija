# Arena 12 — checkpoint

Branch: `arena/2aa91943-monienaija` (base `arena/5-main-web-integration`, branched from `460d911f`).
PR: **#64**, draft, base `arena/5-main-web-integration`, left **unmerged**.

## State

Tier 3 address-evidence workflow is finished and the **real-Chromium acceptance is 14/14, reproduced
on two consecutive runs** against a deliberately dirty database (`monienaija_t40`, Chromium
158.0.8127.0 from `@sparticuz/chromium`). Evidence:
`docs/integration/evidence/arena12-tier3/tier3-chromium-walkthrough.json`.
jsdom walkthrough on the same bundle: 15/15.

### What the 14 Chromium checks prove

1. A staff member finds the customer by business reference from the normal Admin Web menu.
2. Staff find the same customer **by name** — the two search paths lead to one case.
3. Staff are told what is missing and who must act, without technical identifiers.
4. A **SYNTHETIC** 90-day lifetime is approved by a maker/checker pair.
5. Authorised staff record current verified address evidence.
6. **Self-approval is refused** and changes nothing.
7. A second, independent approver promotes the customer to Level 3, and the runtime ceiling is
   `MAX_AMOUNT_PER_TX=2000000000 source=TIER_POLICY` (the 5,000,000,000 commercial cap correctly
   does not govern).
8. The saved result survives a **second authorised session**: the approver's browser is closed and a
   _different_ COMPLIANCE principal signs in fresh, re-finds the customer by reference, and sees the
   lifetime, evidence, request and `LEVEL_3` intact.
   9–13. Identity-only, PENDING, UNKNOWN, expired and superseded evidence each cannot promote, and staff
   see the governing reason.
9. **Complete evidence cannot promote past an incomplete commercial configuration**: the customer
   collects verified address evidence and the upgrade is requested _and approved_ (201/200), yet
   financial access stays refused with "Customer commercial configuration requires review before
   financial access".

Check 14 previously asserted a 409 on the upgrade request. That expectation was wrong, not the
product: `KycTier3UpgradeService.request()` only consults approved evidence; the
`CONFIGURATION_REVIEW` gate lives in `CustomerFinancialEligibilityService.require()`. The integration
spec `test/arena12-tier3-address-evidence.integration.spec.ts:765-808` always encoded the behaviour
the check now proves. The check also restores its customer in place (`restoreGapCustomer`) and drives
the gap through the product (`breakCommercialConfiguration` moves the customer into the class with no
fee rule, so the tier transition raises the restriction itself) — nothing is faked by writing a
restriction by hand, and the run no longer depends on a hand-reset database.

### Product changes made for the browser acceptance

- `Tier3AddressReviewPanel` leads with _next step + who acts_ and renders a
  `tier3-address-evidence-state` summary naming what is missing or expired and who must act; raw
  action constants survive only as a trailing audit reference.
- `GET …/customers/:id/address-verification/evidence` (`KycAddressVerificationService.evidenceFor`)
  reads through the SAME governed reader the tier engine uses, reports the newest attempt even when
  unusable, and marks `usable` only for `VERIFIED`.
- `scripts/arena12-tier3-address-fixture.ts` reseeds **in place** (a customer delete is blocked by a
  trigger and ~30 RESTRICT FKs) and restores profile, residential address, primary contact and a
  current assessment, which a reset used to drop.

### Verified at the committed revision

- Real Chromium **14/14**, twice consecutively. jsdom 15/15.
- `arena12-tier3-address-evidence` + `kyc-fixture-contract` + `tier2-tier3-ceiling-coverage`: **26/26**.
- Whole migration family on the merged base (181 identities): **70/70**; `production-readiness` 8/8.
- Root and `apps/admin-web` `tsc`, prettier, eslint: clean.

## Exact next unfinished step

1. Commit and push `arena/2aa91943-monienaija`; let the **existing** PR #64 CI cover it. No second PR,
   no duplicate run.
2. Read the job list for the new run. `Backend (real PostgreSQL integration)` in run `46702871149`
   was `in_progress` with `updated_at` frozen for ~2 hours — treat as a CI blocker to report, not a
   code failure, unless the new run fails for a real reason (the known
   `mission-22a-fastify-dependency` load flake is unrelated).
3. Report in chat: pushed SHA, the 14/14 browser result, CI links, remaining blockers, and the owned
   file list below.

## Files Arena 12 owns (for the B02 customer-activation work)

Arena 12 modifies **no** shared Customer 360 or registration file. Verified against the integration
base:

- **Not touched:** `apps/admin-web/src/screens/authenticated/Customer360Workspace.tsx`,
  `CustomerRegistrationWizard.tsx`, `CustomerRegistrationReviewPanel.tsx`,
  `CustomerProofOfAddressPanel.tsx`, `CustomerTier3ReadinessPanel.tsx`, `CustomerDirectoryScreen.tsx`,
  and everything under `src/customer-registration/`, `src/customer-onboarding/`, `src/customer/`.
- **Owned by Arena 12** (Tier 3 / KYC files, not activation files):
  - `src/kyc-verification/*`
  - `src/migrations/1785753601000-KycAddressEvidenceAndLifetime.ts`
  - `src/authorization/{authorization.service,authorization.types,governed-action.registry,privileged-action-approval.service}.ts`
  - `apps/admin-web/src/screens/authenticated/{Tier3AddressReviewPanel.tsx,ComplianceScreen.tsx}`
  - `apps/admin-web/src/services/{tier3-address-api.ts,api-client.ts}`
  - `scripts/arena12-tier3-*.{ts,cjs}`

The only shared-file edit is `ComplianceScreen.tsx`, confined to keeping the dossier mounted across a
refresh (a `keepDossier` flag) plus hosting the panel.

## Commands

```sh
# real Chromium acceptance (requires LD_LIBRARY_PATH)
LD_LIBRARY_PATH=/tmp/al2023/lib DB_NAME=monienaija_t40 timeout 1500 \
  node scripts/arena12-tier3-chromium-walkthrough.cjs

# in-place fixture re-seed
TIER3_FIXTURE_CONFIRM=disposable-database DB_NAME=monienaija_t40 DB_HOST=127.0.0.1 \
  DB_PORT=5432 DB_USER=monienaija DB_PASSWORD=monienaija-pw NODE_ENV=development \
  npx ts-node -T scripts/arena12-tier3-address-fixture.ts
```

Browser provisioning: `playwright install chromium` cannot work here (`cdn.playwright.dev` blocked)
and `apt-get` cannot install `libnss3`/`libnspr4`. Use the unpacked `@sparticuz/chromium` binary at
`/tmp/chromium-sparticuz` with the AL2023 libs at `/tmp/al2023/lib`. **Every browser run must export
`LD_LIBRARY_PATH=/tmp/al2023/lib`.**

## Standing constraints

- No default evidence lifetime. Tier 3 stays blocked without an approved, effective policy
  (`EVIDENCE_LIFETIME_POLICY_MISSING`); the production validity period is the owner's decision.
- Synthetic lifetimes are test-only and visibly labelled as such.
- Self-approval refused even for `SUPER_ADMIN`.
- PR stays **draft and unmerged**.
