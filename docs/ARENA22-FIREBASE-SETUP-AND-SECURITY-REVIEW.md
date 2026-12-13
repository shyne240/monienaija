# Arena 22 — Firebase Setup Checklist and Security Review

- **Date:** 2026-12-12 (UTC)
- **Branch:** `arena/b27181af-monienaija` (local commits only; nothing pushed, merged or deployed)
- **Decision record:** `docs/arena-22-push-notifications-adr.md`
- **Implementation report:** `docs/ARENA22-IMPLEMENTATION-REPORT.md`

> This document is operational. It contains **no** credentials, no private keys, no project secrets
> and no device tokens. Where a secret is required, this document names the _channel_ through which
> the owner supplies it and never the value.

---

## 1. Android package identity — verified, not assumed

Read from authoritative repository configuration, not from memory:

| Source                                                                   | Value                                                                                                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/customer-mobile/app.json` → `expo.android.package`                 | `ng.monienaija.customer`                                                                                                                   |
| `apps/customer-mobile/app.json` → `expo.ios.bundleIdentifier`            | `ng.monienaija.customer`                                                                                                                   |
| `apps/customer-mobile/app.json` → `expo.version` / `android.versionCode` | `1.0.0` / `1`                                                                                                                              |
| `apps/customer-mobile/app.json` → `expo.slug`                            | `moneynaija-customer`                                                                                                                      |
| Corroborating docs                                                       | `docs/V1/V1-GO-LIVE-01-PRODUCTION-INFRASTRUCTURE-READINESS.md:375-376`, `docs/V1/V1-GO-LIVE-02-REAL-INFRASTRUCTURE-LAUNCH-GATE.md:364-366` |

**The package identity is `ng.monienaija.customer`.** It is **unchanged** by Arena 22 and must be
registered in Firebase exactly as written above. The agent app (`ng.monienaija.agent`) is a
different application with no push surface in this scope and must not be used.

> Changing the package identity is an install-base-breaking change and is **out of scope** here.

---

## 2. Firebase and Google Cloud configuration required

### 2.1 Firebase project

| Item                     | Requirement                                                                                                                                                                                     |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project                  | One Firebase project for the MonieNaija customer app (staging and production may be separate projects; if so, two service accounts and two `google-services.json` files, one per build profile) |
| Billing                  | Firebase Cloud Messaging is free of charge; **Cloud Messaging API (V1)** must be enabled on the project                                                                                         |
| Android app registration | Register Android app with package name `ng.monienaija.customer` (exact string)                                                                                                                  |
| App nickname             | Cosmetic only; suggested `MonieNaija Customer (Android)`                                                                                                                                        |
| SHA-1 / SHA-256          | **Not required for FCM.** Only needed for Google Sign-In, Play Integrity, or App Links — not part of this scope                                                                                 |
| APNs key / iOS app       | **Not required.** iOS delivery is out of scope                                                                                                                                                  |

### 2.2 Google Cloud APIs (on the same project)

| API                                                 | Why                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------ |
| `fcm.googleapis.com` (Firebase Cloud Messaging API) | The `messages:send` endpoint the adapter calls                                 |
| `iamcredentials.googleapis.com`                     | Only if the owner chooses workload identity instead of a static key (optional) |

### 2.3 Service account (server side)

The backend uses the **FCM HTTP v1** API, which authenticates with an OAuth2 access token minted
from a service-account private key, then calls
`POST https://fcm.googleapis.com/v1/projects/<project-id>/messages:send`.

| Item             | Requirement                                                                                                                                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Account type     | Google Cloud **service account** in the same project as the Firebase app                                                                                                                                                                 |
| Suggested name   | `monienaija-fcm-sender`                                                                                                                                                                                                                  |
| Roles — minimum  | **`roles/firebasecloudmessaging.admin`** — verified against current official documentation, see §2.3.1 below. `roles/firebasecloudmessaging.viewer` does **not** include `cloudmessaging.messages.create` and therefore **cannot send**. |
| Do **not** grant | `roles/owner`, `roles/editor`, `roles/firebase.admin`, `roles/firebasenotifications.admin` (see the naming trap in §2.3.1), any Storage/Firestore/RTDB role. The sender needs to send messages and nothing else                          |
| Key              | One JSON key, downloaded once. This is the only artifact that carries the private key                                                                                                                                                    |
| Key rotation     | Planned rotation, e.g. every 90 days; rotation is a new governed proposal (see §3.3)                                                                                                                                                     |
| Project ID       | Must match the project that owns `ng.monienaija.customer` — the adapter derives the send URL from the service-account JSON itself                                                                                                        |

> **Least privilege note:** the same credential is used to mint OAuth tokens _and_ to identify the
> project. If the owner prefers zero static keys, the adapter can be extended to use workload
> identity federation — that is a follow-up decision, not part of this checklist, and no such change
> is made here.

#### 2.3.1 IAM role — verified against current official documentation

Verified **before grant**, from the two authoritative sources below. What the adapter actually calls
is a single endpoint, `POST https://fcm.googleapis.com/v1/projects/<project-id>/messages:send`,
authenticated with the OAuth2 scope `https://www.googleapis.com/auth/firebase.messaging`
(`src/notification/fcm-notification-provider.ts`). The only IAM permission that endpoint needs is
`cloudmessaging.messages.create`.

| Source                                                         | What it says about `roles/firebasecloudmessaging.admin`                                                                                                                                                                                                       |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Firebase **product-level predefined roles** (the Firebase doc) | Lists it under the FCM API as **"Firebase Cloud Messaging API Admin"** with exactly four permissions: `cloudmessaging.messages.create`, `fcmdata.deliverydata.list`, `resourcemanager.projects.get`, `resourcemanager.projects.list`.                         |
| Google Cloud **roles and permissions reference** for FCM       | Describes the same role more broadly: `cloudmessaging.*` (all Cloud Messaging permissions, expressed as a wildcard), `cloudmessaging.topicSubscriptions.{create,delete,get,list,update}`, `fcmdata.deliverydata.list`, `resourcemanager.projects.{get,list}`. |

**Discrepancy, stated plainly:** the two pages disagree on how the role is expressed — the Firebase
page enumerates four permissions, the Cloud reference shows a `cloudmessaging.*` wildcard that
subsumes them. Either way the role **does** include `cloudmessaging.messages.create`, so it is
**sufficient** for our send call. Because the wildcard form may grant more Cloud Messaging
permissions than the four enumerated ones, treat the Firebase page as the floor and the Cloud page
as the ceiling, not as a promise of exactly four permissions.

