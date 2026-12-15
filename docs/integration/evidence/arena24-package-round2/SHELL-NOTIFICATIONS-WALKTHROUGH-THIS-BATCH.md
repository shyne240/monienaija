# Shared shell and Notifications walkthrough: this batch (sanitised)

Baseline: branch `arena/2e7ff539-monienaija`. Local HEAD `91d6393` (index); shell CSS commit `1e8f2be`. Published baseline `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` is unchanged. No push.

Environment: disposable local stack, synthetic fixture data, headless Chromium 153 at 1440x1000. Sign-in used the normal admin form with the existing synthetic accounts. No provisioning, seeding or grant changes. Credentials are not recorded.

## Authenticated capture (actual screenshot)

- `assets/n01-live-authenticated-super-admin-1440.png`: SUPER_ADMIN, Notification administration, reached by normal navigation. Shows the shell top bar, sidebar, breadcrumb, title and ten tabs.
- `assets/n11-test-send-refusal-finance-auditor-1440.png`: FINANCE_AUDITOR, Controlled Test-Send tab, submit control disabled with the permission text.

## Shell geometry (measured)

Approved N01 render and live authenticated capture match on: top-bar border at row 61 (`#dee7e0`); sidebar border at x=267 (`#dee7e0`); icon rail edge at x=64.

## Walkthrough results (this batch, browser)

| Step | Role | Result | Writes |
| --- | --- | --- | --- |
| Sign in, shell rendered | SUPER_ADMIN | ok | 0 |
| Open Notifications by normal navigation; read all 10 tabs | SUPER_ADMIN | loaded; Event catalogue 33 of 33 | 0 |
| Leave to Dashboard and return (reopen) | SUPER_ADMIN | heading and 10 tabs restored | 0 |
| Open Notifications; test-send, template, delivery and provider tabs | SUPER_ADMIN | submit, propose-rollback and send-test controls enabled as designed | 0 |
| Sign in, open Notifications; same tabs | FINANCE_AUDITOR | test-send submit disabled with the notification.test_send permission text; no template or provider actions | 0 |
| Same checks | FINANCE_CONTROLLER | same as FINANCE_AUDITOR | 0 |
| Reopen (both roles) | FINANCE_AUDITOR, FINANCE_CONTROLLER | restored | 0 |

All notification GET requests returned 200 for all three roles. No server refusal for a write was exercised in this batch (see `NOTIFICATIONS-ACCESS-REOPEN-THIS-BATCH.md`).

## Historical evidence (not re-run)

- Arena 21 customer SMS journey (preview, confirm, repeat confirm, history, fresh sign-in): `docs/integration/arena-21-customer-notifications-acceptance.md` and `assets/n13-customer-c1` to `c6`. Simulated console provider only. Customer 360 is owned by Arena 35 and was not repeated.

## Open

- Server refusal for an unauthorised write for auditor and controller: not exercised.
- Provider Configuration: an activation attribution line shows a raw principal-style identifier inline. Owner review needed against the diagnostics-disclosure rule. Value not reproduced.
- Arena 35 dependency for the Customer 360 panel: see `ARENA35-DEPENDENCY-PASTE-READY.md`. Delivery to Arena 35 still needs to be made by a person pasting the text.

## Visual versus functional status

- Visual: shell geometry matches measured approved lines. N01 is `partial` (structural deviation, all functions retained). Other notification frames are unchanged.
- Functional: read-only navigation, reopen and permission display for the three roles above. No write, send, enablement or grant was made.
- Font loading and production build are not counted as authenticated visual acceptance.
