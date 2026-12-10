# Arena 21 — Customer 360 one-to-one notifications: acceptance note

**Verification date:** 2026-12-10 (UTC)

**Environment:** isolated, disposable PostgreSQL; synthetic records only

## Scope delivered

The Customer 360 overview now supports a staff-authored SMS to the customer already open in the workspace. It is one customer at a time: there is no recipient picker, group send, bulk send, scheduling, or staff/agent messaging. SMS is the only implemented channel; push and staff-authored in-app inbox delivery are clearly reported as unavailable.

Before confirmation, staff review the exact message and masked verified destination. Confirmation rechecks the customer's SMS preference, verified contact, event policy, provider name/version and simulation mode. The delivery is recorded with the existing fenced notification processor, tied to an immutable sender attribution, and protected against duplicate confirmation. History distinguishes simulated completion, provider acceptance, failure and unknown outcomes; provider acceptance is not presented as proof of handset receipt.

The send capability is separate from notification test-send and is granted only to SUPER_ADMIN and OPERATIONS for this slice. History uses a separate read function. The server also enforces workforce type, institution/customer scope, verified phone and current consent. Notification destinations, bodies and previews are redacted by the privacy-erasure workflow while sender attribution is retained.

## Verification results

| Check                                                                                 | Result                                               |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Backend build (`npm run build`)                                                       | Pass                                                 |
| Admin Web production build                                                            | Pass; Vite reports a large-bundle advisory           |
| Admin Web TypeScript check (`npm run ts:check`)                                       | Pass                                                 |
| Focused route-policy Jest suite                                                       | 5/5 pass                                             |
| Arena 21 real-PostgreSQL integration suite                                            | 4/4 pass                                             |
| Privacy-retention real-PostgreSQL integration suite                                   | 28/28 pass                                           |
| Prettier check for changed TypeScript/Markdown and the added notification CSS section | Pass; pre-existing CSS formatting was left unchanged |
| ESLint for changed backend/test TypeScript files                                      | Pass                                                 |

The Arena 21 integration suite uses the actual `NotificationProviderConfigService.sendSms` and normalizing SMS adapter in console simulation mode, plus a synthetic failure response. It covers preview, duplicate confirmation, opt-out recheck, outcome/history and read-versus-send permission behavior.

A Chromium journey used the production Admin Web bundle with the real Nest application and the same disposable PostgreSQL schema; API requests were not stubbed. Through the normal local workforce login, the browser opened the synthetic customer in Customer 360, reviewed the exact message, previewed it, confirmed it and saw the resulting history entry. The notification API returned 200 for history reads and 201 for preview and confirmation. The run had zero browser page errors and verified that the full phone number was not rendered.

### Authorization matrix and persistence verification

A separate authenticated HTTP acceptance used two additional synthetic customer fixtures in the disposable PostgreSQL database. The institutional enrolment/assignment rows were created by a test-only local fixture setup so the request-time scope boundary could be exercised; institution onboarding governance and approval workflows were not part of this acceptance.

| Scenario                                                                                                        | Result                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPERATIONS` with `notification.customer_send`, but no active assignment to the enrolled customer's institution | Preview refused with **404** (out-of-scope record is not disclosed).                                                                                                                                |
| `FINANCE_AUDITOR`, which has institution-level read scope but not `notification.customer_send`                  | Preview refused with **403** (isolates the missing send capability).                                                                                                                                |
| Same authenticated `OPERATIONS` session after the synthetic institution assignment becomes active               | Workspace **200**, `canSend=true`, simulated SMS available; preview **201**; confirmation **201**. This confirms assignment is checked at request time rather than frozen into the earlier session. |
| Confirm the same preview again                                                                                  | **201**, same delivery ID, `alreadyConfirmed=true`; exactly one matching delivery row exists.                                                                                                       |
| Repeat confirmation after a fresh `OPERATIONS` sign-in                                                          | **201**, same delivery ID, `alreadyConfirmed=true`; delivery count remains one.                                                                                                                     |
| New `OPERATIONS` sign-in after confirmation                                                                     | New session/token; history **200** with the single delivery, `SIMULATED`, handset receipt `NOT_CONFIRMED`, and the reviewed message.                                                                |

The normal-browser walkthrough was also repeated as `OPERATIONS` against a separate synthetic enrolled customer: preview and confirm completed, then the browser logged out and signed in again. Customer 360 showed the persisted single simulation in history after that fresh sign-in. The journey had zero page errors. Sanitized screenshots mask the recipient destination and internal workforce principal identifier; they contain no full phone number, customer UUID/reference, login, or session data.

## Delivery and rollout limits

This acceptance used only the local console provider. The UI and API explicitly identified the result as **simulated**: no SMS was sent to a handset, no delivery receipt was claimed, and no real provider credentials or external provider API were used. A live provider send remains subject to the existing provider-configuration governance and readiness checks. This note is not handset, physical-device, or production acceptance.

## Evidence publication and link-access check

Sanitized design and acceptance notes plus three masked screenshots were uploaded to the Drive evidence folder. Permission listings for all five files show `anyoneWithLink` reader access with discovery disabled. Signed-out access was rechecked after review: the folder listing renders anonymously with Download actions for all five files, and each of the three screenshot PNGs loaded anonymously through Google's document viewer as `image/png` with rendered thumbnails (01 Notification Availability, 02 Preview Before Confirm, 03 History After Fresh Sign In). The plain Drive viewer pages and direct binary-download URLs return HTTP 500 through the automated page-fetch service for all three files — the same service-side limitation it shows for every Drive page/binary response, and not a permission failure, since the identical anonymous download URLs serve the image bytes to the viewer. Signed-out download of all three screenshots is therefore confirmed. Sanitized copies are also attached to the repository under `docs/admin-one/evidence/customer-notifications-pr-111/`. The latest acceptance-note content is confirmed via Drive's file-text read; the anonymous page extractor may return a cached earlier revision.

## Post-review corrections

The maintainer review of this slice found that `GET /notifications/events` (the governed notification registry) returned HTTP 500 once migration 1301 had run: `customer.staff_message` implements SMS only, but the registry required an EMAIL configuration row for every ordinary event. The corrections: registry listing and governance now support events with a narrower channel set — `customer.staff_message` lists and governs as SMS-only and EMAIL targeting for it is refused with 400, with no EMAIL configuration invented or enabled; the head-pinned seed-count assertions in `notification-registry.integration.spec.ts` and `notification-migration-upgrade-01.integration.spec.ts` now match the seeded shape (94 configuration rows, 26 enabled SMS channels, 57 templates); the test harness restores the Arena 21 registry rows after its wholesale truncate exactly as migrated; and migration 0103's ordinary-event seeding is frozen at its historical snapshot so the new event can never leak into 0103's output. The seeded row shape, the send/permission model, and the simulated-delivery semantics are unchanged.

No real customer data, phone number, credentials, customer UUID, or session token is included in this report.
