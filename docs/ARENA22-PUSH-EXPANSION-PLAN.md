# ARENA 22 — V1 Push Expansion Plan, revised (customers, agents, staff)

**Status: PLAN ONLY, REVISED, NOT APPROVED FOR IMPLEMENTATION.** No expansion code has been written.
No push, merge, deployment, activation or APK distribution has been performed. No Aggregator work.

**Correction to the previous revision.** The earlier draft proposed staff inbox + email/SMS as the
staff answer and described that as satisfying the requirement. **It does not, and I withdraw that
framing.** The owner asked for _push_ for customers, agents and staff. Inbox, email and SMS are
supporting surfaces; they are not push. The plan below delivers **push on all three audiences**:
Customer Android FCM, Agent Android FCM, Staff browser push — plus inboxes everywhere.

---

## 1. Staff browser push: existing FCM adapter vs a second Web Push adapter

This is the question the plan turned on, and the answer is closer than the earlier draft implied.
I read our adapter and current Firebase documentation before deciding.

### 1.1 What our adapter actually does

`FcmNotificationProvider.send()` POSTs to
`https://fcm.googleapis.com/v1/projects/{project_id}/messages:send` with an OAuth2 bearer minted
from a service account, and a body of the shape:

```json
{ "message": { "token": "<destination>", "notification": {...}, "data": {...},
               "android": { "priority": "HIGH", "notification": {...} } } }
```

Three properties matter:

- The **endpoint, service account, OAuth scope (`firebase.messaging`) and IAM role
  (`roles/firebasecloudmessaging.admin`) are identical for web and Android**.
- The destination is an **opaque string** in `message.token` — for web it is the FCM registration
  token/installation id (web tokens are longer, up to ~163+ chars, so our 4096 char column is fine).
- The Android-specific behaviour lives in the `android:` block. Web uses a `webpush:` block
  (`fcm_options.link`, `webpush.notification.icon`, etc.) in the same envelope.

So **FCM Web Messaging is the same provider, not a second one.** Adding it means: a `webpush` branch
in the payload builder, an `app_scope` of `STAFF_WEB`, and a service worker on the client.

### 1.2 The two options, honestly

|                         | **A. Existing FCM adapter + Firebase Web Messaging**                                                                                                                                            | **B. Standards-based Web Push (VAPID) + separate adapter**                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Server credential       | **Reuse the existing service account and IAM role** — nothing new to grant                                                                                                                      | New VAPID keypair (private key = new governed secret) plus a `web-push` style sender                                                          |
| Where the key lives     | Already in `notification_provider_configurations` (AES-256-GCM envelope)                                                                                                                        | New custody path, or smuggle into the same envelope with different semantics                                                                  |
| Provider config surface | Already exists (`NotificationProviderConfigService`, propose/approve/activate)                                                                                                                  | Second provider kind to govern, verify and rotate                                                                                             |
| Client                  | `firebase/messaging` SDK + `firebase-messaging-sw.js`; FCM token via `getToken({vapidKey})`. ⚠️ FCM **still requires a VAPID key pair** — but the pair is generated/held by Firebase, not by us | Raw `pushManager.subscribe({applicationServerKey})` + own `sw.js`; subscription JSON (endpoint, `p256dh`, `auth`) stored by us                |
| Delivery path           | Google's push service for Chromium; **Firefox/Safari still route through their own push services behind FCM**                                                                                   | Our server talks directly to each browser vendor's push service                                                                               |
| Failure semantics       | `404 UNREGISTERED` → PERMANENT (our adapter already maps this)                                                                                                                                  | `404`/`410 Gone` → drop subscription, `413` payload too large, `429` backoff                                                                  |
| Payload encryption      | FCM encrypts for us                                                                                                                                                                             | **We** implement `aes128gcm` encryption + VAPID JWT signing — real crypto code on our side                                                    |
| Payload ceiling         | ~4 KB                                                                                                                                                                                           | ~4 KB (we must enforce it ourselves)                                                                                                          |
| Foreground/background   | `onMessage` (foreground) / `onBackgroundMessage` (SW)                                                                                                                                           | `push` event in our own SW; total control                                                                                                     |
| Click behaviour         | `fcm_options.link` handled by the SDK; custom `notificationclick` in the SW                                                                                                                     | `notificationclick` in our SW, full control                                                                                                   |
| Browser support         | Chromium (full), Firefox (full), Safari 16.4+ (via APNs, needs installed PWA on iOS)                                                                                                            | Same browser matrix; no Firebase dependency                                                                                                   |
| Extra dependency        | `firebase` JS SDK (client only)                                                                                                                                                                 | `web-push`-equivalent library (server) — **new runtime dependency on the send path**                                                          |
| Fits our architecture   | Reuses the single audited egress path in `provider-security.ts`, the existing credential envelope and the existing outcome mapping                                                              | **Adds a second send path with its own crypto and credential** — exactly what the current adapter's header comment says it was built to avoid |

