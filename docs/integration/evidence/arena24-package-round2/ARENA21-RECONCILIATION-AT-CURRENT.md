# Arena 21 customer notifications: reconciliation against current source

Historical baseline: `docs/integration/arena-21-customer-notifications-acceptance.md` at commit `55bf2f8` (verification date 2026-12-10). The historical text is not edited. This file adds current dispositions only.

Disposition key: **fixed** = present in current source with evidence in this batch; **present** = present in source, not re-run here; **partial** = some of the claim verified; **contract-blocked** = needs an owner decision or a delegated lane.

Environment for this reconciliation: sandbox without PostgreSQL. The `test:pg` integration suites were not run. Unit and browser checks are marked with their source.

| # | Historical finding (55bf2f8) | Current disposition | Evidence in current source / this batch |
|---|---|---|---|
| 1 | One customer at a time; no recipient picker, group, bulk, scheduling or staff/agent messaging | **fixed** | Customer 360 composer is single-customer (`Customer360Workspace.tsx`, `customer-notification-panel`). Send-message tab shows agent, staff and bulk as "Not enabled" (browser, FINANCE_AUDITOR and SUPER_ADMIN, read-only, this batch). |
| 2 | Push and staff in-app inbox reported as unavailable | **fixed** | Overview PUSH card reads "Not supported / Unavailable" (commit `60c303c`, browser this batch). |
| 3 | Preview, then confirm; exact reviewed body and masked destination | **present** | Preview and confirm routes (`admin-customer-notification.controller.ts`, POST `previews` and `previews/:previewId/confirm`); preview UI present in `Customer360Workspace.tsx`. Browser journey not re-run in this batch. |
| 4 | Confirmation rechecks SMS preference, verified contact, event policy, provider and simulation mode | **present** | Service reason wording for `SMS_OPT_OUT` and `CHANNEL_RESOLUTION_UNAVAILABLE` (`staff-customer-notification.service.ts`). Integration test not reproduced here (no PostgreSQL). |
| 5 | Duplicate confirmation returns the same delivery ID with `alreadyConfirmed=true`; one row | **present** | `staff-customer-notification.service.ts` returns `alreadyConfirmed` on existing delivery (lines ~260, ~343–352). Integration assertion not reproduced here. |
| 6 | Outcomes distinguish SIMULATED, provider acceptance, failure and unknown; handset receipt not claimed | **fixed** | Statuses `SIMULATED`, `PROVIDER_ACCEPTED`, `NOT_CONFIRMED` in service. Browser: N25 inspector shows "Accepted by provider" with "Device or handset receipt is not verified" (this batch; precise-redacted capture). |
| 7 | Send capability separate from `notification.test_send`; granted only to SUPER_ADMIN and OPERATIONS | **fixed** | `authorization-catalogue.seed.ts` grants `notification.customer_send` to SUPER_ADMIN and OPERATIONS as a separate function from `notification.test_send`. Route-policy unit suite `arena21-customer-notification-route-policy.spec.ts`: **5/5 pass** (run this batch). |
| 8 | 404 for out-of-scope record, 403 without capability, request-time assignment check | **partial** | 403 without capability is covered by the route-policy suite (5/5). Out-of-scope path returns `Customer not found.` (NotFound) in service code. Request-time assignment check depends on the PostgreSQL integration suite, not reproduced here. |
| 9 | Destinations, bodies and previews redacted by privacy erasure; sender attribution retained | **present** | `privacy/erasure.service.ts` clears `message` and `payload` for `customer.staff_message` rows. Privacy PostgreSQL suite not reproduced here. |
| 10 | Post-review correction: registry 500 for `customer.staff_message`; SMS-only, EMAIL refused with 400 | **fixed** | `notification-defaults-v3.ts` seeds EVENT and SMS rows only (no EMAIL row). `notification-registry.service.ts` refuses EMAIL with `BadRequestException('channel EMAIL is not available for this event')` (400). |
| 11 | Seed-count assertions: 94 configuration rows, 26 enabled SMS channels, 57 templates | **present** | `notification-migration-upgrade-01.integration.spec.ts` comment and assertions (`28*3 + 2 + 4*2 = 94`; `28*2 + 1 = 57`). Integration suite not reproduced here. |
| 12 | Migration 0103 seeding frozen at historical snapshot | **present** | No `customer.staff_message` seeding in migration-generated defaults outside the v3 seed (source search). Migration test not reproduced here. |
| 13 | Evidence: masked screenshots, Drive publication, signed-out checks | **historical** | Historical Arena 21 Drive files were not re-checked in this batch. Current batch Drive evidence has its own status (see `NOTIFICATIONS-PUBLICATION-BATCH-60C303C.md` and the replacement record). |
| 14 | Delivery limit: simulated provider only; no handset, no live provider | **present** | Simulated mode is the default; live provider activation is governed and not enabled in this batch. No provider or channel was activated here. |
| 15 | Customer 360 panel decisions A (in-panel flow vs standalone N13 route) and B ("Confirm and send" vs "Preview recorded send outcome") | **contract-blocked** | Owner decision open with Arena 35; the panel is in Arena 35's lane. Current source uses the preview-then-confirm flow inside the panel. Not decided here. |

## Summary

- **fixed (verified this batch):** 1, 2, 6, 7, 10
- **partial:** 8
- **present, not re-run (no PostgreSQL):** 3, 4, 5, 9, 11, 12, 14
- **historical, not re-checked:** 13
- **contract-blocked:** 15

## Duplicate-fix check

No historical defect was re-implemented in this batch. The registry correction (row 10) is already in source; the only change touched by this batch in the notification area was the N01 presentation and attribution work (`60c303c`).

## F1 verification at current HEAD (this batch)

- Matrix item F1 (EMAIL registry fan-out returned HTTP 400 for `customer.staff_message`, which is SMS-only) is **fixed**.
- Fix commit: `10e22a6` ("request a channel's templates only for events that carry that channel"), an ancestor of the current branch HEAD. The EMAIL request filters on `emailEnabled !== undefined`.
- Server guard retained: `notification-registry.service.ts` (refusal of EMAIL for SMS-only events) is unchanged.
- Live read-only check, SUPER_ADMIN, Notifications > Email tab (`/tmp/vis3/email_tab_probe.cjs`, `writes []`): no "Template registry unavailable" banner, no "channel EMAIL is not available" text, zero HTTP 400 responses during navigation.
- PostgreSQL suites run against the local loopback cluster (`DB_HOST=127.0.0.1`, `PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes`):
  - `test/arena21-customer-notification.integration.spec.ts`: 4/4 passed.
  - `test/notification-registry.integration.spec.ts`: 10/10 passed.
- Not yet reconciled in this batch: the remaining matrix items (P1 A–E, P2 typography and overflow, and the per-frame table). These are unchanged in status and require their own source and browser checks.
