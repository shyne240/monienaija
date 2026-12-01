# Fees: from a proposal to a saved rule

[Single-writer handoff, issue #66](https://github.com/shyne240/monienaija/issues/66#issuecomment-7327062653) · integration base `0f7cce698faa285cdf6890194e9e5ea15f31e6a5` · builds on the [tested conversion helpers](https://github.com/shyne240/monienaija/commit/0696b31f8aba8f5c8ca6f03d738eeb317ff9db74). This is a fee UI change, not a new authorization, pricing or posting policy. No change to the shared [#52](https://github.com/shyne240/monienaija/pull/52) contract or its test, the shell navigation, any backend route, or any stock role.

## What the three operators saw

| Session | Screen from the real build | What it establishes |
| --- | --- | --- |
| Maker · Africa/Lagos | [Fee rules → maker receipt](governed-run/01-maker.png) | Picked **Wallet Transfer** and **Standard** by name. Reviewed ₦50.00, **0.00% VAT**, no fee rate, priority **0**, start **15 Dec 2026 12:00 WAT / 11:00 UTC**. Submission returned a *proposal*, not a saved rule. |
| Independent controller · UTC | [Checker review](governed-run/02-checker.png) → [approved, not applied](governed-run/03-approved-not-applied.png) → [applied receipt](governed-run/04-applied.png) | Same terms and both clocks. The checker's Approvals menu and the maker's checker reference named the **same proposal**. Approval left zero matching fee rows. **Apply approved fee** replayed the stored, fingerprint-bound body; the API returned the actual saved row and version. |
| Third operator · UTC, new browser context | [Reopened saved rule](governed-run/05-reopened-rule.png) | Followed the saved-rule address from the application receipt through real login. The page re-read **v1** from the rule API, showed both clocks and retained the proposal reference. No UUID entry, first-row guess or client-cached terms. |

[Machine-readable observations](governed-run/walkthrough.json) include both references, the browser and database versions, bundle digests, the selected names, the absent vs zero fields, and the exact resolver responses checked against the UI. These are **synthetic** records in a discarded cluster, not production links. IDs will differ in a replay.

**Authority matters.** The stock Finance Preparer has `product.view` but not `customer.view`: its class-directory read returns **403**. To demonstrate named selection without widening a production or stock grant, the fixture gives a *separate* fee maker the existing preparer role plus one synthetic read-only role granting `customer.view`. Its local password is the stock preparer's **demo** password. The checker is the stock Finance Controller; the third operator is the stock Finance Preparer. The UI uses only granted catalogues. Without a catalogue grant, product/customer class can be supplied as a known **business code**; an ungranted agent/institution directory is not fetched. An unset target means **any**, visibly so on review. The saved-rule link requires fee-read access; the proposal link is a **checker** reference, not an exemption for the maker. Bookmark/share the application receipt's links: CREATE approvals do not supply a rule ID before application. A rule bookmark re-reads the current authorized version, not an immutable historical snapshot.

**Two distinct refusals.** The maker's direct decision attempt was denied at the role boundary (HTTP 403). To test separation of duties *past* that boundary, only the dedicated synthetic maker's tagged finance assignment is temporarily changed in the fixture; the same principal signs in afresh with real controller authority. The card disables Approve, and the decision API returns `approved:false, reason:SELF_APPROVAL_FORBIDDEN` (HTTP 201). The proposal remains REQUESTED. The fixture restores the assignment in `finally`. Only a different controller approves and applies. No tokens/claims are forged and no client action writes a live rule directly.

### Resolver boundary and non-drift evidence

`Products & pricing → Fee rules → Effective fee preview` evaluated `WALLET_TRANSFER`, `STANDARD`, `NGN` from the third operator's UTC browser. The **Evaluate at** field explicitly takes Lagos time. These are resolved configuration reads, not quotes, postings or money movement.

| UTC instant | Result |
| --- | --- |
| `2026-12-15T10:59:59.999Z` | NOT_CONFIGURED, no matched rule |
| `2026-12-15T11:00:00.000Z` | RESOLVED, the applied rule ID, **v1** (inclusive start) |
| `2027-01-01T11:00:04.006Z` | RESOLVED, **same ID and v1** |
| `2027-01-01T11:00:04.007Z` | NOT_CONFIGURED, no matched rule (exclusive end) |

The seeded `CASH_TO_WALLET` edit displayed **0.50%** for 50 bps and **0** for priority. The maker proposed changing only Active; the independent controller approved and applied it. PostgreSQL showed version 1 → 2 with the same rate, priority and exact timestamp (including stored sub-millisecond precision). The `WALLET_TO_CASH` commission edit displayed **25** in its **basis-points** field and **0** priority. That commission was not modified or paid. A fee PATCH sends only edited mutable terms plus the loaded version and reason; blank is not zero or an instruction to clear a stored term. NGN flat/min/max use naira, non-NGN uses named minor units, fee rate and VAT use percent. Inputs that require rounding are refused.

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

1. Sign in as `fee-maker@monienaija.local` with that demo preparer password. Choose **Products & pricing → Fee rules → New fee rule**. Select Wallet Transfer and Standard; set NGN flat fee `50.00`, VAT `0`, priority `0`. With Lagos selected, set start `2026-12-15 12:00`; for the boundary example use end `2027-01-01 12:00:04.007`. Add a reason, review the two clocks, then submit. Keep the proposal link.
2. In another browser profile, sign in as the demo **FINANCE_CONTROLLER** (`finance-controller@monienaija.local`). Go to **Administration → Approvals**. Open the matching proposal from its card or use the maker's checker link. Approve, observe **Approved — not applied**, then explicitly **Apply approved fee**. Use **Open saved fee rule** from its receipt.
3. Open that saved-rule link in a fresh signed-out profile. Sign in as a fee reader (the walkthrough uses `finance-preparer@monienaija.local`). Verify version, clocks, units and the linked proposal reference. Use **Return to the console → Fee rules → Effective fee preview** for the four instants above. Stop the foreground launcher with Ctrl-C to discard this run.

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
| Fees | Integrated-revision sign-off; decide whether ordinary preparers should have a narrower class-name lookup. Consider durable cross-session lookup from a consumed CREATE proposal back to its saved rule if the receipt is lost. Neither is solved by granting wider access here. |
| Commissions | Model/recipient-specific terms and units; prove a full independent browser journey beyond the 25-bps prefill. Keep definitions distinct from accrual and settlement. |
| Rewards | Explain eligibility, campaign, beneficiary and funding. Prove proposal → apply → reopen; a definition or preview is not a funded credit. |
| Products | Improve lifecycle/readiness and commercial dependency explanations. Coordinate transaction-type policy and Studio navigation with their owners. |
| Limits | Separate count/amount, direction, profile rules and tier ceilings in authoring and preview; coordinate Tier 3 with its owner. Missing configuration must not read as unlimited. |
| Assignments | Make subject, institution scope, effective windows, precedence and the route to authorized management clear; distinguish direct assignments from governed definition changes. |
