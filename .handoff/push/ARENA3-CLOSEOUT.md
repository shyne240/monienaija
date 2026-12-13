# Arena 3 — Agent Android push: integration closeout

- **Branch** `arena/843c38d0-monienaija`
- **Agent commit (HEAD)** `0bc3545602d94b5ca1c9be38251e90b84ceae77f`
- **Arena 22 server tested** `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`, `refs/heads/arena/b27181af-monienaija`
- **Commit is local.** Nothing pushed. No merge, deployment, capability grant, provider activation, real message or APK.

**Status after this closeout: push implementation is STOPPED**, pending Firebase/build configuration and physical-device acceptance. This document does not reopen it.

---

## 0. What changed in this closeout, and what was wrong before

Two material corrections. Both are stated first because the previous report was misleading on them.

### 0.1 A real code defect: `register()` had no call site

`AgentPushClient.register()` was written, unit-tested, and **never invoked from anywhere in the app**. `grep` across `src/` and `App.tsx` found only `revokeBeforeSignOut`, `registeredAgentId` and `clearRegistrationMarkers` in use. A client that is never called is not an integration, so the previous report's "registration implemented" was wrong.

Fixed in `0bc35456`: `PushNotificationBridge` now registers when a session becomes available — the only moment a destination can legitimately be created, because the server binds the row to the session. Keyed on `(agentId, sessionId)` so a re-login re-registers but an unrelated store update does not. Terminal outcomes (denied permission, 409) are not retried; retryable ones release the key.

Eight new tests cover it, and **six of the eight fail against the pre-fix source** — so the test is pinned to the defect, not to the implementation.

### 0.2 A second defect, REPORTED NOT FIXED: token refresh is never started

`startTokenRefreshListener()` is public, implemented, and **never called**. When FCM rotates a token — app restore, reinstall, provider-initiated rotation — nothing re-registers the new token. The old one eventually fails delivery and the Agent silently stops being addressable.

Deliberately left unfixed. It is a bounded gap only while push is inactive (nothing is sending, so no delivery is lost), and wiring it properly needs a device to observe rotation. **It must be fixed before push is activated.**

### 0.3 One claim of mine corrected against the server log

I had noted that a signed-out `register()` failed locally. It does not: the request is sent and the server answers `401`, which the client maps to a terminal `NOT_AUTHENTICATED`. The server's own request log showed the 401. Corrected in the harness and here.

---

## 1. Handover evidence, at row level

The question is whether a handover retires the previous destination **atomically** and whether a refused handover leaves it **unchanged**. Status codes alone cannot answer that, so each step below reads `push_device_tokens` directly.

Three Agents (A, B, C) bound to one installation id on the real server.

| Step | Action | Historical rows | Live rows | Eligible for A | Eligible for B |
|---|---|---|---|---|---|
| 1 | A registers | 1 | 1 | 1 | 0 |
| 2 | B presents A's **valid** secret | 2 | 1 | **0** | **1** |
| 3 | C replays the now-**dead** secret | 2 | 1 | 0 | 1 |
| 4 | C presents B's **current** secret | 3 | 1 | 0 | **0** |

**Valid secret — the previous destination is retired and the new binding established atomically.**

After step 2, A's row reads `revoked_at` set, `revoked_reason = 'ACCOUNT_SWITCH'`, and `installation_binding_hash` **NULL**. B's row is live with a verifier. Exactly one live row exists. A's eligibility is `0`; B's is `1`.

Atomicity is structural, not incidental: the revocation UPDATE and the new row's INSERT are in one `dataSource.transaction` (`push-device-token.service.ts:323`), the live row is locked `FOR UPDATE` on `(installation_id, token_hash)` (`:341`), and the verifier is cleared inside the same UPDATE that sets `revoked_at` (`:444-447`). There is no interval in which two live rows exist, and the secret just used cannot be replayed.

**Invalid or replayed secret — the existing destination is unchanged.**

After step 3 the row count is identical, there is still exactly one live row, it still belongs to B, and B's eligibility is still `1`. The refusal is `409`, and nothing is evicted on the strength of a failed proof. That the refusal is about the *secret* rather than about C is proved by step 4: the same Agent C, presenting B's current secret, succeeds.

### A retained historical row is not an eligible destination

This is the distinction that was loose before, now stated explicitly. Four different counts exist and only one means "can receive":

