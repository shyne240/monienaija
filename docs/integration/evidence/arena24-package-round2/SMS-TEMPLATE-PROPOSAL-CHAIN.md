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
| Execution | FINANCE_CONTROLLER (same session as checker) | **API** (not screen) | 200; template v2 active. The executor is the approving checker by contract (see below), so no third principal is required. |
| Replay execution | FINANCE_CONTROLLER | API (recovery/refusal) | 409 "Approval has already been consumed" |
| Reopened registry | SUPER_ADMIN | API read | v2 `active: true` with the reviewed body; v1 retained as `active: false`, created by `SYSTEM_SEED` |

Approval state after the chain: `CONSUMED`.

## Gaps and deviations

- **Execution contract (verified in source, `src/notification/notification-registry.service.ts` `executeChange`):** the executor must hold FINANCE_CONTROLLER with MFA and must be the approving checker (`approval.approvedBy === principal`), and must not be the requester. The approval is consumed in the same transaction. So the approver executing its own approval is the designed path. No third person is required, and `finance-controller-b@` was not needed.
- **Role refusal vs identity-level self-approval (kept distinct):**
  - Role refusal, observed: SUPER_ADMIN (requester) approving its own proposal returned 403 `ROLE_MISSING`. The proposal stayed REQUESTED. This is a role check, not identity evidence.
  - Identity-level self-approval: not provable live with the current principals, because the only initiating role for template changes is SUPER_ADMIN and no principal holds both SUPER_ADMIN and FINANCE_CONTROLLER. The requester≠approver rule is enforced in code (`selfApprovalProhibited`, and the execute check above). Coverage is by unit/source evidence, not a live identity test.
  - Execution by a non-approver is refused by the contract ("Only the independent approving checker may execute"). This was not exercised live, to avoid using an unprovided credential.
- **Checker and executor screens:** N05, N06 and N15 are not driven in the browser. They are API-only here.
- **N03 layout:** the implemented editor is the existing `NotificationTemplateWorkspace` inside the Notification administration tab, not the standalone editor page shown by the frame. The frame's "Submit template proposal" label is "Submit SMS Template Version for Approval" in the implementation. The button is enabled only with MFA assurance; the SUPER_ADMIN session had it. Recorded as an **implemented deviation—pending owner review**. The frame's Overview / Events / SMS / Email / Approvals / Providers / Deliveries / Send message tab set is also not reproduced one-to-one.
- **Reason:** the frame's "Reason" field maps to the change-summary field. The API `changeSummary` is persisted in the proposal record, so it is shown, not invented.

## Not claimed

No push, no handset delivery, no provider activation, no Email template work, no capability grant.