**The naming trap — read this before granting.** There is a second, near-identically named role:

- `roles/firebasecloudmessaging.admin` — **"Firebase Cloud Messaging API Admin"** — **can send. This is the one to grant.**
- `roles/firebasenotifications.admin` — **"Firebase Cloud Messaging Admin"** (shorter, tidier name, and it looks _more_ correct) — **cannot send.** It grants `firebasenotifications.messages.*` and `fcmdata.deliverydata.list`, which is the older/Notification-related surface and does **not** include `cloudmessaging.messages.create`. Granting this one instead produces a service account that authenticates fine and then fails at send time with a 403.

**Conclusion for the owner, before granting:**

1. `roles/firebasecloudmessaging.admin` is **sufficient**. Nothing else is required.
2. **`firebase.projects.get` is not needed.** Some third-party FCM guides require it (OneSignal's
   setup does); our adapter derives the project ID from the service-account JSON's own `project_id`
   field and never calls a project-lookup API. Do not add it.
3. **Tightest option, if the owner wants a minimal grant:** create a **custom role** containing only
   `cloudmessaging.messages.create` and grant that, instead of the predefined admin role. This is the
   smallest grant that still sends, and it removes the wildcard ambiguity above entirely. Klaviyo
   documents the same pattern. If the custom role is used, the predefined-role discussion is moot.
4. Do **not** grant `roles/owner`, `roles/editor`, `roles/firebase.admin`, or
   `roles/firebasenotifications.admin`.

**Known blocker for key creation.** If the Google Cloud **organization** was created on or after
2024‑05‑03, the managed org policy `iam.managed.disableServiceAccountKeyCreation` is enforced by
default and **creating a service-account key will fail**. The owner either (a) has an org policy
administrator grant a policy exception for this project, or (b) the project sits in an org created
earlier, or (c) no organization at all (personal project) — no policy applies. IAM grants propagate
in roughly two minutes (policy changes can take up to ~15), so an immediate 403 after granting is
usually propagation, not a wrong role.

**Evidence links (copyable):**

```
https://firebase.google.com/docs/projects/iam/roles-predefined-product
https://docs.cloud.google.com/iam/docs/roles-permissions/firebasecloudmessaging
https://firebase.google.com/docs/projects/iam/permissions
```

---

## 3. How the owner supplies the two artifacts

Two different artifacts, two different channels. **Neither belongs in chat, in an issue, in a pull
request, or in this Google Drive folder.**

### 3.1 `google-services.json` — the Android client file

This file is **not secret in the cryptographic sense** (it contains a Firebase Android API key,
app id, project id and sender id), but it is environment-specific configuration and is
**git-ignored on purpose** in this repository:

```
.gitignore
google-services.json
**/google-services.json
GoogleService-Info.plist
**/GoogleService-Info.plist
```

**Supply path (choose one, both are already supported):**

1. **Preferred — per-build environment secret.** In EAS, add the file as a _secret file_ for the
   environment (`eas secret:create --type file --name GOOGLE_SERVICES_JSON --scope project`), and
   reference it from a build profile hook. The file then never sits in any repository.
2. **Local/preview build.** Place the file at
   `apps/customer-mobile/google-services.json` **in the build machine's working copy only**. It is
   ignored by Git, so it cannot be committed by accident (`git check-ignore` was verified for this
   exact path).

The path is already wired: `apps/customer-mobile/app.json` → `expo.android.googleServicesFile` is
`./google-services.json`, so no code change is needed when the file appears.

> Verification that the file is _correct_ without reading it into chat: the build either succeeds
> and the app receives a device token, or `expo prebuild` fails with a package-name mismatch. There
> is no need to paste any of its contents anywhere.

### 3.2 FCM service-account JSON — the server credential

This artifact **does** contain a private key. It goes into the **existing governed credential
custody path**, which already exists for SMS and email providers. Nothing new was invented for push.

```
Admin Web  ->  Internal/Notifications  ->  Provider configuration (PUSH channel)
           ->  Propose change  ->  Approve (different principal, MFA)  ->  Activate
```

Concretely:

| Step        | Actor                                                                | Endpoint                                                        | What happens                                                                                                                                                  |
| ----------- | -------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Propose  | OPERATOR/PRIVILEGED principal with `notification.provider.configure` | `POST /api/v1/internal/notifications/provider-config/proposals` | Body carries `channel: "PUSH"`, `provider: "fcm"`, `credentialAction: "SET_ENCRYPTED"` and the JSON content                                                   |
| 2. Approve  | **Different** principal holding the approver role, with step-up MFA  | `POST .../proposals/:id/approve`                                | Separation of duties is enforced in code: the approver role, the `notification.provider.configure` capability and `assuranceLevel === 'MFA'` are all required |
| 3. Activate | Same authority                                                       | `POST .../proposals/:id/activate`                               | The credential is encrypted with the existing AEAD (`pvr1:` envelope) and written to the provider-configuration row                                           |
| 4. Verify   | Operator                                                             | `POST .../provider-config/PUSH/verify`                          | A live credential check; a failure is reported as a configuration state, never as delivery                                                                    |

What the system does with it, in code (`notification-provider-config.service.ts`, `sendPush`):

- The JSON is decrypted **at call time**, inside the send path, and never leaves that scope.
- A malformed stored credential returns `PUSH_CREDENTIAL_INVALID` (retryable) — the raw error text
  is never surfaced.
- **No environment variable can supply this credential.** `NOTIFICATION_PUSH_PROVIDER` is only a
  _selector_ (`none` / `console` / `managed`); the `console` value is rejected in production and is
  recorded as `simulated: true`, which can never be mistaken for delivery.

**Never send the private key, any part of it, or the `private_key` field to this assistant, to
chat, to a pull-request comment, or into Google Drive.** If a key is ever exposed, rotate it in
Google Cloud IAM and re-run steps 1–4 — that is the whole recovery procedure.

### 3.3 Where the credential must NOT go

| Forbidden location                   | Why                                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Any file in this repository          | Committed credentials are permanent in Git history                                                 |
| `.env` / `.env.example`              | Push reads custody rows, not environment secrets; adding one would create a second, unaudited path |
| Chat, issue, PR body, commit message | Irreversible exposure                                                                              |
| Google Drive evidence folders        | Shared with a wider audience than the credential's blast radius                                    |
| EAS build secrets                    | That channel is for the _client_ file only                                                         |

---

## 4. Build and configuration steps

### 4.1 Already done in this change (no action needed)

