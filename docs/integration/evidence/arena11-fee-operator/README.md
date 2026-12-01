# Fee operator helpers — handoff for issue #66

Base: `arena/5-main-web-integration` at `0f7cce698faa285cdf6890194e9e5ea15f31e6a5`. **Helpers only, not wired into the Admin Web.** The shared drawer, fee registry, checker cards, navigation and [#52](https://github.com/shyne240/monienaija/pull/52)'s authoring contract and test are untouched. [Issue #66](https://github.com/shyne240/monienaija/issues/66) is the handoff point: wait for a single agreed writer before integrating. No permission, rule-resolution, approval or posting policy changes.

## Tested files

| Path (repository root) | Purpose |
| --- | --- |
| `apps/admin-web/src/utils/fee-operator-values.ts` | `nairaToMinor` / `minorToNairaInput` for NGN; `percentToBps` / `bpsToPercentInput` for fee rate and VAT; `integerInput` for unscaled integer controls such as priority. |
| `apps/admin-web/src/utils/fee-operator-time.ts` | `feeWallTimeToInstant(text, entryZone)` and `instantToFeeWallTime(instant, displayZone)`. Both require an explicit `Africa/Lagos` or `UTC`. |
| `apps/admin-web/__tests__/fee-operator-helpers.test.ts` | Exact values, invalid input, zone switches, and create/modify payloads through the **existing** builder (including the commission bps regression). No HTTP writes. |
| `scripts/check-fee-operator-clock.cjs` | Offline native Chromium `datetime-local` probe in two browser zones using the actual TypeScript helper. No mock operator screen or API. [Recorded readings](helper-clock.ndjson). |

## What passed, and what still fails

- ₦50.00 → **`"5000"`** minor units. Stored `50` bps → **`"0.50"`** in a percent-labelled input → `50` bps. Blank optional input is `undefined` (omitted); explicit ₦0.00 is `"0"`, 0% VAT is numeric `0`, and priority `0` renders as `"0"`. More than two decimal places, malformed numbers and unsafe numeric wire integers are refused, not rounded.
- On 15 December 2026, **12:00 Lagos → 11:00 UTC**; **12:00 UTC → 13:00 Lagos**. In Chromium 153.0.8010.0, both Lagos and UTC browser contexts switched the display Lagos → UTC → Lagos. All six native input readings round-tripped to **`2026-12-31T23:04:05.007Z`**, including across midnight.
- The 35 helper tests passed under **both** `TZ=Africa/Lagos` and `TZ=UTC`. The helper, existing authoring contract, surface and catalogue suites together passed **111/111 under UTC**. Under Lagos they passed **110/111**: the unchanged drawer test `fee creation submits a proposal and never claims the rule exists` expected `2026-03-01T00:00:00.000Z` but received `2026-02-28T23:00:00.000Z`. Reproduced separately on the unmodified base. **Do not change the test to bless the shift.** Admin Web type-check and build passed.

### Run the helper checks

From the tested checkout, Node 22 (full ICU). Only synthetic literals are used; no database, accounts, server or provider calls needed.

```sh
npm ci --prefix apps/admin-web
for zone in UTC Africa/Lagos; do
  TZ="$zone" npm --prefix apps/admin-web test -- --runInBand \
    --runTestsByPath __tests__/fee-operator-helpers.test.ts || exit 1
done
npm ci                         # root dev dependencies include Playwright and TypeScript
npx playwright install chromium # skip if Chromium is already installed
node scripts/check-fee-operator-clock.cjs
```

For a system or repo-packaged Chromium, set `FEE_CHROMIUM_PATH` to its executable and provide its OS libraries rather than installing a second browser. The probe fails on a clock/precision mismatch and prints one JSON record per browser zone on success.

## Intended call sites — for the confirmed writer, not changes in this commit

1. **Maker / reopen — `apps/admin-web/src/screens/authenticated/CommercialAuthoringDrawer.tsx`** (`seedValues`, `AuthoringField` / `toInputValue`, `submit`, proposal receipt). Hydrate the NGN flat/min/max inputs with `minorToNairaInput`, and rate/VAT inputs labelled **%** with `bpsToPercentInput`. Keep operator text while typing. Convert on review/submission; report validation errors inline. For unscaled priority, or a commission field still labelled **bps**, use `integerInput` (25 bps displays **25**, not 0.25). Do not rescale minor units/bps twice or label other currencies ₦. Use the existing builder, version and immutable fields. These representation helpers do **not** widen the builder's 18-digit amount or priority limits. Blank is not an instruction to clear a saved field.
2. **Schedule — same drawer.** Keep the exact saved ISO instant as the source of truth and the labelled entry/display zone separately. On zone change, project that instant with `instantToFeeWallTime`; **do not** reinterpret the old input string in the new zone. Allow millisecond input (`step="0.001"`). Only an intentional time edit calls `feeWallTimeToInstant`; preserve untouched values and reject incomplete/invalid edits. Show *both* clocks with zone labels on review. Fee start is inclusive and immutable on modify; end is exclusive and optional.
3. **Registry / resolution / reopen — `apps/admin-web/src/screens/authenticated/CommercialRulesScreen.tsx`.** The parent currently closes the drawer in `onRequested`; retain the real proposal reference/receipt instead of implying a rule already exists. Format the authoritative saved terms in fee detail. Pass the explicit instant, not `new Date(localText)`, from `FeeResolutionPreview` to the existing `at` query. Carry the returned rule reference to authorized detail/reopen. Product/eligible target choices must come from authorized business-name/reference reads, not extra grants or hardcoded `STANDARD` outside test data.
4. **Checker and applied receipt — `apps/admin-web/src/components/CommercialApprovalInbox.tsx`.** Render fee `policy.requestDetails` with the same units and both clocks. Keep this display separate from `resolveCommercialExecutionTarget`: replay the stored body, **never** text parsed from a review card. Separate **Awaiting review**, **Approved — not applied** and **Applied**. Only use the successful authorized execute response for the applied rule reference. Keep self-approval refusal, MFA, scope checks, and version/fingerprint binding unchanged.

### Baseline is not after-fix evidence

Read-only reproduction from the normal Fee rules / Commission rules menu on this base, Finance Preparer, disposable PostgreSQL (180 migrations, 11-role and agent-network synthetic seeds): [two-zone observations](baseline-0f7cce69/reproduction.json), [Lagos time](baseline-0f7cce69/start-Africa-Lagos.png), [UTC time](baseline-0f7cce69/start-UTC.png), [fee edit](baseline-0f7cce69/edit-feeRules.png), [commission edit](baseline-0f7cce69/edit-commissionRules.png). The stored 50-bps fee, 25-bps commission and both zero priorities appeared blank in edit. No form was submitted. This proves a prefill defect, **not** a lost database value.

## Remaining by Studio tab

| Tab | Remaining work |
| --- | --- |
| Fees | After #66, wire the helpers and scoped lookups. Prove the ₦50 Wallet Transfer / Standard proposal (explicit 0% VAT), independent UTC checker, self-approval refusal, approved-but-unapplied state, entitled apply, reference-based fresh-session reopen, unrelated edit and before/at start/end boundaries on disposable PG. Capture actual maker, checker and reopened screens for the single draft PR. |
| Commissions | Recheck the shared rate and priority prefill on the real drawer after wiring; model-specific authoring and payouts are separate work. |
| Rewards | Review shared-control regressions when wired; reward definition and funded payout remain distinct. |
| Products | Reuse authorized catalogue labels/references in Fees; catalogue lifecycle and navigation redesign stay separate. |
| Limits | Keep count and amount units distinct; profile/rule authoring and tier ceilings stay with their owners. |
| Assignments | No changes to assignment authority, scope, precedence or direct-vs-governed flows. |
| Preview | Prove as-of fee results against the applied rule; wider advisory sections, statutory terms and accounting are outside this slice. |
