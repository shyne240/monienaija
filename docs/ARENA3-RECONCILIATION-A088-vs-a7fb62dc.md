# Arena 3 — Reconciliation note: this report (ed8c9d82 / e78582ff) vs the preceding closeout (a7fb62dc, 44 suites / 589 tests)

- **Purpose:** reconcile two Arena 3 closeout reports that cite different client revisions and
  different test totals, before any further implementation.
- **Method:** read-only. Local `git` object/ref inspection, one read-only `git ls-remote`, one
  bounded full test run of the current tree, and reads of the preceding reports on Google Drive.
  **No implementation, no push, no merge, no copy/reset/delete of either lineage, no fetch, no
  deployment, no activation.**
- **Sanitization:** this document contains no tokens, keys, passcodes, connection strings,
  customer data or personal data. Source and diffs remain in the authorized workspace (and on
  GitHub for pushed history); they are not uploaded anywhere.

---

## 1. Current repository state (machine-verified)

| Item | Value |
| --- | --- |
| Repository path | `/home/user/monienaija` (toplevel confirmed by `git rev-parse --show-toplevel`) |
| Branch | `arena/3be49e6b-monienaija` |
| Full HEAD | `e78582ff27c80b94def2ce8137d5e4e9150a228e` — `docs(arena3): corrected Arena 22 concurrency finding, A088 closeout, frame crosswalk rev 2` |
| Branch base | `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` — `Merge pull request #102 from shyne240/arena/843c38d0-monienaija` (2026-12-08) |
| Working tree | Clean except three pre-existing untracked debug probes: `scripts/.debug-histprobe.cjs`, `scripts/.debug-support.cjs`, `scripts/.debug-tabprobe.cjs` (never committed, not part of any report) |
| This round's commits | `ed8c9d829286ba5f280d87f463722ce870a0afcb` (A088 implementation) → `e78582ff27c80b94def2ce8137d5e4e9150a228e` (docs) |
| Server SHA cited by both reports | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (present locally; `git cat-file -t` = commit) |
| Push state | Nothing pushed from this session; no PR, no merge |

## 2. Is `a7fb62dc` an ancestor of this HEAD? — the actual Git results

The preceding report (Drive: **AGENT-CONSOLIDATED-ACCEPTANCE-CHECKLIST**) names its client HEAD as
`a7fb62dc44e6c300a620195dd9207b65972c4128` on branch `arena/843c38d0-monienaija` (branch base
`c1274bca7de93355e6bcf2a3be757e445d588607`). Actual results in this clone:

```
$ git cat-file -t a7fb62dc
fatal: Not a valid object name a7fb62dc            → object ABSENT

$ git rev-parse a7fb62dc
fatal: ambiguous argument 'a7fb62dc': unknown revision   → ABSENT

$ git merge-base --is-ancestor a7fb62dc HEAD
fatal: Not a valid object name a7fb62dc            → exit 128: ancestry NOT COMPUTABLE

$ git rev-list --all | grep '^a7fb62dc'            → no match (absent from every ref)
$ git rev-list HEAD   | grep '^a7fb62dc'           → 0 matches (NOT reachable from HEAD)
$ git cat-file --batch-all-objects … | grep …      → not in the object store at all
$ git ls-remote origin                             → exit 0, 304 refs, 0 matches for a7fb62dc
                                                     (never pushed to origin, or since removed)
```

**Conclusion, stated exactly:** the direct ancestor test **cannot run** (exit 128, object
unknown). By reachability over every ref in this clone — including HEAD itself — `a7fb62dc` is
**not reachable and therefore not an ancestor of this HEAD**. Equivalence of the two lineages is
**neither claimed nor disprovable beyond that**: with the object absent, `git` cannot produce a
merge-base, diff, or tree comparison against it. Per instruction, nothing was fetched, merged,
copied, reset or deleted to change that.

The same absence applies to every companion revision the preceding reports name:

