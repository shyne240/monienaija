# Arena 3 — push closeout: test summary

Companion to `ARENA3-CLOSEOUT.md`. This is the one-page version: what was run, what each tier can and
cannot prove, and what remains unproven.

- **Agent** `0bc3545602d94b5ca1c9be38251e90b84ceae77f`
- **Server** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (`arena/b27181af-monienaija`)
- **Local commit only.** No push, merge, deployment, provider activation, real message or APK.

## The scoreboard, with its own limits attached

| Tier | What it is | Count | What it proves | What it does NOT prove |
|---|---|---|---|---|
| A | Mocked platform modules | 40 suites / **534 tests** | the client's decision procedure | that any server agrees |
| B | Real client → real server | **6 item-3 claims**, 11 HTTP calls, 7 accepted `201` | the shipped client and a real Arena 22 build agree over HTTP + Postgres | that a notification is ever delivered |
| C | Physical device | **0** | nothing | everything about delivery |

Tier A is green. Tier B is green. Tier C is empty, and empty is the honest state.

## Tier A detail

| Suite | Tests | Notable |
|---|---|---|
| `push-binding.test.ts` | 20 | four-case recovery; 409 terminality; **a null never overwrites a stored secret** |
| `push-navigation-agent.test.ts` | 12 | allowlist; **every money-movement target refused** |
| `push-bridge-registration.test.tsx` | 8 | **the registration call site itself** |
| everything else (37 suites) | 494 | unchanged and still green |

Two of these were written to catch regressions that had not yet been caught, and both were checked
against broken code rather than assumed:

- The 8 call-site tests: **6 fail** against the pre-fix bridge, because `register()` had no call site
  at all. The app could never create a destination — a green suite over dead code.
- The null-overwrite test: **fails** if the secret write is made unconditional, which is the exact
  mistake that would destroy the only credential the device holds.

`tsc --noEmit` clean. `eslint apps/agent-mobile/src` clean — the only scope the repo's config claims.

## Tier B detail

`scripts/push-live-integration.js` compiles the **shipped** modules and drives them against a running
Arena 22 build. The gateway is real; only three platform edges are substituted (Platform, a
file-backed keystore, a controllable FCM token). Every count is taken from observed HTTP responses,
not from a returned outcome.

| Item 3 requirement | Observed |
|---|---|
| Persisted secret treated as complete | `ALREADY_REGISTERED`, `recovery: NONE`, no reset |
| Null never overwrites a stored secret | secret byte-identical across a cold start |
| Lost response follows the contract | `RESET_AFTER_NULL`, replacement stored durably |
| Logout revokes, preserves pending ops | settled; pending record intact; live destinations `0` |
| Account switch revokes the right destination | A row retired `ACCOUNT_SWITCH`, B bound |
| Authentication respected | `401` → terminal `NOT_AUTHENTICATED` |

Handover was additionally measured at row level (§1 of the closeout): after a valid secret the
previous row is `revoked_at` set, `revocation_reason = ACCOUNT_SWITCH`, **verifier NULL**, and
exactly one live row remains. After an invalid or replayed secret the row count, the live row count
and the victim's eligibility are all unchanged.

## What is still not proven

1. **No notification has ever been delivered.** Tier C is empty.
2. **Foreground and tap decisions are Tier A only.** They are pure functions, exhaustively tested,
   never driven end-to-end — that needs a device.
3. **Token refresh is not wired.** `startTokenRefreshListener()` exists and is never called. Bounded
   while nothing sends; must be fixed before activation.
4. **Concurrency was not exercised.** The contract's "exactly one of two racing handovers wins" is
   guaranteed by `FOR UPDATE` but was not tested with concurrent requests.

## The seven device checks that remain

Each needs a Firebase project bound to `ng.monienaija.agent`, a `google-services.json` in the build,
and a physical handset. None is possible in this environment.

1. Android 13+ permission prompt, and denial honoured without a retry loop.
2. Real FCM token acquired on a physical device.
3. Foreground delivery renders once, with no double render.
4. Backgrounded tap opens the intended destination.
5. Cold-start tap waits for session restore, then routes to the correct Agent's record.
6. Token rotation updates the server binding and retires the old token.
7. Device restart survives the binding without duplicate registration; uninstall invalidates the old row.

## Stopping point

Push implementation stops here: **awaiting Firebase/build configuration and physical-device
acceptance.** Two code items carry forward, both stated above rather than left implicit — the
token-refresh gap, and untested concurrency. Neither is being fixed now, and neither is hidden.
