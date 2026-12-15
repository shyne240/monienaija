# Event and channel configuration chain (N17–N19)

**Scope:** disposable database and API; simulated providers; synthetic data. **No Email or SMS channel was enabled.** Every positive enable was proposed and then refused by the checker. The rejected proposal cannot be executed.

**Contract used** (`src/notification/notification-registry.service.ts`): change type `CONFIGURATION` with `eventType`, `channel` (SMS or EMAIL), `enabled`, `expectedVersion`, `reason`. Approval is through `internal/a2/workforce/approvals/:id/approve|reject`. Execution is by the approving checker only, and the request must be CONSUMED.

## Outcomes (exact status codes)

| Step | Principal | Surface | Result |
| --- | --- | --- | --- |
| A. Propose EMAIL `enabled:false`, expectedVersion 1 (governed no-op, pipeline check) | SUPER_ADMIN | API | 201, `804e6d0b-…` REQUESTED |
| B. Propose EMAIL `enabled:true` (positive boundary) | SUPER_ADMIN | API | 201, `951fb78a-…` REQUESTED |
| C. Stale expectedVersion 1 after version moved to 2 | SUPER_ADMIN | API | 409 "Configuration version has changed" |
| C0. expectedVersion 0 | SUPER_ADMIN | API | 400 "expectedVersion must be a positive integer" (validation, not staleness) |
| D. TEMPLATE on channel EVENT | SUPER_ADMIN | API | 400 "channel must be SMS or EMAIL" |
| E. Self-approve A | SUPER_ADMIN | API | 403 ROLE_MISSING (role refusal) |
| F. Checker approve A | FINANCE_CONTROLLER | API | 201 approved |
| G. Execute A by approving checker | FINANCE_CONTROLLER | API | 200, EMAIL configuration version 1 to 2, enabled still false |
| H. Replay execute A | FINANCE_CONTROLLER | API | 409 "Approval has already been consumed" |
| I. Checker reject B | FINANCE_CONTROLLER | API | 201, approved:false |
| J. Execute rejected B | FINANCE_CONTROLLER | API | 409 "Approval is not consumable: REJECTED" |
| K. Browser maker proposal (EMAIL enable) | SUPER_ADMIN | Browser, Events tab, "Configure eligible triggers" drawer | POST 201; feedback "Created 1 separate proposal…EMAIL=9de46009-…"; `assets/n17-maker-proposal.png` |
| L. Browser checker reject | FINANCE_CONTROLLER | Browser, Approvals queue | First attempt: client-side banner "Provide a rejection reason (at least 5 characters)" (no request sent). Second attempt with the comment filled: POST …/approvals/9de46009-…/reject 201; row shows REJECTED with only Inspect (`assets/n18-after-browser-reject.png`) |
| M. Execute browser-rejected proposal | FINANCE_CONTROLLER | API | 409 "Approval is not consumable: REJECTED" |
| N. Reopened event state | SUPER_ADMIN | API read and Browser reopen | EVENT enabled true (v1); SMS enabled true (config v1, template v2); EMAIL enabled **false**, config v2, template v3 (`assets/n19-reopened-events.png`) |

## Separation of states

- **Template activation** (Email v3): unchanged by N17–N19.
- **Channel enablement**: EMAIL enabled false. Not changed by any step.
- **Event master enabled**: true (unchanged).
- **Provider configuration**: EMAIL console, not enabled (see `PROVIDER-AND-TESTSEND-CHAIN.md`).
- **Actual delivery**: none. No message was sent.

## Honest boundary

- A positive Email enable needs separate authorization that this round does not hold. The checker rejected it. The positive path is recorded as **not authorized**, not as untested.
- The only executed change was the governed no-op (A/G), which bumped the EMAIL configuration version without changing its value.
- The checker's browser reject needed a comment of at least five characters. The first failed attempt was client-side, and no request was sent.
- The read-only principal refusal for N17–N19 was not driven, because no read-only token exists in this environment.

## Read-back after the browser reject (2026-12-15)

- Server read-back of approval `9de46009-…`: `status: REJECTED`, `approvedBy: null`. Audit row `PRIVILEGED_ACTION_REJECTED` at 2026-12-15T04:21:46Z, actor = the FINANCE_CONTROLLER credential (the same identity the browser checker session uses), comment "Checker refuses the Email enable in this round; no positive activation authorized."
- A fresh browser session as FINANCE_CONTROLLER, Approvals tab, shows the row as `REJECTED` with only an Inspect action (`assets/n19-approvals-readback.png`).
- An earlier note that the reject "sent no request" was a stale list reading. The server record is authoritative and shows the rejection landed.
- EMAIL channel after the round: `enabled: false`, configuration version 2, template v3 active. SMS unchanged. No positive EMAIL activation was executed or authorized.
