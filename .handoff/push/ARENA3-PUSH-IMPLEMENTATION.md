# Arena 3 — Agent Android push integration

- **Branch** `arena/843c38d0-monienaija`
- **Implementation commit** `d1c369eb`
- **Server contract consumed** `arena/b27181af-monienaija` @ `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`
- **Pushed?** **No.** No merge, no deployment, no APK, no capability grant, no provider activation.

---

## 1. What was built

| Concern | Where | State |
|---|---|---|
| Dependency (`expo-notifications` 0.29.14, `expo-device`, `expo-application`, `expo-crypto`) | `apps/agent-mobile/package.json` | installed |
| Android channel + `POST_NOTIFICATIONS` | `app.json`, `PushNotificationBridge.tsx` | declared |
| Permission flow | `push-binding.ts` `register()` | asked at an explainable moment, never at cold start |
| Token acquisition | native FCM token via `getDevicePushTokenAsync` | not an Expo push token |
| Agent-authenticated registration | `POST /agents/me/push-tokens` | implemented |
| Durable binding-secret storage | `SecureStorage.setDurable` | never the degrading `set` |
| Rotation, reset, lost response | four-case procedure | implemented + tested |
| Logout, account switch | `revokeBeforeSignOut` | implemented + tested |
| Foreground handling, taps | `PushNotificationBridge`, `push-navigation-agent` | implemented + tested |

**Not built, deliberately:** push *sending*. This is a client for a destination registry. `PUSH_TOKEN_DEPENDENCY_MISSING` is unchanged, no provider is configured, no capability was granted.

## 2. Session eligibility — verified against the real server

The brief says Agent ID alone, ACTIVE status alone and `last_seen_at` are insufficient. The server agrees, and its dispatch predicate is exact:

```sql
-- notification-channel-resolver.service.ts, resolveAgentPush()
WHERE t.agent_id=$1 AND t.revoked_at IS NULL AND t.app_scope='AGENT_ANDROID'
  AND t.session_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM agent_authentication_sessions s
    WHERE s.id=t.session_id AND s.agent_id=t.agent_id AND s.audience='agent-api'
      AND s.status='ACTIVE' AND s.revoked_at IS NULL AND s.expires_at > NOW())
```

The client honours this by registering the `sessionId` from the successful login, so the row is bound to the **login**, not the account. Measured against the live server:

| Check | Result |
|---|---|
| After registration, eligible rows for the Agent | **1** |
| The row's `session_id` equals the login's session id | **yes** |
| `session_id` differs from `agent_id` (i.e. genuinely session-bound) | **yes** |
| After logout, eligible rows | **0** |

That last line is the important one. It means eligibility ends **without a client call and without waiting for a sweep** — the moment the session is not `ACTIVE` or has expired, the `EXISTS` fails and the destination is unreachable. The row stays in the table (correctly, as evidence) and simply stops resolving.

## 3. A correction to my own previous round

In the previous handoff I reported three "landmines" in the session contract. **Two were wrong or overstated and I am retracting them.**

**Retracted — "agent-keyed binding cannot be ineligible after logout."** I wrote that logout revokes only the presented session, so a destination would keep receiving. That reasoning was right about the *authentication* layer and wrong about *push*: Arena 22's resolver binds the destination to `session_id` and re-checks it at dispatch. The requirement is met by construction. My claim was made before the server implementation existed and should not have been stated as a property of the system.

**Retracted — "`status='ACTIVE'` is not an eligibility filter."** I said expiry is lazy so a stale row would resolve. The real predicate carries `AND s.expires_at > NOW()`, which does not depend on the status flip. Lazy expiry is still true; it is simply not load-bearing here.

**Standing — "`validate()` writes `last_seen_at` on every request with no throttle."** Still true (`agent-authentication-session.service.ts:244-248`), still a write amplification compared with the Customer service's 60s throttle, and still **not** an eligibility input — which is exactly what the brief required, and what the resolver does.

The lesson worth recording: an audit of one layer cannot establish a property of the system, and I presented layer-level findings as system-level ones.

## 4. What was tested against the real server

Server: `arena/b27181af…` built from source, run on a **separate port against a separate scratch database** (`mn_push_verify`) so the shared databases were untouched. Two synthetic Agents were seeded there from a script; no fixture was added to the shared database.

| # | Property | Observed |
|---|---|---|
| 1 | Unauthenticated POST refused | `401` |
| 2 | First registration issues a secret | `201`, secret issued, token masked |
| 3 | Same-owner retry **with** verifier discloses nothing | `201`, `bindingSecretIssued: null` |
| 4 | Same-owner retry **without** verifier — the naive-client trap | `201`, `null` (retry loops forever) |
| 5 | Explicit `resetBinding` recovers and rotates | `201`, new secret, differs from old |
| 6 | Different principal with a **live** secret → handover | `201`, rotated, `revokedPreviousOwner: true` |
| 7 | Original owner after handover, no secret | `409` — correct: the row is no longer theirs |
| 8 | Stranger presenting the **dead** secret | `409` |
| 9 | Stranger with no secret | `409` |
| 10 | Victim's row untouched by both attempts | still `201`, still bound |
| 11 | Revoke on logout | `200`, live rows drop to 0 |
| 12 | Register after logout | `401` |
| 13 | Malformed token / non-v4 installation id | `400` each |

