# Group 3: N06, N15, N19, N22, N23 activation and result (batch 10, sanitised)

Surface: Notifications > Approvals, then "Inspect change" on a change row (normal navigation, intended roles). Harness mode `g3`. Read-only: approve, reject, execute and send were never clicked. No proposal was created or executed.

## Composition
- The result card is unchanged in content: Applied to saved configuration, Message sent (No, from the recorded configuration-change rule), Active version now (Not loaded when the channel was not loaded), Verification, Reopen.
- Activation-side card beside the result (new):
  - APPROVED: "No delivery side effect". Activation changes future applicable rendering; it does not send a notification.
  - APPLIED: "Verification". Reload the saved tab to confirm the approved state; Application is not delivery; Message sent: No.
- Reopen (APPLIED only): a button that selects the existing tab (SMS, Email or Events). It is navigation to a saved record through existing reads. It is not a backend action. Its wording in the result card now says so.
- Stages (Approval, Application, Delivery) remain separate. Approval never implies Application or Delivery.
- Not built, and not in the contract: Revalidate current version, Preview active-version result, the Proposed version line, a standalone activation page, a standalone event receipt page, and any replay or provider action.

## Runs (both roles; writes 0; fixture writes 0)
| Frame | Row (type, channel, status) | Source | SUPER_ADMIN | FINANCE_AUDITOR |
|---|---|---|---|---|
| N15 | TEMPLATE_CREATE, SMS, APPLIED | real saved record | PASS; Reopen to SMS | PASS; Reopen to SMS |
| N23 | TEMPLATE_CREATE, EMAIL, APPLIED | real saved record | PASS; Reopen to Email | PASS; Reopen to Email |
| N19 | EVENT_TRIGGER_CONFIG, EMAIL, APPLIED | real saved record | PASS; Reopen to Events | PASS; Reopen to Events |
| N22 | TEMPLATE_CREATE, EMAIL, APPROVED | route-intercepted fixture | PASS; no Reopen | PASS; no Reopen |
| N06 | TEMPLATE_CREATE, SMS, APPROVED | route-intercepted fixture | PASS; no Reopen | PASS; no Reopen |

Each run also checked: close and reopen of the same row, no Revalidate or preview control, no replay or retry control, and Message sent: No. Approve and execute controls were disabled for both roles in these runs. Disabled controls are UI state only. They do not establish checker authority.

## Limits
- No real APPROVED record was in the queue at run time (the queue shows REJECTED and APPLIED rows only). N06 and N22 are therefore fixture-only. Each fixture is a route-intercepted clone of a real APPLIED template row, with status set to APPROVED. It is never persisted.
- The fixture summary override did not reach the displayed summary, so the captures do not show the word "Fixture". The file names and JSON carry the label.
- Captures are element screenshots of the focused grid. The top edge of the aside headings is cut by a masking artefact, as in group 2.
- Layout status stays `partial` for N06, N15, N19, N22 and N23. None is conforming. The standalone activation and receipt pages are not built.
- Group 2 SMS capture (N05, 4075c01) predates the Verification card for APPLIED rows. Regression for group 2 was rerun at this revision and passes (event REJECTED and SMS APPLIED, SUPER_ADMIN and FINANCE_AUDITOR for the event row).
