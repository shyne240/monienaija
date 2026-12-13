# ARENA 22 — coordinated file boundaries for Agent/staff push

Status: **PROPOSED, awaiting confirmation from Arena 3 (Agent Mobile) and the unnamed staff-web owner.**
Branch `arena/b27181af-monienaija`. Nothing pushed, merged or deployed.

The owner requires coordination before overlapping edits, and forbids overwriting the Agent App
owner's or Arena 20's work. This records what I have touched, what I have deliberately NOT
touched, and what each other owner needs to do.

## 1. Files I changed (backend only — no app files)

| File                                                        | Change                                                                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/notification/push-payload.ts`                          | `isPushAppScope()` guard; `buildFcmMessage` throws on an out-of-set scope instead of falling through to the Android block                                                        |
| `src/notification/fcm-notification-provider.ts`             | scope validated **first**, before the OAuth exchange; missing → `FCM_APP_SCOPE_REQUIRED`, unknown → `FCM_APP_SCOPE_UNSUPPORTED`, both `PERMANENT`. No `CUSTOMER_ANDROID` default |
| `src/notification/console-push-provider.ts`                 | same fail-closed rule, so a simulated run cannot accept what FCM would refuse                                                                                                    |
| `src/notification/notification-channel-resolver.service.ts` | rejects a malformed recipient id and a non-UUID agent id as _not deliverable_ rather than raising a driver error                                                                 |
| `src/notification/agent-push-token.controller.ts`           | **new** — `POST/GET/DELETE /agents/me/push-tokens`                                                                                                                               |
| `src/notification/staff-push-token.controller.ts`           | **new** — `POST/GET/DELETE /internal/notifications/me/push-tokens`                                                                                                               |
| `src/notification/dto/push-token.dto.ts`                    | added `RegisterAgentPushTokenDto`, `RegisterStaffPushTokenDto`; **no owner or scope field in either**                                                                            |
| `src/notification/push-device-token.service.ts`             | added `listForOwner()`; existing customer methods untouched                                                                                                                      |
| `src/notification/push-token.module.ts`                     | registers the two new controllers                                                                                                                                                |
| `src/authorization/route-policy-registry.ts`                | explicit policy for the staff self-registration route, placed **before** the generic `/internal/` fall-through                                                                   |
| `test/arena22-push-self-registration.integration.spec.ts`   | **new**, 13 tests                                                                                                                                                                |
| `test/push-fcm-provider.unit.spec.ts`                       | scope assertions rewritten to prove Android≠Web and refusal of missing/unknown scope                                                                                             |

## 2. Files I deliberately did NOT touch

`apps/agent-mobile/**` and `apps/admin-web/**` are untouched. No file was created, edited or
deleted there. Their package manifests are unmodified, so neither app gains `expo-notifications` or
a web-push dependency as a side effect of this branch.

That is the coordination boundary: this branch stops at the HTTP contract.

## 3. The contract the app owners need

`PUT` the two new paths into their existing API clients. Both are session-authenticated; neither
takes an owner or a scope.

### Agent Android — owner: **Arena 3**

```
POST   /api/v1/agents/me/push-tokens     body: {installationId, token, appVersion?, deviceModel?, locale?}
GET    /api/v1/agents/me/push-tokens
DELETE /api/v1/agents/me/push-tokens     body: {installationId}
```

- `installationId` is a **v4 UUID** the app mints once and persists in the keystore; it must
  survive reinstall of the login but not be shared between installs.
- `token` is the FCM registration token (20–4096 chars, `[A-Za-z0-9_:.-]`).
- Response deliberately contains only a mask (`****abcd`), never the token.
- Register **after** login and after permission is granted. Register again whenever FCM rotates the
  token. On logout, call `DELETE` while the session is still valid — after that the backend stops
  addressing the device on its own, because eligibility comes from the session.
- The app must store nothing that lets it address another account. A notification whose
  `data.registrationLink` does not match the current registration must be discarded, not shown.

### Staff web — owner: **UNASSIGNED — see §6**

```
POST   /api/v1/internal/notifications/me/push-tokens
GET    /api/v1/internal/notifications/me/push-tokens
DELETE /api/v1/internal/notifications/me/push-tokens   body: {installationId}
```

- Requires a service worker to obtain the browser push subscription and an FCM token. That file is
  **nobody's yet** (§6); I have not created it.
- Register after sign-in. On sign-out, call `DELETE` before dropping the session; do **not**
  unregister the service worker itself.
- The backend sends **no** `fcm_options.link` on the web block by design — the service worker must
  resolve the destination from `data` by calling an authenticated API, so a tap cannot follow a
  server-supplied URL.
- Support is claimed for Chrome/Edge/Firefox. Any other browser must not be offered the toggle.

## 4. Decisions that need the other owners, not me

1. **Where the agent app registers** — in `apps/agent-mobile/src/services/` alongside the existing
   API client. **Arena 3 owns Agent Mobile implementation**; I hand over the contract and review,
   and do not edit those files.
2. **Whether the agent app already has a place to react to a tap** — `pushNavigationTarget()`
   already maps `data.target` to a screen; Arena 3 owns the navigation mapping.
3. **The staff service worker's scope and cache policy** — **unassigned.** See §6.
4. **Whether staff web shows a permission prompt at all**, and where — unassigned, same reason.

## 5. What is blocked on the owner's decision, not on coordination

Neither app can be pointed at a send surface yet, because no send capability exists (see
`ARENA22-PUSH-SEND-AUTHORITY.md`). Registering a destination is harmless and testable today; acting
on a received message is not, because nothing can send one.

## 6. Staff web push client: no owner yet

I withdraw the earlier suggestion that Arena 20 implement the staff service worker. **Arena 20 owns
Customer Mobile**, so assigning it there was wrong on two counts: wrong application, and a client
surface unrelated to its existing ownership.

Current state of the candidate parties:

| Party    | Why it is _not_ the obvious owner                                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arena 20 | Owns Customer Mobile. Different app, different framework, no existing staff-web remit.                                                                                                               |
| Arena 3  | Owns Agent Mobile implementation. Correct owner for the _agent_ half; a browser service worker is outside its remit.                                                                                 |
| Arena 18 | Currently doing workforce **remediation**, which is not an authorised Admin Web push implementation. Assigning it would put push work inside a remediation remit that was not written to include it. |

**Proposal: Arena 22 owns that bounded staff-web push client slice**, coordinating with the Admin Web
shell owner before any overlapping edit. Arena 22 already owns the backend contract, the service
worker's security requirements (no `fcm_options.link`; the SW resolves the target from `data` by
calling an authenticated API), and the browser-support boundary, so keeping the client with it avoids
a second party re-deriving those constraints.

The slice is bounded to: one service worker, one registration/subscription module, one permission
prompt. It is NOT a general Admin Web remit, and **no change to `apps/admin-web/**` begins until that
ownership is approved and the shell owner has agreed the file boundaries.\*\*

If no such owner exists today, the honest options are:

1. **Defer.** The backend contract is complete and tested; nothing degrades while it is unclaimed.
2. **Create a bounded Admin Web push slice** with its own owner and acceptance criteria.
3. **Assign it to Arena 18 explicitly** — but only by widening its remit in writing first, since
   remediation and feature delivery have different definitions of done.

I recommend (2) with Arena 22 as the owning party, and **I have not started any of it**: the service
worker, the permission prompt and the subscription lifecycle remain pending an explicit ownership
agreement. Nothing in `apps/admin-web/**` has been touched.

---

## Arena 22 — test evidence boundaries (added after owner review)

**Trigger-disabled fixtures are SETUP SHORTCUTS, not governance evidence.** The send, concurrency and
dispatch suites create institutions and agent affiliations with table triggers disabled, and each
helper is labelled as such in place. They prove the _authorization logic_; they prove nothing about
whether the governance workflow would permit the state.

**One path is fully governed.** `test/arena22-workforce-push-governed.integration.spec.ts` reaches
the same state exclusively through real HTTP workflows — institution registration, evidence
submission, lifecycle request → approval → execution, workforce scope assignment, and
`/internal/agent-affiliations/:id/{request,execute}`. **No trigger is disabled anywhere in that
file.** It is the only suite in this branch that supports a claim of end-to-end governance
acceptance, and it includes the negative control: with function codes ungranted, fully governed
setup still refuses everything.

**Worker integration is test-only.** `arena22-workforce-push-dispatch.integration.spec.ts` drives the
existing `NotificationDeliveryProcessor.processOne()`. It does not enable any send route: the module
still ships `functionCode: null`, and dispatch is reachable only by constructing the processor
directly in a test.
