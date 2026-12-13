# Agent Android push — implementation gate result

- **Branch** `arena/843c38d0-monienaija`
- **Base** `c1274bca7de93355e6bcf2a3be757e445d588607`
- **HEAD at time of writing** `ac4052e00b05c9460ae689139a025adacc4cda1e` (`ac4052e0`)
- **Preserved** `f62e0286`, verified an ancestor of HEAD
- **Verdict** ⛔ **No push implementation this round.** Three of the brief's factual premises do not
  hold in this repository. No code, dependency, manifest or endpoint was added.

This document records what was checked, what the result was, and the decisions that must exist
before an implementation round can start. It is deliberately not a design proposal — inventing the
contract is the one thing the brief forbids.

---

## 1. The gate

The brief opens with: *"Coordinate with Arena 22's latest native binding contract and exact server
revision before implementation."* That is a precondition, not a step. It is unmet.

| Question | Method | Result |
|---|---|---|
| Does an Arena 22 native binding contract exist? | `gh pr list --state all` (109 PRs) filtered on push/native/binding/expo/fcm/device | **No match.** The only notification PR is **#111 — "Arena 21: scoped Customer 360 one-to-one notifications"**, which is server-side Customer-360 scoping, not push. |
| Does an Arena 22 branch exist? | `gh api …/branches --paginate` (137 branches) | **No match** on push/native/bind/fcm/notif/firebase/expo/device. Three loose `notif*` names exist (`arena/5-a4-notifications-admin`, two `integration/*`) — all checked, all admin/transaction-control work. |
| Is push code on any remote branch? | `git ls-tree` on each candidate branch | **No.** |
| Is `expo-notifications` installed anywhere? | `grep -rn` across the tree, all file types | **Zero occurrences.** |
| Is any push/provider dependency present? | `git grep` across 200 most recent commits on all refs | **Zero hits** outside `.handoff/*` (my own prior notes). |
| Is there an Agent-push document? | full-text scan of `docs/` and `.handoff/` | Only `.handoff/ARENA-3-HANDOFF.md:204` and `.handoff/NATIVE-ANDROID-ACCEPTANCE.md` — both of which say the same thing: **nothing exists yet.** |

There is no source revision to pin to. "Exact server revision" cannot be recorded against a contract
that is not published.

## 2. Two server facts that change the shape of the job

Independent of Arena 22, this repository already has positions on push that an implementation must
consume rather than invent around.

### 2.1 The device-token model is absent *by design*, not by omission

```ts
// src/notification/notification-channel-resolver.service.ts:48-56
if (channel === 'PUSH') {
  if (recipientType === 'CUSTOMER' && !isSecurityCriticalNotificationEvent(eventType)) { … }
  return missing('PUSH_TOKEN_DEPENDENCY_MISSING');
}
```

Every PUSH resolution returns `PUSH_TOKEN_DEPENDENCY_MISSING`, unconditionally, for both recipient
types. `notification-event-map.ts:610` says so in the contract table: *"SKIPPED
PUSH_TOKEN_DEPENDENCY_MISSING **until device-token entity exists**"*.

No device/installation table exists in `src/migrations/` — checked, one false positive was the word
"installation" in an unrelated comment.

The consequence is the single most important fact for this task: **there is no server endpoint an
Agent app can POST a binding to.** Sending a token would create an endpoint that nothing consumes,
and adding it means either a new table and migration — a schema change on a shared database — or a
premature decision on the contract Arena 22 is supposed to own.

### 2.2 The Customer reference the brief points to does not exist

The brief says: *"Adapt the Customer reference to Agent endpoints, package identity and session
lifecycle. Do not copy customer-specific assumptions."*

There is no Customer push reference to adapt.

- `expo-notifications` absent on both mobile apps.
- No `pushToken` / `getExpoPushTokenAsync` / `deviceToken` anywhere in `apps/customer-mobile/`.
- No notification or device service in `apps/customer-mobile/src/`.
- **No `google-services.json` anywhere in the repository.** Count of files: 0.
- `apps/customer-mobile/app.json` declares no scheme, no notification permission, no intent filter.

The one adjacent artefact is `docs/A7-NOTIFICATION-DELIVERY-CONTRACT.md`, which is explicitly
customer/virtual-account scoped and states *"no live email, SMS, push, or web-channel provider is
wired."* Building an Agent push client "from the Customer reference" would mean inventing the
reference — the same failure mode as inventing the contract, wearing a different hat.

## 3. What the Agent surface does have

These are the constraints push must integrate with, recorded so the next round does not rediscover
them.

