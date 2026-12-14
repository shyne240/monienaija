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
