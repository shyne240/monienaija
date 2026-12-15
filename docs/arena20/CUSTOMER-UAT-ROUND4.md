# ARENA 20 — Customer App UAT Report, Round 4 (supported-state completion)

**Date:** 2026-12-15 · **Branch:** `arena/3be49e6b-monienaija` (local commit only —
no push, no merge, no deployment) · **Preserved revision:** `ca4f59269a2fbc8f50d04458bdc6506050c5656e`
· **Environment:** Arena isolated Linux — actual Customer App (Expo web, Chromium
412×915@2x) against the actual disposable backend (real AppModule API + fresh embedded
PostgreSQL cluster `kyc_batch2_4a06e666…`, loopback sidecar `127.0.0.1:55445`,
console OTP mirror).

**Scope of this UAT:** complete the remaining *supported* acceptance work from the
state inventory — UI states that need no external provider and no native device —
plus visual comparisons, navigation, validation, and session/recovery presentation.
Provider-dependent and native-dependent items stay explicitly open. S1 readiness
reporting is out of scope and produced nothing this round.

## 1. Inventory inspected before testing

| Source | Role | State |
| ------ | ---- | ----- |
| `CUSTOMER-COMPLETION-REGISTER.md` rev 2 | single current view (supersedes older reports) | D=68 / P=2 / O=0 / B=0 (70 rows) |
| `STATE-PROGRESS.md` | dated historical snapshot (64 D / 2 P / 4 B) | not re-opened; superseded per the register |
| Partial rows | O11 Track transfer | provider-dependent capture — **stays open** |
| Partial rows | N11 Sign-in restricted | decided under current policy — **stays open** |
| Backend-blocked history | N02–N05 | implementation + tests done; live reach provider-dependent — **stays open** |

No row was upgraded on memory: every completion below names its artifact.

## 2. What was completed (all supported, no provider, no native)

| Area | Completed | Evidence |
| ---- | --------- | -------- |
| **UI state — N14** Wallet connection error (browser evidence was pending) | Captured (induced dashboard abort), then a **defect was found and fixed**: the app rendered a contradictory "No wallet provisioned yet" card under the approved banner; the card now appears only on a successful read that finds no wallet (`HomeScreen`), locked by two new `home.test` assertions; **re-captured post-fix** | `evidence/round4/08-…` (as-found), `evidence/round4/n14-fix/01-…` (post-fix), `home.test` 12/12 |
| **UI state — N23** History empty (old frame predated copy alignment) | Recaptured on a fresh, never-funded, never-transacted account; approved copy renders from a genuine zero-row server response | `evidence/round4/04-…` |
| **Validation** | (a) sign-in empty submit → client banner, **0 requests**; (b) registration `123` → server rejection banner, **no OTP issued**; (c) amount `0` → refused before review, **0 quote POSTs**; (d) incomplete bank account → gated, **0 account-enquiry POSTs** | `01/03/06/07-…` + manifest counters |
| **Navigation** | Footer cycle Home→Transfer→History→Profile→Home with root markers; chooser renders **exactly two** approved routes (0 withdraw entries, 0 mode toggles); active tab non-re-clickable (`aria-disabled`); pushed screens exit in-app | `05-…` + manifest assertions |
| **Session/recovery presentation** | Durable session survives reload without forced logout; recovery **wrong code** → "That code did not match" honest rejection with credential untouched (field cleared in frame) | `10-…`, `11-…` |
| **Visual comparisons** | 14 design-vs-app composites (v8 pages p5/p13/p25/p34/p35/p36/p41/p43/p48/p51/p60/p64/p65/p70 vs app frames); design copy matches the app verbatim on O02/N14/N39 (and round-3 states reused, not re-run) | `evidence/round4/comparisons/` |

## 3. Defects found and disposition

| # | Finding | Disposition |
| - | ------- | ----------- |
| 1 | **N14 presentation:** error banner + contradictory "No wallet provisioned yet" card + extra "Contact support" during a failed read (design p41 shows the banner as the whole wallet section) | **Fixed this round** (minimal render guard + test contract + targeted re-capture; pre-fix frame preserved) |
| 2 | N08: app's server-rejection banner uses the approved generic mapping rather than design-specific wording | **Recorded as observation** — approved copy is test-locked; changing product copy was not requested |
| 3 | Design p41 "My wallet" section heading is absent from the app Home | **Recorded as design-frame note** — the app's Home composition (O06) is an accepted surface; not a regression |
| 4 | Post-shot footer-tab exit failed on the pushed BankTransfer screen (harness only) | **Harness corrected** (in-app exit); no evidence affected; recorded in `manifest.json` |

## 4. Test gates

| Gate | Result |
| ---- | ------ |
| Customer mobile jest (full, serial) | **41/41 suites, 420/420 tests PASS** (re-run after the N14 fix) |
| Customer `tsc` | **0 errors** |
| eslint on changed files | **0** |
| prettier on changed files | **clean and stable** |
| Pre-existing app prettier warnings (14 files, bank/push services + tests) | **untouched, predate this round** — zero changes outside the two edited files |
| Backend suites | **no backend change** — standing 332/332 + 3,758/3,758 reused, never re-run |
| Round-4 harness run | 11/11 shots + targeted N14 re-capture 1/1; boundary counters all zero |

## 5. Boundary compliance (asserted in the run, verified in the manifest)

- **No financial writes:** 0 transfer-quote POSTs, 0 transfer confirms, 0 withdrawal
  commitments, no sidecar `/fund`. Accepted transfer/recovery evidence (J1–J3,
  round 3, journeys) preserved and **not repeated**.
- **No provider calls:** 0 account-enquiry POSTs, no KYC submission, OTPs via console
  mirror only. Routing unchanged — Monnify primary BVN/NIN + banking; Dojah address +
  alternative BVN/NIN; Robase OTP. **No flag, credential, grant or activation change.**
- **No eligibility fixture SQL:** read-only DB access; no consent / provider-evidence /
  assessment validity touched; `arena20-round3-capture.cjs` **never rerun**.
- **PR #113** fresh-key correction: handled separately — not integrated, not duplicated.
- **No push, no deployment, no APK.** Source stays in GitHub; credentials stay private;
  this report and the walkthrough are the sanitized publishable artifacts.

## 6. Open items (unchanged; each needs what it names)

1. **O11 integrated capture** — needs reachable provider responses (sandbox inputs);
   owner/acceptance activity. Two chooser routes stay as approved; no third route.
2. **N02–N05 live reachability** — provider/contract matter (implementation is done
   and tested).
3. **Android acceptance** (startup GIF playback, splash handoff) — needs SDK/adb/device.
4. **N11 restriction variant** — decided unavailable under current policy (standing).
5. **Backfill classification** and **F05 recent full-number source** — owner decisions.
6. **Local Ubuntu provider-test environment** — pending (S1 stays unstarted; no S1
   readiness claims are made here).

## 7. Artifacts

- Evidence: `docs/arena20/evidence/round4/` (12 PNGs + `manifest.json` +
  `n14-fix/` + `comparisons/` ×14)
- Harness: `scripts/arena20-round4-capture.cjs` (flow-filter capable; round-3 harness
  untouched)
- Walkthrough: `docs/arena20/ROUND4-WALKTHROUGH.md`
- Inventory update: `CUSTOMER-COMPLETION-REGISTER.md` §9 (round-4 addendum)
- Product change: `apps/customer-mobile/src/screens/authenticated/HomeScreen.tsx` +
  `apps/customer-mobile/__tests__/home.test.tsx` (both gates above)