| Step                                               | Evidence                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------- |
| `expo-notifications` plugin registered             | `apps/customer-mobile/app.json` → `plugins: ["expo-notifications"]`         |
| `google-servicesFile` path wired                   | `apps/customer-mobile/app.json` → `android.googleServicesFile`              |
| Android 13+ runtime permission declared            | `android.permissions: ["POST_NOTIFICATIONS"]`                               |
| Dependencies, SDK 52 compatible                    | `expo-notifications@0.29.14`, `expo-device@7.0.3`, `expo-application@6.0.2` |
| `npx expo config --type public` resolves all three | verified locally                                                            |
| Credential file git-ignored                        | `.gitignore`, `git check-ignore` verified                                   |
| Backend provider selector documented               | `.env.example`, `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md`   |

### 4.2 Owner/mobile-lead steps, in order

1. **Create the Firebase project** and register the Android app with package
   `ng.monienaija.customer` (§2.1). Record the project id.
2. **Download `google-services.json`** and supply it per §3.1. Do not commit it.
3. **Create the service account** with `roles/firebasecloudmessaging.admin` only (§2.3) and hand the
   JSON to the OPERATOR principal through the Admin Web flow in §3.2 — not to chat.
4. **Set `NOTIFICATION_PUSH_PROVIDER=managed`** in the target environment. `none` keeps push dark;
   `console` is non-production only.
5. **Run migrations** (`npm run migration:run`) to create `push_device_tokens` and the PUSH channel
   rows. Migration `1785753601001` and `1785753601002` are additive and forward-only.
6. **Enable the PUSH channel per event** through the existing governed notification registry
   (see §5) — _do not_ flip rows directly in the database outside a governed change.
7. **Build an internal APK** with the `preview` EAS profile (already present in `eas.json`, APK
   `distribution: internal`), with `EXPO_PUBLIC_API_URL` pointed at the target environment.
8. **Install on a physical Android 13+ device** and run the acceptance script (§6).

### 4.3 Remaining acceptance gates

| #   | Gate                                                                                                                                        | Blocking dependency             |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| G1  | `google-services.json` accepted by the build; `expo prebuild`/EAS build succeeds                                                            | Firebase project                |
| G2  | App obtains a non-empty FCM device token on a physical device                                                                               | G1 + physical device            |
| G3  | `POST /customers/me/push-tokens` returns 200 and a masked row for the signed-in customer                                                    | G2 + backend reachable          |
| G4  | Enabling the PUSH channel for one event and dispatching it produces a `notification_deliveries` row with `channel='PUSH'` and status `SENT` | G3 + service account in custody |
| G5  | The physical handset displays the notification; the **lock screen shows no amount**                                                         | G4                              |
| G6  | Tapping the notification lands on the inbox/receipt and the data is re-fetched from the API                                                 | G5                              |
| G7  | Logout → sign in as a second customer → first customer's notifications do **not** appear                                                    | G5                              |
| G8  | Uninstalling/reinstalling the app and re-registering revokes the stale token as `TOKEN_ROTATED`                                             | G3                              |
| G9  | Provider-invalid token (simulate by revoking the token server-side) is retired as `PROVIDER_INVALID_TOKEN`                                  | G4                              |

**None of G1–G9 has been executed.** No handset has received a message. Every test reported in the
implementation report stops at "the adapter classified the provider response".

---

## 5. How disabled PUSH configurations become enabled

PUSH is seeded **disabled** on purpose, and for ordinary events only. Enabling it is **not** a code
change and **not** a direct `UPDATE`; it uses the same governed controls SMS and email already use.

```
Internal notifications registry
  GET  /api/v1/internal/notifications/events                    read current state
  POST /api/v1/internal/notifications/changes                   propose (TEMPLATE or CONFIGURATION)
  POST .../changes/:id/approve                                  different principal approves
  POST .../changes/:id/execute                                  apply, versioned + audited
```

Two independent switches, both currently OFF:

| Switch                              | Where                                                  | Currently                                                                  | Effect when enabled                                            |
| ----------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **Channel configuration** per event | `notification_event_configurations` (`channel='PUSH'`) | disabled for all 28 ordinary events; **no row at all for security events** | The delivery processor stops suppressing with `EVENT_DISABLED` |
| **Provider configuration**          | provider-configuration row (`channel='PUSH'`)          | absent until §3.2 is completed                                             | `sendPush` stops returning `PUSH_PROVIDER_NOT_CONFIGURED`      |

Both are versioned with an `expectedVersion` so concurrent editors cannot silently overwrite each
other, and both write an audit record.

**Security events cannot be enabled.** `agent.desk.customer_otp` and
`customer.credentials.recovery_otp` have no PUSH row, and the resolver returns
`SECURITY_DIRECT_ONLY` before any preference or token lookup. There is no governed control that can
turn push on for them — that is deliberate, not a gap.

**Push consent remains the customer's.** Even with both switches on, a customer with
`notification_push_enabled = false` resolves to `PUSH_OPT_OUT` and receives nothing. Enabling the
channel does not override a preference.

---

## 6. Physical-device acceptance script (for the tester)

1. Fresh install of the internal APK on a physical Android 13+ device.
2. Sign in as customer A. Grant the notification permission **when prompted after sign-in**.
3. Confirm in the app (`GET /customers/me/push-tokens`) that exactly one masked registration exists.
4. Have an operator enable the PUSH channel for one non-security event and dispatch it.
5. Observe the notification: **the amount must be masked on the lock screen**.
6. Tap it: the app must open the destination and re-fetch data.
7. Log out. Confirm the backend row is revoked (`revoked_reason = 'USER_LOGOUT'`).
8. Sign in as customer B on the same device. Confirm no notification from customer A appears for
   the remainder of the session.
9. Capture: the `notification_deliveries` row, the `push_device_tokens` revocation row, and a
   screenshot of the masked lock screen. Record a negative result just as carefully as a positive one.

---

## 7. Security review — results

Every item the review asked about. Where a defect was found it is stated as a defect, fixed, and
re-tested; where it was already correct, the mechanism is named.

### 7.1 Logout / account-switch revocation when offline or when revocation fails

**Finding — a real gap, now closed (D-1).** The client revocation is best-effort by design: on an
offline device `beforeCustomerSignOut` cannot reach the API, it clears its local markers, and it
never retries. That left the server-side row live and addressable for a customer who may never
call the API again — the precise "previous user's content on this handset" window the brief
forbids. The pre-existing `revokeForRevokedSessions(customerId)` had **no caller at all**, so
nothing closed it.

