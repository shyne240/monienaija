# A088 — session-expiry recovery: live verification evidence

**Round:** Arena 3 (finish) · **Date:** 2026-12-05
**Client SHA:** `784731fd` + this round
**Server SHA:** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
**Base:** `c1274bca7de93355e6bcf2a3be757e445d588607` of `arena/5-main-web-integration`

All runs are **local**. Nothing was pushed, deployed, merged, activated, or distributed.

---

## 1. What this round adds

The previous round closed A088's *client* behaviour with unit tests and left three things open:

1. no proof the **server** behaves the way the client assumes;
2. no live evidence that a real expiry → sign-in → reconcile chain works;
3. A088-RECOVERY.md (referenced from source) did not exist.

Items 1 and 3 are now closed. Item 2 is **partly** closed: the server-side chain is proven over real
HTTP against real PostgreSQL, but there is still **no device-level capture** of the expiry state.

## 2. Server-contract verification — 7/7 PASS

`test/a088-session-expiry-recovery.integration.spec.ts`, run against real PostgreSQL (a disposable
per-run database the harness creates and drops itself) and real HTTP through the shipped
`AppModule` + Fastify.

The governed `GovernedFinancialFixture` produces the institution, approval, affiliation, enrolment
and wallet attribution through **production service paths**. No ledger row, approval, consumption
row or session was fabricated, and no trigger, RLS policy or protected-authority check was disabled.
A real Wallet→Cash operation is executed for every test that needs a receipt.

```
NODE_ENV=test DB_PORT=<scratch> PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes PG_TEST_RUN_ID=a088run \
  npx jest --config jest.integration.config.js \
  test/a088-session-expiry-recovery.integration.spec.ts --runInBand
```

| # | Assertion | Result |
|---|---|---|
| 1 | The original idempotency key returns the **existing** result after re-authentication | ✓ `REPLAYED`, same `journalId`, same amount |
| 2 | A **different Agent** cannot recover, see or clear the first Agent's operation | ✓ `404`, no `journalId`/`customerId` leaked; owner's recovery still works afterwards |
| 3 | The expired bearer token **stays dead** after recovery | ✓ `401` before and after |
| 4 | An unknown key is refused rather than invented | ✓ `404`, no `status` |
| 5 | Recovery requires a live session | ✓ anonymous call `401` |
| 6 | No `CASH_IN` recovery endpoint exists | ✓ `404` (the documented gap) |
| 7 | A **new** operation after recovery still requires PIN + OTP | ✓ wrong PIN / bogus challenge rejected |

`Test Suites: 1 passed · Tests: 7 passed`. Ran twice — before and after a typing refactor — 7/7 both
times.

### What the harness had to get right (and initially did not)

Two real findings, recorded because they would silently produce false confidence:

- **Revoking only `revoked_at` does not revoke a session — and the reason is now pinned, not
  guessed.** The previous wording claimed "the eligibility predicate requires `status='ACTIVE'` AND
  `revoked_at IS NULL`", which is true of the **money** path only. The **bearer** path
  (`AgentAuthenticationSessionService.validate()`) reads `status`, `audience` and `expires_at` and
  never reads `revoked_at`. Both columns are now set, and the mechanics are reproduced in
  `A088-SESSION-SEMANTICS.md` with 4/4 tests.
- **An agent with no institution affiliation gets `503`, not `404`.** `requireCashOutInstitutionScope`
  fails closed. My first synthetic agent had no affiliation, so every recovery call 503'd — which
  looks like a server fault but is the governance gate working. The integration fixture resolves this
  properly through the governed affiliation workflow.

### Deliberately not claimed

- This is **not** a settled cash-out on a device. It proves the reconciliation path returns the
  existing receipt.
- **Native durable storage on a physical device remains open.** Secure-store behaviour is exercised
  through mocked platform modules. No storage safeguard was weakened to obtain any of this.
- Nothing here is web/browser evidence; it is server-contract evidence.

## 3. Client suite — 44 suites / 589 tests PASS

`npx jest` in `apps/agent-mobile`: **44/44 suites, 589/589 tests**, 38.3 s.

The 15 tests added this round close a real gap: `SessionExpiredRecoveryScreen` and
`usePostSignInRecovery` were shipped and wired but **never rendered in any test**. They are now
covered by `a088-recovery-screen.test.tsx` (10) and `a088-post-signin-routing.test.tsx` (5).

`tsc --noEmit -p tsconfig.json`: clean. `eslint` on all new/changed files: clean.

## 4. The missing CASH_IN contract

`apps/agent-mobile/A088-RECOVERY.md` now exists and names it exactly.

