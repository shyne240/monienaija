# ARENA 20 — Customer Completion Register (single current view, 2026-12-14)

This register supersedes scattered status statements for Customer acceptance as of today.
It records exact revisions, the resolved approval/version distinction, the reconciled
70-state crosswalk, accepted workflows, unresolved functionality, and external
dependencies. Prior reports (gap report, state-progress, walkthroughs) remain as dated
historical snapshots; their evidence is reused here, not repeated. Local commits only —
no push, merge, activation, deployment, or real messages.

## 1. Exact revisions

REVISION_SET
- Base: `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` (arena/5-main-web-integration)
- Mixed-history branch `arena/3be49e6b-monienaija`:
  `6499766261bc302f20a1709278e6bb4a444bc4bd` — PUSHED (source transport; labeled mixed
  historical work, 484 files/41 commits, not a Customer-only merge candidate). This
  cycle's isolated changes are LOCAL ONLY on top of it: pin fix
  `2bd3113cb9c9d9d1252e5826b5eb14c5ae57eab1` + this register/addendum doc commit
  (local HEAD at publication; its exact SHA is the branch tip after this commit and is
  recorded in the publication report — nothing pushed).
- Customer build candidate `arena/20-customer-build-candidate`:
  `a6b77cefc5494a943a341bdaad14fca58daf519a` — PUSHED, PRESERVED UNTOUCHED by this cycle
  (parent `64997662…`; excludes alternative Agent implementation; 197-migration backend).
- Backend/client build revision for any APK: `a6b77cefc5494a943a341bdaad14fca58daf519a`
  (backend code identical to `64997662…` / `ec68ce1f3b242ebaa9dfb8033816c14227e1aedd`).
- Migration inventory (build candidate): **197** files, head
  `1785753602006-InstallationBindingSecret.ts`; NO 1302/1303.
- Lab result (experimental, excluded from all refs): `/tmp/mig-lab` — **199**-migration
  combined chain (197 + Arena 18 1302 reviewed blob `6af6b584…` + Arena 23 1303 blob
  `149624b4…` from `7921721e7322959bf792b1a0b0881d469304751d`) applies from empty on
  disposable PG 18.4 (ledger exit 0); post-reconciliation unit 43/43 + PG 8/8 suites green
  (compatibility evidence only — NOT governance acceptance).

## 2. Approval/version distinction — bank identity/saving vs bank execution/O11 (resolved)