| Revision (preceding reports) | Role | Present here? |
| --- | --- | --- |
| `a7fb62dc44e6c300a620195dd9207b65972c4128` | client HEAD, A088 closeout | **ABSENT** |
| `df6e2a47` | A088 implementation commit | **ABSENT** |
| `4238b311` | A088 server-contract evidence | **ABSENT** |
| `96b98f31` | documentation commit | **ABSENT** |
| `784731fd` | earlier client SHA in the test summary | **ABSENT** |
| `717dcc26…` / `0bc35456` / `d1c369eb` | push registration / token-refresh work | **ABSENT** |
| `4185e270` / `f62e0286` / `bca12fcd` | earlier Arena 3 frame work | **ABSENT** |
| `c1274bca7de93355e6bcf2a3be757e445d588607` | their branch base (PR #82) | present |
| `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` | server tested by both reports | present |

Lineage relationship that *is* verifiable: this branch's base `4e30e508` is GitHub PR **#102**,
which merged **an earlier state of `arena/843c38d0-monienaija`** ("agent-mobile startup +
recipient fixes" integration tip `18f00e8c`) into `arena/5-main-web-integration` on **2026-12-08**.
If `a7fb62dc` had been part of that merged snapshot, its object would exist in this clone — it
does not. The preceding closeout's commits were therefore never part of this lineage's history
(consistent with its own "local only, nothing pushed" statements and the zero `ls-remote` match).

## 3. Exact changed-file comparison — what is and is not possible

**`a7fb62dc` ↔ `e78582ff`: not possible.** One side of the comparison does not exist in this
clone (§2). No equivalence is asserted; the two reports are treated as records of two different
branches.

What *can* be compared exactly, all machine-generated:

### 3a. This round (`d735f12e..e78582ff`) — 14 files, 1981 insertions / 10 deletions

```
apps/agent-mobile/__tests__/a088-expiry-recovery-chain.test.tsx        (A, +641)
apps/agent-mobile/__tests__/navigation.test.tsx                        (M, +39/-…)
apps/agent-mobile/src/navigation/AppNavigator.tsx                      (M)
apps/agent-mobile/src/navigation/types.ts                              (M)
apps/agent-mobile/src/screens/authenticated/PendingOperationRecoveryScreen.tsx (A, +663)
apps/agent-mobile/src/screens/authenticated/cash-in/CashToWalletConfirmScreen.tsx   (M)
apps/agent-mobile/src/screens/authenticated/cash-out/WalletToCashConfirmScreen.tsx  (M)
apps/agent-mobile/src/screens/unauthenticated/LoginScreen.tsx           (M)
apps/agent-mobile/src/services/pending-operation.ts                     (M, +28, additive only)
apps/agent-mobile/src/store/auth-store.ts                               (M, +33/-3)
apps/agent-mobile/src/utils/session-expiry.ts                           (A, +38)
docs/ARENA22-CONCURRENCY-FINDING-HANDOFF.md                             (A, +174)
docs/ARENA3-A088-RECOVERY-CLOSEOUT.md                                   (A, +124)
docs/ARENA3-FRAME-RECONCILIATION-A001-A090-REV2.md                      (A, +172)
```

Scope probes (both empty, i.e. proof of non-touch):

```
$ git diff --name-only d735f12e..e78582ff -- . ':(exclude)apps/agent-mobile' ':(exclude)docs'
(empty)
$ git diff --name-only d735f12e..e78582ff -- src/ test/ apps/customer-mobile/ package.json package-lock.json
(empty)
```

### 3b. This whole branch (`4e30e508..e78582ff`) — 479 files (prior Arena 20/22 cycles included)

| Area | Files |
| --- | --- |
| `docs` | 249 |
| `apps/customer-mobile` | 90 |
| `src` (backend) | 71 |
| `test` (backend specs) | 46 |
| `apps/agent-mobile` | 11 |
| `scripts` | 8 |
| root (`package.json`, `package-lock.json`, `.gitignore`, `.env.example`) | 4 |

Commit chain (30 commits, `4f26a761` → `e78582ff`): Arena 20 theme/capture/closeout commits,
push-integration reconciliation `888f6079`, Arena 20 journey/closeout docs `d735f12e`, then this
round `ed8c9d82` + `e78582ff`.

### 3c. Their changed-file inventory — as recorded in their own reports, cross-checked here

From the preceding reports (`ARENA3-CLOSEOUT (corrected, token refresh closed)`, test summary):
push client files `src/services/push-binding.ts`, `src/services/push-navigation-agent.ts`,
`src/components/PushNotificationBridge.tsx`, `App.tsx`, `app.json`, `tsconfig.json`,
`package.json/lock`, tests `push-binding.test.ts` (28), `push-navigation-agent.test.ts` (12),
`push-bridge-registration.test.tsx` (8), `push-token-refresh-lifecycle.test.tsx` (12), plus the
A088 trio `session-expiry-recovery.test.ts` (20), `a088-recovery-screen.test.tsx` (10),
`a088-post-signin-routing.test.tsx` (5), harness `scripts/push-token-refresh-live.js`, docs
`A088-RECOVERY.md`.

Cross-check in this checkout (all absent):

```
$ find apps/agent-mobile -name '*push*' -not -path '*/node_modules/*'     → (none)
$ ls …/session-expiry-recovery.test.ts …/a088-recovery-screen.test.tsx
  …/a088-post-signin-routing.test.tsx                                     → NONE exist
$ ls apps/agent-mobile/A088-RECOVERY.md                                   → absent
$ ls test/a088*                                                           → none (their backend
                                                                            A088 specs are not
                                                                            in this clone)
```

So the two reports describe **disjoint A088/push client test surfaces** — different files,
different implementations (`SessionExpiredRecoveryScreen`/`usePostSignInRecovery` there vs
`PendingOperationRecoveryScreen`/`pendingRecoveryLanding` here), same approved product decision.

## 4. Test commands, configuration, and why the totals differ

Both reports ran the same *kind* of command — a full `npx jest` inside `apps/agent-mobile` — on
**different trees**:

| | Preceding report | This report |
| --- | --- | --- |
| Command | `npx jest` full run in `apps/agent-mobile` (its test summary: "npx jest in apps/agent-mobile (full)") | `npx jest --runInBand` in `apps/agent-mobile` (package script `test` = `jest --watchAll=false --runInBand`) |
| Config | `jest.config.js`: preset `jest-expo`, `testMatch: **/__tests__/**/*.test.[jt]s?(x)` (+ the other branch's own additions) | identical pattern: preset `jest-expo`, `testMatch **/__tests__/**/*.test.[jt]s?(x)`, `setupFilesAfterEnv: []` |
| Tree | `a7fb62dc` (branch `arena/843c38d0-monienaija`) — **unavailable here** | `e78582ff` (branch `arena/3be49e6b-monienaija`) |
| Result | **44 suites / 589 tests PASS**, 38.3 s; tsc clean; eslint clean (per checklist + test summary, revision-pinned to `a7fb62dc`) | **28 suites / 383 tests PASS**, 30.2 s, exit 0 — **re-run in this session** (`Test Suites: 28 passed, 28 total; Tests: 383 passed, 383 total`) |

Reconciliation of the delta (16 suites / 206 tests):

1. **Documented, verifiable absences in this tree** (their files simply do not exist here):
   push suites — 4 suites / 60 tests (`push-binding` 28 + `push-navigation-agent` 12 +
   `push-bridge-registration` 8 + `push-token-refresh-lifecycle` 12, per their closeout at
   41 suites / 554 tests); their A088 trio — 3 suites / 35 tests (20 + 10 + 5, per their test
   summary). Subtotal: **7 suites / 95 tests**.
2. **This tree's offsetting additions** do not change the comparison (they are already inside the
   28/383): this lineage's A088 adds `a088-expiry-recovery-chain.test.tsx` (16 tests) and the
   navigation-landing assertions.
3. **Remainder — 9 suites / ≈111 tests — cannot be enumerated.** Their exact file list lives only
   in the `a7fb62dc` tree, which is unavailable (§2). No equivalence of totals is claimed.
4. **Neither number includes other suites:** `apps/customer-mobile` is a separate project in this
   checkout (41 test files, its own `jest.config.js` with `jest.setup.js`) and was not part of
   either quoted figure; backend specs are a third surface — their server-contract runs
   (`a088-session-expiry-recovery.integration.spec` 7/7, `a088-session-semantics` 4/4) have **no
   counterpart in this clone** (`test/a088*` absent), and this round made **zero backend changes**
   and claims **no backend test results**.

In short: same command family, same preset/match pattern, **different branches with different
test-file inventories** — 44/589 and 28/383 are each correct for their own tree, and neither
reproduces on the other.

## 5. Scope confirmation and preservation of previously completed work

**Changes target `apps/agent-mobile` (+ docs).** For this round: 11 of 14 files are
`apps/agent-mobile/**`, 3 are `docs/**`; empty diffs over `src/`, `test/`,
`apps/customer-mobile/`, `package.json`, `package-lock.json` (§3a). Branch-wide, the other areas
were changed by *prior, separately reported* Arena 20/22 cycles (§3b), not by this round.

Preservation checks for the named safeguards (all verified this session):

| Safeguard | Result |
| --- | --- |
| **Push lifecycle (previously completed)** | No push file touched this round (empty diff over `src/`, `apps/customer-mobile/`). This checkout's `apps/agent-mobile` contains **no push code at all** (`find -name '*push*'` → none) — the push client lives only on `arena/843c38d0` and was not modified, copied or deleted here. Backend `push-device-token.service.ts` + both Arena 22 specs: `git diff` empty (concurrency correction was documentation-only). |
| **Passcode / PIN** | No file with passcode/PIN in its path appears in the round diff (grep over changed paths → NONE). `transaction-pin.test.tsx`, `rotate-credential.test.tsx`, `mfa-challenge.test.tsx` exist unchanged and are green inside the 383-test run. LoginScreen change = expiry-recovery banner copy only. |
| **Startup animation** | `startup.test.tsx` untouched and green in the same run; no asset/GIF/splash file in the round diff. |
| **Pending-operation safeguards** | `pending-operation.ts` diff is a **purely additive** new export (`hasPendingAgentOperationFor`) — no existing function modified (full diff inspected: +28 lines, zero deletions). `pending-operation.test.ts` untouched and green. Record-retention, key-preservation and logout-preserves-records semantics covered green by the chain suite (16/16). |

## 6. Correction — "Everything in Arena 3 is complete" was wrong as stated

The accurate statement:

- **Implemented on this lineage (and verified here):** the approved A088 session-expiry recovery
  decision (allowlisted landing, same-Agent reconciliation, no auto-replay, honest boundary with
  the named missing CASH_IN contract), the corrected Arena 22 concurrency handoff, and frame
  crosswalk REV 2 (90/90 frames implemented, 0 partial) — commits `ed8c9d82` + `e78582ff`,
  tests 28 suites / 383 tests green, `tsc` clean.
- **NOT complete — open and recorded:**
  1. **Native/device acceptance: 32 items OPEN, 0 passed** (per the consolidated checklist):
     durable storage DS-1…DS-5, push/device PD-1…PD-7, startup/motion NM-1…NM-3, general native
     GN-1…GN-6, A088 end-to-end A088-1…A088-11. Implementation coverage ≠ acceptance.
  2. **Missing CASH_IN recovery contract (DEP-1):** no server endpoint looks up an operation by
     Idempotency-Key; the client shows an honest boundary and invents nothing. Named, not closed.
  3. **Open dependencies (DEP-2…DEP-5):** Firebase project + `google-services.json` + EAS
     projectId + deep-link scheme, a physical Android device, and APK distribution (prohibited).
  4. **Evidence gaps:** no live expiry capture on this lineage (fixture-era only); native-only
     frames A001/A080; combined-migration lineage (1301→1302→1303→1400→1401) remains OPEN with
     "1303 unavailable in inspected refs; Arena 23 reports it as unpublished work".
  5. **Arena 22 defects untouched by design:** DEF-1 (lock comment overstates FOR UPDATE) and
     DEF-2 (single-retry ceiling) remain open; production locking not removed; service not edited.

Arena 3's **acceptance** is therefore open on this lineage exactly as on the preceding one; what
this round closed is implementation coverage plus the concurrency-conclusion correction.

## 7. How the two reports coexist

They are records of **two different branches** (`arena/843c38d0-monienaija` @ `a7fb62dc`, and
`arena/3be49e6b-monienaija` @ `e78582ff`), both off `arena/5-main-web-integration`, both citing
the same server `1d8669d7`. Neither supersedes the other's runs; both are preserved. No lineage
was merged, copied, reset or deleted to reconcile them, and no further implementation was done
during this reconciliation.
