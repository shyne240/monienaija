# Email template proposal chain (N04, N21–N24)

**Environment:** disposable local database and API. Simulated/no provider. No email was sent.
**Event:** `customer.funding.approved`, channel `EMAIL`, locale `en-NG`.
**Change:** subject `MonieNaija account update` → `Your funding has been approved`; body `Your funding{{amount_clause}} has been approved. Ref {{reference}}.` → `Dear customer, your funding{{amount_clause}} is approved. Reference: {{reference}}.`

## Evidence split

| Step | Principal | Surface | Result |
| --- | --- | --- | --- |
| Open Email tab, load event and subject/body | SUPER_ADMIN | Browser | Email templates tab loads 33 events; subject and body load for the event (`assets/n04-email-open.png`) |
| Edit subject/body, server preview | SUPER_ADMIN | Browser | Preview card shows the new subject; "Never sends an SMS/Email" (`assets/n04-email-preview.png`) |
| Submit email version | SUPER_ADMIN (maker) | Browser | "Template version submitted for maker-checker approval. Approval ID: 46a7a87c-1390-43a7-aeef-23ee24ded249." Button: "Submit EMAIL Template Version for Approval" (`assets/n04-email-submitted.png`) |
| Maker approves own proposal | SUPER_ADMIN | API (refusal) | 403 `ROLE_MISSING`. Role refusal only, not identity evidence. |
| Checker approves | FINANCE_CONTROLLER | API | 201, approval APPROVED |
| Execute | FINANCE_CONTROLLER (the approver, per contract) | API | 200; v2 EMAIL active with the new subject and body; v1 retained inactive |
| Replay execute | FINANCE_CONTROLLER | API (recovery) | 409 "Approval has already been consumed" |
| Channel state after activation | SUPER_ADMIN | API read | EMAIL `enabled: false`, `activeTemplateVersion: 2`. **Activating a template does not enable the channel.** |

## Honest boundaries

- N21 (review), N22 (activation) and N23 (active state) were driven through the API only in this chain. The browser checker and executor screens are not driven here (see the follow-up in the index, if recorded).
- N24 (reopened active Email version) is the API read above, not a browser reopen.
- The Email channel stays disabled. Enabling a channel is a separate governed event-configuration change (N17–N19) and is not part of this chain.
- No real email was sent and no provider was activated.

## Round 2: browser checker and executor (N21–N22 driven in the browser)

A second Email proposal was submitted in the browser by SUPER_ADMIN (maker). The FINANCE_CONTROLLER checker then opened the Approvals & Governance tab in a separate browser session.

| Step | Principal | Surface | Result |
| --- | --- | --- | --- |
| Maker submits | SUPER_ADMIN | Browser | Approval `14f0cc88-4b58-4d65-a19a-af16fd7d05fb`, TEMPLATE_CREATE, `customer.funding.approved` (EMAIL) (`assets/n04-r2-maker-submitted.png`) |
| Checker queue | FINANCE_CONTROLLER | Browser | Request visible in the change table with Inspect / Approve / Reject. Governance posture: "Maker ≠ Checker; server authorization applies" (`assets/n04-r2-checker-queue.png`) |
| Checker signs approval | FINANCE_CONTROLLER | Browser | "Sign & Approve Action" (`assets/n04-r2-after-sign.png`) |
| Executor runs | FINANCE_CONTROLLER | Browser | "Execute Approved Proposal" (`assets/n04-r2-after-execute.png`). No failed API calls observed. |
| Server state read-back | SUPER_ADMIN | API read | Approval `CONSUMED`. EMAIL template versions: v3 active (`Funding approved (review round 2)`), v2 inactive, v1 inactive. |

**Honest boundaries for round 2.**
- The browser did not record each API response separately, so the approve→execute sequence is confirmed by the final server state and the absence of 4xx responses, not by per-call status codes. The round-1 API chain (201 approve, 200 execute, 409 replay) remains the status-code evidence.
- The screen labels the consumed approval "APPLIED"; the server stores it as CONSUMED.
- Round 2 superseded round 1 as the active Email version. The disposable database now has v3 active.
- The EMAIL channel remains disabled; no email was sent.