Fix, in three parts:

1. `PushDeviceTokenService.revokeStranded(limit)` — a bounded, fleet-wide sweep that retires a live
   destination when its customer has **no** usable `customer-api` session left. Conservative: any
   live session (another device, a backgrounded app) keeps the row.
2. The existing notification worker tick calls it before processing deliveries, best-effort, so a
   hygiene failure can never stop delivery.
3. Tests 16, 17 and 17a prove the sweep retires a stranded row, never touches a customer with a
   live session, and is idempotent across ticks.

Client-side behaviour that remains correct and is now tested: offline logout clears local markers
so no stale "registered" claim survives; a failed revocation is not retried forever; a different
customer signing in never inherits the previous marker.

#### 7.1.1 The two-device case: A logs out offline, B stays signed in

**This section was wrong in the previous round and has been rewritten.** The earlier text said
A "remains a valid delivery destination … until that remaining session expires", which was both an
overclaim about revocation and a factual error about eligibility. Eligibility is now bound to the
**installation's own login lineage**, so B's session is irrelevant to A.

**Setup.** Customer C is signed in on devices **A** and **B**, each with its own login. A goes
offline and logs out locally. B stays signed in and keeps renewing.

**What is guaranteed — verified by tests 24–28:**

| Claim                                                                                                      | Evidence                                                                                   |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A's destination becomes **ineligible immediately** when A's own login ends, even while B is live           | test 24 — after A's session ends, the resolver already returns no destination for A        |
| The next sweep retires **A and only A** (`SESSION_EXPIRED`); B is untouched                                | test 24 — `revokeStranded()` returns 1                                                     |
| A notification **cannot be delivered to A** afterwards: the delivery is `SKIPPED` before any provider call | test 25 — provider receives nothing                                                        |
| **B renewing its session forever does not resurrect A**                                                    | test 28 — after A ends, B rotates and re-extends repeatedly; A stays revoked on every pass |
| B's renewal does not revoke **B** (a refresh is not a logout)                                              | tests 27b, 28 — a replacement session in the same lineage keeps B eligible                 |
| When every login for C is gone, **all** destinations are retired                                           | test 26                                                                                    |

**What is still not guaranteed — the honest residual:**

- **An offline logout cannot revoke a server-side row without communication.** That remains true and
  is not claimed otherwise. What changed is the _bound_: it is no longer "as long as B keeps a
  session", it is **at most the lifetime of A's own session** — because eligibility is A's lineage,
  not the customer's session count. `AuthenticationSessionService.validate()` refreshes
  `last_seen_at` only; it never extends `expires_at`, so A's session cannot be prolonged by activity
  on B or by continued use on A.
- **While A's session is still valid**, the row exists and the token could be addressed. The window
  is bounded by A's own `expires_at` (default TTL `DEFAULT_SESSION_TTL_SECONDS = 3600`), or ends
  immediately once the pending-revocation receipt is redeemed (§7.1.2), whichever comes first.
- **Delivery already in flight** — a message Google's infrastructure accepted before revocation —
  cannot be recalled. That is a transport property, not an application one, and is documented in
  §7.10 rather than papered over.
- **Token uniqueness still guarantees ownership uniqueness only**, not installation-scoped logout
  revocation. Those remain two distinct properties; the sweep and the receipt are what supply the
  second.

#### 7.1.2 Offline logout: a credential-free pending revocation

A device that logs out offline cannot call the authenticated `DELETE`. The obvious fix — remember
the access token and retry the DELETE later — is **rejected on principle**: retaining a bearer
credential specifically in order to perform a security cleanup, on a handset that may have just
changed hands, is a worse problem than the one it solves.

Instead, **before** discarding the session the app asks for a single-purpose receipt
(`POST /customers/me/push-tokens/pending-revocation`) and persists **only that**:

| Property                 | Value                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| What is stored           | An opaque receipt and its installation id. No access token, refresh token or customer id.                             |
| Authorizes               | Revoking one already-known installation of the customer who claims it. Nothing else.                                  |
| Possession is authority? | **No.** Redemption is scoped to the claiming principal; a receipt held by another customer redeems nothing (test 29). |
| Lifetime                 | 7 days (`PENDING_REVOCATION_TTL_SECONDS`), independent of session TTL by design — a receipt is not a session.         |
| Reuse                    | Single-use; replay revokes nothing (test 29). Expired receipts redeem nothing (test 30).                              |
| Superseding              | A second offline logout replaces the first unclaimed receipt for that installation (test 31).                         |
| Storage                  | Server stores a hash of the receipt, never the receipt itself.                                                        |

Redemption happens on the next sign-in and on every reconnect (`redeemPendingRevocation`). Failure
modes are explicit: still offline → keep it and retry; declined/expired → discard rather than loop;
success → discard. Mobile tests: 9 in `push-offline-reconnect.test.ts`.

#### 7.1.2a When exactly is the receipt obtained — and what if it never was

This was ambiguous in the previous round. Stated precisely:

**The receipt is acquired while the session is still valid, immediately BEFORE it is discarded.**
`beforeCustomerSignOut()` runs first, inside `logout()`, with the bearer still attached. It:

1. attempts the authenticated `DELETE /customers/me/push-tokens` (happy path — no receipt needed);
2. only if that throws, requests the receipt and persists it;
3. then clears local registration markers and the session.

So a logout that **starts** offline never "fetches a receipt at logout" — it cannot. What it does
is _attempt the DELETE first and ask for a receipt only on failure_, on whatever connectivity
remains. If both fail, **no receipt is obtained and none is retained.**

| Situation                                                                      | What happens                                                                                                                                                                         | Residual exposure                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **First registration, then offline logout before any receipt was ever issued** | No receipt exists to redeem. Local markers are cleared, so the device re-registers under the next login.                                                                             | The row stays addressable until its **lineage has no live session**. Because the session row is still `ACTIVE` on the server (the logout never reached it), that is bounded by `expires_at` — A's own session TTL, not B's. The server sweep retires it then. |
| **Receipt issued but the device never reconnects**                             | Receipt sits unused until its 7-day expiry; server row unaffected by the receipt itself.                                                                                             | Same as above — the sweep is the backstop.                                                                                                                                                                                                                    |
| **Receipt expires before redemption (7 days)**                                 | `claimPendingRevocation` refuses it (`expires_at > NOW()`), returns `{redeemed:false}`, and the app **discards** it rather than retrying forever (test 30, mobile `DISCARDED` case). | The row is retired by the sweep instead, on session expiry.                                                                                                                                                                                                   |
| **Receipt redeems but the row was already revoked**                            | `revoked: 0`, receipt marked claimed, app discards it. Idempotent.                                                                                                                   | None.                                                                                                                                                                                                                                                         |
| **App is reinstalled**                                                         | Receipt was in the keystore and is gone with it.                                                                                                                                     | Row ages out via the sweep at session expiry.                                                                                                                                                                                                                 |

