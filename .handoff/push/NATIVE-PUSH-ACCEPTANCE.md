# ⚠ SUPERSEDED — see ARENA3-CLOSEOUT.md

This document was written BEFORE any push code existed. Its Part A ("no push code exists")
and Part B ("no channel declared", "no permission flow", "no rotation path") are now false.
It is kept only as the record of what was planned. The current, measured state is in
`ARENA3-CLOSEOUT.md` §3 and §5.

---

# Android push — native acceptance, and what is automated vs device-only

Two things this table exists to keep apart:

1. **Automated results** — things a test run can assert, reproduced on any machine.
2. **Physical-device delivery evidence** — things only a real Android device with a real FCM
   registration can show. **None of this exists, and none of it can exist** while there is no
   Firebase project, no `google-services.json` and no device-token endpoint.

Nothing below is marked passed. A row's status is one of: **BLOCKED**, **NOT RUN**, or **N/A yet**.

## Part A — automated (would run in CI; none written this round)

No push code exists, so no push test exists. This is the planned automated surface, so the next
round's coverage target is explicit rather than discovered.

| # | Assertion | Type | Status |
|---|---|---|---|
| A1 | `registerBinding` retries with the **same** installation secret after a lost response (idempotent) instead of minting a new one | unit | NOT RUN — no state machine |
| A2 | `registerBinding` treats a storage throw from `getDurable`/`setDurable` as a typed state, not a crash | unit | NOT RUN |
| A3 | Logout unbinds the device **and leaves the pending-operation record intact** | unit | NOT RUN |
| A4 | Logout unbinds even when remote revocation fails (offline) | unit | NOT RUN |
| A5 | A 401 session-expiry purge does **not** silently unbind-and-rebind a different Agent | unit | NOT RUN |
| A6 | Rebind after login only when the restored `agentId` equals the bound one; otherwise drop and rebind | unit | NOT RUN |
| A7 | Notification tap for `SupportTicketDetail` whose ticket belongs to another Agent resolves to `Home` | unit | NOT RUN |
| A8 | Notification tap for any `CashToWallet*` / `CashToCash*` destination is refused (no params to rebuild it) | unit | NOT RUN |
| A9 | Foreground handler suppresses a banner for the currently-open destination and shows it otherwise | unit | NOT RUN |
| A10 | Tap arriving before `useSessionRestore()` settles waits, then routes — never routes on a half-restored store | unit | NOT RUN |
| A11 | The 37 existing suites and 494 tests still pass | regression | **PASS, 2026-12-05** — 37/37 suites, 494/494 tests, run unchanged with no push code present |

A11 is the only real result here, and its value is the baseline: it proves the Agent app is green
*before* push lands, so a future regression is attributable.

## Part B — physical device (impossible now)

Every row needs the same three missing prerequisites: a Firebase project bound to
`ng.monienaija.agent`, a `google-services.json` in the build, and a server endpoint that accepts a
token. Rows are ordered by how early they would fail.

| # | Check | Why it cannot run now |
|---|---|---|
| N1 | App installs and launches with the notification dependency linked | no dependency |
| N2 | Android 12L and below: token acquired without a runtime prompt | no Firebase project |
| N3 | **Android 13+:** `POST_NOTIFICATIONS` runtime prompt appears, and denial is honoured without retry-looping | no `permissions` key in `app.json`; no permission flow |
| N4 | Denial is recoverable from Account → notification settings (or is documented as not recoverable) | no settings destination exists |
| N5 | Notification channel appears in system settings with the intended name and importance | no channel declared |
| N6 | A token received **in the foreground** does not double-render with an in-app banner | no foreground handler |
| N7 | Backgrounded tap opens the intended destination | **no deep-link scheme** — this fails at routing, not at delivery |
| N8 | Cold-start tap waits for session restore, then routes to the correct Agent's record | no tap handler |
| N9 | Tap after logout lands on Sign In, not on a stale authenticated screen | no handler; decision B3 open |
| N10 | Tap after an account switch does not open the previous Agent's record | decision B4 open |
| N11 | Device reboot: binding survives; no duplicate registration on relaunch | decision B5 open |
| N12 | App reinstall: old binding is invalidated server-side, not left orphaned | decision B5 open |
| N13 | Credential rotation on device → session revoked → rebind happens only after re-auth | works server-side today; client behaviour undefined |
| N14 | Airplane mode at registration → typed failure surfaced, no crash, retry on reconnect | no state machine |
| N15 | Token refresh (FCM rotates the token) → server binding updated, old token dropped | no rotation path |
| N16 | Suspend/terminate an Agent → sessions revoked → device stops receiving | server half exists (`revokeAllForAgentInManager`); push half does not |
| N17 | Notification content shows no KYC data, no full account numbers, no balances beyond policy | no template exists to review |

## Part C — what would falsify "PUSH inactive"

If a future round lands and these are not all true, the "inactive" claim is false:

| # | Guard | Current state |
|---|---|---|
| G1 | `notification-channel-resolver.service.ts` still returns `PUSH_TOKEN_DEPENDENCY_MISSING` for `PUSH` | **true** — untouched |
| G2 | No `NOTIFICATION_*_PROVIDER` env var is configured | **true** — no provider wired |
| G3 | No `google-services.json` committed | **true** — zero in repo |
| G4 | No new capability granted to any Agent | **true** — `GET /agents/me/capabilities` untouched |
| G5 | No migration adding a device-token table has run against the shared database | **true** — no such migration exists |

## Part D — the honest status line

**Zero physical-device push evidence exists.** Not "pending" — it cannot be produced from this
environment: there is no Android device attached, no Firebase project, no signing configuration for
an APK, and the brief forbids APK distribution. Any future claim of "Agent push works" must be
backed by Part B, and until then the only defensible statement is: *the Agent app is green, the
server refuses PUSH by design, and the integration has not started.*

The automated/device split is the point of this document. Part A can be made green in this
environment. Part B cannot be made green here at all, by anyone, without the prerequisites.
