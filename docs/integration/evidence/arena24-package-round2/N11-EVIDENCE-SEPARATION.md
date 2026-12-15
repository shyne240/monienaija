# N11 controlled test-send: separated evidence

Scope: N11 (controlled test-send). Simulated facilities only. No real or external message was sent by any check below. This document separates two kinds of evidence that were previously combined.

## A. Historical backend refusal (server-side, earlier batch)

Source: `PROVIDER-AND-TESTSEND-CHAIN.md`, section 3 (N11).

| Check | Role | Surface | Result |
|---|---|---|---|
| EMAIL test while provider disabled | SUPER_ADMIN | API | **400 `EMAIL_PROVIDER_DISABLED`**; nothing dispatched |
| EMAIL test while disabled | SUPER_ADMIN | Browser | Banner: "Test-send refused before dispatch; nothing was sent. EMAIL_PROVIDER_DISABLED" (`assets/n11-email-refused-before-dispatch.png`) |

This is the only server refusal for N11. It was observed in an earlier batch and is not re-run here.

## B. Current UI disabled-control evidence (this batch, read-only)

Method: normal navigation (Notifications → Send message → Controlled test-send). Button state was read and the submit control was never clicked. Script: `n11_ui_check.cjs` (outside the repository). Non-GET requests recorded: zero for each role.

| Role | Controlled test-send tab | "Submit Controlled SMS Test-Send" | Visible text | Writes |
|---|---|---|---|---|
| FINANCE_AUDITOR | present | **disabled** | "Permission Required: Controlled test-send requires the notification.test_send authorization function. The server also checks workforce identity, customer access and read-only status. Submission controls are disabled for…" | 0 |
| SUPER_ADMIN | present | enabled (not clicked) | none | 0 |

Scope of this evidence: it shows the **UI refusal** (control disabled, permission text shown). It does **not** show a new backend refusal, and it must not be cited as one. The auditor's submit was never issued, so no server response exists for it in this batch.

Capture: `/tmp/vis3/n11-ui/FINANCE_AUDITOR-controlled-test-send.png` (scratch; sanitised copy to be published with the batch if redaction is required). The earlier PNG `assets/n11-test-send-refusal-finance-auditor-1440.png` shows the same disabled state.

## C. Not established

- A backend refusal for a role-denied test-send submission was not exercised in this batch.
- Dispatch of a real SMS or email: not attempted, out of scope.
- Delivery-row creation for the console test-send: not claimed (route documented as writing no delivery row).
