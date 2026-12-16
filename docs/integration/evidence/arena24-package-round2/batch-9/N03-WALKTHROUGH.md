# N03 SMS template editor: two-card layout (batch 9, sanitised)

Surface: Notifications > SMS tab (normal navigation). Harness mode `n03` in `scripts/arena24-notification-browser-checks.cjs`. Read-only: submit and server preview are not clicked.

## Layout change
- Two cards in the grid: 02 Compose (editor, reason, submit) on the left and 04 Inspect (preview) on the right.
- The variable browser moved out of the right column into a full-width section below the grid.
- Preview card shows recorded facts: Preview "Does not send"; Active version "v<n>" when confirmed, otherwise "Not confirmed"; Allowed variables from the event's approved list.
- Reason label changed from "Change Summary / Audit Reason" to "Reason (audit)".

## Runs
| Role | Verdict | Submit control | Writes |
| --- | --- | --- | --- |
| SUPER_ADMIN | PASS | enabled (governed submit for approval) | none |
| FINANCE_AUDITOR | PASS | disabled (UI refusal, read-only role) | none |

Active version in both runs: v2 (confirmed). Allowed variables: reference · amount_clause.

## Limits (recorded, not implemented)
- No locale select. Locale is fixed to en-NG in the template context; no locale contract was used.
- No "Save preview" control. No such contract exists; server preview is the existing "Verify via Server Preview" action.
- Submit is an approval proposal ("Submit SMS Template Version for Approval"), not a direct write.
- Section numbering and the template-context block remain, so the layout is partial against the single-editor approved frame.
- Approved render: `approved-renders/proposed/N03.png` (md5 5eb5ed85…). Layout status stays `partial`.
