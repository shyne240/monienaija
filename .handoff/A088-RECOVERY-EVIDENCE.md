# A088 — session-expiry recovery: live verification evidence

**Round:** Arena 3 · **Date:** 2026-12-05
**Client SHA:** `df6e2a47` (+ this round's uncommitted `test/` and docs)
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

- **Revoking only `revoked_at` does not revoke a session.** The eligibility predicate requires
  `status='ACTIVE'` **and** `revoked_at IS NULL`. Setting one column leaves the token usable — the
  first attempt "expired" a session that kept answering `200`. Both columns are now set, and the
  resulting `401 Authentication required` is produced by the server, not simulated.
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

## 3. Client suite — 42 suites / 574 tests PASS

`npx jest` in `apps/agent-mobile`: **42/42 suites, 574/574 tests**, 37.5 s. Unchanged pass count from
the A088 commit — the new work this round is on the server side.

`tsc --noEmit -p tsconfig.json`: clean. `eslint` on the new spec: clean.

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

## 5. Status of the three checklist buckets

| Bucket | Item | Status |
|---|---|---|
| Implementation defect | Expiry 401 clears the pending record in `CashToCashClaimConfirmScreen` | **Fixed** (previous round) |
| Implementation defect | No in-place reauthentication back to the pending screen | **Open by design decision** — approved design does not specify holding a financial screen across a purge |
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