**Nothing here claims the receipt replaces the sweep.** The receipt shortens the window when the
device comes back; the sweep is what guarantees the row cannot outlive its login.

**Correction — the server does not wait for the handset.** An earlier draft of this document said
"neither can act while the device is silent". That was wrong, and it understated the design. The
eligibility check and the sweep are **server-side and independent of handset connectivity**:

- `NotificationChannelResolverService.resolve()` evaluates the lineage predicate at send time. A
  device that logged out offline is already ineligible on the very next delivery, whether or not it
  has reconnected.
- `PushDeviceTokenService.revokeStranded()` runs on the notification worker's tick. While the worker
  is running it retires a logged-out installation as soon as its lineage has no live session,
  regardless of whether the handset ever comes back.

What _does_ depend on the handset is narrower and is stated in §7.1.5: the handset cannot stop a
message Google has already accepted, cannot retract one the OS already displayed, and cannot gate
background presentation. **Server-side authority is not conditional on device connectivity; only
transport behaviour is.** The one genuine server-side dependency is the worker being enabled
(`NOTIFICATION_WORKER_ENABLED`), documented in §7.1.

#### 7.1.2b Stale-account taps are rejected before navigation

Previously a stale tap was only stopped _after_ navigating, by the destination screen's
SELF-scoped fetch. That is correct as a safeguard but clumsy as a user experience: the app would
push a route and then show an error.

`decidePushNavigation` now takes the current registration link and rejects a non-matching (or
unlinked) tap up front with `droppedReason: 'STALE_REGISTRATION'`, before any `navigate()` call.
Five mobile tests cover stale, unlinked, matching, signed-out, and the authentication-only fallback.

**This is a UX and defence-in-depth measure, not the security boundary.** A stale or forged payload
could still name any route; what stops it surfacing another customer's record is that every
destination re-reads SELF-scoped data with the current session — a non-owned transfer is a **404**.
Backend authorization remains the final safeguard, exactly as the review requires.

#### 7.1.3 Foreground presentation is gated, not unconditional

**This corrects the previous round.** Presentation was described as an unavoidable consequence of
the handset being unable to verify identity. It is not: Android hands the app the handler and the
app chooses the answer.

- Signed out → **suppressed**.
- A link that does not match the current login → **suppressed**.
- No link at all, when a link is held for the current login → **suppressed** (fail closed).

The backend now decorates each push with `registrationLink`: an HMAC-SHA256 digest of
(installation id, session lineage) under a server-only key (`NOTIFICATION_PUSH_LINK_KEY`), truncated
to 22 base64url characters. It is stable for one installation+login, different for every other
combination, and meaningless without the key. It names **no customer, session or token**, so the
check costs no identity disclosure and cannot be replayed against the API. Four mobile tests cover
the signed-out, wrong-link, matching-link and unlinked cases.

Content stays generic regardless (§7.6): gating is defence in depth, not a licence to put more in
the payload.

#### 7.1.4 Local cleanup on logout and account switch

`clearDisplayedNotifications()` dismisses everything the app posted and resets the badge, and the
sign-out path clears the stored registration link. Three mobile tests, including one proving a
failing platform module cannot block sign-out.

#### 7.1.5 What the app cannot do — OS and background limitations

Stated explicitly so nothing here is read as a promise of instant remote revocation:

1. **FCM delivery is decided by Google's infrastructure**, against a token the server already holds.
   The app cannot decline delivery of a message while it is not running.
2. **A system-tray notification may be shown by the OS** in the window between an offline logout and
   the server learning about it. That window is _bounded_ (A's session lifetime, or receipt
   redemption) but not eliminated. Note the direction of the dependency: the server needs no call
   from the handset — the resolver and sweep act on the next tick — but a message FCM already
   accepted before that tick can still surface on the device.
3. **The app cannot retract a notification the OS already displayed while the app was killed.** It
   removes what it can address once it runs.
4. **Background presentation cannot be gated by the app at all** — the foreground handler governs
   foreground presentation only. This is precisely why the payload must stay content-poor and why
   backend authorization remains authoritative for every tap.

#### 7.1.6 Session lineage: what the migration touches, and the regression evidence

`lineage_id` is added to **`authentication_sessions` only** — the CUSTOMER session table. Agents use
`agent_authentication_sessions`; the workforce uses `a2_workforce_sessions`. Neither is altered, and
neither reads push eligibility.

**Why lineage exists on the customer table and not on the agent table** (added 2026-12-12, after
reading both services rather than inferring one from the other): the customer table has a real
rotation path — `AuthenticationSessionService.rotate()` (`authentication-session.service.ts:523`) —
so a session id alone would make every token refresh look like a logout. The agent table has **no
rotation method at all**; every `agent_authentication_sessions` row begins at login
(`agent-authentication.controller.ts:69`, `:164`, including the post-forced-password-rotation case)
and ends by expiry, logout, credential invalidation or agent suspension. On the agent side a session
id _is_ a login, which is why test 36 pins the absence of the column rather than treating it as an
oversight. Adding lineage there would be an abstraction with no question to answer, and it would live
in a table owned by the Agent App owner.

| Test | What it pins                                                                                                                                                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 33   | **Real HTTP rotation** (`POST /customers/:id/sessions/rotate`): a new session row appears **in the same lineage**, and the device stays eligible — a refresh is not a logout                                                                   |
| 34   | A **separate login** starts a **new** lineage; the row registered under the old login becomes ineligible and is retired                                                                                                                        |
| 35   | Pre-migration shapes: a row with no lineage but a recorded owning session follows the documented fallback while that session lives, then is retired; a fully unattributable row (no lineage, no session) is never addressed and always retired |
| 36   | Schema guard: no `lineage_id`/`session_id` column exists on the agent or workforce session tables                                                                                                                                              |

**Existing rows are handled by the migration, not guessed:** `1785753602001` backfills
`lineage_id = id` for every existing session (reversible, no arbitrary joins);
`1785753602000` backfills each live token row from its owner's newest live session, which is
strictly no looser than the previous rule.

Regression runs for the other principal types and the session service itself:

