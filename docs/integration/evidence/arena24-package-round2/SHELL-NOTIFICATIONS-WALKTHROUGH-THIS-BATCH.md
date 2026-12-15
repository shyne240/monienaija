# Shared shell and Notifications walkthrough (v3, sanitised)

Branch `arena/2e7ff539-monienaija`. Local revisions covered: `4ac4ea5` (provider and approval attribution), `f14ceaa` (overview composition), `60c303c` (PUSH wording, Diagnostics for principals, N11 separation), `a2fccaf` (precise redaction of captures), `804ba81` (Arena 21 reconciliation), and the commit that adds this v3. Published baseline `2259c262` is unchanged. Nothing pushed.

Environment: disposable local stack, synthetic fixture data, headless Chromium at 1440x1000. Sign-in used the normal admin form with the existing synthetic accounts. No provisioning, seeding or grant changes. Credentials are not recorded.

## Captures (sanitised, viewport only, identifiers redacted precisely)

- N01 overview, SUPER_ADMIN, after the PUSH wording fix: `assets/n01-overview-super-admin-1440-v2.png`
- N01 overview, FINANCE_AUDITOR: `assets/n01-overview-finance-auditor-1440-v2.png`
- N01 Approvals, SUPER_ADMIN (requester shown as "Recorded actor: current session"; principal in Diagnostics): `assets/n01-approvals-super-admin-1440-redacted.png`
- N09 Deliveries, SUPER_ADMIN (no identifiers in the viewport): `assets/n09-deliveries-super-admin-1440-redacted.png`
- N25 delivery inspector, SUPER_ADMIN (drawer; identifiers covered only where they appear): `assets/n25-inspector-super-admin-1440-redacted.png`
- N11 Controlled test-send, FINANCE_AUDITOR (submit disabled with permission text): `assets/n11-controlled-test-send-finance-auditor-1440-ui-disabled.png`

Redaction method: boxes cover only the character ranges that match identifier patterns. Replaced captures from the earlier whole-element method were withdrawn because those boxes covered legitimate text. Visual inspection at 1:1 is the acceptance method. OCR was not available in the sandbox and was not used.

## Browser checks, this batch (read-only, normal navigation)

| Step | Role | Result | Writes |
| --- | --- | --- | --- |
| Notifications opened; overview read | SUPER_ADMIN | channel cards: SMS CONSOLE_ONLY, EMAIL CONSOLE_ONLY, PUSH "Not supported" (Unavailable); Manage messages and Operational work actions present | 0 |
| Navigate to System health, then reopen Notifications | SUPER_ADMIN | heading and overview restored; matches first open | 0 |
| Same checks | FINANCE_AUDITOR | same content; navigate-away to System health and reopen restored the overview | 0 |
| Send message tab | SUPER_ADMIN, FINANCE_AUDITOR | customer flow open; agent, staff and groups/bulk "Not enabled" | 0 |
| Controlled test-send tab | FINANCE_AUDITOR | submit disabled, permission text shown (UI refusal only) | 0 |
| Controlled test-send tab | SUPER_ADMIN | submit enabled (not clicked) | 0 |
| Deliveries and inspector | SUPER_ADMIN | recipient shown as type; identifiers under Diagnostics | 0 |
| Approvals queue | SUPER_ADMIN | requester as recorded-actor label; principal under Diagnostics; visible raw principal count 0 | 0 |

## Historical results (earlier batch, not re-run)

- Walkthrough v2 steps for SUPER_ADMIN, FINANCE_AUDITOR and FINANCE_CONTROLLER: sign-in, tab reading, reopen; zero writes.
- FINANCE_CONTROLLER: same permission refusal as FINANCE_AUDITOR for test-send.

## Historical server refusal versus current UI control (N11)

The earlier server refusal (EMAIL test while the provider was disabled, HTTP 400 `EMAIL_PROVIDER_DISABLED`, nothing dispatched) is recorded in `PROVIDER-AND-TESTSEND-CHAIN.md`. The current FINANCE_AUDITOR result is a UI-disabled control only. It is not a backend refusal test. See `N11-EVIDENCE-SEPARATION.md`.

## Arena 21 reconciliation (current source)

`ARENA21-RECONCILIATION-AT-CURRENT.md` (commit `804ba81`): 15 historical findings with dispositions. Fixed and verified in this batch: single-customer scope, PUSH and inbox unavailable, outcome wording, customer_send permission split (route-policy suite 5/5 run), and the registry SMS-only correction. PostgreSQL integration checks were not reproduced in this sandbox. Customer 360 panel decisions A and B remain with Arena 35.

## Open

- Server refusal for an unauthorised write, for FINANCE_AUDITOR or FINANCE_CONTROLLER: not exercised. Only UI disabled controls were observed.
- Provider Configuration activation attribution: the inline raw principal was moved to a labelled Diagnostics disclosure at `4ac4ea5` (recorded-actor label). Browser-verified read-only at `4ac4ea5`. Not re-run in this batch.
- Customer 360 notification panel: owned by Arena 35. Decisions A and B are open. Delivery of `ARENA35-DEPENDENCY-PASTE-READY.md` to Arena 35 is not confirmed.
- P19 receipt: assigned to Arena 33. Not executed here.

## Visual versus functional status

- Visual: shell geometry matches measured approved lines (top-bar row 61, sidebar x=267). N01 is `partial`: structural deviation, and the overview hierarchy is now approved-order with existing functions retained. Other notification frames are unchanged.
- Functional: read-only navigation, reopen, permission display and attribution handling for the roles above. No write, send, enablement or grant was made.
- Font loading and production build are not counted as authenticated visual acceptance.
