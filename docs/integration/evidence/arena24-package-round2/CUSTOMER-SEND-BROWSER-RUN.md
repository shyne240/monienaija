# Customer staff-message send: browser run (simulated provider only)

**Scope:** Customer 360 → Notifications panel, SMS to one customer. Console (simulated) provider only. No handset delivery.
**Principal:** SUPER_ADMIN (normal browser login).
**Records:** `cust-ops-kyc-003` (verified phone, SMS preference enabled by a disposable fixture row); `cust-ops-kyc-001` (verified phone, no preference row; refusal case).
**Fixture note:** the SMS preference row for `cust-ops-kyc-003` was inserted directly into the disposable local database (`customer_preferences`, language `EN`, theme `LIGHT`, SMS on, email off). Customer self-service preferences are customer-only, so no staff route sets them.

## Results

| Step | Result |
| --- | --- |
| Navigate Customers → open `cust-ops-kyc-003` | Panel shows "SMS text message: Ready · simulated", masked phone `+234*****1003`; push and in-app "Unavailable" with reasons |
| Message containing a link | Refused in UI: "Links and email addresses cannot be sent in customer messages." Backend returned 400 on preview (expected refusal) |
| Valid message → Preview | Preview shows masked recipient, channel, exact text, and "SIMULATED DELIVERY — console only" |
| Confirm and send | Result: "Console simulation completed. No SMS was sent to a handset; handset receipt is not confirmed." |
| History after send | 1 row |
| Reopen record, history | 1 row (persisted) |
| `cust-ops-kyc-001` (no preference) | SMS "Unavailable": "The customer's SMS preference is not available; sending is blocked." |

Not repeated in this run: the authorisation matrix (403/404 scope checks) and duplicate-confirm idempotency. Both are covered by `docs/integration/arena-21-customer-notifications-acceptance.md` (earlier run, same code path).

## Frame comparison: N13 (Preview customer message)

Frame N13 is a standalone page with a channel selector and the button "Preview recorded send outcome". The implementation is an in-panel composer on Customer 360 with a fixed SMS channel and "Preview message" / "Confirm and send". This is an **implemented deviation—pending owner review**. Destination is masked as in the frame. The frame's actor and audit fields are not shown in the implementation.

## Captures (sanitized; masked phone only)

- `assets/n13-customer-c1-panel.png`
- `assets/n13-customer-c2-link-refused.png`
- `assets/n13-customer-c3-preview.png`
- `assets/n13-customer-c4-result.png`
- `assets/n13-customer-c5-reopened.png`
- `assets/n13-customer-c6-no-preference.png`

## Acceptance label (exact scope)

**Accepted:** Customer custom SMS, simulated (console) provider, one customer at a time, SUPER_ADMIN browser session, with one directly seeded `customer_preferences` fixture row for `cust-ops-kyc-003`.

**Not accepted by this run:** push acceptance; real handset delivery (no SMS left the sandbox); full notification-management acceptance (templates, event configuration, provider status, delivery inspection, agent and staff messaging).

## N13 channel reconciliation

| Channel | Supported on this checkout | Composer behaviour |
| --- | --- | --- |
| SMS text message | Yes (console simulation only) | Shown as the single permitted channel, "Ready · simulated" |
| Phone push | No: no customer device registration or push provider on this checkout | Listed as closed, reason shown |
| In-app inbox | No: no inbox screen or staff-authored in-app path | Listed as closed, reason shown |

N13's channel dropdown ("Existing permitted customer channel") is **not** reproduced. Offering a selector would imply a second channel; only SMS is supported. The remaining gap versus N13 is the channel field as a control and the button copy ("Preview message" / "Confirm and send" versus "Preview recorded send outcome"). The in-panel fixed-SMS composition is an **implemented deviation—pending owner review**. It is not an approved deviation.

## Reuse of authorization and duplicate-confirm evidence

The matrix (404 out-of-scope, 403 missing send capability, 200 after assignment, 201 confirm, 201 duplicate confirm with the same delivery ID, one delivery row) is **reused** from `docs/integration/arena-21-customer-notifications-acceptance.md` (verified 2026-12-10). No rerun.

Code-change check since that note:

| File | Change since Arena 21 merge (`aa6e706`) |
| --- | --- |
| `src/admin/admin-customer-notification.controller.ts` | none |
| `src/notification/staff-customer-notification.service.ts` | none |
| `src/notification/notification-channel-resolver.service.ts` | none |
| `src/authorization/route-policy-registry.ts` | none |
| `src/institution/institution-workforce-scope.service.ts` | two 404 message strings changed at `af1ab86` (support-ticket guard, "Support ticket not found" → "Record not found"); `assertCanAccessCustomerRecord` unchanged |

The 404 status and the not-disclosed refusal are unchanged. The Arena 21 note quotes status codes, not the message text, so it remains accurate.

## Arena 22 reconciliation (agent and staff messaging)

"Not enabled" in this checkout is correct. "Never implemented" is wrong.

- Source: Arena 22 draft PR #115 (`arena/b27181af-monienaija`, head `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`, draft, open, unmerged). It is not in this branch.
- It implements an agent Android push path, a staff browser push path (`STAFF_WEB`), and individual custom messages with governed templates. Those are gated by `notification.agent_send` and `notification.staff_send`.
- Every capability is **PROPOSED and ungranted**: `functionCode: null` in `workforce-push-send.controller.ts` and `workforce-push-send.module.ts` refuses every request. Groups/bulk and platform-wide messaging are denied.
- `docs/ARENA22-PUSH-SEND-AUTHORITY.md` (PR #115) maps existing authority: customer send is reused for customers only; agent and staff send have no existing authority and need the two named capabilities.
- Dependencies for this checkout: owner approval of the capability rows (PR #115, capability table section 2); merge of PR #115 (or an approved port); a governed grant. None of these was done here. No grant, no merge, no port.

Agent and staff messaging therefore stays **Not enabled** on this branch, with the dependency recorded above.
