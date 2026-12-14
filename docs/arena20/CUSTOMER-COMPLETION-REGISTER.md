# ARENA 20 — Customer Completion Register (single current view, revision 2 — 2026-12-14)

This register supersedes scattered status statements for Customer acceptance as of today.
It records exact revisions, the resolved approval/version distinction, the reconciled
70-state crosswalk, accepted workflows, unresolved functionality, and external
dependencies. Prior reports (gap report, state-progress, walkthroughs) remain as dated
historical snapshots; their evidence is reused here, not repeated. Local commits only —
no push, merge, activation, deployment, or real messages.

## 1. Exact revisions

REVISION_SET
- Base: `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` (arena/5-main-web-integration)
- Mixed-history branch `arena/3be49e6b-monienaija` — pushed tip remains
  `6499766261bc302f20a1709278e6bb4a444bc4bd` (source transport; labeled mixed historical
  work, 484 files/41 commits, not a Customer-only merge candidate). LOCAL-ONLY commits on
  top (nothing pushed):
  - `2bd3113cb9c9d9d1252e5826b5eb14c5ae57eab1` — isolated-suite inventory pin 16 → 17
  - `a5f0cff7b858dd6eb3eea70031e1516b85e0531e` — register rev1 + proposal status
    addendum (superseded in place by this revision)
  - `bbd311f264e92f8e7a326f7edd05a45fa6bc1e72` — **feat: To Banks execution wiring**
    (live quote, PIN → withdrawal commitment, result/track; Save option per v2 Part B;
    honest refusal mapping)
  - `12ef6072372193eceb9fff84c88ce604e2f205be` — **test: To Banks execution contract +
    N02–N05 identity states** (code tip at publication; this documentation commit follows
    it as the branch tip — exact SHA recorded in the publication report)
- Customer build candidate `arena/20-customer-build-candidate`:
  `a6b77cefc5494a943a341bdaad14fca58daf519a` — PUSHED, PRESERVED UNTOUCHED by this cycle
  (parent `64997662…`; excludes alternative Agent implementation; 197-migration backend).
  Any APK build revision stays `a6b77cef…`; backend code identical to `64997662…`.
- Migration inventory (build candidate): **197** files, head
  `1785753602006-InstallationBindingSecret.ts`; NO 1302/1303; **no migration was added or
  changed in this cycle** (migration-governance review kept separate).
