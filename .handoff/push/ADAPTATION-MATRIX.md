# Agent push — adaptation matrix

Companion to `PUSH-INTEGRATION-BLOCKED.md`. That document records why no implementation round ran;
this one records what the Agent app already gives push, and where copying a Customer assumption would
be wrong. It is preparation, not protocol.

**There is no Customer push client to copy.** Recorded in §2.2 of the companion document: no
`expo-notifications`, no token call, no notification service, no `google-services.json` anywhere in
this repository. So this is not a port. It is a statement of what the Agent app's *own* constraints
require, item by item against the brief.

---

## 1. Identity and packaging

| Concern | Customer app | Agent app | Why it matters |
|---|---|---|---|
| Android package | `ng.monienaija.customer` | `ng.monienaija.agent` | Two apps, one Firebase project is possible, **one `google-services.json` per package is not**. Registering the wrong package silently breaks token acquisition on device. |
| Bundle id | `ng.monienaija.customer` | `ng.monienaija.agent` | iOS side of the same trap. |
| `app.json` | no scheme, no plugins, no extra | **identical shape** | Neither app can be deep-linked today. This is a shared gap, not an Agent-only one. |
| EAS | `eas.json` present, **no `projectId`** | `eas.json` present, **no `projectId`**, API URL placeholders are `.example.invalid` | `getExpoPushTokenAsync` needs a project id. Neither app has one. |
| Design | — | approved design language, slice 1 merged at `ac4052e0` | **No design change is authorised by this task.** Channel name/description strings are the only user-visible additions a push round should make. |

**Do not copy:** the Customer package name into a Firebase registration, or an Expo project id from
any Customer context. A token minted against the wrong project is indistinguishable from a working
one until delivery fails.

## 2. Session lifecycle — the part that is genuinely different

The Customer app and the Agent app each keep a session in `expo-secure-store`, but they are separate
contracts and the Agent one is stricter.

| Concern | Agent behaviour | Push consequence |
|---|---|---|
| Remote logout | **best-effort.** `auth-store.logout` attempts revocation, then purges locally regardless (`auth-store.ts:126-159`) | Unbind must **not** depend on the revocation call succeeding. A device with no network still logs out, so it must also unbind locally. |
| Local purge | `purgeAgentSessionFromStorage()` removes exactly three keys: `agent_session_token`, `agent_id`, `agent_session_data` | A push binding adds a fourth key. `purgeAgentSessionFromStorage` is the natural place, but it is shared by the 401 path — see next row. |
| 401 purge | `onSessionPurged` listeners fire and the store resets to signed-out | **This is an expiry, not a logout.** Whether the device stays bound after a token expiry is a decision (B3). The safe default is to keep the binding and re-attach on next login of the *same* `agentId`, and to drop it on any different `agentId`. |
| Pending operation | **deliberately survives logout**, scoped `pending_agent_operation:<agentId>:<type>`, so a second Agent on the device cannot re-submit the first Agent's idempotency key (`auth-store.ts:139-158`) | Push teardown must not be more aggressive than logout. If unbind cleared the pending record, logging out would silently re-open the duplicate-payment hole the comment says it prevents. |
| Cold start | `useSessionRestore()` reads back the persisted session and settles Splash into Login or Home | **A push tap on a cold start can arrive before restore finishes.** The handler must wait for restore, then decide. Routing on a half-restored store is how one Agent's notification opens another Agent's screen. |
| Credential rotation | sessions revoked by a raw `UPDATE … WHERE credential_id=$1` inside `invalidateCredentialSessions()`, one aggregate audit row | The binding dies with the session. The *client* will see a 401 and land on RotateCredential — it must not try to re-register while in that state. |

**Do not copy:** any Customer assumption that a session purge means "the user chose to leave."

## 3. Destinations a notification may address

The complete Agent navigation surface is `RootStackParamList`. Realistically addressable:

| Destination | Params | Identifier source | Allowlist question |
|---|---|---|---|
| `Home` | — | — | always safe; also the fallback |
| `Transactions` / `History` | — | — | safe, no record |
| `SupportTicketDetail` | `ticketId` | **server-issued `SUP-<uuid>`** | must verify the ticket belongs to the current Agent before navigating |
| `TransactionReceipt` | derived from a history row | history row | the screen renders from a cached row (`MAX_RELOAD_PAGES=5`, `PAGE_LIMIT=100`); a deep link must not fabricate a row |

Six `CashToWallet*` / `CashToCash*` routes carry `ResolvedRecipientView` objects and **must not** be
reachable from a notification. They are in-flight money-movement state held in navigation params; a
push cannot reconstruct them, and a deep link that tried would create a claim form with no backing
intent. If a notification needs to say "a claim is waiting", its destination is `Home` or the pending
claim's own recovery path — **not** a recipient screen.

That is the same mechanism A088 established: a pending claim has a durable record keyed by the
idempotency key. Reuse it; do not build a second one.

## 4. Authorisation surfaces push would touch

| Surface | Agent endpoint | Auth | Note |
|---|---|---|---|
| Profile | `GET /agents/me/profile` | Agent session | in `agent-app.controller.ts` |
| Capabilities | `GET /agents/me/capabilities` | Agent session | **do not add a push capability** — "no capability grants" |
| Notification preference | — | — | the Agent has `agent_notification_preferences` (SMS-oriented; the resolver reads `sms_enabled`). **There is no `notification_push_enabled` for Agents** — that column exists on `customer_preferences` only. An Agent push opt-out has no home yet. |
| Push binding | **does not exist** | — | the whole of §2.1 in the companion document |

That third row is worth flagging loudly: the Customer preference entity has
`notification_push_enabled` (default `true`); the Agent equivalent does not. A push opt-out for
Agents would need a column the schema does not have — another schema decision, not a client one.

## 5. What the brief's six bullets map to

| Brief bullet | Status | What it needs |
|---|---|---|
| Dependency, channel, permission flow, token acquisition | **blocked** | B1, B6 — no project id, no `google-services.json`, no Firebase owner |
| Agent-authenticated destination registration + durable binding-secret storage | **blocked** | B2 (no endpoint), B5 (storage/rotation policy) |
| Token rotation, lost-response/reset, logout, account-switch | **blocked** | B3 — the session-vs-agent decision changes all four behaviours |
| Foreground handling and taps, respecting current Agent and permitted destinations | **partly designable, not buildable** | B4 — no scheme; allowlist derivable from §3 but unenforceable without routing |
| Adapt the Customer reference | **premise false** | no reference exists; §1–§4 are the substitute |
| Targeted tests + preserve regressions | **not started** | 37 existing suites, unchanged; nothing added |

## 6. Test surface that already exists and must not regress

`apps/agent-mobile/__tests__/` — 37 suites, including A088's recovery chain (4 tests). A push round
would add a state-machine suite and re-run these unchanged. No test was written this round, because a
test for a state machine that has no decisions would encode the guesses.

## 7. Constraints preserved

- No design or layout file changed.
- No dependency added; `package.json` and `package-lock.json` untouched.
- No `app.json` change; no permission, channel or scheme introduced.
- No endpoint, controller, module, migration or entity added.
- No capability granted; `PUSH_TOKEN_DEPENDENCY_MISSING` untouched.
- No process stopped, no database migrated.