| Count | Step 4 value | Meaning |
|---|---|---|
| Rows in the table | 3 | History. Only ever grows. Proves nothing. |
| Rows with `revoked_at IS NULL` | 1 | Live. Necessary but **not sufficient**. |
| Rows passing `resolveAgentPush()` | 1, for C only | **The only definition of an eligible destination.** |
| Rows eligible for a given Agent | 0 for A, 0 for B | What actually matters per Agent. |

`resolveAgentPush()` requires `revoked_at IS NULL`, `app_scope='AGENT_ANDROID'`, `session_id IS NOT NULL`, **and** an `EXISTS` on a session with `audience='agent-api'`, `status='ACTIVE'`, `revoked_at IS NULL`, `expires_at > NOW()`. A retired row is therefore inert twice over: its `revoked_at` excludes it, and its verifier is gone so it cannot be re-claimed.

The reason this matters: a table with rows in it looks like delivery capability. It is not. Row count is evidence of history; eligibility is evidence of reachability.

## 2. Exact identities, files, dependencies

**Agent side**
- HEAD: `0bc3545602d94b5ca1c9be38251e90b84ceae77f` — `fix(agent-mobile): call register() from the session lifecycle`
- Feature commit: `d1c369eb66b0d4c1f0c3844c8671b33bc7e8205e` — `feat(agent-mobile): Android push registration and installation binding`

**Server side**
- `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` on `refs/heads/arena/b27181af-monienaija`, committed `2026-12-13T13:38:33+00:00`, subject `docs(arena22): make handoff identity non-circular`.
- Built from that tree with `tsc -p tsconfig.build.json`, served on a private port against a **separate scratch database**. The shared database was not migrated (`185` migrations, `push_device_tokens` absent — verified after the run).

**Changed files**

| File | Change |
|---|---|
| `src/services/push-binding.ts` | **new** — `AgentPushClient`, gateway seam, four-case recovery, durable-only secret |
| `src/services/push-navigation-agent.ts` | **new** — allowlist, foreground decision, tray clear |
| `src/components/PushNotificationBridge.tsx` | **new** — channel, foreground gate, taps, **registration call site** |
| `src/store/auth-store.ts` | modified — `revokeBeforeSignOut` + tray clear in `logout`; markers cleared on session purge |
| `App.tsx` | modified — mount the bridge |
| `app.json` | modified — `POST_NOTIFICATIONS`, `expo-notifications` plugin (`#0A3D25`) |
| `package.json` / lock | modified — 4 dependencies |
| `tsconfig.json` | modified — `"module": "esnext"` (required for `import()`) |
| `__tests__/push-binding.test.ts` | new test file, 20 tests |
| `__tests__/push-navigation-agent.test.ts` | new test file, 12 tests |
| `__tests__/push-bridge-registration.test.tsx` | new test file, 8 tests |

**Dependencies added**, all Expo SDK 52-compatible: `expo-notifications ^0.29.14`, `expo-device ~7.0.0`, `expo-application ~6.0.0`, `expo-crypto ~14.0.2`.

**Configuration added:** `android.permission.POST_NOTIFICATIONS`; the `expo-notifications` plugin with an adaptive-icon and brand colour. **Not** added, and required before activation: `google-services.json`, an EAS `projectId`, and a deep-link `scheme`.

## 3. Verification through the actual client

Three tiers, kept apart on purpose. Only tier B involves a server.

### Tier A — mocked platform modules (unit)

No native module, no network, no server. The platform gateway and secret store are injected, so these assert the client's *decision procedure*.

- `push-binding.test.ts` — **20 tests.** Four-case recovery, 409 terminality, durable-vs-degrading storage, permission gates, emulator refusal, logout preserving pending operations, account switching, token rotation, installation identity.
- `push-navigation-agent.test.ts` — **12 tests.** Allowlist, money-movement refusal, signed-out and different-Agent drops, cold-start ordering, and a guard that the client never claims to verify an uncomputable digest.
- `push-bridge-registration.test.tsx` — **8 tests, MOCKED.** The call site: registers once per `(agent, session)`, not on unrelated updates, re-registers on a new session, releases retryable failures, does not retry terminal ones, inert off Android.

### Tier B — the real client against the real server

`scripts/push-live-integration.js` loads the app's **actually compiled** `AgentPushClient`, `ApiClient` and `SecureStorage` (compiled by `scripts/compile-live-integration.sh`) and drives them against the live Arena 22 build over real HTTP and real Postgres. Only three platform edges are replaced: `react-native` → `Platform.OS='android'`; `expo-secure-store` → a **file-backed** store, so "durable" means it survives a process; `expo-notifications` → a controllable FCM token, because no device exists to mint one. Everything else is the shipped code path.

