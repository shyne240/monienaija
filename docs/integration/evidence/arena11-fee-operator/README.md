# Fee rules: stock Finance Preparer walkthrough

**Can an ordinary Finance Preparer select a class by name?** Yes. The fee drawer now asks for eligible **fee targets**, not access to the customer directory. The following captures come from real Chromium 153, the workforce API and a new PostgreSQL 18.4 database. No stock role, function grant, assignment or approval authority was changed. This configures fees; it does not charge one.

## Staff screens

| Session | What the operator saw |
| --- | --- |
| **Before** · stock Finance Preparer, Lagos | At the [previous draft head](https://github.com/shyne240/monienaija/commit/e39978bfa32371ad84e8f38ad7d12a8ba9575fbc), [the drawer asked for a known class code](baseline-e39978bf/stock-before.png) after selecting Wallet Transfer. That session's [recorded observations](baseline-e39978bf/before.json) show `fee_rule.create`, no `customer.view`, directory **403**, no proposal. |
| **After** · same stock role, Lagos | Started at **Products & pricing → Fee rules**. [Selected Wallet Transfer and Standard by name](governed-run/00-stock-selection.png), no UUID or class-code entry. [Reviewed ₦50.00, 0.00% VAT, priority 0, noon Lagos / 11:00 UTC](governed-run/01-maker-review.png). The [maker receipt](governed-run/01-maker.png) linked a REQUESTED proposal, not a saved rule. |
| **Independent Finance Controller**, UTC | The [checker saw the same terms](governed-run/02-checker.png). [Approval](governed-run/03-approved-not-applied.png) left zero matching rules. Only **Apply approved fee** created one rule; the [application receipt](governed-run/04-applied.png) returned its ID and version **1**. |
| **Finance Auditor**, fresh UTC login | Followed that receipt's rule link through authentication. The [new session reopened v1](governed-run/05-reopened-rule.png) from the fee API, with both clocks and a backlink to the proposal. No cached terms or guessing the latest row. |

[Machine-readable run](governed-run/walkthrough.json) · [tested source `f722764b`](https://github.com/shyne240/monienaija/commit/f722764b947e6e6848a0d19afc7cc4d633576ab8) (includes integration `b752d9223ff389fd68349d0ca3b6de5e71ddf5c3`). The report records the checkout, bundle hashes, roles, refusals, transitions, boundaries and returned identifiers. The IDs in the captures belong to one discarded synthetic database; a replay generates new ones. The earlier supplemental-reader demonstration is **not** the stock-role evidence.

## What is, and is not, in scope

- The fee-only selector uses `FEE_RULE_CREATE` **initiating** role, function and MFA. A controller with the same function but only checker authority gets **403**. Responses contain only `name`, `reference`, and the `code` that the fee contract consumes. Search is literal and bounded (30 choices, refine if there are more); there are no customer, membership, audit or class-setting fields. The actual stock drawer made **zero** general class-directory requests; a separate directory probe still returned **403**.
- **Class eligibility:** classes are global definitions. Only active, enabled, configured, non-deleted classes can be chosen. The stock maker [searched for a retired class and got no match](governed-run/00-no-matching-class.png). Submitting its known code returned the same **404** as an unknown code and persisted no proposal. The PostgreSQL integration suite also covers disabled, unconfigured and deleted classes.
- **Institution reach:** class eligibility is not an institution grant. An explicitly targeted institution requires the existing platform function or an active assignment to that exact institution. The stock preparer with no such reach got **404** on both lookup and a direct proposal for **Standard + an existing unassigned institution**; nothing was queued. An omitted institution retains the existing **any institution** fee semantics — not an enumeration of institutions or their customers. There is no claim of tenant-owned class definitions.
- **Stale choices:** a separate, singly assigned fixture preparer could select Standard for its own institution. Revocation between review and submission produced [this staff-facing refusal](governed-run/06-scope-revoked.png): no receipt, no approval row, subsequent lookup **404**. Going back requires an explicit choice in the new context. No role handoff or scope change was performed on the stock maker.
- On proposal creation, the target check and approval insert share a transaction. On application the fingerprint binds the payload, the registry rechecks class usability, and explicit institution scope is checked for **both original maker and executor**. An opaque fingerprint-only approval does not supply reviewed fee targets. The [real-HTTP integration tests](../../../../test/v1-commercial-rule-governance.integration.spec.ts) cover allowed application, refused replay with no reviewed targets, and scope revoked **after approval**: the approval remains APPROVED, not consumed, and no additional rule is created.
- The stock maker cannot approve (**403**). A *different, tagged fixture identity* exercises the existing `SELF_APPROVAL_FORBIDDEN` decision on the seed-edit control; its temporary role change is restored. Only the independent controller approves and applies the stock proposal. No production catalogue grant, migration, fee resolution algorithm, shared [#52 authoring contract](https://github.com/shyne240/monienaija/pull/52), or navigation contract changed in this patch.

**Separate open gap — lost application receipt.** The saved-rule link re-reads the current authorized rule, not an immutable snapshot. If the application receipt and its link are lost, a consumed CREATE proposal still has no durable reverse lookup to the new rule. The checker proposal link is not a substitute, nor does it grant the maker checker access.

### Resolver boundary and non-drift evidence

`Products & pricing → Fee rules → Effective fee preview` evaluated `WALLET_TRANSFER`, `STANDARD`, `NGN` from the third operator's UTC browser. The **Evaluate at** field explicitly takes Lagos time. These are resolved configuration reads, not quotes, postings or money movement.

| UTC instant | Result |
| --- | --- |
| `2026-12-15T10:59:59.999Z` | NOT_CONFIGURED, no matched rule |
| `2026-12-15T11:00:00.000Z` | RESOLVED, the applied rule ID, **v1** (inclusive start) |
| `2027-01-01T11:00:04.006Z` | RESOLVED, **same ID and v1** |
| `2027-01-01T11:00:04.007Z` | NOT_CONFIGURED, no matched rule (exclusive end) |

The seeded `CASH_TO_WALLET` edit displayed **0.50%** for 50 bps and **0** for priority. The separate fixture preparer proposed changing only Active; the independent controller approved and applied it. PostgreSQL showed version 1 → 2 with the same rate, priority and exact timestamp (including stored sub-millisecond precision). The `WALLET_TO_CASH` commission edit displayed **25** in its **basis-points** field and **0** priority. That commission was not modified or paid. A fee PATCH sends only edited mutable terms plus the loaded version and reason; blank is not zero or an instruction to clear a stored term. NGN flat/min/max use naira, non-NGN uses named minor units, fee rate and VAT use percent. Inputs that require rounding are refused.

## Reproduce on a private disposable machine

Linux x64, **non-root**, Node 22 with full ICU, npm 10+, Chromium with its system libraries. Use a clean checkout of the draft's head **without `.env`**. The existing B9 server binds to all interfaces, so use only a private local machine/sandbox. No real accounts, provider connections or credentials are needed.

```sh
npm ci
npm ci --prefix apps/admin-web
npm run build
ADMIN_WEB_API_BASE_URL=/api/v1 npm run build --prefix apps/admin-web
npx playwright install chromium       # or set FEE_CHROMIUM_PATH to an installed Chromium
FEE_PREVIEW_CONFIRM=synthetic-only scripts/fee-operator/preview.sh --verify
```

The launcher initializes a new SCRAM PostgreSQL cluster, provisions separate migrator/runtime/protected-authority DB roles, runs the committed migrations and the 11-role / agent-network / fee fixtures, serves the Vite bundle with a same-origin API proxy, and tears the cluster down on exit. `--verify` drives real Chromium (separate Lagos/UTC contexts); it fails on any missing business assertion and writes screenshots and JSON to ignored `data/validation/fee-operator/`. `FEE_EVIDENCE_DIR` overrides the output. Optional port overrides: `FEE_PG_PORT` (55486), `FEE_API_PORT` (4752), `FEE_WEB_PORT` (4753). A preinstalled Chromium can use `FEE_CHROMIUM_PATH` and `LD_LIBRARY_PATH`; no browser installation is necessary in that case.

**Interactive preview:** run `FEE_PREVIEW_CONFIRM=synthetic-only scripts/fee-operator/preview.sh` without `--verify` and open **http://127.0.0.1:4753** (or the web-port preview, not the API port). This starts **fresh**, not with somebody else's pending proposal. Obtain local demo login values from `scripts/local-dev-seed-11-roles.js` (`emailFor` / `passwordFor`); never use a real password. For example, `node -p "require('./scripts/local-dev-seed-11-roles.js').passwordFor('FINANCE_PREPARER')"` shows only the built-in test password on your local machine.

1. Sign in as the stock `finance-preparer@monienaija.local` with that demo preparer password. Choose **Products & pricing → Fee rules → New fee rule**. Select Wallet Transfer and Standard; set NGN flat fee `50.00`, VAT `0`, priority `0`. With Lagos selected, set start `2026-12-15 12:00`; for the boundary example use end `2027-01-01 12:00:04.007`. Add a reason, review the two clocks, then submit. Keep the proposal link.
2. In another browser profile, sign in as the demo **FINANCE_CONTROLLER** (`finance-controller@monienaija.local`). Go to **Administration → Approvals**. Open the matching proposal from its card or use the maker's checker link. Approve, observe **Approved — not applied**, then explicitly **Apply approved fee**. Use **Open saved fee rule** from its receipt.
3. Open that saved-rule link in a fresh signed-out profile. Sign in as a fee reader (the walkthrough uses `finance-auditor@monienaija.local`). Verify version, clocks, units and the linked proposal reference. Use **Return to the console → Fee rules → Effective fee preview** for the four instants above. Stop the foreground launcher with Ctrl-C to discard this run.

**Regression checks:** `npm --prefix apps/admin-web run ts:check`, `TZ=UTC npm --prefix apps/admin-web test -- --runInBand`, and the six focused suites below under both process zones. The native clock probe (`node scripts/check-fee-operator-clock.cjs`) also exercises the millisecond switch across midnight. The existing opt-in `test/pr27-commercial-browser-walkthrough.integration.spec.ts` still tests VAT/min/max fingerprint replay and runtime quote parity as well as its limit/product regressions; it is separate from the three-operator walkthrough.

```sh
for zone in UTC Africa/Lagos; do
  TZ="$zone" npm --prefix apps/admin-web test -- --runInBand --runTestsByPath \
    __tests__/fee-operator-helpers.test.ts __tests__/fee-operator-workflow.test.tsx \
    __tests__/m2-commercial-authoring-surfaces.test.tsx __tests__/m2-commercial-catalogue.test.tsx \
    __tests__/m2-commercial-authoring-contract.test.ts __tests__/m2-approvals.test.tsx || exit 1
done
```

**Before, not after:** the unmodified integration build displayed a different clock for the same fee input depending on browser zone, and blank numeric edits for the saved fee/commission. [Baseline reproduction and screenshots](baseline-0f7cce69/) · [helper-only native clock proof](helper-clock.ndjson).

## Remaining Products & Pricing work by tab

| Tab | Remaining work after this slice |
| --- | --- |
| Preview | Explain restricted vs missing inputs, competing rules, KYC limits and configuration vs posting across sections. Align transaction-type and accounting explanations with the commercial owner. |
| Fees | Integration sign-off. Durable reverse lookup from a consumed CREATE proposal if its application receipt is lost remains open; do not infer the created rule by scanning for the newest match. |
| Commissions | Model/recipient-specific terms and units; prove a full independent browser journey beyond the 25-bps prefill. Keep definitions distinct from accrual and settlement. |
| Rewards | Explain eligibility, campaign, beneficiary and funding. Prove proposal → apply → reopen; a definition or preview is not a funded credit. |
| Products | Improve lifecycle/readiness and commercial dependency explanations. Coordinate transaction-type policy and Studio navigation with their owners. |
| Limits | Separate count/amount, direction, profile rules and tier ceilings in authoring and preview; coordinate Tier 3 with its owner. Missing configuration must not read as unlimited. |
| Assignments | Make subject, institution scope, effective windows, precedence and the route to authorized management clear; distinguish direct assignments from governed definition changes. |