| Scope | Version | Approval state (recorded evidence) | Implementation |
|---|---|---|---|
| Bank recipient identity `(bank, account)` + separate saving preference (the proposal's two decisions) | **v2** (supersedes v1; v1 never approved) | **APPROVED** — "the approved v2 implementation" (Drive: *Arena20 — Bounded Verification Report (Bank Identity & Saving v2)*, 2026-12-13); "Per owner direction this cycle" (`SAVED-COMPATIBILITY-NOTE.md`); listed among approved surfaces with guard diffs EMPTY vs `55b1ac19` (gap report §2) | **APPLIED** at `55b1ac19`: migrations `1785753601400`/`1785753601401`, `setSavedPreference` routes, fixture surfaces; seven-point bounded verification recorded (14/14 affected suites, isolated 39/39, static checks 0) |
| Bank confirmation/**execution** (F06 Confirm → withdrawal-commitments) and **O11 integrated capture** | never proposed (explicit non-goal of v1/v2) | **NOT APPROVED** — "Bank confirmation/execution remained disabled throughout" + §9 "no bank/financial execution" (same verification report); STATE-PROGRESS items 2/4 + O11 row; gap report remaining-gap row 2 (owner must approve the execution step) | **NOT WIRED** — Confirm disabled, chooser keeps exactly two approved routes, O11 stays Partial. **Not enabled by inference; no code/gate changed.** |

Stale-text resolution: the proposal's header ("PROPOSAL ONLY — nothing applied") and
footer ("both remain unapproved") are the pre-approval submission snapshot; they are
superseded for identity+saving by the approval records above and are recorded as such in
the dated **Status addendum** appended to `BANK-IDENTITY-SAVING-PROPOSAL.md` (append-only;
historical text preserved). Approval of identity/saving does NOT extend to execution.

## 3. Customer crosswalk reconciliation (70 approved v8 states)

Baseline (`DESIGN-RECONCILIATION.md` §2): M=20, C=19, X=27, B=4 (total 70).
Current (`STATE-PROGRESS.md`, re-checked this cycle): **D=64, P=2, O=0, B=4 (total 70)**.
Movement math verified nonoverlapping: 20 M→D; 18 C→D + 1 C→P (O11); 26 X→D + 1 X→P
(N11); B unchanged (N02–N05). Row identities/titles are the verbatim v8 index (O01–O24,
N01–N15 + N18–N41, F01–F09); F-series 7/7 render Done with execution explicitly disabled
on F06. No state was upgraded this cycle; no state was downgraded.

## 4. Accepted workflows (standing evidence reused — no reruns this cycle)

- **J1 funded transfer + persistence, J2 refusal + recovery, J3 insufficient-funds soft
  refusal** — 19/19 assertions, 16/16 screenshots, failures=[], 47×2xx + 3 deliberate
  4xx (run 8; gap report §1; `docs/arena20/evidence/journeys/`).
- **Transfer/chooser + bank entry surfaces** — chooser (3), bank entry (9),
  send-money auto-lookup, Home shortcuts; probe `arena20-probe-phasec.cjs` 20/20.
- **Push integration contract** — push-binding contract 13/13; arena22 e2e 13/13 suites /
  202 tests; push closeout 7/7 shots, 6/6 assertions (PUSH-CLOSEOUT-REPORT).
- **Standing suites** — backend 332/332 + 3,758/3,758; mobile 41/41, 405/405; preservation
  39/39; affected PG integrations 23/23; guard diffs EMPTY vs `55b1ac19`.
- **This cycle's targeted verification** — `test/postgres-acceptance.spec.ts` 13/13 PASS
  after the pin fix (§7). No broad rerun performed.

## 5. Unresolved functionality (not independently executable — owner/external)

1. **O11 Track transfer — integrated capture (Partial).** Blocked: no integrated path
   reaches TransferStatus while execution is disabled; isolated-fixture capture is
   design-review-only and does not close acceptance. Needs §2 execution approval first.
2. **Bank execution wiring (F06 Confirm → withdrawal-commitments).** Not built; requires
   explicit execution approval (separate from the approved identity/saving scope).
3. **N11 Sign-in restricted (Partial, DECIDED).** Generic pre-login refusal preserved by
   decision; restriction variant unavailable under current policy — standing outcome, not
   a pending request.
4. **Backfill classification (owner decision open).** Legacy rows read `saved=false`;
   no grandfathering, no inferred intent (SAVED-COMPATIBILITY-NOTE).
5. **F05 Recent full-number source** — deferred unless the history projection gains one.
6. **Watch items (non-blocking):** Welcome-screen anomaly (not reproduced after
   instrumentation; harness-handling root cause recorded); web-only
   `validateDOMNesting` warning (no functional impact; approved screens untouched).

## 6. External dependencies (who supplies what)

- **Proposal owner:** explicit approval of the bank EXECUTION step → unlocks F06
  execution + O11 integrated capture (gap report row 2).
- **Identity-record provider contract owner:** approved contract → N02–N05 (4 Blocked).
- **Device environment owner:** Android SDK + adb + device/emulator → physical-device
  acceptance (R4).
- **Push provider path:** `NOTIFICATION_PUSH_PROVIDER=none`, 15 capability rows ungranted —
  activation only on explicit instruction (R3).
- **Arena 23 / cross-owner (D1–D4):** adoption of additive catalogue seed entries (D1),
  route-policy deny block + issuance tightening (D2), adoption of 1302/1303 + five spec
  pins (D3), remaining divergences (D4). 1303's exact revision is now AVAILABLE
  (`7921721e…`) and lab-proven — formal combined-lineage acceptance remains an owner
  decision (compatibility ≠ governance acceptance; PR #116 stays FAIL-CLOSED).
- **Environment constraints:** eligibility-fixture UPDATEs retired (never re-run);
  `arena20-round3-capture.cjs` never rerun.

## 7. Gaps fixed this cycle (independently executable)

- **`test/postgres-acceptance.spec.ts` isolated-suite count pin 16 → 17** (three
  assertions + comment). Evidence: 17 `*.isolated-pg.test.ts` exist; both ARENA 20
  suites (`arena20-credential-compat`, `arena20-bank-identity-saving`) are claimed by the
  suffix-matching runner (`jest.isolated-kyc.config.js` testRegex) and CI invokes
  `test:pg:isolated-kyc`; the inventory's PASS/unclaimed-empty property was already green
  with 17 — only the hardcoded count was stale (it had been raised once already, 15→16,
  when credential-compat landed). No assertion removed or weakened; runner-claim,
  substantial-matrix and exclusion-property tests untouched. **Targeted re-run: 13/13
  PASS, exit 0.** This closes the three known root-test failures from the build-candidate
  manifest.
- **Proposal status addendum** appended to `BANK-IDENTITY-SAVING-PROPOSAL.md`
  (append-only, 39 lines) recording §2's distinction with evidence citations, so the
  stale header can no longer be read as contradicting the applied identity/saving state
  — or as approving execution.

## 8. Boundaries observed

Local commits only on `arena/3be49e6b-monienaija`; the published build candidate
(`a6b77cef…`) and the mixed-history transport (`64997662…`) are unchanged; no push this
cycle; no merge; no bank/financial execution enabled; no activation; no deployment; no
real messages; no shared/production database touched; no broad test reruns; source and
builds stay out of Drive (this register is the sanitized published artifact).