| Suite                                                                                                  | Result         |
| ------------------------------------------------------------------------------------------------------ | -------------- |
| `test/authentication-session.service.spec.ts` + `test/customer-authentication-runtime.service.spec.ts` | **12/12 PASS** |
| `test/a2-workforce-session.integration.spec.ts`                                                        | **PASS**       |
| `test/a7-agent-authentication-http.integration.spec.ts`                                                | **PASS**       |
| `test/notification-migration-upgrade-01.integration.spec.ts` (full chain from scratch)                 | **2/2 PASS**   |

### 7.2 Token reassignment and concurrent registrations

| Scenario                                                        | Result                                                                                                            |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Two installations, one customer, concurrent                     | Two live rows, distinct ids, no interference — test 18                                                            |
| Two customers, same installation, concurrent                    | Exactly one live row survives; the partial unique index makes two impossible regardless of commit order — test 19 |
| Customer B replays customer A's token from another installation | A is revoked (`ACCOUNT_SWITCH`), B owns the token alone — test 20                                                 |
| Same installation, new token (rotation)                         | Old token revoked `TOKEN_ROTATED`, one live row — test 2                                                          |

### 7.3 Server-side ownership checks and invalid-token removal

| Check                                               | Mechanism                                                                                                                                | Test |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Customer id comes only from the validated principal | Controller rejects anything but `type=CUSTOMER`, `customerAccess=SELF`, matching `principalId`/`customerId`; DTOs have no customer field | 10   |
| Reads never return the raw token                    | Masked `****abcd` projection                                                                                                             | 1    |
| Provider-declared invalid token                     | `UNREGISTERED`/`INVALID_ARGUMENT` → delivery `DEAD` **and** row revoked `PROVIDER_INVALID_TOKEN`                                         | 21   |
| Unknown token                                       | `revokeByToken` revokes zero rows, idempotently                                                                                          | 8    |

**Finding (D-2) — a defect in the push provider-feedback wiring, now fixed.** `NotificationWorkerService`
and `NotificationDispatcherService` declared the token service as `@Optional() … PushDeviceTokenService | null`.
TypeScript emits `Object` as the `design:paramtypes` entry for a **union**, so Nest injected
`undefined` — silently. Provider-feedback revocation would have been a no-op in production even
though every direct unit did the right thing. Verified with a runtime injection probe, fixed by
using the bare class type (and a value import rather than `import type`), and now asserted by
test 17a (`pushTokenService` is defined in the wired app).

### 7.4 Duplicate delivery, retries and uncertain outcomes

| Case                                        | Behaviour                                                       | Test              |
| ------------------------------------------- | --------------------------------------------------------------- | ----------------- |
| Retryable failure                           | `FAILED`, backoff, token stays live                             | 9                 |
| Permanent failure                           | `DEAD`, no further attempts, token revoked                      | 21                |
| Uncertain (timeout / ambiguous)             | `UNKNOWN`, token **not** revoked, recorded as `UNKNOWN`         | 22                |
| Delivery for an already-revoked destination | Skipped, provider never called                                  | 23                |
| Per-recipient/per-channel uniqueness        | Enforced by `notification_deliveries` (pre-existing, untouched) | regression suites |

"Uncertain" is deliberately never collapsed into success or permanent failure: an ambiguous
provider outcome is not evidence that a device is gone, so the destination stays live.

### 7.5 Notification taps after logout, session expiry or account switch

The tap handler reads authentication state **at tap time**. After logout or expiry it drops the tap
entirely rather than routing into an authenticated screen. The payload carries no customer id, no
token and no session material, so an old notification cannot address a new user's data — the
destination screen scopes every read to the current session. Tests: four navigation cases plus the
post-logout/expiry/account-switch block.

**Account switch is verified as its own case, not inferred from logout or expiry** (five mobile
tests, `apps/customer-mobile/__tests__/push-account-switch.test.tsx`):

| Case                         | Asserted behaviour                                                                                                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Re-registration per customer | Signing in as A then B produces `register()` calls for **both** customers in order — the destination follows the current session, and B's registration does not silently reuse A's |
| Signed out                   | No registration call at all; the app does not attempt to hold a destination without a session                                                                                      |
| Payload identity             | The stale payload carries no `customerId`, `accessToken`, `sessionId` or customer UUID — nothing that could be replayed against another account                                    |
| Stale tap while signed out   | Dropped, `droppedReason='UNAUTHENTICATED'`, no navigation                                                                                                                          |
| Foreground handler           | Always alerts while Android is active — it has no session argument, so it cannot and does not condition on account (§7.1.1)                                                        |

**A tap that arrives after switching to another account cannot render the old account's content.**
Navigation re-resolves the destination with the **current** session, and the destination screen is
SELF-scoped: `GET /customers/me/transactions/:transferId` returns **404** for a transfer the current
principal does not own. So A's notification, tapped while B is signed in, cannot open A's
transaction — the request is scoped to B and fails closed. This is verified on the API
(`TransactionDetailScreen` SELF-scoped fetch; non-owned ⇒ 404), not assumed from the UI.

### 7.6 No sensitive lock-screen content; no unauthorized inbox access

| Safeguard                                      | Mechanism                                                                                                                             | Test                                                                 |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| No amounts on the lock screen                  | `maskSensitiveAmounts` replaces currency/amount tokens with `••••` in the _displayed_ body only                                       | `push-payload` unit + integration                                    |
| No financial/identity/auth data in the payload | Closed `data` envelope: `eventType`, bounded `reference`, closed `target`, `deliveryId` — nothing else                                | unit + integration                                                   |
| Full text stays available                      | The authenticated inbox returns the unmasked approved message                                                                         | 14, mobile inbox tests                                               |
| Inbox authorization                            | `GET /customers/me/notifications` requires a CUSTOMER principal and scopes by `customerId`; the app renders only what the API returns | mobile tests (unauthorized read shows an error, no invented content) |
| Tap cannot authorize anything                  | A tap is navigation only; every screen re-fetches authoritative data after authN/authZ                                                | navigation tests                                                     |

### 7.7 PUSH cannot fall through to SMS

Structural, not conventional: provider selection is `row.channel === 'PUSH' ? pushProvider : smsProvider`
with **no fallback branch**. If no push provider is configured the delivery fails closed
(`FAILED`/`DEAD`) rather than degrading to SMS. Tests 7 and 12 assert both directions (no SMS send
for a PUSH delivery, and unchanged SMS behaviour).

### 7.8 Defect summary

