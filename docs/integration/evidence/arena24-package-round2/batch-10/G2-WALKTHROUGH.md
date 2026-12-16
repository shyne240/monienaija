# Group 2: N05, N18, N21 focused review (batch 10, sanitised)

Surface: Notifications > Approvals, opening a change row with "Inspect change" (normal navigation). Harness mode `n05`. Read-only. The approve, reject and execute controls were not clicked, and no proposal was created or executed.

## Composition
- Two columns: the change inspection on the left and a "Decision checks" aside on the right.
- Decision checks, from existing copy: independent checker (server enforced); approval is not application; no send (Message sent: No); channel enablement unchanged.
- Raw approval ID moved from the heading into a Diagnostics disclosure (collapsed by default).
- Current values not loaded are shown as "Not loaded"; the active version is labelled as not this proposal's original base.
- Approval, application and delivery are shown as three separate stages.

## Runs
| Row | Role | Verdict | Approve control | Writes |
| --- | --- | --- | --- | --- |
| SMS template (N05) | SUPER_ADMIN | PASS | disabled | none |
| EMAIL template (N21) | SUPER_ADMIN | PASS | disabled | none |
| EVENT (N18) | SUPER_ADMIN | PASS | disabled | none |
| EMAIL template (N21) | FINANCE_AUDITOR | PASS | disabled | none |
| EVENT (N18) | FINANCE_AUDITOR | PASS | disabled | none |

Close and reopen of the same row passed in each run.

## Limits (recorded, not implemented)
- The approved standalone "Notification proposal review" page is not built. The in-tab inspection is used instead.
- The checker comment field and approve card inside the proposal card are not built; governed actions stay in the separate Direct Workforce Approval section.
- Approved renders: `approved-renders/proposed/N05.png`, `N18.png`, `N21.png`. Layout status stays `partial`. Not conforming.
