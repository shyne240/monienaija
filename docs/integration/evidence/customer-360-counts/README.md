# Customer 360 — activation counts and the no-name fallback

Evidence for the fix that makes every count on the Customer 360 screen say which list it counts,
and that identifies a customer with no recorded name by the reference staff already use.

The original PR #96 baseline run is recorded in `counts-browser-result.json` and `shots/`. A fresh
review-tree run that composes PR #98 with the merged PR #96 base is preserved separately in
[`pr98-refresh-combined-tree/`](pr98-refresh-combined-tree/), so the earlier numeric baseline remains
intact. That refresh includes an additional full-page capture showing activation counts, configuration
recovery and the customer allowance together on one Customer 360 screen.

For the original run, use `node scripts/customer-360-counts-acceptance.cjs` (needs the Tier-1 harness
on `:4801`/`:4800` and the disposable database). Everything in the baseline section below was read
out of headless Chromium through the real login and the real customers directory. Nothing is asserted
against a rendered string that the product does not print.

## What was wrong

Three numbers appeared on one screen, all correct, each counting a different population, with
nothing on screen saying so:

- `Onboarding workflow: 1 outstanding staff step · 1 outstanding customer step` — workflow tasks.
- `Next action: resolve 2 outstanding requirements below` — the readiness list.
- `Requirements: 5 of 8 met` — the readiness list again, but with a wider denominator.

They read as one contradiction because two of the three words were "outstanding" and one of them
said "staff" about work that was not a staff requirement at all.

The `5 of 8` was the sharpest version: the denominator counted nine requirements' worth of list but
rendered seven, because `wallet` (a customer step) and `account_active` (the lifecycle transition
itself) were counted as staff requirements while only one of them appeared under the staff list.

The second bug was in the page title. A directory record can exist with no `customer_profiles` row;
`displayName()` then returned the literal `Name not recorded`, which rendered as the `<h1>` — the
customer's name, apparently, was "Name not recorded".

## The fixtures

| Scenario | Reference | What it exercises |
| --- | --- | --- |
| Draft, no wallet | `t1-sender-807de2f6` | Staff work outstanding, customer step open |
| Draft, staff requirement unmet | `t1-unconfigured-a4098d2e` | An extra blocking staff requirement |
| Active, transaction restricted | `t1-tiertwo-e0117653` | Activated, still refused for transactions |
| No recorded name | `t3-noname-c0fde` | `customer_profiles` has **no row at all** |

The fourth fixture is the real shape of "no name": a profile row cannot be inserted without a
`display_name` (the column is `NOT NULL`), so the genuinely nameless customer is the one with no
profile row. That record has no registration review behind it (the API answers 404), which is why
it is used for the identity check rather than for the counts.

## What the screen says now

**Draft with no wallet** (`shots/01-draft-no-wallet.png`)

```
Onboarding workflow (Not started): 1 outstanding onboarding task ·
Readiness requirements: 1 open in the customer's own app, 2 blocking staff activation
```

```
Requirements                        5 of 7 staff requirements met
```

The card says `2 blocking staff activation`; the activation panel says
`Next action: resolve 2 outstanding requirements below.` The two numbers agree because they now
come from one array (`deriveStaffActivationReadiness(...).outstanding`), and the requirements header
counts exactly the seven rows it prints.

**Draft, staff requirement unmet** (`shots/02-draft-staff-unmet.png`) — same wording, `3 blocking
staff activation` and `4 of 7 staff requirements met`, with the fee-configuration row carrying the
reason it is outstanding.

**Active, transaction restricted** (`shots/03-active-restricted.png`)

```
Readiness requirements: 1 open in the customer's own app, activation is complete
```

Activation stays `Complete` / `ACTIVE` while transaction access stays `Transactions blocked`, with
the reason and the operator's own next step. The fix changed wording, not behaviour: the ACTIVE
customer is still activated and still refused.

**No recorded name** (`shots/04-no-recorded-name.png`)

```
Customer t3-noname-c0fde
No name recorded for this customer; identified by their reference.
```

The title identifies the customer by the reference staff quote on the phone; the absence is stated
in a sentence underneath, where it reads as a fact about the record rather than as a name.

One deliberate exception: the Profile overview card still prints `Display name — Not recorded`.
That is a labelled data field (`<dt>Display name</dt>`), the honest value of an empty column, and
not a place where a name is being presented. It is left alone on purpose.

## The cheque that could not be cashed

The activation confirmation (`… is now ACTIVE … This customer has no recorded name, so the
reference above identifies them.`) only renders after a real lifecycle change, and the servicing
principal used for the rest of this run does not hold `customer.activate`. Driving it for real was
attempted with a super admin and purpose-built fixtures, and each attempt was stopped by a real
product gate:

| Attempt | Refused with |
| --- | --- |
| Synthetic fixture | `409 Synthetic customers cannot be activated` |
| Non-synthetic, no verified phone | `400 Customer activation requires a verified primary phone` |
| Clone of an eligible DRAFT fixture | `409 Customer is not eligible for financial access` |

No DRAFT fixture in this database clears the financial-eligibility gate — including the fixtures
these screens otherwise use, whose own readiness card shows `financial_policy` outstanding. Forcing
one through would have meant weakening a security rule to photograph a sentence, so the run records
the refusal instead (`shots/05-no-recorded-name-activation-refused.png`) and asserts the sentence at
component level:

`apps/admin-web/__tests__/customer-360-workspace.test.tsx` — *"the activation confirmation names an
unnamed customer by their reference"* — asserts that the confirmation opens with the same
identifier as the `<h1>` and carries the explanatory clause. The title and the confirmation are
built from one helper (`identifyWhenUnnamed`), so they cannot describe the customer differently.

## What was not changed

- `deriveStaffActivationReadiness`, the admission gate, the activation transition rules and the
  eligibility checks are untouched. Only which list each count is drawn from, and what the labels
  say, changed.
- `maskCustomerReference` is unchanged; synthetic references do not match its `mn-NNNNNN` form and
  pass through as-is.