**Destinations.** `RootStackParamList` (`apps/agent-mobile/src/navigation/types.ts`) is the complete
set. The ones a notification could plausibly address, and what each needs:

| Destination | Params | Notes |
|---|---|---|
| `Home` | none | no identifier needed |
| `Transactions` / `History` | none | list only |
| `SupportTicketDetail` | `{ ticketId: string }` | **needs a server-issued id** |
| `TransactionReceipt` | history row-derived | renders from a cached row |

**No deep-link scheme exists.** `app.json` has no `scheme`, `plugins` or `extra` key and no
`intentFilters`; `NavigationContainer` in `App.tsx` is mounted with **no `linking` prop**. The only
occurrence of "deep-link" in the navigator is a comment about in-app navigation from Home. A notification tap today can wake the app
and nothing more — it cannot route. Any tap-to-destination design must add a scheme, which is an
app-identity decision with store implications, not a detail.

**Session lifecycle** (`src/agent-authentication/agent-authentication-session.service.ts`) is
server-authoritative and is the right anchor for binding:

- sessions live in `agent_authentication_sessions` with `token_hash` (sha256), `status`
  (`ACTIVE`/`REVOKED`/`EXPIRED`), `expires_at`, `revoke_reason`;
- `revoke()` revokes atomically **and writes a per-session audit row** (`SESSION_REVOKED`) in the
  same transaction;
- `revokeAllForAgent()` does the same for every live session of one Agent, and is called on
  `SUSPENDED`/`TERMINATED` inside the same transaction as the lifecycle change
  (`agent-lifecycle.service.ts:210`);
- **credential rotation revokes sessions too, but by a different route.** `revokeAllForCredential()`
  exists on the service and has **no caller** — rotation instead uses a raw
  `UPDATE agent_authentication_sessions SET status='REVOKED' … WHERE credential_id=$1 AND status='ACTIVE'`
  inside `invalidateCredentialSessions()` (`agent-authentication.service.ts:615-633`), with **one
  aggregate** audit row (`CREDENTIAL_SESSIONS_INVALIDATED`) instead of one per session. Same
  fail-closed effect, coarser evidence. Anything binding push to sessions should know the difference
  rather than assume per-session audit exists on that path;
- `validate()` is a second belt: it kills a session when the credential requires rotation or when
  the session predates a password change (`session.issuedAt < credential.passwordChangedAt`), so even
  a session the UPDATE missed cannot outlive its credential.

The practical upshot for B3: a binding keyed to `session.id` inherits all of the above for free and
fails closed on suspend, terminate and rotation. A binding keyed to `agentId` survives logout — which
is either the requirement or a safety hole depending on a decision nobody has made.

**Client-side logout is deliberate** (`src/store/auth-store.ts:126-159`): remote revocation is
best-effort, local purge always proceeds, and the pending-operation record is intentionally *not*
cleared on logout so a second Agent on the same device cannot re-submit the first Agent's
idempotency key. Push binding teardown must compose with that rule rather than clear state more
aggressively than logout does.

**Durable storage** is `expo-secure-store` via `SecureStorage` (`setDurable`/`getDurable` throw on
web rather than silently degrade). A binding secret belongs here; the state machine must tolerate
`getDurable` throwing.

## 4. Native config that does not exist

| Requirement | State |
|---|---|
| `expo-notifications` for SDK 52 | **not installed**; `~0.29.x` is the matching line — version choice belongs with the contract |
| Android notification channel | **absent** — belongs in `app.json` or runtime; either way it is new config |
| `POST_NOTIFICATIONS` permission | **absent** — `app.json` `android` has only `package`, `versionCode`, `adaptiveIcon`; no `permissions` key at all |
| `google-services.json` | **absent** — no Firebase project bound to this app |
| `google-services` gradle plugin | **absent** |
| Firebase server key / FCM sender | **absent** |
| EAS project id | **absent** from `app.json`; `eas.json` exists but carries no `projectId` |
| Deep-link scheme | **absent** |

A token cannot be acquired on a device today. This is not a gap in my work — it is a credential
provisioning task (create/locate the Firebase project, decide who owns the server key) that the
brief correctly fences off behind "no capability grants, no provider activation."

## 5. What "keep PUSH inactive" would have required

Worth stating precisely, because it is a real safety requirement rather than a formality.

If a token had been registered, two things would need to stay false: the dispatcher must keep
returning `PUSH_TOKEN_DEPENDENCY_MISSING`, and no provider must be configured. A client-side-only
implementation is genuinely inert given §2.1 — the server cannot resolve a push destination, so
nothing can be delivered regardless of what the client registers. That is a property of the existing
code, and it is the reason a narrower piece of this work could be attempted safely.

