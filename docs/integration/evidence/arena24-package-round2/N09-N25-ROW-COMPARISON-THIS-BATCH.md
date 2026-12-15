# N09 row-level and N25 inspector comparison (this batch)

Scope: layout comparison only. Functional acceptance is separate. Local base: `ad31c9d` on top of `4ac4ea5`. Nothing is pushed.

Environment: admin-web dev server on the working tree; disposable local stack; synthetic fixture data; SUPER_ADMIN; 1440x1000; headless Chromium. Normal sign-in, normal navigation, tab clicks, one Inspect click. Recorded non-GET requests: 0.

Identifiers: the live captures contain a delivery reference, a correlation key and a recipient UUID. Those are NOT reproduced here, and the raw captures are not published until redacted.

Sources: approved `N09.png` and `N25.png` (approved package); live full-page Deliveries capture and the Inspect drawer capture, both taken by `n_row.cjs` on this batch.

## N09 Deliveries, row level (table visible)

| Aspect | Approved frame | Live (ad31c9d) | Assessment |
| --- | --- | --- | --- |
| Table columns | Event / reference, Channel, Destination, State, Inspect | Event / reference, Channel, Recipient, State, Inspect | Deviation. The live "Recipient" column shows a customer type and a UUID; the frame shows a masked destination. Recorded as a finding for review (see below). |
| Row content | One row per delivery with event, reference and state | One loaded row: event code, reference, created time, channel SMS | Aligned in structure |
| State cell | State badge ("Sent / simulated", "Unknown") | Green "Accepted by provider" pill with "Recorded: SENT · attempts 1" beneath | Deviation. The live state is provider acceptance, not a simulated-sent badge. Recorded state SENT is kept and labelled. Vocabulary is truthful and should stay. |
| Inspect | Button per row | Button per row | Aligned |
| Recorded-state note | "SENT, FAILED, SKIPPED, UNKNOWN and DEAD retain distinct meanings. No manual resend is invented." | "SENT, FAILED, SKIPPED, UNKNOWN and DEAD keep distinct meanings. A recorded state is not a device receipt. No manual resend is started from this table." | Aligned in meaning. The live wording adds the device-receipt boundary and is kept. |
| Summary cards | Not in the frame | Total matching, current-page SENT, FAILED/DEAD, UNKNOWN/PENDING, Retried | Additional, retained |
| Horizontal scroll | Not shown | Hint "Scroll horizontally to inspect all delivery columns." | Deviation at this viewport; recorded |
| Outbox receipts section | Not in the frame | Present, with a receipt status filter and empty state | Additional, retained |

Finding for owner review (not changed in this batch): the live table shows the recipient UUID in the list view. The approved frame masks the destination. Whether a recipient UUID may appear in the list needs an owner decision. It is not a provider secret, but it is an identifier.

N09 layout remains `partial`.

## N25 inspector

| Aspect | Approved frame | Live Inspect drawer (ad31c9d) | Assessment |
| --- | --- | --- | --- |
| Presentation | Full page, "Simulated SMS delivery inspection", breadcrumb | Right-hand drawer over the Deliveries page, "DELIVERY INSPECTION" heading | Deviation (presentation). The drawer keeps the list context. Owner decision not required for a drawer; recorded. |
| Detail card | Event, Channel, State pill "SENT / SIMULATED", Destination, Device receipt "Not verified" | Event, Channel, Destination "Masked, owner-scoped (not shown here)", Recipient, Attempt history, Correlation, Timestamps; state pill "Accepted by provider" | Deviation. The live state is "Accepted by provider" rather than "SENT / SIMULATED". Both are truthful for the recorded row; the frame vocabulary is not used because the provider classification is ACCEPTED. |
| Device receipt | "Not verified" | "Device receipt is not verified" in the copy, and a Receipt boundary card with "Device receipt: Not verified" | Aligned in meaning |
| Simulated boundary | Callout: "No real message claimed. The simulation was not delivery to a handset." | Paragraph: "Simulated delivery: ... No handset received it, and handset receipt is not confirmed. (Inferred from the reference; the delivery record does not carry a provider field.)" | Aligned in meaning. The live copy states how the simulated label was inferred. Kept. |
| Attempt history | Card: Provider "Simulated / console fixture", Retry "Governed worker policy only", Secrets "Never returned" | Card: Attempt 1 ACCEPTED with start and finish times; Provider console; Provider projection FULL; Manual retry "Not supported by this API"; Automatic retry "DELIVERED"; Not returned list | Deviation in wording. The live card reports what the API returns (manualRetrySupported and automaticRetryState) rather than the frame's policy label. This is already recorded in the overlay and is kept. |
| Secrets | "Never returned" | "Raw token / binding secret: Never shown" | Aligned in meaning |
| Do-not-resend guidance | Not in the frame | Callout "Do not send another. No recovery is needed for an accepted message." | Additional. Truthful for ACCEPTED. Kept. |
| Actions | "Return to delivery history" | "Close Inspector" and "Return to delivery history" | Aligned |
| Read-only statement | "Design preview · no request is sent" | "Read-only view · no request is sent" | Aligned in meaning |

N25 layout remains `partial`. The drawer presentation and the state vocabulary are the main deviations. No frame-level change is made in this batch because the drawer presentation is an owner-visible design choice, not a defect.

## Not claimed

- No frame conforms.
- The recipient-UUID column is a finding, not a fix.
- The approved N25 state vocabulary is not adopted, because the recorded classification is ACCEPTED.
- Redacted captures are not yet produced or published.
