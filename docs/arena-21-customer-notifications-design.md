# Arena 21 — Customer 360 staff-to-customer notification design

## Existing-system trace

- `NotificationDispatcherService` turns supported outbox events into durable, per-recipient rows in `notification_deliveries`; `NotificationDeliveryProcessor` leases a row, rechecks consent and the verified destination, records each attempt, and uses the configured provider. Provider acceptance is not proof of customer receipt.
- SMS is the only direct channel selected for this first slice. The customer path already resolves a verified phone from `customer_contact_methods` and requires `customer_preferences.notification_sms_enabled`. Provider configuration is governed through the existing maker-checker lifecycle. A local `console` provider is a simulation, not a live send.
- Existing notification operations and provider test-send controls are not customer-composition permissions. The new send action will use a distinct catalogue function; history will use `notification.view_deliveries`. Both are checked by the server, and customer records are rechecked with `InstitutionWorkforceScopeService` on every request.
- The customer inbox endpoint exists at `GET /customers/me/notifications` and projects the delivery table. Customer Mobile has no inbox screen or navigation entry, no device registration/token store, and no push provider. The API projection is not a complete staff-authored in-app delivery path.
- Provider receipts are separate records. `SENT` means provider acceptance; a simulated send and an actual handset receipt must remain distinct facts.

## Screen A — Customer 360 overview

```text
Customer 360° · Overview                         [Back to directory]
┌ Customer profile ───────────────────┐  ┌ Customer notifications ────────────┐
│ Selected customer        Active      │  │ SMS text message     Ready / Simulated│
│ Customer reference · synthetic        │  │ Phone push           Unavailable     │
│ Primary phone masked · Verified      │  │ In-app inbox         Unavailable     │
│                                      │  │ [Send notification]                  │
└──────────────────────────────────────┘  └──────────────────────────────────────┘

Notification history
Time · Staff account · Channel · Delivery outcome · Receipt status · Message
```

The customer is inherited from the open Customer 360 record. There is no recipient picker or bulk action. A channel is enabled only when the server confirms that its full path is ready for this customer and this workforce principal. For this initial slice, `SUPER_ADMIN` and `OPERATIONS` receive the distinct `notification.customer_send` EXECUTE capability; scope is rechecked against the customer's institution enrolments at request time. Other roles, including staff with unrelated notification operations, do not inherit send access.

## Screen B — Send notification

```text
Send notification
To       Selected customer · primary verified phone masked
Channel  SMS text message
Message  [Write a short message…]
         0 / 1,000 characters

Phone push       Unavailable — Customer Mobile has no device registration or push provider.
In-app inbox     Unavailable — Customer Mobile has no inbox screen or staff-message write path.

[Cancel]                                      [Preview message]
```

## Screen C — Confirmation preview

```text
Review before sending
To       Selected customer · destination masked
Channel  SMS text message
Message  “Your requested update is ready. Please sign in to MonieNaija to review it.”

SIMULATED DELIVERY — no message will be sent to a handset.
Provider acceptance and handset receipt are reported separately.

[Back to edit]                                [Confirm and send]
```

The preview is frozen server-side and expires. Confirmation takes only its preview ID; the browser cannot change the message or destination between preview and send. Repeating confirmation returns the same delivery record and does not invoke the provider again.

## Screen D — Notification history

```text
Notification history
┌──────────────┬─────────────────┬────────────────────┬──────────────────────────┐
│ Time         │ Staff account   │ Channel / outcome  │ Handset receipt          │
├──────────────┼─────────────────┼────────────────────┼──────────────────────────┤
│ Example timestamp │ Authorized staff │ SMS · Simulated    │ Not confirmed            │
└──────────────┴─────────────────┴────────────────────┴──────────────────────────┘
Message: Your requested update is ready…
```

History is a customer-scoped read. It shows the message sent, sender, time, channel, current delivery outcome, and a separate receipt state; it does not treat simulation or provider acceptance as handset receipt.

## Channel decision

| Channel          | First-slice status                                                                  | Reason                                                                                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SMS text message | Enabled only when customer consent/contact and governed provider readiness all pass | Reuses verified-phone resolution, SMS preference, maker-checker provider controls, and the existing leased delivery/attempt pipeline. Local console/test delivery is explicitly marked simulated.                   |
| Phone push       | Disabled                                                                            | No customer device-registration/token model and no push-provider adapter. The resolver currently returns `PUSH_TOKEN_DEPENDENCY_MISSING`.                                                                           |
| In-app inbox     | Disabled                                                                            | Customer Mobile has no inbox UI. The existing API is a read projection over delivery rows, not an independent staff-to-inbox delivery path. A dedicated in-app write/read model and mobile screen are still needed. |

## Accessibility and safety

- Keep the existing Admin Web green-and-white theme, contrast tokens, keyboard focus treatment, and plain-language labels.
- Require a deliberate review/confirmation step; never send while editing.
- Show a masked destination only. Respect opt-out and require a verified contact.
- Record staff identity, time, channel, and outcome; do not copy the message body into general audit metadata.
- Test with synthetic customers and simulated delivery only. No bulk send, live customer contact, push, or in-app delivery in this slice.
