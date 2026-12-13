# ADR — V1 Android Push Notifications (Direct FCM)

- **Decision ID:** ADR-ARENA22-01
- **Status:** Accepted (owner-approved scope change; implementation in progress)
- **Date:** 2026-12-11
- **Branch:** `arena/b27181af-monienaija`
- **Base commit:** `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` (`arena/5-main-web-integration`)
- **Supersedes:** the "push notifications / device tokens — DEFER TO V2" ruling recorded in
  `docs/V1/V1-SCOPE-CHALLENGE-01.md:43` and the "OUTSIDE V1 ACCEPTANCE CRITERIA" note in
  `docs/V1/V1-AGENT-MOBILE-17-RELEASE-INFRASTRUCTURE-HANDOFF.md:277`.

---

## 1. Context

V1 shipped without push: SMS and email go through a governed outbox → dispatcher → resolver →
provider-adapter → `notification_deliveries` pipeline, and the customer app has an authenticated
in-app inbox, but no device registration and no push provider. The resolver has a `PUSH` channel
that can only ever answer `PUSH_TOKEN_DEPENDENCY_MISSING`, `PUSH_OPT_OUT`,
`PUSH_PREFERENCE_UNAVAILABLE`, `PUSH_RECIPIENT_UNSUPPORTED` or `SECURITY_DIRECT_ONLY`.

The owner has now ruled that push **is** in V1, delivered **directly through FCM**, on **Android
only**. iOS delivery is explicitly out of scope unless separately approved.

## 2. Decision

Implement Android push by **extending the existing notification pipeline**, never by adding a
second one:

1. A `PUSH` channel and registry rows, seeded **disabled** by additive migration.
2. `push_device_tokens` as a governed destination table, with soft revocation (a timestamp plus a
   closed reason), never deletion.
3. An authenticated token surface at `POST|GET|DELETE /customers/me/push-tokens`, scoped to the
   authenticated principal. No customer id ever appears in a request body.
4. A dedicated **FCM HTTP v1** adapter behind the existing `NotificationProvider` interface,
   reached only through the existing delivery processor and worker. No parallel dispatcher.
5. An `expo-notifications` **device-token** client (native FCM token, not an Expo Push token) in
   `apps/customer-mobile`, plus a notification-history screen backed by the already-shipped
   `GET /customers/me/notifications`.

## 3. Consequences

### 3.1 Positive

- SMS/email behaviour, preference semantics and the delivery lifecycle are untouched: PUSH is a
  new channel on the same rails, not a new subsystem.
- Credentials reuse governed custody: the Firebase service-account JSON is stored in the existing
  encrypted provider-configuration row (`pvr1:` envelope). It is never read from the environment,
  never committed, and never logged.
- Lock-screen safety is a property of the payload builder, not of each call site: amounts are
  masked and only an event type, a bounded public reference, a closed navigation target and a
  delivery id are included.
- A push token is structurally unable to authorize anything: it is a destination row, and the
  tap path re-reads authoritative data from the API after authentication and authorization.

### 3.2 Negative / constraints accepted

- **Android only.** No iOS token registration, no APNs adapter. The client reports
  `NOT_SUPPORTED_ON_PLATFORM` on iOS and touches nothing native there.
- A fourth channel multiplies registry rows: 28 ordinary events × one disabled PUSH configuration
  plus one PUSH template each (the approved SMS text, reused verbatim). Security/OTP events get
  **no** PUSH row by design.
- Real delivery requires external assets this repository does not — and must not — contain: a
  Firebase project, the Android `google-services.json`, and a service-account JSON in custody.

### 3.3 Explicitly NOT decided here

- No new notification events, fees, compliance rules or preference bypasses were invented.
- Push receipt is **never** treated as payment success, ledger evidence or transaction
  authorization.
- The `console` push provider is a **simulation**: it is persisted with `simulated_delivery=true`,
  performs no network call, and is rejected in production. It is not, and will never be reported
  as, handset receipt.

## 4. Alternatives considered

| Alternative                                | Why rejected                                                                                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expo Push Service (Expo push tokens)       | Introduces a second push vendor and a second credential/trust boundary, and an Expo token is not an FCM token. The owner ruled direct FCM.                        |
| A new `PushDispatcherService`              | Would duplicate lease/backoff/idempotency/outcome semantics that `NotificationDeliveryProcessor` and the worker already implement and test.                       |
| Hard-deleting invalid tokens               | Destroys the evidence of who was addressable and when. Revocation is a timestamp + reason.                                                                        |
| Registering a token at cold start          | A permission prompt with no context is denied, and it would register before the principal is known. Registration runs after sign-in, when the customer id exists. |
| Storing the token in plain app preferences | The installation identity is kept in the platform keystore, and only a four-character suffix of the token is persisted client-side.                               |

## 5. Security invariants (tested)

| Invariant                                                | Where it is enforced                        | Test                                                  |
| -------------------------------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| Owner is the authenticated principal, never a body field | `push-device-token.service.ts` + controller | `test/arena22-push-notifications.integration.spec.ts` |
| One live row per installation (partial unique index)     | migration `1785753601001`                   | integration suite                                     |
| Account switch revokes the previous owner's destination  | `register()` in a single transaction        | integration + `__tests__/push-notifications.test.ts`  |
| Logout revokes before the session dies                   | `auth-store.ts` `logout()` ordering         | `__tests__/push-logout.test.ts`                       |
| Invalid token → `FAILED_PERMANENT` + revocation          | delivery processor                          | integration suite                                     |
| Transient vs permanent vs uncertain are distinct         | processor outcome mapping                   | integration suite                                     |
| No financial/identity/auth data in the payload           | `push-payload.ts`                           | unit + integration suites                             |
| Tap is navigation only                                   | `push-navigation.ts`                        | `__tests__/push-navigation.test.tsx`                  |
| PUSH never routed through the SMS provider               | resolver/adapter split                      | integration suite                                     |

## 6. Evidence status — stated plainly

| Item                            | Status                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| Backend implementation          | **Implemented** in source                                                                |
| Migrations                      | **Implemented**, additive, forward-only                                                  |
| Backend tests                   | **Run and passing** (see the implementation report for exact numbers)                    |
| Android client code             | **Implemented** in source                                                                |
| Expo config for FCM             | **Configured** (`expo-notifications` plugin, `googleServicesFile`, `POST_NOTIFICATIONS`) |
| Firebase project                | **Not available** — external dependency                                                  |
| Android `google-services.json`  | **Not available** — external dependency; git-ignored on purpose                          |
| Service-account JSON in custody | **Not provisioned** — external dependency                                                |
| Physical Android device         | **Not available** — external dependency                                                  |
| Real handset delivery           | **NOT VERIFIED.** Nothing in this change proves a message reached a handset.             |

## 7. Follow-up decisions required

1. Firebase project id + Android package identity confirmation (`ng.monienaija.customer`).
2. Custody location and rotation owner for the service-account JSON.
3. Named owner for the on-device acceptance run and the test device inventory.
4. Whether iOS is separately approved later (would require an APNs adapter in the same provider
   interface and a second token platform value).
