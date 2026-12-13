# Browser-verifiable states — captured this round

**What these images are:** the production web build of `apps/agent-mobile`, rendered in headless
Chromium at 412×915 (2× DPR), pointed at the **real** NestJS server (`1d8669d7`) over a same-origin
proxy, signed in as a **synthetic Agent** on a disposable scratch database (`mn_push_verify`).

**What they are not:** they are not fixture renders. The fixture harness
(`fixture/AppFixture.tsx`) was not used for any image in this folder. Every screen below is the real
component driven through the app's own navigation, with responses from the real API.

Harness: `apps/agent-mobile/scripts/capture-browser-states.cjs`.
Manifest (per-step expected marker, match result, on-screen text): `capture-manifest.json`.
**22 steps captured · 22 expected markers matched.**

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
| `A073-support-create-filled` | Support request form, filled | Filled only; not submitted. |
| `ACCOUNT-overview` | Account overview | Reference / Agent ID / class blurred. |
| `A067-account-security` | Account security section | |
| `A068-transaction-pin-manage` | Transaction PIN management | **Contract check:** no PIN is displayed anywhere. The screen shows status only. |
| `ACCOUNT-services-limits` | Services & limits | |
| `ACCOUNT-outlets-terminals` | Outlets & terminals | |
| `ACCOUNT-contact-details` | Contact details | |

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
