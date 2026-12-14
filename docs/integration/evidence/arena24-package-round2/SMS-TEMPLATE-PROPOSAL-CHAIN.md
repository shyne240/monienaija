# SMS template proposal chain: maker (browser), checker and executor (API, real backend)

**Environment:** disposable local database and API. Simulated provider only. No real message was sent; this touches template registry rows, not delivery.
**Event:** `customer.funding.approved`, channel `SMS`, locale `en-NG`.
**Change:** body `Your funding{{amount_clause}} has been approved. Ref {{reference}}.` → `Your funding{{amount_clause}} is approved. Ref {{reference}}.`; reason "Shorter confirmation while retaining the public reference."

## Evidence split

| Step | Principal | Surface | Evidence |
| --- | --- | --- | --- |
| Open SMS tab, load event list and active body | SUPER_ADMIN | **Browser** (Admin Web) | `assets/n03-sms-open.png` |
| Edit body, server preview | SUPER_ADMIN | **Browser** | `assets/n03-preview.png` (preview card: "Verify via Server Preview", "never sends", no outbox write) |
| Submit template version | SUPER_ADMIN (maker) | **Browser** | `assets/n03-submitted.png`; success text "Template version submitted for maker-checker approval. Approval ID: 0a9aca7e-b99d-46ea-8ad2-c5d05be89fe9." |
| Persisted proposal | — | API read | `TEMPLATE`, `REQUESTED`, same approval ID |
| Self-approval refused | SUPER_ADMIN | API (refusal) | 403 `ROLE_MISSING`; still REQUESTED. This is a role refusal, not identity separation. |
| Checker approval | FINANCE_CONTROLLER (`finance-controller@`) | **API** (not screen) | 201, approval APPROVED |
| Execution | FINANCE_CONTROLLER (same session as checker) | **API** (not screen) | 200; template v2 active. Executor equals approver: the second controller principal's password is not in the workspace, so it was not used. This is a recorded gap in separation. |
| Replay execution | FINANCE_CONTROLLER | API (recovery/refusal) | 409 "Approval has already been consumed" |
| Reopened registry | SUPER_ADMIN | API read | v2 `active: true` with the reviewed body; v1 retained as `active: false`, created by `SYSTEM_SEED` |

Approval state after the chain: `CONSUMED`.

## Gaps and deviations

- **Separation of duties:** the checker and executor were one FINANCE_CONTROLLER session. The requester (SUPER_ADMIN) was separate from both. Rerun with `finance-controller-b@` once its password is provided by the owner.
- **Checker and executor screens:** N05, N06 and N15 are not driven in the browser. They are API-only here.
- **N03 layout:** the implemented editor is the existing `NotificationTemplateWorkspace` inside the Notification administration tab, not the standalone editor page shown by the frame. The frame's "Submit template proposal" label is "Submit SMS Template Version for Approval" in the implementation. The button is enabled only with MFA assurance; the SUPER_ADMIN session had it. Recorded as an **implemented deviation—pending owner review**. The frame's Overview / Events / SMS / Email / Approvals / Providers / Deliveries / Send message tab set is also not reproduced one-to-one.
- **Reason:** the frame's "Reason" field maps to the change-summary field. The API `changeSummary` is persisted in the proposal record, so it is shown, not invented.

## Not claimed

No push, no handset delivery, no provider activation, no Email template work, no capability grant.
