# Browser-verifiable states — captured this round

**What these images are:** the production web build of `apps/agent-mobile`, rendered in headless
Chromium at 412×915 (2× DPR), pointed at the **real** NestJS server (`1d8669d7`) over a same-origin
proxy, signed in as a **synthetic Agent** on a disposable scratch database (`mn_push_verify`).

**What they are not:** they are not fixture renders. The fixture harness
(`fixture/AppFixture.tsx`) was not used for any image in this folder. Every screen below is the real
component driven through the app's own navigation, with responses from the real API.

Harness: `apps/agent-mobile/scripts/capture-browser-states.cjs`.
Manifest (per-step expected marker, match result, on-screen text): `capture-manifest.json`.
**26 images · 22 in-sequence steps, 22 expected markers matched**, plus 4 journey steps captured in
follow-up passes (A074, A074b, A075, A075b) that mutate the database and so were run deliberately
rather than as part of the read-only sweep.

## Why these were previously uncaptured

The earlier round's blockers were data blockers, not code blockers:

| Old blocker | Why it no longer applies |
|---|---|
| "No customer passes the KYC evidence gate → no live transaction can reach a success screen" | Unchanged and still true. Nothing here claims a success screen. |
| "The claim screen is blocked at step 1 by durable storage" | Unchanged and **deliberately not weakened**. The storage guard is intact; no capture depends on bypassing it. |
| "Support empty needs a zero-ticket agent (deletion refused)" | Solved by **ISOLATION**, not by deleting anything: the scratch DB simply has no tickets, so A089 renders its real empty state. |
| "Home float-panel / no-wallet variant not captured" | The synthetic Agent genuinely has no float wallet, so this is the real `financial-no-wallet` branch, not a fixture. |

## What is in the folder

| Frame | State | Note |
|---|---|---|
| `A001-startup-cold-launch` | Startup screen | The splash paints for ~26 ms on web. Captured on a separate cold load; see the manifest note. |
| `A015-login-filled-synthetic-agent` | Sign-in with credentials entered | Agent UUID blurred. |
| `H1-home-default-provisioned` | Home, class provisioned, no float wallet | Real `financial-no-wallet` branch; all four actions enabled. |
| `A014-c2w-recipient-validation` | Cash→Wallet recipient entry, empty | |
| `A014b-c2w-validation-error` | Cash→Wallet blank-submit validation | |
| `A015-c2w-recipient-not-found` | Cash→Wallet recipient not found | Real 404 from the server — the scratch DB has no customers. |
| `A026-w2c-recipient-empty` | Wallet→Cash recipient entry, empty | |
| `A027-w2c-recipient-not-found` | Wallet→Cash recipient not found | |
| `A036-c2c-recipient-empty` | Cash→Cash beneficiary entry, empty | |
| `A037-c2c-recipient-not-found` | Cash→Cash unregistered beneficiary | |
| `A060-transactions-empty` | Transactions, no rows | |
| `A060b-history-tab` | History tab, empty | |
| `A089-support-empty` | Support, no requests | **Closes a former open blocker.** |
| `A072-support-create-empty` | Support request form, empty | |
| `A072b-support-create-validation` | Support request form, blank submit | Nothing submitted — no ticket created. |
| `A073-support-create-filled` | Support request form, filled | Filled only in that step; submitted in the journey below. |
| `A074-support-create-success` | Support request submitted | Real `POST /api/v1/agents/me/support/tickets` → `SUP-5afc03cd-…`. |
| `A074b-support-list-with-ticket` | Support list with one open request | Real list read back from the database. |
| `A075-support-ticket-detail` | Support ticket detail | Real `GET` of the created ticket. **Closes a former open blocker.** |
| `A075b-support-ticket-reply` | Support ticket with an agent reply | Real `POST …/messages`; message persisted and re-read. |
| `ACCOUNT-overview` | Account overview | Reference / Agent ID / class blurred. |
| `A067-account-security` | Account security section | |
| `A068-transaction-pin-manage` | Transaction PIN management | **Contract check:** no PIN is displayed anywhere. The screen shows status only. |
| `ACCOUNT-services-limits` | Services & limits | |
| `ACCOUNT-outlets-terminals` | Outlets & terminals | |
| `ACCOUNT-contact-details` | Contact details | |

## End-to-end Agent journey: support ticket (real APIs, isolated data)

This is the one journey that can be driven to completion with the synthetic data available:

| Step | Request | Verified outcome |
|---|---|---|
| Sign in | `POST /api/v1/agents/sessions` | 6-digit passcode accepted |
| Open form | none | `A072` empty, `A072b` validation, `A073` filled |
| Submit | `POST /api/v1/agents/me/support/tickets` | `A074` success with reference `SUP-5afc03cd-804f-4c43-bf48-4108cb02087a` |
| List | `GET …/support/tickets` | `A074b` shows `1 request`, status `OPEN` |
| Open | `GET …/support/tickets/{id}` | `A075` detail with category `TERMINAL`, priority `MEDIUM` |
| Reply | `POST …/support/tickets/{id}/messages` | `A075b` shows the message under "Conversation" |

Confirmed in the scratch database afterwards: exactly **1** ticket and **1** message, both on
`mn_push_verify`. No financial record was created and no customer data exists in this database.

## Preservation checks visible in these captures

- **Startup animation preserved** — `A001` shows the real splash with the branded mark and progress
  indicator. (The 60-frame GIF is native-only and remains unverified; see the crosswalk.)
- **Passcode/PIN contract preserved** — sign-in is a 6-digit passcode field (`A015`), and the PIN
  screen (`A068`) never renders a PIN value, only its set/unset status.
- **Pending-operation recovery preserved** — the claim screens were *not* captured precisely because
  their durable-storage guard is still enforcing. Weakening it to obtain a screenshot would have
  destroyed the property under test.

## Method note — masked identifiers

A `filter: blur()` stylesheet is injected at capture time on the Agent reference, Agent UUID and
class name only. The blur exists in the DOM for the lifetime of the screenshot; no application
source or build output is modified. Verified by inspection of the Account captures.