Property 7 deserves a note: after a handover the previous owner presenting no secret gets `409`, not a silent re-claim. That is the contract working — the installation now belongs to someone else and the old owner must be told, not quietly restored.

## 5. Automated tests

`apps/agent-mobile`: **39 suites / 525 tests**, all passing. The original 37 suites and 494 tests are unchanged and still green; **31 tests are new**.

| Suite | Tests | Covers |
|---|---|---|
| `push-binding.test.ts` | 19 | four-case recovery, 409 terminality, durable-vs-degrading storage, permission gates, emulator refusal, logout preserves pending operations, account switch, token rotation, installation identity |
| `push-navigation-agent.test.ts` | 12 | allowlist, money-movement refusal, signed-out and different-Agent drops, cold-start ordering, and a guard that stops anyone "verifying" an uncomputable digest |

`tsc --noEmit` clean. `eslint apps/agent-mobile/src` clean — **and that scope deserves an honest
label**: `apps/agent-mobile/src` is exactly the glob the repository's ESLint config claims
(`eslint.config.mjs` lines 40-42), so "clean" means "clean within the only scope lint was ever
configured to check", not "the app lints clean".

I tried to widen that scope while writing this section and **backed the change out**. Pointing the
config at `apps/agent-mobile/App.tsx` and the app's JS tooling files makes typed linting actually
load, and it then reports **630 errors across the app** — mostly
`Unsafe member access .props on an error typed value` in files I never touched, stemming from React
types that do not resolve under the app's non-composite `tsconfig.json`. That is a real pre-existing
gap worth its own piece of work; fixing it by hand-editing 630 sites, or by loosening the rule set
mid-feature, would have been the wrong call. The config change was reverted and `eslint.config.mjs`
is untouched at `c1274bca`.

The two files I changed that lint **cannot** cover are therefore verified by `tsc` only:
`App.tsx` (a 2-line call plus one component mount) and `app.json` (not code). The push feature's
own logic lives entirely in `src/`, which does lint clean.

The Jest run emits a pre-existing post-run open-handle warning after reporting results; that is
unchanged from the branch baseline.

The single most important test is `revokes the destination and leaves the pending-operation record intact` — it asserts the financial recovery key is byte-identical after push teardown.

## 6. Physical-device acceptance — OPEN

**No physical-device evidence exists and none can be produced in this environment.** There is no Android handset, no Firebase project bound to `ng.monienaija.agent`, no `google-services.json`, and APK distribution is prohibited. Every item below remains unperformed:

- Android 13+ permission prompt and denial handling
- channel appearance in system settings
- real FCM token acquisition
- background and cold-start delivery
- tap routing on a real device
- token rotation from FCM
- notification content review on a lock screen

The automated suite proves the **decision procedure**. It proves nothing about delivery. Any future claim that "Agent push works" must cite device evidence, and none exists today.

## 7. Deviations from the Customer reference

| Customer behaviour | Agent behaviour | Why |
|---|---|---|
| Offline **pending-revocation receipt** (`/pending-revocation`, `/claim`) | **not implemented** | Those two routes exist only on the customer controller. `agent-push-token.controller.ts` exposes POST, GET, DELETE. Calling a route that does not exist would be worse than the bounded window expiry already closes. |
| `registrationLink` gates presentation | **not implemented** | The digest is HMAC'd with a server-only key and returned by no API. A client cannot compute it; `decideForegroundPresentation`'s `UNKNOWN_REGISTRATION` branch would suppress every notification forever. Presentation is gated on the app's own record of which Agent it registered for. |
| `KYC_STATUS` → KYC screen | maps to `Home` | the Agent app has no KYC screen; inventing a route would 404 |
| — | money-movement routes **excluded** | those screens carry `ResolvedRecipientView` params a notification cannot reconstruct |

## 8. Constraints honoured

| Constraint | Evidence |
|---|---|
| Preserve `ac4052e0`, `f62e0286` | both still ancestors of HEAD |
| Approved screens, six-digit passcode, four-digit transaction PIN, startup GIF | no screen, navigation option or theme file changed; the only store change is additive and inside `logout` |
| Pending-operation records preserved | asserted by test, and by the comment block in `auth-store.ts` left untouched |
| No notification initiates money movement | allowlist excludes every money-movement route; test asserts refusal |
| No capability grants / activation | `PUSH_TOKEN_DEPENDENCY_MISSING` untouched, no provider configured |
| Shared services and databases preserved | separate port, separate scratch database; no migration ran against a shared database |
| No push / merge / deployment / APK | nothing pushed; no build produced for distribution |

## 9. Remaining gaps

1. **Physical-device acceptance** — open, impossible here (§6).
2. **Offline logout** — the destination survives until the session expires (TTL 3600s). Bounded, stated, not eliminated. Closing it needs Arena 22 to expose the pending-revocation route on the Agent surface.
3. **No Agent push opt-out column** — `agent_notification_preferences` has `sms_enabled` only. An Agent cannot currently refuse push other than by declining the OS permission.
4. **`last_seen_at` write amplification** — pre-existing, unrelated to push, now measured.