- Lab result (experimental, excluded from all refs): `/tmp/mig-lab` — **199**-migration
  combined chain applies from empty on disposable PG 18.4 (compatibility evidence only —
  NOT governance acceptance; PR #116 stays FAIL-CLOSED).

## 2. Approval/version distinction — identity/saving vs execution/O11 (current)

| Scope | Version | Approval state | Implementation |
|---|---|---|---|
| Bank recipient identity + separate saving preference | **v2** (supersedes v1) | **APPROVED** (Bounded Verification Report "approved v2 implementation"; owner direction; approved-surfaces guard diffs EMPTY vs `55b1ac19`) | **APPLIED** at `55b1ac19` (migrations 1400/1401, `setSavedPreference`); unchanged this cycle |
| Bank confirmation/**execution** (F06 Confirm → withdrawal-commitments) and **O11 integrated path** | never a proposal scope (explicit non-goal) | **AUTHORIZED 2026-12-14 (owner, this cycle):** "Bank execution implementation is now authorized within the approved To Banks journey. This supersedes the earlier 'execution not approved' implementation blocker." Recorded as a dated supersession in the proposal addendum. **Production activation, real-money transactions and deployment remain unauthorized.** | **WIRED** this cycle: live `bank-transfer-preview` quote, recipient binding via the RESOLVED-gated self-service endpoint, PIN → `POST /customers/me/withdrawal-commitments` with durable idempotency + unresolved-attempt anchoring, honest refusal mapping, result → TransferStatus. Two routes preserved; no third route; never bypasses an unavailable provider; never invents a result |

Stale-text note: the proposal header/footer ("PROPOSAL ONLY — nothing applied / both
remain unapproved") remains the pre-approval submission snapshot for identity+saving; the
earlier "execution NOT APPROVED" conclusion is now superseded by the 2026-12-14
authorization above. Approval of identity/saving never implied execution; execution now
rests on its own explicit authorization, implementation-only.

## 3. Customer crosswalk reconciliation (70 approved v8 states) — revision 2

Baseline (`DESIGN-RECONCILIATION.md` §2): M=20, C=19, X=27, B=4 (total 70).
Current: **D=68, P=2, O=0, B=0 (total 70)**.
Movement: 20 M→D; 18 C→D + 1 C→P (O11); 26 X→D + 1 X→P (N11); **4 B→D this cycle
(N02–N05)** — the identity-record states are implemented against the existing documented
Dojah contract and covered by tests (11/11); their *live reachability* is a sandbox
integration matter (§6), not an implementation gap.
- **O11 Track transfer — P.** Implementation path now exists end-to-end (chooser → To Banks
  → execution → TransferStatus); integrated-journey **capture** is an acceptance activity
  that still needs reachable provider responses (sandbox inputs, §6). The old "execution
  disabled pending approval" blocker is stale and is not carried forward; "do not add a
  third route" stands.
- **N11 Sign-in restricted — P (DECIDED, no stale blocker).** Generic pre-login refusal /
  anti-enumeration masking is the current policy; the design-specific restriction variant
  (restrictionType / server retry time) is recorded as unavailable under current policy.
  This is a decided outcome, not a pending approval — no further request will be made.
- All other rows: D (unchanged this cycle). Row identities/titles remain the verbatim v8
  index (O01–O24, N01–N15 + N18–N41, F01–F09); F-series 7/7 render Done with execution
  now genuinely wired on F06.

## 4. Accepted workflows (standing evidence reused; one customer-suite run this cycle)

- **J1 funded transfer + persistence, J2 refusal + recovery, J3 insufficient-funds soft
  refusal** — 19/19 assertions, 16/16 screenshots, failures=[] (gap report §1).
- **To Banks full journey (new):** `bank-transfer.test.tsx` **18/18** — automatic
  verification contracts (9 original) + execution contract (binding creation, server quote,
  saved reuse, Confirm→initiate→TransferStatus, 503/uncertain refusals, 404/quote blocking,
  v2 Save PATCH, stale RESERVED guard, different-params anchor).
- **Dojah identity journey (new):** `customer-kyc-verification.test.tsx` **11/11** —
  N02 record choice, N03 pending same-request re-check, N04 review with no tier promise,
  N05 configuration-incomplete + outage refusals (no identity number collected), plus the
  four pre-existing consent/ambiguity/lock contracts.
- **Customer app suite (single full run):** **41/41 suites, 419/419 tests PASS**; customer
  `tsc` 0 errors.
- **Push integration contract** — push-binding contract 13/13; arena22 e2e 13/13 suites /
  202 tests; push closeout 7/7 shots (PUSH-CLOSEOUT-REPORT).
- **Standing suites (reused, not rerun):** backend 332/332 + 3,758/3,758; mobile 405/405
  (pre-cycle baseline); preservation 39/39; affected PG 23/23; guard diffs EMPTY vs
  `55b1ac19`; postgres-acceptance 13/13 after the pin fix (rev1).

## 5. Unresolved functionality (precisely; none is a stale approval blocker)

1. **O11 integrated capture (Partial).** Implementation complete; capture blocked only on
   reachable provider responses → sandbox inputs (§6). Owner/acceptance activity.
2. **Sandbox integration of both providers** — blocked on the exact inputs in
   `ARENA20-PROVIDER-INTEGRATION-STATUS.md` §3 (flags, secret custody, config copy,
   governance rows). Application code has no remaining gap.
3. **Backfill classification (owner decision open):** legacy rows read `saved=false`; no
   grandfathering, no inferred intent (SAVED-COMPATIBILITY-NOTE).
4. **N11 restriction variant** — decided unavailable under current policy (standing
   outcome, §3).
5. **F05 Recent full-number source** — deferred unless the history projection gains one.
6. **Watch items (non-blocking):** Welcome-screen anomaly (harness-handling root cause
   recorded); web-only `validateDOMNesting` warning (approved screens untouched).

## 6. External dependencies (who supplies what)

- **Sandbox inputs (both providers):** see `ARENA20-PROVIDER-INTEGRATION-STATUS.md` §3 —
  (1) owner flags (six currently `false`), (2) secret custody: Dojah sandbox
  `DOJAH_SECRET_KEY`/`DOJAH_APP_ID` and Monnify sandbox contract keys/contract code —
  environment/secret-store of the authorized machine only, never repo/Drive/APK,
  (3) owner consent-notice + verification-policy copy, (4) maker-checker DB rows: KYC route
  (BVN/NIN → DOJAH) and wallet-institution banking provider configuration with
  `OUTBOUND_TRANSFER_SUBMIT` (sandbox).
- **Identity-record provider contract owner:** contract already exists in code (documented
  Dojah transport); any *contract change* remains that owner's.
- **Device environment owner:** Android SDK + adb + device/emulator → physical-device
  acceptance; bundled-JS launch remains inspected-not-observed.
- **Push provider path:** `NOTIFICATION_PUSH_PROVIDER=none` — activation only on explicit
  instruction (R3).
- **Arena 23 / cross-owner (D1–D4):** catalogue seed adoption, route-policy deny +
  issuance hunks, adoption of 1302/1303 + five spec pins, remaining divergences. 1303's
  exact revision is AVAILABLE (`7921721e…`) and lab-proven; formal combined-lineage
  acceptance remains an owner decision (compatibility ≠ governance acceptance).
- **Environment constraints:** eligibility-fixture UPDATEs retired (never re-run);
  `arena20-round3-capture.cjs` never rerun.

## 7. Gaps fixed (independently executable) — cumulative

- **Rev1:** postgres-acceptance isolated-suite pin 16 → 17 (13/13 PASS); proposal status
  addendum recording the identity/saving vs execution distinction.
- **Rev2 (this cycle):**
  1. **To Banks execution wired** (was fixture-labeled disabled Confirm) — live quote,
     binding creation/reuse, PIN → withdrawal commitment, result/track, durable
     idempotency + unresolved-attempt anchoring, honest refusal mapping; fixture module
     marked superseded (retained as history); "Try again" now genuinely re-issues.
  2. **N02–N05 identity states completed and tested** against the existing Dojah contract
     (previously recorded backend-blocked; the contract was already in the tree — the
     remaining gap was coverage, now closed).
  3. **Approval blockers reconciled:** execution authorization recorded (supersession
     addendum); O11/N11 stale blocker text not carried forward (§3).

## 8. Boundaries observed

Local commits only on `arena/3be49e6b-monienaija`; published build candidate
(`a6b77cef…`) and mixed-history transport (`64997662…`) unchanged; **no push** this cycle;
no merge; no deployment; no production activation; no grants; no real messages; no APK
distribution; no live provider call, production credential, real identity record or
real-money movement; no migration/governance change; secrets never read into evidence;
source and builds stay out of Drive (this register and the provider-integration status
note are the sanitized published artifacts).
