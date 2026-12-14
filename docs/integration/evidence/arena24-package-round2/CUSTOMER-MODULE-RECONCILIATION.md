# Customer module — reconciled completion claim (2026-12-14, tip `e00357c`)

This file reconciles the Customer module against the approved 168-frame package **without**
calling the module complete. Every one of the 33 `Customers` rows in the tracker is named below
with its measured conformance category, so a partial or unaccepted frame can never be read as
delivered.

Source of truth: `docs/integration/arena24/FRAME-CONFORMANCE.csv` (generated from
`docs/integration/arena24/frame-conformance-overlay.json` by
`scripts/arena24-frame-conformance.py`; `--check` passes).

## 1. The two "unassessed" Customer frames — resolved this round

At checkpoint `3ae2fc6` the two Customers rows with **no overlay entry** were:

| Frame | Title | Previous state | This round | Now |
|---|---|---|---|---|
| **M01** | Customer 360 · 390px adaptation | unassessed | Measured at 390×844; fixed a real 45px horizontal overflow (the three-column at-a-glance strip could not wrap in a 108px column). Below 720px it stacks to one column. Re-measured **0px** overflow, tabs scroll, single-column cards, 0 console errors. `comparisons/m01-approved-vs-implemented.png` | `partial` (explicitly a responsive proposal, not device acceptance — no real-device matrix was run) |
| **U03** | Find a record or workspace | unassessed | **Built**: new `CustomerRecordSearchScreen` under Customers using only the existing scoped `GET /internal/customers?search=` endpoint (never an invented global search). Driven live as CUSTOMER_SERVICE: `Zainab` → Zainab Ibrahim (`cust-ops-kyc-003`, *Customer · Active · INDIVIDUAL*) → **Open Customer 360** opened the record; 0 console errors. `comparisons/u03-approved-vs-implemented.png` | `partial` (result context shows customer only — no workspace rows; the note states the federated-search limit) |

**No Customers row is `not-assessed` any more.** That is *assessment coverage*, not completion.

## 2. Changes implemented this round (commits on branch `arena/2e7ff539-monienaija`)

| Commit | Frame | What actually changed |
|---|---|---|
| `790c1d4` | C03 | Approved two-column composition (Personal information + Phones & email left; Residential & mailing addresses + Identity-document metadata right); `.cm-policy-note` got its **first CSS** (it had none anywhere); framed inset notes added; driven live. |
| `4098ced` | C04 | Review layout pairs Before-and-after with the framed **Effect of this action** aside (Profile update only / Selected customer masked reference / Current version — Re-read before save); driven live as SUPER_ADMIN. |
| `2095bbd` | M01 | 390px adaptation — summary strip stacks below 720px; measured overflow 45px → **0px**. |
| `95aba70` | U03 | New scoped **Find a record or workspace** destination + nav item + route guard + 3 jest tests; driven live. |

Earlier in the same work stream (previous turn, for completeness): C26 `ab4f125`, C28 `86d41a8`,
C22 `ac53b6c`, C10 `96ac505`, C12 `55d1105`, C13 `fd6f417`, C11 `b1ba82e`, C23 `e260a90`,
C29 `305561a`, C18/C19 `63579a6`.

## 3. Fully conforming frames — 8 of 33 (not the module)

`layout_interaction = conforms`:

| Frame | Title | Evidence |
|---|---|---|
| C01 | Customer directory | driven · real-backend (CUSTOMER_SERVICE) |
| C02 | Customer 360° | driven · real-backend (OPERATIONS + CUSTOMER_SERVICE) |
| C06 | Customer wallets | driven · real-backend |
| C09 | Customer access & support | driven · real-backend |
| C16 | Review a customer class assignment | **jest only** — not driven |
| C17 | Review account suspension | driven · real-backend (OPERATIONS, disposable stack; exact-effect dialog + persisted SUSPENDED + 409 refusal) |
| C18 | Customer change recorded | driven · real-backend (OPERATIONS) |
| C19 | Suspension saved | driven · real-backend (OPERATIONS) |

## 4. Partial layout / interaction conformance — 25 of 33

These are **assessed** and the framed elements are present, but the implementation deliberately
keeps the approved function inside an existing tab/editor rather than the frame's standalone
titled route, or differs in a named way. Each row carries its exact reason in the overlay.

| Frame | Why it is not `conforms` | Wiring | Browser |
|---|---|---|---|
| C03 | per-card buttons instead of the frame's bottom action row; tab name `Personal information & contact` | read | driven |
| C04 | review lives inside the Personal information tab; no Reason field (profile PATCH contract has none) | write | driven |
| C05 | documentary vs physical verification sections differ from the frame's layout | read | driven |
| C07 | activity presentation differs | read | driven |
| C08 | institution relationships presentation differs | read | driven |
| C10 | wizard step 1 with Draft-context aside; not a separate titled route | write | jest |
| C11 | contact step + ownership note; not a separate route | write | jest |
| C12 | address step + Address-data-only note; not a separate route | write | jest |
| C13 | identity step + No-provider-result note; not a separate route | write | jest |
| C14 | saved-draft summary is the wizard's final step; summary is **not wired** to a separate endpoint | not-wired | jest |
| C15 | search/filter/checklist added; frame's card-per-row catalogue not adopted | read | driven |
| C20 | reopened after profile edit — tab, not standalone route | write | driven |
| C21 | reopened suspended — tab, not standalone route | write | driven |
| C22 | saved-draft 360 shows notice + Not activated/Not assessed; frame's dedicated Saved-profile / Wallet cards not built | read | jest |
| C23 | inline class create form + review aside; services/pricing/limit fields not writable here | write | jest |
| C24 | contact editor with ownership note, inside the tab | write | jest |
| C25 | address editor with save-data-only note, inside the tab | write | jest |
| C26 | identity editor with metadata-not-verification note | write | jest |
| C27 | OTP form with no-fabricated-proof note; OTP write not driven | write | jest |
| C28 | saved-information confirmation card after save | write | driven |
| C29 | profile editor with unsaved-draft note + Before/Proposed name, inside the tab | write | jest |
| M01 | 390px adaptation measured; no device matrix | read | driven |
| U03 | customer results only; no workspace rows | read | driven |
| C10–C13, C24–C27, C29 | (see above) | | |