Server-side observation: **11** requests to `/agents/me/push-tokens`, **7** answered `201`, the rest `401`. Counts come from watching the server, not from trusting a returned outcome.

| Item 3 requirement | Result through the real client |
|---|---|
| Secret persisted before registration treated as complete | `REGISTERED`, secret on disk; next call `ALREADY_REGISTERED`, `recovery: NONE` — the stored secret was presented, no reset |
| Null never overwrites a stored secret | Cold start, server returns `null`: secret **byte-identical** before and after; no write to the secret key |
| Lost-response recovery follows the contract | Secret deleted locally, verifier still on server: recovery `RESET_AFTER_NULL`, replacement secret stored durably |
| Logout revokes while preserving pending operations | `revokeBeforeSignOut` settled; `pending_agent_operation:<agent>:CASH_IN` **intact**; live destinations after `0` |
| Account switching revokes the right destination | A binds, then B: both `REGISTERED`; server retires A's row as `ACCOUNT_SWITCH` |
| Authentication respected | No token → server `401` → terminal `NOT_AUTHENTICATED`, not retried |

**Foreground and tap decisions** are Tier A only. `decideAgentForegroundPresentation` and `decideAgentPushNavigation` are pure functions, exercised exhaustively there; they were not driven end-to-end because doing so needs a device to deliver a notification.

**Money movement:** the allowlist is `Home | Transactions | TransactionReceipt | Support | SupportTicketDetail`. Every `CashToWallet*`, `WalletToCash*` and `CashToCash*` destination is absent, and the refusal test enumerates each named target and asserts no route is produced. A notification cannot initiate a transfer, and cannot reconstruct the `ResolvedRecipientView` params those screens require.

### Tier C — physical device

**Nothing.** See §5.

### Full-suite state

**40 suites / 534 tests passing.** `tsc --noEmit` clean. `eslint apps/agent-mobile/src` clean — that is the only scope the repository's ESLint config claims, so it does not cover `App.tsx`.

## 4. What is preserved

Verified as ancestors of HEAD: `ac4052e0`, `f62e0286`. No screen, navigation option or theme file was modified. The six-digit passcode, four-digit transaction PIN, startup GIF and approved screens are untouched. The only store change is additive and inside `logout`/purge.

| Guard for "push inactive" | State |
|---|---|
| Resolver still returns `PUSH_TOKEN_DEPENDENCY_MISSING` | **true** (three call sites) |
| No push provider configured | **true** — no `PUSH`/`FCM`/`FIREBASE` variable in `.env` |
| No `google-services.json` | **true** — zero in the repository |
| No new capability granted | **true** — no push capability row exists; the four `NOTIFICATION_*` rows remain `agent_ui_status = NOT_EXPOSED`, `blocker_type = NONE`, unchanged |
| No push migration against the shared database | **true** — `185` migrations, no `push_device_tokens` |

## 5. The seven outstanding physical-device checks

Unchanged and unperformed. Each needs a Firebase project bound to `ng.monienaija.agent`, a `google-services.json` in the build, and an Android handset. None can be produced here; APK distribution is prohibited.

1. **Android 13+ runtime permission** — prompt appears, and a denial is honoured rather than re-prompted at every launch.
2. **Real FCM token acquisition** on a physical device (an emulator is refused by design, because a delivery failure there proves nothing).
3. **Foreground delivery** — one notification renders once, with no double render.
4. **Backgrounded tap** opens the intended destination.
5. **Cold-start tap** waits for session restore and routes to the correct Agent's record.
6. **Token rotation** — FCM rotates the token, the server binding updates, the old token stops being addressable.
7. **Device restart and reinstall** — binding survives a restart without duplicate registration; an uninstall invalidates the old row server-side rather than orphaning it.

A notification **tap after logout** and **after an account switch** are covered at Tier A (both drop the tap) but are listed under 4–5 as device confirmations, because only a device stages the real ordering.

## 6. Stopping point

Push implementation is **stopped** here, pending Firebase/build configuration and physical-device acceptance. Two things must happen before it resumes:

1. Firebase project + `google-services.json` + EAS `projectId` + deep-link `scheme`.
2. A physical Android device available for the seven checks above.

Before activation, the token-refresh gap (§0.2) must be closed. Until then the only defensible claim is: **the client is wired, it has been driven against the real server, and no notification has ever been delivered to any device.**
