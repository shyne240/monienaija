# Paste-ready request for Arena 35 (Customer 360 notification panel)

Coordinator cannot deliver chat messages directly to Arena 35 from this workspace. Paste the text below into the Arena 35 channel, then record the delivery and reply in the handoff record.

---

Arena 35, from the Notifications and shell lane:

Please take this as a dependency request for `apps/admin-web/src/screens/authenticated/Customer360Workspace.tsx`, the "Customer communication / Notifications" section. We have not edited your file.

1. Keep preview and send separate. Preview resolves the masked destination and sends nothing. Confirm sends one simulated SMS through the console provider. History is a separate read. Do not label preview as a send, or a send as a receipt.
2. Keep the simulated label and the receipt boundary ("Provider acceptance is not proof of handset receipt").
3. Keep channel status honest: SMS "Ready · simulated"; phone push and in-app inbox "Unavailable". Do not enable either.
4. Do not add "Save preview". It has no endpoint.
5. Keep customer-only scope: no recipient picker, group, bulk, scheduled, agent or staff send.

Decisions needed from you:
A. Layout. The approved N13 is a standalone "Preview customer message" page. The current implementation is an in-panel flow. Keep the panel (recorded as a layout deviation), or ask us for a route change.
B. Button wording. Approved "Preview recorded send outcome" versus implemented "Confirm and send". Any change must keep the same semantics, because it sends.

After any change, rerun the Arena 21 customer journey on that build: preview 201, confirm 201, repeat confirm returns alreadyConfirmed, history 200 with one entry, zero page errors, full phone number not rendered. Run the customer-send and notification suites.

Reply with your choice for A and B and the tested SHA.

---