### 1.3 Recommendation: **Option A — reuse the existing FCM adapter**

For four reasons, in order of weight:

1. **No second provider is necessary.** The owner's instinct here was right. Same endpoint, same
   service account, same IAM role, same credential envelope, same outcome mapping. The only novel
   artifact is a service worker on the client.
2. **It keeps one audited egress path.** The adapter was deliberately written without a vendor SDK
   on the server so that pinned-origin egress, closed error allowlists and opaque provider refs stay
   in one place. A VAPID sender needs our own `aes128gcm` encryption and JWT signing — a genuinely
   new security surface on the send path, for no capability we lack.
3. **It reuses approval and verification.** The FCM service account is already a governed,
   approved, verifiable configuration. A VAPID pair would need its own propose → approve → rotate
   story.
4. **Same failure taxonomy.** `404 UNREGISTERED → PERMANENT → revoke` is already implemented and
   tested. Web Push's `410 Gone` is the same idea behind a different name.

**Honest costs of Option A:** we depend on the Firebase JS SDK in Admin Web (client bundle size,
and Google's SDK behaviour is not ours to fix), and FCM's web path still requires a VAPID key pair —
generated in the Firebase console, so it is a **configuration prerequisite we do not control
directly** and must be captured as an owner step. That is the one place Option A borrows complexity
from Option B.

**When B would be right instead:** if the owner does not want Google's SDK in Admin Web at all, or
wants a push path independent of Firebase, or needs Safari/iOS PWA behaviour FCM handles poorly.
Those are legitimate; none of them is currently a stated requirement.

> Implementation note: whichever option, the `webpush`/`android` block selection belongs in
> `push-payload.ts` keyed by `app_scope`, **not** in a second provider class.

---

## 2. Architecture: three audiences, one pipeline

```
                          ┌─────────────────────────────────────────┐
  domain event ──────────▶│ NotificationDispatcherService           │
  staff custom message ──▶│  (outbox: notification_deliveries)      │
  audience/bulk ─────────▶└──────────────┬──────────────────────────┘
                                         ▼
                          ┌─────────────────────────────────────────┐
                          │ NotificationDeliveryProcessor           │
                          │  lease · retry · DEAD/UNKNOWN           │
                          └──────────────┬──────────────────────────┘
                                         ▼
                ┌────────────────────────┴────────────────────────┐
                ▼                        ▼                        ▼
        FcmNotificationProvider (one provider, three app_scopes)
        ├── CUSTOMER_ANDROID   → android: block
        ├── AGENT_ANDROID      → android: block
        └── STAFF_WEB          → webpush: block
```

**Nothing parallel is built.** The outbox, lease, retry, dead-letter, provider-config, approval and
template machinery are already audience-agnostic. The genuinely new pieces are:

| New                                      | Why it cannot be reused                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------------- |
| `STAFF` recipient type                   | `NotificationRecipientType` is `'CUSTOMER' \| 'AGENT' \| 'PHONE'` — there is no staff concept |
| `AGENT_ANDROID` / `STAFF_WEB` app scopes | `push_device_tokens.app_scope` is constrained to `('CUSTOMER_ANDROID')`                       |
| Staff device/subscription store          | No staff device table exists; staff have `a2_workforce_sessions`, nothing else                |
| Admin Web service worker                 | Admin Web is a Vite SPA with **no** service worker, no `PushManager`, no `public/` SW file    |
| Audience group model                     | **No `audience_group` or segment concept exists anywhere** in `src/`                          |
| Bulk fan-out + caps                      | Nothing for notifications (unrelated `bulk` hits are fraud/inbound policy constants)          |
| Agent/staff inbox endpoints              | Only `GET /customers/me/notifications` exists                                                 |
| Agent push preference                    | `agent_notification_preferences` has `sms_enabled` only                                       |
| Staff preference                         | Nothing                                                                                       |

Reusable as-is: `NotificationTemplateService` + `notification_registry` (122 configs / 85
templates), `PrivilegedActionApprovalService` (distinct approver, MFA, scoped capability),
`AuditService`, `staff-customer-notification.service.ts` (preview → confirm, 5-min TTL, redaction),
`NotificationManagementScreen` / `NotificationTemplateWorkspace`, `notification_deliveries` history.

---

## 3. Bounded slices

Each slice is independently shippable and independently acceptable. **Slices 1–2 carry over work
already done; slices 3–5 are new.**

### Slice 1 — Customer configuration and physical-device acceptance

|                              |                                                                                                                                                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implementation**           | **Done.** Customer Android FCM, token store with installation/lineage eligibility, offline-logout receipt, gated foreground presentation, stale-tap rejection, 42 backend + 309 mobile tests                                                                |
| **Remaining implementation** | None. `customer_preferences.notification_push_enabled` is consulted in the PUSH resolver branch and re-checked by the delivery processor at send time; tests 5, 13, 37–40 pin enabled, disabled, absent and security-event behaviour                        |
| **Acceptance**               | **Not done.** Needs: Firebase project, `ng.monienaija.customer` app registered, `google-services.json` via build env, service account in governed custody, internal `preview` APK, named tester executing the G1–G9 script on a **physical** Android device |
| **Owner decisions**          | Grant `roles/firebasecloudmessaging.admin` (or the narrower custom role); supply both artifacts through the governed path                                                                                                                                   |
| **Dependencies**             | Firebase project; service-account key creation possibly blocked by org policy `iam.managed.disableServiceAccountKeyCreation`                                                                                                                                |
| **Estimate**                 | Implementation: **0** (preference gap closed — it was already enforced; what was missing was test coverage, now added). Acceptance: **external, unbounded** — do not book it into an engineering schedule                                                   |

### Slice 2 — Agent token lifecycle and physical-device acceptance

|                     |                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implementation**  | Widen `push_device_tokens.app_scope` to include `AGENT_ANDROID`; add `'AGENT'` PUSH branch to the resolver bound to the agent's **own login** in `agent_authentication_sessions` (session id, because agents do not rotate — see §7); agent token endpoints mirroring `push-token.controller.ts`; `agent_notification_preferences.push_enabled`; `expo-notifications` in agent-mobile; agent inbox endpoint + screen |
| **Acceptance**      | Separate Firebase Android app `ng.monienaija.agent`, its own `google-services.json`, its own APK, its own physical-device script                                                                                                                                                                                                                                                                                     |
| **Owner decisions** | Create the second Firebase Android app; Agent App owner agrees the file boundary                                                                                                                                                                                                                                                                                                                                     |
| **Dependencies**    | **Agent App owner** (different repo area). Slice 1's adapter is reused verbatim                                                                                                                                                                                                                                                                                                                                      |
| **Estimate**        | Implementation **4–6 days**. Acceptance external                                                                                                                                                                                                                                                                                                                                                                     |

> **Corrected after reading the code (see §7).** The earlier claim that the agent table "needs the
> same lineage migration" was built on a false premise. `agent_authentication_sessions` has no
> `lineage_id`, but it also has **no session rotation at all** — there is no `rotate()`/refresh path
> for agents, unlike customers (`authentication-session.service.ts:523`). Every agent session begins
> at login, so a session id _is_ a login today. Binding agent push to the session id is therefore
> correct and needs **no migration**. A lineage column is only warranted if the Agent App owner adds
> rotation, and then it is their change in their area — not this branch's.

### Slice 3 — Staff browser registration, permissions, service worker, logout/account-switch, inbox

|                     |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implementation**  | `STAFF` recipient type; `STAFF_WEB` app scope; staff device/subscription store with the same unique-live-destination invariants; `webpush:` block in `push-payload.ts` keyed by scope; Admin Web service worker (`firebase-messaging-sw.js` for Option A) + `firebase/messaging` client wiring; permission prompt after a user gesture (never on load); logout and account-switch teardown per §6 — **token deletion and `pushSubscription.unsubscribe()`, explicitly NOT unregistering the service worker**; staff inbox endpoint + screen; staff preferences |
| **Acceptance**      | Browser matrix: Chrome, Edge, Firefox, Safari 16.4+ (installed PWA). Verify permission-denied path, subscription rotation, logout teardown, and that a closed browser does not receive                                                                                                                                                                                                                                                                                                                                                                         |
| **Owner decisions** | Approve Option A (FCM) over Option B (standalone VAPID); approve the browser support matrix; confirm iOS/Safari PWA is required or explicitly out                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Dependencies**    | Firebase **Web app** registration + VAPID key pair generated in console (owner step — we do not hold it); Admin Web owner for SW and UI                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Estimate**        | Implementation **6–9 days** (Option A) / **10–14 days** (Option B, because of the encryption path). Acceptance external but browser-testable in-house                                                                                                                                                                                                                                                                                                                                                                                                          |

**Staff logout/account-switch is genuinely different from mobile and must not be waved through.**
The five mechanisms are separated in §6. The short version: a browser has no keystore, so the
"installation id" is a value we mint and persist in `localStorage`/IndexedDB, and clearing site data
destroys it silently — which is why **server-side revocation, driven by session authority, is the
mechanism that actually holds**, with token deletion and `pushSubscription.unsubscribe()` as the fast
path. The service worker is **not** unregistered on logout: it may have responsibilities beyond push,
and an idle worker is harmless while unregistering it can strand the user on a stale shell.

### Slice 4 — Individual custom messages and templates

|                     |                                                                                                                                                                                                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implementation**  | Generalize `staff-customer-notification.service.ts` beyond one-customer-SMS to any audience × channel; staff-authored messages to an individual agent (and staff, if permitted); templates for agent/staff events seeded through the registry path (not raw inserts, so governance is not bypassed); Admin Web composer |
| **Acceptance**      | Preview → confirm, redaction after delivery, approval enforcement, audit trail                                                                                                                                                                                                                                          |
| **Owner decisions** | Who may author custom messages to staff (a staff-to-staff message is a different risk than staff-to-customer); whether custom messages may target security events (recommend: never)                                                                                                                                    |
| **Dependencies**    | Slices 1–3 for the push destinations                                                                                                                                                                                                                                                                                    |
| **Estimate**        | Implementation **5–7 days**                                                                                                                                                                                                                                                                                             |

### Slice 5 — Audience groups and bulk sending

|                     |                                                                                                                                                                                                                                                                                                           |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Implementation**  | `notification_audience_groups` + members, institution-scoped; authorization function; bounded fan-out into the existing outbox; per-request cap; resolved-count preview; approval above threshold; idempotency key; per-institution rate limit; **structural exclusion of `SECURITY_DIRECT_ONLY` events** |
| **Acceptance**      | Cross-institution refusal; cap refusal; approval threshold; idempotent replay; security-event exclusion                                                                                                                                                                                                   |
| **Owner decisions** | **See §10 — bulk stays disabled until these land**                                                                                                                                                                                                                                                        |
| **Dependencies**    | Slice 4 (composition), Slice 3 (staff destinations)                                                                                                                                                                                                                                                       |
| **Estimate**        | Implementation **9–13 days** — the least-specified and most likely to expand                                                                                                                                                                                                                              |

---

## 4. Governance: what exists, what is genuinely missing

Reuse first. Only these are genuinely absent:

| Concern                                | Status                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------- |
| Template change approval               | **EXISTS** — `NOTIFICATION_TEMPLATE_CHANGE` via `PrivilegedActionApprovalService`   |
| Event configuration change             | **EXISTS** — `NOTIFICATION_EVENT_CONFIGURATION_CHANGE`                              |
| Provider configuration                 | **EXISTS** — propose → approve → activate → verify                                  |
| Distinct approver + MFA                | **EXISTS** — `assuranceLevel === 'MFA'`, separate approver role                     |
| Audit trail                            | **EXISTS** — `AuditService`, `notification_deliveries` evidence                     |
| **Audience group definition approval** | **MISSING** — no governed action type; needs a `NOTIFICATION_AUDIENCE_CHANGE` entry |
| **Bulk send above threshold**          | **MISSING** — no action type, no threshold, no cap concept                          |
| **Bulk rate limiting per institution** | **MISSING** — only provider-level `rate_limited` error mapping exists               |
| **Staff/staff-targeting authority**    | **MISSING** — no policy on who may message peers                                    |

Everything else is an extension of machinery that exists. I am **not** proposing a new approval system.

---

## 5. Estimate, with the four categories kept apart

The previous revision put "Acceptance" in a column while also stating that acceptance was
excluded from the totals. Both cannot be true, and the totals did not reconcile against the rows.
This section replaces it. Four things are counted separately, because they are done by different
people on different clocks:

1. **Implementation** — engineering days we spend writing the slice.
2. **Regression** — engineering days spent re-running and repairing affected suites per slice.
3. **Device/browser acceptance** — engineering days _we_ spend supporting a named human tester,
   triaging failures and producing builds. The _waiting_ is not engineering time.
4. **External setup** — work the owner, ops or the Agent App owner must do. This is **not
   engineering time** and is **not** in any total below; it is listed because it gates calendar.

### Implementation

| Slice                         | What is built                                                                  | Eng-days (A: FCM) | Eng-days (B: VAPID) |
| ----------------------------- | ------------------------------------------------------------------------------ | ----------------- | ------------------- |
| 1 — Customer                  | Nothing outstanding. Preference enforcement already existed (see §3).          | **0**             | **0**               |
| 2 — Agent Android             | Agent token table + lineage, registration endpoint, resolver branch, lifecycle | 4–6               | 4–6                 |
| 3 — Staff browser             | SW, permission UX, registration, logout/switch, inbox wiring                   | 6–9               | 10–14               |
| 4 — Custom messages/templates | Composer, preview, governed template use, authorized single-recipient send     | 5–7               | 5–7                 |
| 5 — Audiences + bulk          | Group model, recipient resolution, caps — **built dark, ships disabled**       | 9–13              | 9–13                |
| **Implementation subtotal**   |                                                                                | **24–35**         | **28–40**           |

### Regression

| Slice                   | Suites re-run and repaired                                     | Eng-days  |
| ----------------------- | -------------------------------------------------------------- | --------- |
| 1                       | arena22 (42), mobile (309), notification regression            | 0.5       |
| 2                       | agent + workforce suites, resolver regression                  | 0.5–1     |
| 3                       | full notification regression, admin-web build + browser checks | 1         |
| 4                       | template/governance regression, preview + audit paths          | 0.5–1     |
| 5                       | cap/approval tests, cross-institution isolation regression     | 0.5–1     |
| **Regression subtotal** |                                                                | **3–4.5** |

### Device / browser acceptance (our effort only)

| Slice                   | Our side of the acceptance                                  | Eng-days  |
| ----------------------- | ----------------------------------------------------------- | --------- |
| 1                       | Build + hand to tester, triage G1–G9 failures               | 0.5       |
| 2                       | Build + hand to tester, triage agent flows                  | 0.5–1     |
| 3                       | Browser matrix runs on Chrome/Edge/Firefox, triage          | 1–2       |
| 4                       | Review previews, approval and audit evidence with the owner | 0.5       |
| 5                       | Verify caps and approval thresholds behave as approved      | 1         |
| **Acceptance subtotal** |                                                             | **3.5–5** |

### Totals, reconciled

|                                      | Option A (FCM) | Option B (VAPID) |
| ------------------------------------ | -------------- | ---------------- |
| Implementation                       | 24–35          | 28–40            |
| Regression                           | 3–4.5          | 3–4.5            |
| Device/browser acceptance (our side) | 3.5–5          | 3.5–5            |
| **Engineering total**                | **30.5–44.5**  | **34.5–49.5**    |

These are the sums of the rows above, not independent guesses: 24+3+3.5 = 30.5 and
35+4.5+5 = 44.5. **The previous totals (27.5–39.5 for A) were wrong** — they omitted the
acceptance-support effort they had listed in the table and did not add up from their own rows.
Option B's previous total happened to land close because a larger estimate offset the same
omission, which is not the same thing as being right.

### External setup — calendar gates, zero engineering days

| Gate                                                                                      | Owner of the work       | Blocks             | Realistic elapsed                     |
| ----------------------------------------------------------------------------------------- | ----------------------- | ------------------ | ------------------------------------- |
| Firebase project; `ng.monienaija.customer` app; `google-services.json`                    | Owner / ops             | Slice 1 acceptance | 1–2 days                              |
| Service-account key (org policy `iam.managed.disableServiceAccountKeyCreation` may block) | Owner                   | All delivery       | 1 day, or **indefinitely** if blocked |
| Second Firebase Android app for the Agent App                                             | Owner / Agent App owner | Slice 2            | 1 day                                 |
| Firebase Web app + VAPID pair + HTTPS origin + SW hosting decision                        | Owner / ops             | Slice 3            | 1–2 days                              |
| File-boundary agreement with Arena 20 and the Agent App owner                             | Three-way               | All code           | 1–3 days                              |
| Policy approval for audiences, caps and approval thresholds                               | Owner                   | Slice 5 enablement | **Unbounded**                         |

### Calendar assumptions, stated plainly

- **Two engineers**: one backend from day one, one frontend from Slice 3. Both are assumptions,
  not assignments; with one engineer, multiply elapsed time by roughly 1.6–1.8.
- Slices are **sequential, not stacked**, because 3, 4 and 5 all extend the same registration and
  delivery surface. Parallelism is limited to backend/frontend within a slice.
- Owner decisions land **within 1–2 days of being asked**. Every decision that slips moves the whole
  chain; decision 10 (file boundaries) gates _all_ code and is not compressible by working harder.
- No public holidays, no context switches, no competing priorities.
- External setup is assumed ready **one slice ahead** of when it is needed. If the service-account
  key is blocked by org policy, Slice 1 acceptance cannot start at all and nothing downstream begins.

**Engineering calendar: ≈ 7–9 weeks (A); ≈ 9–11 weeks (B)** on those assumptions. The engineering
total of 30.5–44.5 days is _work_, not elapsed time; two engineers on partly-serialized slices
turn it into the calendar range above rather than halving it.

**If any assumption fails, the calendar moves and the engineering total does not.** That is the
distinction that matters: the eng-day figure is a property of the code, the week figure is a
property of the assumptions.

**Confidence:** slices 1–2 high; slice 3 medium (browser variance is real); slice 4 medium;
**slice 5 low** — audience groups have no existing model, so it is the softest number here.

---

## 6. Browser lifecycle for staff push — what may and may not be torn down

**Verified, not assumed:** `apps/admin-web` has **no service worker today**.
`apps/admin-web/public/` contains only `favicon.png` and a `one/` directory; nothing in the app
registers a worker, and `nginx.conf` has no service-worker rule. So at Slice 3 the service worker
is _new_, and whatever else it does is a decision we are making — not something inherited.

That is exactly why the previous revision's "unregister the whole service worker on logout" line was
wrong. It presumed a dedicated worker. The moment anything else lives in that worker — an offline
app shell, asset pre-caching, a version update prompt — unregistering it on logout degrades the app
for a user who is merely signing out, and can strand them on a stale shell.

The five concerns are **separate mechanisms with separate failure modes**. Conflating them is how
a logout silently stops working:

| Concern                       | Mechanism                                                                                                                  | What it does NOT do                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Token deletion**            | Drop the FCM token from the backend for this installation, and stop calling `getToken()`                                   | Does not unregister the worker; does not revoke the session                                                             |
| **Push subscription release** | `getRegistration(...).pushManager.getSubscription()` → `unsubscribe()`                                                     | Does not delete the worker; does not touch server authorization                                                         |
| **Server-side revocation**    | Server marks the registration revoked, so it stops being a destination                                                     | **Is the only mechanism that works while the browser is closed**                                                        |
| **Account switching**         | Delete-then-register sequence keyed on installation id, with the new identity proven before the old registration is reused | Is not the same as logout — a switch must not leave a window where the old account is addressable under the new session |
| **Late delivery**             | The existing opaque registration link: a push addressed to a superseded registration is discarded on receipt               | Does not depend on the worker at all                                                                                    |

### The rule for the worker

**Do not unregister the service worker as part of logout.** The correct action is the narrowest one
that removes delivery: delete the token server-side, unsubscribe the push subscription, and let the
worker stay registered to do whatever else it does. If a future worker is _exclusively_ push, that
is still not a reason to unregister it on logout — an idle worker is harmless, and keeping it
registered avoids re-prompting for permission on next login.

There is a second, sharper reason. On the web there is **no keystore and no installation
attestation**. The installation id is a value in IndexedDB/localStorage. Clearing site data destroys
it silently, and with it any way to name the registration we meant to retire. That is why server-side
revocation, driven by session authority rather than by client cooperation, must be the primary
mechanism, and why the client-side steps are a fast path rather than the guarantee.

### Permission is not revocable by us

Notification permission, once denied, cannot be re-requested programmatically in Chrome and Edge.
The permission prompt must be user-initiated and explained first; a denial is permanent for that
origin unless the user changes browser settings. This is a UX constraint to design around, not a
defect to work around.

---

## 7. Agent lifecycle — reconcile rotation semantics BEFORE any lineage migration

The previous revision said "agent sessions have no `lineage_id`, so Slice 2 needs the same migration
as the customer side." That was stated as a mechanical parallel. Reading the code, **the premise is
wrong**, and the migration would have been built on it.

| Concern            | Customer (`authentication_sessions`)                                                          | Agent (`agent_authentication_sessions`)                                                    |
| ------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Rotation / refresh | **Yes** — `rotate()` at `authentication-session.service.ts:523`, carries `lineage_id` forward | **No rotation method exists at all**                                                       |
| Lineage column     | Yes — added by `1785753602001-AuthenticationSessionLineage`                                   | Absent                                                                                     |
| Session issuance   | Login and post-rotation                                                                       | Login, and post-forced-password-rotation (`agent-authentication.controller.ts:69`, `:164`) |
| Revocation         | Session, credential, agent                                                                    | Session, credential, agent                                                                 |

The customer `lineage_id` exists to answer one question: _does a token refresh look like a logout?_
Agents never refresh. Every agent session begins at **login**, and ends by expiry, logout, credential
invalidation, or agent suspension/termination. **Today, an agent session id IS the login.**

### Consequence

A lineage migration for agents would today be a column that always equals the session id — an
unused abstraction justified by a customer-side pattern the agent side does not share. Adding it
would create a maintenance surface and a false implication that agent rotation already exists.

**So the decision is not "which migration shape".** It is a question about the Agent App's own
contract, which this branch must not answer unilaterally:

1. **If agent sessions keep no rotation**, agent push eligibility keys on the session id directly,
   exactly as the pre-migration customer fallback already does. **No agent migration is needed**, and
   Slice 2 gets simpler.
2. **If the Agent App owner is adding rotation** (a plausible near-term change — web and mobile agent
   clients usually want it), lineage must be introduced **by them, in their area, with their
   contract**, and push binds to it afterwards.
3. **If both must coexist**, the eligibility rule is "the installation's own login", implemented so
   that a session id and a lineage id are the same question asked of two different tables.

### What this branch will not do

- It will not add `lineage_id` to `agent_authentication_sessions`. That table is owned by the
  Agent App owner (see §9).
- It will not change agent authentication contracts — no new session shape, no rotation semantics,
  no change to `SESSION_ISSUED`/`SESSION_REVOKED` behaviour.
- It will not assume the customer pattern transfers. It transfers only if the rotation semantics
  transfer, and that is the owner's call.

**Coordination required before Slice 2 code:** the Agent App owner states whether rotation is in
scope for their roadmap. That single answer determines whether Slice 2 is "bind to session id"
(small) or "bind to lineage they introduce" (larger, and partly their work, not ours).

---

## 8. First bounded expansion approval request

This is the request being put to the owner. It is deliberately **narrower than the full plan** and
excludes everything that does not yet have a policy answer.

### What is requested for approval

| #   | Item                                           | Scope of the ask                                                                | Preconditions                                             |
| --- | ---------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------- |
| 1   | **Shared FCM transport**                       | One governed adapter serving Android and browser, as analysed in §1             | Decision 1 (transport)                                    |
| 2   | **Agent Android push**                         | Agent token registration and lifecycle, bound to the agent's own login          | Decision 7 (rotation semantics) + Agent App file boundary |
| 3   | **Staff browser push**                         | Registration, permission UX, service worker, logout/switch per §5a, inbox       | Decisions 1, 2 + Admin Web boundary                       |
| 4   | **Individual authorized messages + templates** | One recipient at a time, existing governed templates, preview → confirm → audit | Decision 5 (never security events)                        |
| —   | **Group and bulk sending**                     | **NOT requested. Remains disabled**                                             | Needs decisions 3, 4, 5                                   |

Item 4 is the existing staff→customer path extended to push. It is not a new messaging capability.

### Staff targeting: mapped to existing authority first

The previous revision proposed caps — 500 recipients, approval above 100, five requests an hour —
as if they were policy. **They are proposals, not approved policy, and I withdraw them as anything
other than suggestions.** More importantly, they were proposed before checking what authority
already exists. It does:

| Existing control                                      | Where it lives                                                   | What it already bounds                                                                                                 |
| ----------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `notification.customer_send`                          | `AdminCustomerNotificationController` `CUSTOMER_SEND_FUNCTION`   | Who may send to a customer at all                                                                                      |
| `notification.view_deliveries`                        | Same controller, history function                                | Who may see delivery history                                                                                           |
| `ALLOWED_WORKFORCE_TYPES = ['OPERATOR','PRIVILEGED']` | Same file                                                        | Which workforce types may reach the surface                                                                            |
| `principal.readOnlyPrincipal` refusal                 | `requireFunction`, and again in the service                      | Read-only staff cannot send                                                                                            |
| **Institution scope**                                 | `InstitutionWorkforceScopeService.assertCanAccessCustomerRecord` | Whether this staff member may touch _this_ customer — `PLATFORM`, `ASSIGNED_INSTITUTIONS`, or `UNASSIGNED_DIRECT_ONLY` |
| Preview → confirm → send preview row                  | `customer_notification_send_previews`                            | No blind send; the destination and consent are re-resolved at confirm time                                             |
| Audit                                                 | `AuditService` on preview, send, quota                           | Attribution per message                                                                                                |

**So the honest position is:** staff targeting already has a per-recipient authority model that
answers "may this person message this customer." What does **not** exist is authority for
_aggregate_ questions — a group, a list, a batch — because those are not one recipient.

**Therefore the request proposes no new capability until one is shown to be missing.** Item 4 above
sends to one customer at a time and needs _no_ new authority. Group/bulk is where a new named
capability would be required, and that is explicitly **not** part of this request.

If the owner later wants bulk, the gap to fill is a _set-valued_ authorization function — something
that answers "may this principal address this audience" rather than "this customer" — plus caps and
thresholds. That is a policy design exercise, not an engineering shortcut, and it is where decisions
3, 4 and 5 belong.

### Custom messaging must never impersonate or override governed events

This is a hard boundary, stated as an implementation rule rather than an aspiration:

1. **Commercial/custom messages do not share event types with governed ones.** A staff-authored
   message carries its own event type (`STAFF_MESSAGE_EVENT` in the existing path). It can never be
   emitted _as_ `transfer.completed`, `customer.credentials.*`, or any OTP event.
2. **Security and OTP events stay `SECURITY_DIRECT_ONLY`.** They bypass the outbox, take the direct
   provider path, and are structurally unreachable from a custom-message composer. Test 40 pins that
   a PUSH row for such an event is suppressed, regardless of preference.
3. **A custom message cannot suppress or replace a governed notification.** Sending one does not
   alter the event/channel registry, disable an event, or mark anything as delivered.
4. **A custom message cannot borrow a governed template.** Templates are per event type and version;
   the composer renders its own staff-authored text through the same safety assertions.
5. **No custom message may claim authority it does not have** — no wording presented as an OTP, a
   security alert, or an instruction to take a security action.

---

## 9. File boundaries — agree before any expansion code

| Owner                         | Files                                                                                                                 | Rule                                                                                                         |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Arena 22 (this branch)**    | `src/notification/**`, `src/customer-authentication/**` (lineage), `apps/customer-mobile/src/{services,hooks}/*push*` | Completed, frozen pending review. No expansion without approval                                              |
| **Arena 20**                  | `apps/customer-mobile/src/{screens,components,navigation}`                                                            | Any push **UI** in the customer app. This branch touches plumbing only                                       |
| **Agent App owner**           | `apps/agent-mobile/**`, `src/agent-authentication/**`                                                                 | Agent push wiring and the **agent session lineage migration** land here                                      |
| **Admin Web owner**           | `apps/admin-web/**` incl. `public/` service worker                                                                    | Staff push client, composer, audience picker                                                                 |
| **Shared package** (proposed) | `packages/push-client`                                                                                                | Cross-app push client extracted once, not copy-pasted three times. **Creating it is a three-owner decision** |

**These boundaries are not yet agreed with either owner.** That agreement is a precondition, not a
formality: the shared package decision changes where every client-side push file lives.

---

## 10. Owner decisions required before expansion

| #   | Decision                                                                                                                                                                                    | Blocks      | Recommendation                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------- |
| 1   | **Staff push transport: FCM (Option A) vs standalone VAPID (Option B)**                                                                                                                     | Slice 3     | **Option A** — no second provider needed                                                |
| 2   | **Browser support matrix for staff** — is Safari/iOS installed-PWA in scope?                                                                                                                | Slice 3     | Chrome/Edge/Firefox first; treat Safari PWA as a separate acceptance item               |
| 3   | **Who may define an audience group** — institution admins only, or platform staff too?                                                                                                      | Slice 5     | institution-scoped only; no cross-institution groups at all                             |
| 4   | **Bulk caps** — max recipients/request, approval threshold, per-institution rate limit. **My earlier 500 / 100 / 5-per-hour figures were proposals, not policy, and are withdrawn as such** | Slice 5     | owner sets the numbers; I have no basis for choosing them                               |
| 5   | **May custom messages target security events?**                                                                                                                                             | Slice 4     | **Never.** `SECURITY_DIRECT_ONLY` stays structural                                      |
| 6   | **Who may send staff-to-staff messages?** — only if a capability is genuinely missing after mapping to existing authority (§8)                                                              | Slice 4     | map to existing functions first; propose a named capability only if one is shown absent |
| 7   | **Does the Agent App have session rotation** (this decides whether agent push binds to a session id or to a lineage the Agent App owner introduces)?                                        | Slice 2     | Confirm the Agent App owner's contract first. **No lineage migration is assumed**       |
| 8   | **Create the second Firebase Android app and the Firebase Web app**                                                                                                                         | Slices 2–3  | owner action in console                                                                 |
| 9   | **Grant `roles/firebasecloudmessaging.admin`** (verified against docs) and generate the Web Push VAPID pair                                                                                 | Slices 1, 3 | as documented in the security review §2.3.1                                             |
| 10  | **Agree file boundaries with Arena 20 and the Agent App owner**                                                                                                                             | all         | before any code                                                                         |

**Bulk/group sending remains disabled — not merely unshipped — until decisions 3, 4 and 5 are
approved.** That means the Admin Web surface ships behind a disabled flag, with the authorization
function refusing by default.

---

## 11. What remains open

| Item                                            | State                                                                            |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| Physical-device acceptance (customer)           | **Not done** — no Firebase project, no APK, no handset                           |
| Physical-device acceptance (agent)              | **Not done** — no second Firebase app                                            |
| Staff browser acceptance                        | **Not started**                                                                  |
| PUSH activation                                 | **Disabled** — waits on security fixes (done) **and** physical-device acceptance |
| Ten owner decisions in §10                      | **Unanswered — blocking**                                                        |
| Customer preference enforcement                 | **Verified and now covered** — resolver + processor gates, tests 37–40 added     |
| File boundaries with Arena 20 / Agent App owner | **Not agreed**                                                                   |
| Expansion implementation                        | **Not started** (as instructed)                                                  |

Nothing is running: no server, worker or preview occupies a port. A disposable PostgreSQL 16 cluster
was started at `/tmp/pgdata` (port 55432, isolated, created for this verification) and was used to run
the push suite; it is not part of the repository and holds no governed data.
