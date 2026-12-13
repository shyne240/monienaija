# Arena 20 — Production-Acceptance Gap Report

As of 2026-12-13, verified at local HEAD
`80dbff38edc1184afa8c3e44b0e22faca91f8fb8` (branch
`arena/3be49e6b-monienaija`, local only — nothing pushed, no merge, no
provider activation, no real messages, no APK distribution); this report and
the input manifest were committed immediately after as doc-only commits, so
the branch tip differs from `80dbff38` only by documentation.
This report states what was closed in this cycle, what remains before
production acceptance, and who supplies each remaining dependency.

## 1. Closed this cycle — complete Customer journey verification (real backend)

Executed with the actual available backend in a disposable environment:
real AppModule API on a fresh embedded PostgreSQL instance per run
(sidecar harness only for provisioning/funding — every product call in the
evidence is an actual `/api/v1/**` request), Expo web + Chromium.

**Result (run 8, `NATIVE_EXIT=0`): 19/19 assertions, 16/16 screenshots,
`failures=[]`, 47 actual 2xx + 3 deliberate 4xx (2×401 refusals, 1×422
insufficient-funds refusal), zero unexpected network errors, zero page
errors.** Evidence: `docs/arena20/evidence/journeys/` (manifest with full
fetch log, action log, Welcome-watcher, console capture + 16 PNGs);
stdout `/tmp/journey-verify8.log`.

| Journey | Verified outcomes |
|---|---|
| **J1 — funded transfer + persistence** | Sign-in; harness-funded balance ₦5,000.00; To MonieNaija transfer ₦1,000 → receipt, confirm **201**; History row; saved beneficiary "Remi Recipient" (201); support ticket created (201); **sign-out → reopen: balance ₦4,000.00, transfer row, beneficiary, support case all persisted** |
| **J2 — refusal + recovery** | Wrong passcode → generic copy "That phone number, Customer ID or password is not correct…", **no restriction/retry reason disclosed**, actual **HTTP 401**; forgot-passcode → OTP → replace credential → **old passcode refused**, **new passcode signs in (persisted)** |
| **J3 — insufficient funds (soft refusal)** | ₦999,999 attempt → honest refusal state, **nothing debited**, balance unchanged ₦4,000.00 (Home shows "Nothing debited" row) |

Anomaly watch-item (honest record): in two early pre-instrumentation runs a
Welcome screen appeared mid-flow while auth keys stayed present, no 401, no
logout request, no page error. After instrumentation (1-second Welcome
watcher + full fetch wrapper + action log + console-warning capture) the
anomaly **did not reproduce** across the final runs (`watcherHits=[]`), and
the auth-event trace of the final run shows only legitimate
logout/re-login transitions. The underlying navigation defect that caused
the early failures was identified and is product-confirmed benign:
`TabBar.tsx` renders the active tab with `disabled={selected}`
(`aria-disabled` + `pointer-events:none`), so a script may never click the
already-active tab; hidden remnant screens from react-navigation also sort
first in text queries. Both are harness-handling issues, not session defects.
Remains a watch item only.

Also observed (non-blocking, web-only): one `validateDOMNesting` warning
(`<button>` inside `<button>`) in the browser console. No functional impact
observed in any run; native behaviour not affected by web DOM nesting.

## 2. Standing evidence reused (not repeated)

Per the reuse rule, unchanged evidence stands from prior cycles: backend
regressions 332/332 + 3,758/3,758; mobile 41/41 suites, 405/405 tests;
preservation 39/39; push-binding contract 13/13; arena22 e2e 13/13 suites,
202 tests; affected PG integrations 23/23 across three runs; guard diffs vs
baseline `55b1ac19` EMPTY (approved screens, six-digit passcode, four-digit
PIN, startup GIF, credential contracts, bank identity/saving,
pending-operation recovery); closeout smoke 7/7 shots, 6/6 assertions.
Reports: `PUSH-CLOSEOUT-REPORT.md`, `PUSH-INTEGRATION-RESULTS.md`,
`VERIFICATION-REPORT.md`, `MIGRATION-PROVENANCE.md`,
`COMBINED-MIGRATION-INPUT-MANIFEST.md` (new this cycle), prior docs.

## 3. Remaining gaps before production acceptance

| # | Gap | Status | Owner / who supplies it |
|---|---|---|---|
| 1 | **Combined-lineage acceptance 1301 → 1302 → 1303 → 1400 → 1401** — 1303 unavailable in inspected refs (full 160-ref filename scan); no substitute permitted | OPEN — exact input set and identities recorded in `COMBINED-MIGRATION-INPUT-MANIFEST.md`; 4-slot chain already proven green on a disposable DB (189 executed / 0 pending) | **Arena 23** — supplies the exact 1303 revision (reported by them as unpublished work). This owner will not recreate it or alter another owner's lineage |
| 2 | **O11 Track transfer — integrated capture** | BLOCKED by design decision, not code: two-route chooser preserved, bank execution/confirmation disabled pending approval of `BANK-IDENTITY-SAVING-PROPOSAL.md`; a third route must never be added | **Proposal owner** — approval of `docs/arena20/BANK-IDENTITY-SAVING-PROPOSAL.md` (currently NOT approved) unlocks F06 execution + O11 capture |
| 3 | **N02–N05 identity-record flows** | Honest backend boundary documented; not implementable without an approved provider contract | **Identity-record provider contract owner** — supplies the approved contract |
| 4 | **Physical-device (Android) acceptance** | NOT VERIFIED — contract acceptance is reported separately and does not imply device delivery; no SDK/adb in this environment | **Device environment owner** — Android SDK + adb + a test device/emulator |
| 5 | **Push provider activation & capability grants** | Deliberately OFF: `NOTIFICATION_PUSH_PROVIDER` default `none`, all 15 capability rows ungranted; browser evidence ≠ native registration/delivery | Separate approval path (out of scope here; no activation without explicit instruction) |
| 6 | **Full-suite reruns after this cycle** | Not justified — this cycle changed only a new verification script + new docs; no product code touched, guard diffs remain EMPTY | Reuse standing evidence; repeat only if product code changes |
| 7 | **Eligibility-fixture rows** | UPDATE statements retired (must never be re-run); fresh synthetic provisioning only | Environmental constraint — no owner action needed |

Non-gaps (explicitly closed): generic pre-login refusal N11 DECIDED —
preserved as-is, never to be re-requested; saved-surface compatibility
documented (`SAVED-COMPATIBILITY-NOTE.md`), no consumer behaviour changed.

## 4. Boundaries observed this cycle

Local commits only; no push/merge; no provider activation; no real messages;
no APK distribution; source and patches remain in this workspace (only
sanitized docs/screenshots published to Drive); historical migrations
untouched; Arena 23's 16-file credential scope preserved (hash-verified);
approved UI/credential/bank/preservation surfaces untouched (guard diffs
EMPTY vs `55b1ac19`).