## 5. Integrated workflow acceptance — what is actually proven

**Precisely stated,** real-backend evidence exists for these Customer actions, each on the
**disposable stack** (PG 5433 / API 3100 / web 5185) at the SHA named, with the persistent shared
stack (5432/3000/5184) untouched:

| Action | Role | SHA exercised | Result persisted / reopened | Refusal / recovery path |
|---|---|---|---|---|
| Suspend a customer (exact-effect dialog → Confirm) | OPERATIONS | `1669398` | SUSPENDED persisted; directory row Suspended; reopened 360 shows SUSPENDED; Suspend no longer offered | Cancel leaves status unchanged; ACTIVE→DRAFT → **409** |
| Profile save (`PATCH /customers/:id/profile`) | SUPER_ADMIN | `86d41a8` | Saved-information card names the changed section; reopened 360 reflects the saved name | cross-customer receipt / uncertain write → review lock (jest) |
| Lifecycle change recorded panel + Refresh and verify | OPERATIONS | `63579a6` | Re-read `GET /internal/customers/:id` confirms new status ("Reopened record shows SUSPENDED") | unconfirmed state reports honestly |
| Scoped record search → Open Customer 360 | CUSTOMER_SERVICE | `95aba70` | real `GET /internal/customers?search=Zainab` → row → opened Zainab Ibrahim | unavailable → directory fallback message (jest) |

A screenshot of a note does **not** establish the whole frame's workflow acceptance. The frames
whose *only* evidence is jest (C10–C14, C16, C22, C23–C27, C29) are **not** workflow-accepted.

## 6. What remains for Customers

- C22: build the frame's dedicated Saved-profile / Wallet & operating decision / Activity cards
  instead of the single notice, and drive a DRAFT customer live.
- C14: wire the saved-draft summary to a real read (currently `not-wired`).
- C24–C27, C29, C10–C13: drive the write flows live (address/contact/identity/registration).
- C16: drive the class-assignment review live (currently jest only).
- C18/C19/C17: all three were driven earlier — but re-verify at the current tip before claiming
  currency.

## 7. Tracker counts (168 frames, every axis sums 168) at `e00357c`

- layout: conforms **19** / partial **53** / not-assessed **96**
- api_wiring: wired-read **43** / wired-write **28** / not-wired **1** / not-assessed **96**
- browser: driven **56** / not-driven **112**
- evidence: real-backend **56** / jest **15** / none **97**

The 96 `not-assessed` are frames with no overlay entry (a true "not looked at"). They are **not**
claims of conformance or non-conformance, and the assessed subset must never be presented as the
whole 168.

## 8. Round update — after `f9aa66a` (2026-12-14)

The Customer module moved from **8 conforms / 25 partial** to **19 conforms / 12 partial** on layout,
and from **18/31 driven** to **29/31 driven** on browser acceptance. Six Customer write paths that
were previously jest-only or unbuilt are now driven against the real disposable backend:

| Frame | Change this round | Live evidence |
|---|---|---|
| C22 | New saved-draft overview cards (Saved profile / Wallet & operating decision / Activity) | real DRAFT customer via scoped search; cards read real endpoints; 0 console errors (`d9cb437`) |
| C14 | Saved-draft summary reads the verified `registration-review` contract | wizard summary named the review source line; review outcome overrides local state (`7aeba4c`) |
| C10–C13 | Registration wizard driven end to end + Draft-context beside the step form | customer created DRAFT, contacts/address/identity persisted and masked; audit rows confirmed (`0d65546`) |
| C24–C27, C29 | Contact/address/identity/OTP/profile editors driven live | contacts, address, NIN metadata, OTP request+verify (phone shows Verified) all persisted; audit `OTP_REQUESTED`/`OTP_VERIFIED` (`949fb42`) |
| C16 | Class assignment driven live | review showed current/requested/effect; assignment persisted → "Currently: Premium (PREMIUM)" (`59ad48b`) |
| C23 | Customer classes screen styled + two-column config/review | created class LIVE_C23 via real API; appeared in catalogue (`f9aa66a`) |

**Not changed / still honest:** the remaining 12 `partial` rows are **composition differences**
(tab/route vs a standalone titled frame), each with its reason in the overlay. No frame was
relabeled `conforms` without the framed elements being present. The 96 non-Customer `not-assessed`
rows are untouched. **The Customer module is still not declared "complete"** — it is *assessed*,
with 19 frames matching the approved composition and 12 differing in named, recorded ways.