Cash-In accepts an `Idempotency-Key` on `POST /api/v1/agents/cash-in`, so the server knows the answer
— but exposes no way to ask. Cash-Out has `cash-out/recover`; Cash-to-Cash has `recover-funding`;
Cash-In has neither. Verified live: `POST /api/v1/agents/cash-in/recover` → **404**.

Both workarounds are the exact fork the mechanism exists to prevent — retrying the same key
re-submits a money movement; minting a new key creates a second operation. So the client shows the
honest status boundary.

The contract that would close it (`A088-RECOVERY.md` §3): an Agent-scoped, read-only
`POST /api/v1/agents/cash-in/recover` taking the **original** key, returning the existing receipt on
success, `404` for unknown, and a typed "outstanding" status otherwise. With that endpoint, `CASH_IN`
becomes recoverable by changing one entry in `DESTS` — the rest of the mechanism is already
operation-agnostic.

## 4b. Lifecycle wiring and browser evidence (this round)

`usePostSignInRecovery` — the hook that decides whether a signed-in Agent is taken to
reconciliation — had **zero** test coverage. So did the recovery screen itself. Both are now
exercised, and the chain was additionally driven in a real browser build.

| Requirement | Evidence |
|---|---|
| Expiry reaches sign-in | `ApiClient` purge → Login; expiry notice |
| Same-Agent sign-in triggers reconciliation **without submission** | 5 routing tests; capture: idle state shows no result until the Agent asks |
| Completed operation shows its **existing** result | screen test + server 7/7 + capture `A088-recovery-cashout-completed` |
| Pending/unknown stays safe | `UNKNOWN` and `EVIDENCE_REVIEW` render as pending, never error — tests + capture |
| Different-Agent login exposes **no** prior operation | 2 screen tests + 1 routing test; cross-Agent claim returns null |
| Original key survives throughout | server test; re-check passes the same key twice (asserted) |
| `CASH_IN` honest boundary | screen test + capture `A088-recovery-cashin-boundary` |

Captures live in `.handoff/evidence-a088/` with `a088-capture-manifest.json` (visible testIDs and
onscreen text beside each file, plus page errors).

**What the captures are, and are not.** The screen, the navigation, the durable-record reads, the
ownership check and the reconciliation call path are the shipped code. Two things are substituted:

1. the HTTP responses for the two read-only `recover` endpoints (production response shapes);
2. the durable store — `SecureStorage.setDurable` throws on web *by design*, verified by executing
   the shipped modules, so no recovery record can exist in a web build. The harness substitutes one
   in-memory map for that layer only.

Therefore these are **fixture** captures, not browser-verified in the crosswalk's sense, and they are
**not** durable-storage evidence. Native durable-storage acceptance remains **open**.

### Two harness defects found while capturing, and fixed

Both produced results that looked like product failures. Recording them because the distinction
matters:

- **The harness never registered the navigation container ref.** `App.tsx` does; the fixture did
  not. `usePostSignInRecovery` navigates through a module-scope ref, so it retried 20 times and gave
  up — landing on Home, indistinguishable from "routing is broken".
- **`installDurableStorageStub()` allocated a fresh `Map` on every render.** It is called from the
  fixture's render body, so the render after seeding wiped the records just written, and the claim
  found nothing. Made idempotent.

Neither was a product defect. Both would have been reported as one by a less careful read of the
first capture.

## 5. Status of the three checklist buckets

| Bucket | Item | Status |
|---|---|---|
| Implementation defect | Expiry 401 clears the pending record in `CashToCashClaimConfirmScreen` | **Fixed** (previous round) |
| ~~Implementation defect~~ | ~~No in-place reauthentication back to the pending screen~~ | **CLOSED this round** — implemented and exercised; the approved behaviour is a return to reconciliation, not to an editable form |
| Missing contract | CASH_IN has no status endpoint | **Open, named** — `A088-RECOVERY.md` §3 |
| Missing acceptance evidence | Device-level expiry → sign-in → reconcile capture | **Open** |
| Missing acceptance evidence | Native durable-storage acceptance | **Open** (native-only, kept separate from web evidence) |
| External dependency | Firebase config, APK distribution | **Open, out of scope** |

## 6. Hygiene

- Scratch database `mn_a088_verify` created for the boot-level probe and **dropped with (FORCE)**.
  `mn_cm_audit` untouched throughout.
- Verification server on `:8120` **stopped** (graceful SIGTERM, 0 active requests).
- Integration harness databases are created and dropped per run; none remain.
- No secrets in this document: no tokens, keys, passcodes, connection strings or customer data.
  The original idempotency key appears only as a prefix in the harness output and is not reproduced
  here.