I did not rely on that to skip the gate. The client half alone would still have meant committing a
new dependency, native config and a binding-secret state machine against a contract that does not
exist — the parts most expensive to unwind.

## 6. Decisions needed before implementation

Ordered by what blocks what. None of these is mine to make.

**B1 — Arena 22 contract and revision.** Publish the binding contract and the server commit it
targets, or state that no such contract exists and that Arena 3 owns it. This is the gate.

**B2 — The device-token entity, and who writes it.** `PUSH_TOKEN_DEPENDENCY_MISSING` is a coded
absence in a shared dispatcher. Adding the entity, the migration and the endpoint is a schema change
to a shared database and a change to notification semantics for **both** recipient types. Either
Arena 22 delivers it, or Arena 3 is authorised to, and then it is a server task before it is a
mobile one.

**B3 — Binding key: session or agent?**

| Keyed to | Logout | Credential rotation | Account switch on device |
|---|---|---|---|
| `session.id` | binding dies with the session — correct by construction | dies (`revokeAllForCredential`) | new session, new binding; stale binding orphaned |
| `agentId` | **survives logout** — a signed-out device still receives | must be revoked explicitly | needs explicit unbind or a device sees two Agents' notifications |

Recommendation, if asked: **`session.id`**, because it inherits §3's atomic revocation and audit for
free and fails closed. State the counter-argument if the requirement is "notify me after logout" —
that is a different product and needs a different consent story.

**B4 — Deep-link scheme and destination allowlist.** Which destinations may a notification open, and
what is the app scheme? Tap-routing must re-check the *current* Agent against the binding before
navigating; a stale notification delivered after an account switch must not open another Agent's
ticket. `SupportTicketDetail` takes a `ticketId`, so the check is: is this ticket's Agent the
currently authenticated one?

**B5 — Binding secret storage and rotation.** A per-installation secret in `SecureStore` is the
obvious home. Rotation needs a defined trigger (app reinstall, token refresh, suspected leak) and a
lost-response story: if the register call times out, is the same secret retried idempotently, or is a
new one issued? The Agent app already has strong precedent for this — pending claims are recovered by
persisted idempotency key — and should reuse that idea rather than invent a second one. See
`.handoff/push/ADAPTATION-MATRIX.md`.

**B6 — Who owns Firebase.** Project, server key custody, and the decision that provisioning stays
inactive. Blocks any physical-device evidence.

## 7. What can be done the moment B1 and B2 are answered

Recorded so the next round starts from a plan, not a blank page.

1. `npx expo install expo-notifications` at the 0.29 line; channel + permission in `app.json`.
2. `src/services/push-binding.ts` — register/unregister/rotate, `setDurable`/`getDurable`, typed
   `Result` so a storage throw is a state and not a crash.
3. Bind through `auth-store`: register on `login`, unbind on `logout` (composing with the
   pending-operation rule in §3), rebind on credential rotation, and **rebind only after
   `restoreSession` confirms the same `agentId`** on a cold start.
4. Tap handler that resolves a destination, re-checks the current Agent, and falls back to `Home`
   rather than opening a foreign record.
5. Foreground handler that no-ops the banner for the currently-open destination.
6. Targeted Jest suites for the state machine (register/rotate/lost-response/logout/switch), plus
   the existing 37 suites re-run unchanged.

## 8. Standing constraints honoured

| Constraint | Evidence |
|---|---|
| Preserve `ac4052e0` | `git rev-parse HEAD` = `ac4052e0`; only new untracked docs added |
| Preserve `f62e0286` | `git merge-base --is-ancestor` passes |
| No push / merge / deploy / APK | nothing pushed; no build run; no provider activated |
| No capability grants | `PUSH_TOKEN_DEPENDENCY_MISSING` path untouched |
| Preserve shared services and databases | no process stopped; no migration run; all shared ports untouched |
| Preserve design | zero design or layout files changed |
| Source stays in workspace | no source uploaded; only this sanitised document set |

## 9. Honest summary

I did not implement push. The blocker is not effort or ambiguity — it is that the contract the brief
tells me to coordinate with is not published anywhere I can reach, the server has no device-token
entity to register against, and the Customer reference I was told to adapt does not exist. Any of
those alone would be survivable; together they mean an implementation round would be inventing
three things at once and calling the result integration.

What I have instead is the map: the exact gate queries and their results, the two server facts that
constrain the design, the Agent surface push must bind to, the eight pieces of missing native config,
and six decisions with a recommendation on the one that most affects safety. That is the input the
next round needs, and it is more useful than code built on a guess.
