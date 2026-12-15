# Shared shell and Notifications walkthrough: this batch (sanitised)

Baseline: branch `arena/2e7ff539-monienaija`. Local revisions: `4b0884c` (manifest), `09813b3` (assessment), `655aee0` (N13/N14 overlay, Inter font, dependency request). Shell geometry correction in this batch is uncommitted at the time of writing and is recorded in the commit that adds this file. Published baseline `2259c262be2f8a026d18a5edf35ee63d8dbc0cee` is unchanged. No push.

Environment: disposable local stack (loopback Postgres, local development API on loopback, admin-web dev server). Synthetic fixture data only. Browser: headless Chromium 153, 1440x1000 viewport.

Access: the fixture sign-ins used the existing synthetic staff accounts already present in the disposable database (one active role assignment per role, as seeded by `scripts/local-dev-seed-11-roles.js`). No provisioning or seeding was run in this batch. No grants were changed. Credentials are not recorded here.

## Historical evidence (not re-run in this batch)

- Arena 21 customer SMS journey (preview, confirm, repeat confirm, history, fresh sign-in): `docs/integration/arena-21-customer-notifications-acceptance.md` and `assets/n13-customer-c1` to `c6`. Simulated console provider only; no handset receipt.

## This batch: observed in the authenticated browser

| Step | Role | Surface | Result | Writes |
| --- | --- | --- | --- | --- |
| Sign in via the normal admin form | SUPER_ADMIN | Shell landing | Signed in; shell rendered | none |
| Shell geometry measured | SUPER_ADMIN | Shell at 1440x1000 | Top-bar border at row 61, colour `#dee7e0`; sidebar border at x=267, colour `#dee7e0`; rail edge at x=64. Matches approved N01 render on these three lines | none |
| Open Notifications (normal navigation) | SUPER_ADMIN | Notification administration | Loaded; 10 tabs; Event catalogue shows 33 of 33 events; SMS 2 versions, Email 3 versions loaded | none |
| Walk all 10 tabs once (read-only clicks) | SUPER_ADMIN | Notification administration | Each tab opened; no error banner; screenshots taken | none |
| Sign in via the normal admin form | FINANCE_AUDITOR | Notification administration | Signed in; same read-only screen with 10 tabs | none |
| Walk all 10 tabs once (read-only clicks) | FINANCE_AUDITOR | Notification administration | Each tab opened; no write requests | none |

## Not done in this batch

- Refusal of test-send, template, proposal and provider controls for FINANCE_AUDITOR was not exercised. The auditor view is read-only in this pass; the refusal case is still open.
- Reopen after navigation away was not exercised for the Notifications screen in this batch.
- Customer 360 notification panel (N13/N14): not re-run. Owned by Arena 35; request in `ARENA35-DEPENDENCY-REQUEST-CUSTOMER-NOTIFICATIONS.md`.
- Pixel and layout comparison of the Notification administration screen against approved N01: the approved frame is an eight-tab overview with three channel cards. The implemented screen is a ten-tab workspace with a governance summary and channel panels. Recorded as a structural deviation, so N01 stays `visual-unverified`.

## Visual versus functional status

- Visual conformance: not claimed. The shell geometry matches measured approved lines; the Notification administration screen is a structural deviation from N01.
- Functional acceptance: read-only navigation and tab rendering for SUPER_ADMIN and FINANCE_AUDITOR in this batch only.
- Font loading and production build: not counted as authenticated visual acceptance.
