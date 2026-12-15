# Visual review batch: partial (frames reviewed, implementation not yet changed)

Status: NOT COMPLETE. Only the frames below were viewed in this turn. No browser screenshot of the current screen was compared against them yet. No material layout change was implemented in this turn.

Frames reviewed: N02, N09, N25 (approved design, `/tmp/screens/proposed/`).

## N02 Event catalogue & triggers (frame)
- Table columns: Event, Recipient, Saved gate, Effective state, action button per row ("SMS template", "Inspect provider").
- Callout "Gate is not delivery": saved flags are not dispatch or receipt guarantees.
- Footer: "Propose event change" button and the note "Design preview · no request is sent" (design preview note, not product copy).
- Current screen: events tab loads 33 events with filters; column set and "Gate is not delivery" callout not yet compared. Open difference to verify in browser.

## N09 Delivery history (frame)
- Table columns: Event/reference, Channel, Destination, State, Inspect.
- Callout "Recorded state, not handset proof": SENT, FAILED, SKIPPED, UNKNOWN and DEAD keep distinct meanings; no manual resend invented.
- Tab label "Send message" (frame) vs "8. Controlled Test-Send" (code). Open wording difference; do not change without owner review.
- Current screen: deliveries tab loads one SENT SMS row. Filters and state wording not yet compared.

## N25 Simulated SMS delivery inspection (frame)
- Two cards. Left: Event, Channel, State chip, Destination, Device receipt, callout "No real message claimed", footer "Return to delivery history".
- Right card "Attempt history": Provider ("Simulated / console fixture"), Retry ("Governed worker policy only"), Secrets ("Never returned").
- Current inspector (`5017ce8`): two-card layout with state badge, meaning, receipt boundary and return button. MATERIAL DIFFERENCE: no "Attempt history" card (provider, retry policy, secrets line). Provider attempt data exists in `notification_delivery_attempts`; implement only from backend fields, not inferred from the reference prefix.

## Open
- Browser comparison for all three rows.
- N05, N06, N07, N15, N16 frames not yet viewed.
- G05, P07 rendered comparisons not yet done.
- Pricing P10–P21 not started in this turn.
