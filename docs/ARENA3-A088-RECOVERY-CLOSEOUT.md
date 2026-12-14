# Arena 3 — A088 session-expired recovery: implementation & verification closeout

- **Branch** `arena/3be49e6b-monienaija` (base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`)
- **Client SHA (implementation commit)** `ed8c9d829286ba5f280d87f463722ce870a0afcb`
  — `feat(agent-mobile): A088 session-expired recovery — allowlisted landing, same-Agent
  reconciliation, honest boundaries`
- **Server SHA (contract under test)** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
  — `docs(arena22): make handoff identity non-circular`
- **Date** 2026-12-13
- Local commits only. No push, no merge, no provider activation, no real messages, no
  deployment, no APK distribution.

> Frame-lineage note: the original A001–A090 frame work and the `A088-CLOSEOUT.md` /
> `FRAME-RECONCILIATION-A001-A090.md` documents live on the Agent-App branch
> `arena/843c38d0-monienaija` (client refs `4185e270` / `f62e0286` / `bca12fcd` are **not
> present in this checkout's refs** — verified with `git cat-file`). This round therefore
> implements the approved decision in *this* checkout and publishes the frame-crosswalk
> update as a new Drive revision (original preserved, never replaced).

---

## 1. The approved decision, mapped to what was built

| Approved requirement | Implementation | Where |
|---|---|---|
| Preserve the pending operation and original idempotency key | Expiry is a **third state** (`isSessionExpiryError`): a bearer-expiry 401 during submit neither retires the record (definitive) nor flags it ambiguous — the record and key survive | `src/utils/session-expiry.ts`; wiring in `CashToWalletConfirmScreen`, `WalletToCashConfirmScreen` (`CashToCashConfirmScreen` already kept on every error) |
| Explain sign-in is required to check the interrupted operation | Dedicated `login-expiry-recovery` banner on LoginScreen: sign in to *check* what happened; nothing is submitted again automatically; original reference preserved | `LoginScreen.tsx` |
| Use the normal authentication flow | No auth changes: same `POST /agents/sessions` login / rotation path; banner only adds copy | `auth-store.ts` (landing flag only) |
| After authentication, verify the same Agent owns the pending operation | Landing flag `pendingRecoveryLanding` computed **after** the new session is established, from `hasPendingAgentOperationFor(newAgentId)` — Agent-scoped storage keys + a re-verification of `record.agentId === session.agentId` inside the screen (`verifySameAgent`) | `auth-store.ts`, `pending-operation.ts`, `PendingOperationRecoveryScreen.tsx` |
| Reconcile with the server before enabling further action | On mount the screen issues **read-only** recoveries first (`/cash-out/recover`, `/cash-to-cash/recover-funding`, history scan for cash-in); no action controls render until a phase is decided | `PendingOperationRecoveryScreen.tsx` |
| If completed, show the existing result | Cash→Cash-out: the server's `AgentCashOutResult` receipt rendered inline, record retired; Cash→Cash send: `FOUND` lifecycle result rendered, record retired; Cash→Wallet: history row matching `CASH_IN-{key}` rendered, record retired; locator claim: `recover-by-number` result rendered, record retired | same |
| If pending or uncertain, show status/recovery without creating another operation | Uncertain/check-failed phases render an honest status block; the record and key are kept; **zero** execute-endpoint calls are made from this screen (asserted) | same |
| Resume an editable/review step only when the server contract establishes it is safe | Only for Cash→Cash-out, and only via the explicit **"Confirm the server executed nothing"** button → `POST /agents/cash-out/cancel-pending`, whose contract refuses completed operations. Only a `CANCELLED` answer retires the record and `navigation.reset`s to the `WalletToCash` entry — an **editable** step whose recipient-resolution, Agent-PIN, customer-PIN, OTP/MFA checks all run again. Never an automatic submit | same |
| Never automatically submit or replay money movement after sign-in | The screen contains no control that POSTs a financial operation; auto-behaviour is limited to read-only reconciliation. Asserted for all three execute endpoints + claim-by-number | chain tests |
| A different Agent must not see, resume or clear the previous Agent's operation | Storage keys are Agent-scoped; landing computes against the new identity only; the screen refuses records whose `agentId` disagrees with the live session; chain tests cover different-Agent landing=false, zero reconcile calls, and foreign-record integrity | same |
| Preserve required PIN/MFA and recipient-resolution checks | No check removed anywhere; resume re-enters the ordinary flow entry; the recovery screen itself asks for no credential | diff over confirm screens = expiry branch only |
| Allowlisted recovery destination, not arbitrary navigation parameters | Single route `PendingOperationRecovery: undefined` (**parameterless** — nothing can be passed in), declared first only when the landing flag is set; every other sign-in's screen list is byte-for-byte the pre-A088 one | `navigation/types.ts`, `AppNavigator.tsx` |
| Do not retain expired bearer credentials | `purgeAgentSessionFromStorage(true)` removes token/agent-id/session-data on the expiry 401 (verified); reconciliation uses only the fresh post-sign-in bearer (asserted `Authorization: Bearer fresh-token-*`, and "stale-token" asserted absent from every request header) | `api-client.ts` (existing) + chain tests |
| If the API cannot establish safe recovery: honest status boundary + exact missing contract, invented nothing | Cash→Wallet uncertain state names the gap verbatim (`CASH_IN_MISSING_CONTRACT`): no endpoint looks up an operation by Idempotency-Key — `POST /agents/cash-in` executes only; `GET /agents/me/transactions` has paging + type filter but no idempotency-key/reference lookup; a full-scan miss is reported as *uncertain*, never as "not executed" | `PendingOperationRecoveryScreen.tsx` |

## 2. What was deliberately NOT changed

- **No backend change.** No endpoint added, invented or faked. `git diff` over `src/` (server) is
  empty for this task.
- **No Arena 22 change.** `push-device-token.service.ts` and both concurrency specs untouched
  (the corrected concurrency conclusion is published separately as
  `docs/ARENA22-CONCURRENCY-FINDING-HANDOFF.md`).
- **No storage-safeguard weakening.** Durable fail-closed behaviour, the 24h cash-in legacy TTL,
  colon-free keys, logout-preserves-records semantics: all unchanged. No capture was obtained by
  weakening any guard (no claim otherwise — see §4).
- **Auth flow mechanics unchanged** (no token handling changes beyond the existing purge).

## 3. Verification — what was exercised

### 3.1 The actual expiry → sign-in → same-Agent reconciliation chain
`apps/agent-mobile/__tests__/a088-expiry-recovery-chain.test.tsx` — **16/16 green**. Each step
runs the real production module; `fetch` is the only seam:

1. **Expiry**: real `ApiClient` 401 (`Session expired`) → bearer + session-data purged, purge
   listener fires, store notice set, **pending record and original key intact**.
2. **Sign-in**: real `auth-store.login` → `pendingRecoveryLanding` true for the same Agent,
   false for a different Agent (foreign record intact, zero reconcile calls) and false when no
   record exists; fresh bearer only on the wire.
3. **Reconciliation outcomes** on the real recovery screen:
   - completed cash-out receipt → shown, record retired, **no** `POST /agents/cash-out`,
     **no** navigation;
   - uncertain cash-out 404 → honest boundary, key preserved, **no** cancel, **no** execute;
   - cancel gate → first answer 409 keeps everything uncertain; `CANCELLED` retires the record
     and resumes only the editable `WalletToCash` entry;
   - cash-in completed via `CASH_IN-{key}` history match → shown, retired, no execute;
   - cash-in uncertain → **exact missing contract named**, key kept, no execute;
   - c2c `FOUND` completed / `UNKNOWN` uncertain with key kept;
   - locator claim: **on-demand only** (rate-budgeted endpoint never auto-fired), then settled;
   - different live Agent on the screen → foreign record refused + intact, zero reconcile calls.
4. **Login copy** + **expiry-at-submit third state** (Cash→Wallet submit hitting expiry keeps the
   record) round out the chain.

### 3.2 Navigation landing
`navigation.test.tsx` — **6/6 green**, including: recovery landing declares
`PendingOperationRecovery` **first** (the same landing mechanism that puts ordinary sign-ins on
Home); ordinary authenticated mounts exclude it. (Harness note: the mock now renders its screen
list under a `View` root — a Fragment root exposes only its first child to `findAll*` in this
RNTL line, which had silently made multi-screen assertions vacuous; fixed here.)

### 3.3 Full client suite (bounded acceptance scope)
- **28 suites / 383 tests — all green**, `npx jest --runInBand` in `apps/agent-mobile`
  (includes login, auth-store, pending-operation, confirm flows, startup bootstrap).
- **`tsc` (`npm run ts:check`) clean.**
- ESLint: this checkout has **no ESLint config for `apps/agent-mobile`** (the repo's type-aware
  config scopes itself to backend `src/**`/`test/**`; `customer-mobile` has its own config,
  `agent-mobile` has none). The static gate for the client here is therefore `tsc` — claimed
  clean; no false "eslint clean" claim is made for a config that does not exist in this tree.

### 3.4 Reproduce
```bash
cd apps/agent-mobile
npm install                 # completed this round, NPM_EXIT=0
npm run ts:check            # tsc — clean
npx jest --runInBand        # 28 suites, 383 tests — all green
npx jest --runInBand __tests__/a088-expiry-recovery-chain.test.tsx   # 16 — all green
```

## 4. Evidence boundaries (kept separate, stated honestly)

| Layer | Status |
|---|---|
| Implementation + automated chain tests (web/mocked-storage test path) | **DONE this round** — 16-step chain, 6 navigation assertions, 383/383 suite |
| Live visual capture of the expiry state | **Still absent** (unchanged from the prior closeout: fixture-era capture only; no new PNG claimed) |
| Native-only durable-storage acceptance (`expo-secure-store` on a device) | **SEPARATE and OPEN** — in tests `SecureStorage` runs its in-memory test path by design (`secure-storage.ts`); web/test evidence is not native evidence and is not presented as such. No storage safeguard was relaxed to obtain any capture |
| Physical device / APK | Not claimed; prohibited this round |

## 5. Frame-crosswalk delta (published as a new Drive revision)

| Frame | Before | After |
|---|---|---|
| A088 "Session expired" | `partial` — implementation gap = no in-place reauthentication returning to the pending operation; evidence = canned fixture | **Implementation: yes** — approved decision implemented in `ed8c9d82` (allowlisted recovery landing, same-Agent reconciliation, no auto-replay, honest boundary). **Evidence**: automated chain (16) + prior fixture; live capture still absent; native durable-storage acceptance remains open and separate. Headline: Partial → **0** |

The original `FRAME-RECONCILIATION-A001-A090.md` is preserved untouched; the update is
published as a separate revision document (never a replacement).

## 6. Companion document

Corrected concurrency conclusion (Arena 22 handoff, original 2×2 results preserved, withdrawn
test explained): `docs/ARENA22-CONCURRENCY-FINDING-HANDOFF.md`.
