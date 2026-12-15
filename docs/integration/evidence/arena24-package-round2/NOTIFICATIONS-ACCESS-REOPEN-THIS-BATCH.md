# Notifications: read-only access, refusal and reopen checks (this batch, sanitised)

Baseline: branch `arena/2e7ff539-monienaija`, local HEAD `91d6393`, published `2259c262be2f8a026d18a5edf35ee63d8dbc0cee`. No push. No sends, no channel or provider changes, no grants.

Environment: disposable local stack, synthetic fixture data, headless Chromium 153 at 1440x1000. Sign-in used the normal admin form with the existing synthetic accounts. Credentials and session data are not recorded here.

Method: each role opened Notifications through normal navigation, clicked the tabs named below once, and recorded visible action buttons and their disabled state. No action button was clicked. The write-tracking helper recorded zero non-GET requests for every role. The reopen step navigated to Dashboard and back to Notifications.

## Results (this session)

| Role | Notifications nav | Reopen | Test-send tab | Template tabs | Provider Configuration tab | Writes |
| --- | --- | --- | --- | --- | --- | --- |
| SUPER_ADMIN | visible | heading and 10 tabs restored | "Submit Controlled SMS Test-Send" enabled | "Propose Rollback" enabled (SMS and Email) | "Send Test SMS" and "Send Test Email" enabled; "Verify Brevo Connection & Sender" disabled | 0 |
| FINANCE_AUDITOR | visible | restored | button disabled; text: "Permission Required: Controlled test-send requires the notification.test_send authorization function"; opening the form sends nothing | no action buttons | no action buttons | 0 |
| FINANCE_CONTROLLER | visible | restored | button disabled; same permission text | no action buttons | no action buttons | 0 |

## Server responses (GET only, this session)

For all three roles the screen issued GET requests that returned 200: `notifications/events`, `provider-status`, `changes`, `deliveries`, `outbox-receipts`, `templates`, `provider-config`, `provider-config/proposals`, and individual `changes/{id}` reads.

A server refusal for a write was not exercised in this batch. The UI disables the send and propose controls for the auditor and controller, so no write was issued. The earlier server refusals (EMAIL refused with 400 `EMAIL_PROVIDER_DISABLED`; FINANCE_CONTROLLER 403 `FUNCTION_MISSING` on a test send) are historical and are recorded in `FRAME-CONFORMANCE.csv` under N11 and in `N02-N09-N25-EVIDENCE.md`. They were not re-run.

## Findings

1. Provider Configuration (SUPER_ADMIN view) shows an inline activation attribution line that contains a raw principal-style identifier. It is not in a labelled diagnostics disclosure. The value is not reproduced here. Owner review is needed against the rule that raw principal identifiers stay in a labelled diagnostics disclosure. This is a coordinator-owned finding for the Notifications lane.
2. The Provider Configuration tab's text on the SUPER_ADMIN view includes wording about a disposable walkthrough proposal that is marked "not enabled". Owner review of this wording against the approved frame is pending.

## Reopen

Each role returned to Notifications after Dashboard and showed "Notification administration" with 10 tabs. Filter and tab selection state was not compared after reopen.

## Not in this batch

- Server refusal (403 or 400) for an unauthorised write, for the auditor or controller.
- Customer 360 notification panel: owned by Arena 35; not re-run.
- Pixel or layout comparison for each tab; only N01 has a rendered comparison (see `N01-COMPARISON-THIS-BATCH.md`).

## Captures (sanitised, in `assets/`)

- `n01-live-authenticated-super-admin-1440.png`: SUPER_ADMIN landing, Notification administration, 1440x1000.
- `n11-test-send-refusal-finance-auditor-1440.png`: FINANCE_AUDITOR, Controlled Test-Send tab, disabled submit with permission text.

Provider Configuration captures from this run are not published because they contain the identifier in finding 1.
