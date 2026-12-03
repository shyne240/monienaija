# Arena 1 — Customer class labels: replay notes

Task: make the Customer 360 "Class of service" card and the registration review agree about
the same customer's class, say where the class comes from, and tell staff whether any action
is needed. Code stays in GitHub; this Drive folder holds sanitized screenshots and these notes only.

## Reproducing the reported contradiction (before the fix)

1. Sign in to Admin Web as a workforce user holding `customer.view`.
2. Open Customer 360 for a customer that is **KYC tier approved but not yet activated**,
   whose tier has an **approved tier default class** and which has **no assignment row**.
3. Look at the *Class of service* card, then at the *Registration review* table a little lower.

Before: the card said `Unresolved class` while the review said
`STANDARD — Standard (TIER_DEFAULT) · Eligible for verified tier`.

## What the fix changes on screen

- The card headlines the **effective** class with its provenance:
  `Currently: Standard (STANDARD) — tier default`.
- A second line states **who** put it in force, e.g. "Applied automatically from the approved
  tier default. Staff have made no explicit assignment for this customer."
- A third line answers whether the operator must do anything: `No action needed: ...` when a
  class is in force, `Action needed: assign a class ...` only when nothing resolves.
- `Unresolved class — no class is in force for this customer` appears **only** when nothing
  resolves (no assignment and no applicable approved tier default).
- The target-class selector placeholder reads `No class selected for reassignment`, so the
  control talks about the control, not about the customer.
- After an accepted switch, both the card and the review refresh together; a refused switch
  changes neither.

## The three verified records

### tierDefault — `cls-tier-default` (tier default only (no assignment row))

- Card: `Currently: Standard (STANDARD) — tier default`
- Registration review: `STANDARD — Standard (TIER_DEFAULT) · Eligible for verified tier`
- Reopened the record: card `Currently: Standard (STANDARD) — tier default`, review `STANDARD — Standard (TIER_DEFAULT) · Eligible for verified tier`
- Screenshot: `tierDefault-before.png`

### explicit — `cls-explicit` (explicit staff assignment)

- Card: `Currently: Premium (PREMIUM) — staff switch`
- Registration review: `PREMIUM — Premium (SWITCH) · Not eligible for verified tier`
- Reopened the record: card `Currently: Premium (PREMIUM) — staff switch`, review `PREMIUM — Premium (SWITCH) · Not eligible for verified tier`
- Screenshot: `explicit-before.png`

### none — `cls-none` (no class resolved at all)

- Card: `Unresolved class — no class is in force for this customer`
- Registration review: `No class assigned`
- Reopened the record: card `Unresolved class — no class is in force for this customer`, review `No class assigned`
- Screenshot: `none-before.png`

### in-place switch — `cls-explicit`

Staff switched PREMIUM -> BUSINESS on the card itself.

- Before: card `Currently: Premium (PREMIUM) — staff switch` / review `PREMIUM — Premium (SWITCH) · Not eligible for verified tier`
- After: card `Currently: Business (BUSINESS) — staff switch` / review `BUSINESS — Business (SWITCH) · Not eligible for verified tier`
- Both sections moved together; screenshot: `explicit-after-switch.png`

## How this was produced

- Real Chromium `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/153.0.8010.0 Safari/537.36` against the production Admin Web bundle and the real
  Nest application, backed by a **disposable PostgreSQL** database (181 migrations).
- Three subjects were built through real product paths: activation through the lifecycle
  route, the explicit case through the real `POST .../class` endpoint.
- Each record was opened, read, closed, and **opened again** to confirm the two sections
  still agreed.
- Page errors observed: 0.
- Recorded at 2026-12-03T17:15:18.874Z.

## Sanitization

- No password, token, session id or email appears in any screenshot or in these notes.
- Customer records are synthetic (`cls-*`). Phone numbers are shown masked by the product.
- KYC and wallet data are synthetic fixture prerequisites, not real people or money.

## Where the code and full write-up live

GitHub pull request #72 (draft, unmerged): https://github.com/shyne240/monienaija/pull/72
Write-up: docs/verification/B02-FOLLOW-UP-UNRESOLVED-CLASS-FIX.md
Evidence JSON: docs/integration/evidence/class-labels/{fixture,pre-fix-repro,result}.json
