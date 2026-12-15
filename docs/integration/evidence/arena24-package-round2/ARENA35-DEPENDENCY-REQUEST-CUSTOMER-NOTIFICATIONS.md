# Dependency request to Arena 35: Customer 360 notification panel (N13/N14)

From: coordinator (Notifications and shell). Status: request only. The coordinator has not edited `Customer360Workspace.tsx`.

Baseline: branch `arena/2e7ff539-monienaija`, published `2259c262be2f8a026d18a5edf35ee63d8dbc0cee`, coordinator commit recorded in `CURRENT-INDEX.md`.

## File and area

- `apps/admin-web/src/screens/authenticated/Customer360Workspace.tsx`, section "Customer communication / Notifications" (SMS, phone push, in-app inbox cards; "Review before sending"; "Notification history").

## What must stay true

1. Preview and send stay distinct. Preview is a server-side review that resolves the masked destination and sends nothing. Confirm sends one simulated SMS through the console provider. History is a separate read. Do not relabel these so that preview looks like a send, or a send looks like a receipt.
2. Keep the simulated label and the receipt boundary: "Provider acceptance is not proof of handset receipt." Keep "SIMULATED DELIVERY — console only" while the provider is the console.
3. Keep channel status honest: SMS "Ready · simulated"; phone push and in-app inbox "Unavailable". Do not enable either.
4. Do not add a "Save preview" control. It has no endpoint, and the approved frame's control is recorded as a design limitation, not implemented.
5. Keep the customer-only scope. There is no recipient picker, group send, bulk send, scheduling, or agent/staff send.

## Requested decisions (owner: Arena 35)

- A. Layout. The approved N13 is a standalone "Preview customer message" page. The current implementation is an in-panel flow. Decide whether to keep the panel (recorded as a layout deviation) or request a standalone route. A route change is a navigation change and needs the coordinator's review.
- B. Button wording. Approved "Preview recorded send outcome" vs implemented "Confirm and send". Any change must keep the same semantics (it sends).

## Verification required after any change

Rerun the Arena 21 journey on the changed build. Acceptance evidence is in `docs/integration/arena-21-customer-notifications-acceptance.md`. At minimum: preview 201; confirm 201; repeat confirm returns `alreadyConfirmed`; history 200 with one entry; zero page errors; full phone number not rendered. Run the notification suites in `apps/admin-web/__tests__` (customer-send and notification tests).

## Reply

Reply in the handoff record with the chosen option for A and B, and the tested SHA. The coordinator will update `FRAME-CONFORMANCE.csv` from the overlay, not by hand.
