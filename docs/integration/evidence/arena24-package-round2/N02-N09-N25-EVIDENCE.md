# N02 / N09 / N25 frame-aligned implementation evidence

Tested code: `ce289a7` (N02/N09 tables, Close Inspector and attempt(s) wording restored). N25 attempt-history card: `f4d9ca1`. Overlay and CSV: `53421c5`.
Environment: disposable local database, real API, simulated console provider, synthetic data. No messages sent. No writes made during the browser runs.

## Targeted tests
- `apps/admin-web` `npx jest notification`: 14 suites, 133/133 pass (run after the table restructure and the restored wording).
- `apps/admin-web` `tsc --noEmit`: exit 0.
- Parser tests for the N25 contract (`notification-delivery-detail.test.ts`): 5/5. Outcome classifier: 8/8.

## Browser run (`/tmp/n10/n0209.cjs`, SUPER_ADMIN unless stated)
- N02 events: headers "Event | Recipient | Saved gate | Effective state | Actions". 33 events loaded. customer.funding.approved effective state "SMS only" with the qualifier "Configuration gate only ... not a delivery guarantee". Saved gate shows event ENABLED, SMS ENABLED, Email DISABLED. "Inspect provider" navigates to Provider Status.
- N09 deliveries: headers "Event / reference | Channel | Recipient | State | Inspect". One row. State label from the outcome classifier. Recorded-state callout present. Inspect opens the inspector; the attempt-history card loads (N25). "Close Inspector" closes it. "Return to delivery history" closes it and the list still shows one row. Filter-then-return was NOT exercised.
- FINANCE_CONTROLLER (no `notification.view_deliveries`): permission banner shown; zero delivery requests. The refusal is a function-permission refusal (`FUNCTION_MISSING`). The institution-scope predicate was not exercised.
- Writes during the SUPER_ADMIN run: none.

## Screenshots
- `assets/n02-events-live.png`
- `assets/n09-deliveries-live.png`
- `assets/n25-attempt-history-live.png`

## Approved-versus-implemented (remaining deviations, pending owner review)
- N02: no page-level "Propose event change" button. Per-row "Configure Triggers" is the supported proposal entry. The Actions column scrolls horizontally at 1440px. The filter set differs from the frame.
- N09: the filter set differs (server-side status, channel, recipient type, event type, recipient UUID; the frame shows search, outcome and channel). The frame's "Sent / simulated" state is not in the table. The tab stays "8. Controlled Test-Send" and is not renamed "Send message". Controlled test-send is kept distinct from custom messaging.
- N25: the frame's two-card layout is implemented as receipt boundary plus attempt-history column. "Governed worker policy only" is not shown, because the API returns `manualRetrySupported` and `automaticRetryState`, not a policy label. The simulated label is inferred from the console reference prefix and stays qualified.

## Not claimed
- No handset receipt, no real delivery, no provider activation.
- Staff, Agent and customer custom-message delivery are not part of this batch.

## N02 follow-up (4118436)

- Overflow: the events table had a legacy `min-width: 1250px` in `notification-redesign.css`. It is now 880px with fixed column widths. Browser check at 1440px: region scrollWidth 1058 = clientWidth 1058 (`/tmp/n10/n02fix.cjs`). Screenshot `/tmp/n10/n02-fixed.png`.
- Filter round trip (`/tmp/n10/ret.cjs`): filter "funding" gives "Showing 3 of 33". Inspect opens a read-only side drawer ("Close inspection"). After closing, the filter is still "funding" and the count is still 3 of 33. No writes.
- Jest admin-web screens and services 112/112; tsc 0.