| ID      | Defect                                                                                                                                                                                                    | Severity                                       | Status                                                                                                     |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| D-1     | A device that went offline mid-logout kept a live, addressable token row forever; the existing per-customer sweep had no caller                                                                           | **High** (privacy: previous user's content)    | **Fixed** — `revokeStranded()` + worker tick; tests 16/17/17a                                              |
| D-2     | `@Optional()` + a union-typed parameter made `pushTokenService` inject as `undefined`, disabling provider-feedback revocation in production wiring                                                        | **High** (silent loss of a safeguard)          | **Fixed** — bare class type + value import; asserted in test 17a                                           |
| D-3     | Test-only: my first draft asserted `FAILED_PERMANENT` as the delivery status; the real contract is `DEAD` with `FAILED_PERMANENT` as the _provider_ outcome                                               | Low (test, not product)                        | Fixed in test                                                                                              |
| **D-4** | **Eligibility was per-customer, not per-installation.** While any session for the customer was live, a logged-out device stayed addressable indefinitely — the sweep judged the customer, not the device. | **High** (unbounded window)                    | **Fixed** — `session_id`/`lineage_id` binding + lineage-scoped resolver and sweep; tests 24–28             |
| **D-5** | **An offline logout had no recovery path.** The DELETE failed, local markers were cleared, and nothing retried; the row survived until the customer had no session anywhere.                              | **High**                                       | **Fixed** — credential-free pending-revocation receipt redeemed on reconnect; tests 29–31 + 9 mobile tests |
| **D-6** | **Foreground presentation was unconditional**, so a notification was drawn while signed out or under a different account.                                                                                 | **Medium** (privacy: prior account's activity) | **Fixed** — gated handler + `registrationLink` digest; 4 mobile tests                                      |
| **D-7** | **Logout left the previous account's notifications in the shade.**                                                                                                                                        | **Medium**                                     | **Fixed** — `clearDisplayedNotifications()` on sign-out; 3 mobile tests                                    |
| —       | The stranded-token sweep is inactive when the delivery worker is disabled                                                                                                                                 | Deployment dependency                          | Documented, not a defect                                                                                   |
| —       | Background/OS presentation cannot be gated by the app; in-flight delivery cannot be recalled                                                                                                              | Unavoidable platform limit                     | Documented in §7.1.5 and §7.10, not claimed as solved                                                      |

### 7.9a Late delivery and account switching — the complete matrix

Every case the review asked about, with where it is enforced. **Backend authorization is
authoritative for every tap destination in all of them**: the payload can only name a route, and the
destination screen re-reads scoped data with the current session.

| Case                                                          | Enforced by                                                         | Result                                                                                    |
| ------------------------------------------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Notification arrives while signed out (foreground)            | App: gated handler                                                  | Suppressed                                                                                |
| Notification arrives for an earlier login (foreground)        | App: `registrationLink` mismatch                                    | Suppressed                                                                                |
| Notification arrives for an earlier login (background/killed) | **Nothing the app can do** — OS presents it                         | Possible; that is why the payload is content-poor                                         |
| Stale notification still in the tray, tapped after A→B switch | App: tap handler reads auth at tap time; destination is SELF-scoped | Navigates, then the API returns **404** for a non-owned record; A's content cannot render |
| Stale notification tapped while signed out                    | App: `decidePushNavigation`                                         | Dropped (`UNAUTHENTICATED`)                                                               |
| Late delivery to a revoked destination                        | Server: resolver finds no eligible row                              | `SKIPPED` before any provider call (test 25)                                              |
| Delivery already accepted by FCM before revocation            | Nothing — transport                                                 | May arrive; content-poor, tap still fails closed                                          |
| Notification left in the shade at sign-out                    | App: `clearDisplayedNotifications()`                                | Dismissed                                                                                 |

### 7.9 Firebase / device dependencies (separate from the defects above)

These are external and none of them is worked around:

| Dependency                                                           | Status              |
| -------------------------------------------------------------------- | ------------------- |
| Firebase project + Cloud Messaging API enabled                       | **Not available**   |
| Android app registered as `ng.monienaija.customer`                   | **Not available**   |
| `google-services.json`                                               | **Not available**   |
| Service account with `firebasecloudmessaging.admin`, JSON in custody | **Not provisioned** |
| Physical Android 13+ device                                          | **Not available**   |
| Handset delivery                                                     | **NOT VERIFIED**    |

---

## 8. Commit and file coordination with Arena 20

Arena 20 owns the Customer App visual handoff. The boundary used here:

| Area                       | Touch                                                                                                                                                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New files only             | `src/services/push-notifications.ts`, `src/services/push-navigation.ts`, `src/hooks/use-push-notifications.ts`, `src/components/PushNotificationBridge.tsx`, `src/screens/authenticated/NotificationsScreen.tsx`, three test files       |
| Minimal, additive edits    | `App.tsx` (+1 import, +1 element), `AppNavigator.tsx` (+1 import, +1 screen), `navigation/types.ts` (+1 route key), `ProfileScreen.tsx` (+1 button), `api-client.ts` (+1 `request` helper), `auth-store.ts` (+11 lines in logout/expiry) |
| Explicitly **not** touched | Every other Customer Mobile screen, component and service. A Prettier run briefly reformatted 14 unrelated files; **all were reverted** (`git checkout --`), verified by the diff scope                                                  |

**Nothing is integrated into Arena 20's branch.** These commits live only on
`arena/b27181af-monienaija` and no branch, PR or merge operation was performed. If Arena 20 wants
these files, the coordination point is the six-file additive surface above, and the decision to
merge is the owner's.

Local commits (re-created after the sandbox reset; see §9):

```
5c23a7d  feat(notifications): V1 Android push via direct FCM (Arena 22)   [feature]
424bfa4  fix(notifications): close two push-safety defects found in security review   [review fixes]
```

Both are on `arena/b27181af-monienaija`, branched from `aa6e706`
(`arena/5-main-web-integration`). Neither is pushed, merged or opened as a PR.

### 8.1 Tested-source identity

`424bfa4` is the reviewed commit; the **final** state also carries the account-switch test and the
A/B integration tests 24–27, committed on top as the last commit of this branch. The identity below
is what the results in this document were produced from.

| Item                      | Value                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| Branch                    | `arena/b27181af-monienaija`                                                                          |
| Base commit               | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`                                                           |
| Feature commit            | `5c23a7d`                                                                                            |
| Review-fix commit         | `424bfa4`                                                                                            |
| Tests commit              | `dd92011` — `test(notifications): A/B two-device and account-switch coverage`                        |
| Preservation commit       | `5e02330` — ignores the local preservation bundle (`.gitignore` only)                                |
| **Tip**                   | `5e023301d55a15676e7c6802020930326884079a`, tree `cffda0f8cb57981f256ae393390a21e5c1666d88`          |
| Preservation bundle       | `audit-artifacts/arena22-preservation/` (bundle + 4 patches + SHA256SUMS; git-ignored, never pushed) |
| Migration chain additions | `1785753601001-CreatePushDeviceTokens.ts`, `1785753601002-PushNotificationProviderChannel.ts`        |

Files this work touches (the full additive surface plus the two defects):

```
src/notification/console-push-provider.ts                     (new)
src/notification/fcm-notification-provider.ts                 (new)
src/notification/push-device-token.service.ts                 (new, + revokeStranded)
src/notification/notification-channel-resolver.service.ts     (new)
src/notification/notification-worker.service.ts               (DI fix + sweep call)
src/notification/notification-dispatcher.service.ts           (DI fix)
src/notification/notification-delivery-processor.ts           (object-options ctor, processOne)
src/notification/notification-provider-config.service.ts      (sendPush, FCM wiring)
src/notification/notification-provider-config.controller.ts   (propose/approve/activate)
src/notification/notification.module.ts                       (wiring, PushTokenModule)
src/notification/push-token.module.ts                         (new — breaks the module cycle)
src/customer-app/customer-app.controller.ts                   (+ push-token endpoints)
src/customer-app/customer-app.module.ts                       (wiring)
src/config/environment.ts                                     (+ FCM settings)
src/migrations/1785753601001-CreatePushDeviceTokens.ts        (new)
src/migrations/1785753601002-PushNotificationProviderChannel.ts (new)
test/arena22-push-notifications.integration.spec.ts           (28 tests)
test/notification-migration-upgrade-01.integration.spec.ts    (upgrade path)
apps/customer-mobile/src/services/push-notifications.ts       (new)
apps/customer-mobile/src/services/push-navigation.ts          (new)
apps/customer-mobile/src/hooks/use-push-notifications.ts      (new)
apps/customer-mobile/src/components/PushNotificationBridge.tsx (new)
apps/customer-mobile/src/screens/authenticated/NotificationsScreen.tsx (new)
apps/customer-mobile/app.json                                 (package identity, plugin, permission)
apps/customer-mobile/App.tsx                                  (additive)
apps/customer-mobile/src/navigation/AppNavigator.tsx          (additive)
apps/customer-mobile/src/navigation/types.ts                  (additive)
apps/customer-mobile/src/screens/authenticated/ProfileScreen.tsx (additive)
apps/customer-mobile/src/services/api-client.ts               (additive)
apps/customer-mobile/src/store/auth-store.ts                  (logout/expiry hooks)
apps/customer-mobile/__tests__/push-notifications.test.ts     (offline logout, payload)
apps/customer-mobile/__tests__/push-logout.test.ts            (new)
apps/customer-mobile/__tests__/push-navigation.test.tsx       (taps, lock screen)
apps/customer-mobile/__tests__/push-account-switch.test.tsx   (new — 5 account-switch tests)
docs/ARENA22-FIREBASE-SETUP-AND-SECURITY-REVIEW.md            (this document)
docs/ARENA22-IMPLEMENTATION-REPORT.md                         (report)
docs/ARENA22-TEST-APP-AND-PUSH-READINESS.md                   (readiness)
docs/arena-22-push-notifications-adr.md                       (ADR)
```

---

## 9. Disposable PostgreSQL instance

| Attribute                | Value                                                                                                                                                                                                                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Provenance               | Created by me from the `pgserver` wheel (PostgreSQL **16.2**) into a fresh `/tmp/pgdata`; not a system database, not reachable from outside the sandbox                                                                                                                                 |
| Bind address             | `127.0.0.1:55432` (TCP) and unix socket `/tmp/.s.PGSQL.55432` — loopback only                                                                                                                                                                                                           |
| Role / auth              | superuser `postgres`, `trust` auth, disposable credentials only                                                                                                                                                                                                                         |
| Data                     | Schema built by the repository's migration chain plus test fixtures. **No production data, no customer data, no credentials**                                                                                                                                                           |
| Processes needing it now | **None.** All checks are complete; no server, worker or preview is running against it                                                                                                                                                                                                   |
| Action taken             | **Restarted a second time** to verify the hardening round (34 push tests, 60 notification regression, 39/39 commercial-configuration), then **stopped again** (`pg_ctl stop`, fast mode). Data directory **preserved** at `/tmp/pgdata` so a later run can restart it without a rebuild |

---

## 10. Exact next action

**Owner** — exact steps, in order:

1. Firebase console → create (or confirm) the project. Note its **project ID**.
2. Add an **Android** app with package name **`ng.monienaija.customer`** (verbatim — this is read
   from `apps/customer-mobile/app.json`, not guessed). Download **`google-services.json`**.
3. Google Cloud console → **APIs & Services → Library** → enable **Firebase Cloud Messaging API**
   (`fcm.googleapis.com`). Optionally **FCM Registration API**.
4. **IAM & Admin → Service Accounts** → create `monienaija-fcm-sender`. Grant exactly one role:
   **`roles/firebasecloudmessaging.admin`** — verify the _description_ reads "Firebase Cloud
   Messaging **API** Admin" and not "Firebase Cloud Messaging Admin" (§2.3.1 naming trap). If a
   minimal grant is preferred, use a **custom role containing only `cloudmessaging.messages.create`**
   instead. Grant nothing else. Do not add `firebase.projects.get`.
5. Create **one** JSON key for that account and download it once. If key creation is refused, the
   org policy `iam.managed.disableServiceAccountKeyCreation` is in force — an org policy admin must
   grant an exception for this project (§2.3.1).
6. Supply the two artifacts through the channels in §3 — `google-services.json` via the build
   environment, the service-account JSON via the Admin Web governed proposal flow. Do **not** send
   either file's contents to chat or to Drive, and do not paste a private key anywhere.
7. Enable the PUSH channel through the governed propose → approve → activate flow (§5). The worker
   must be enabled (`NOTIFICATION_WORKER_ENABLED=true`) or the stranded-token sweep does not run (§7.1).

**Then (mobile lead)** — build the internal `preview` APK and hand it to the named tester with the
§6 script. **Then (QA)** — execute G1–G9 and record the result, positive or negative, before the
phrase "handset delivery verified" is used anywhere.
