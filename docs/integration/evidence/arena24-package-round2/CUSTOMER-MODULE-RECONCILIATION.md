# Customer module — reconciled completion claim (2026-12-14, tip `6ceedf0` + this round)

This file reconciles the Customer module against the approved 168-frame package **without**
calling the module complete. Every one of the 31 `Customers` rows in the tracker (the tracker's own count after the
package inventory reconcile) is named below with its measured conformance category, so a partial or unaccepted frame can never be read as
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

## 3. Fully conforming frames — 30 of 31 (not the module)

`layout_interaction = conforms` for **30** of the 31 `Customers` rows at this round's tip. The
Customer module is therefore complete on the layout axis **except one row** — C04, which stays
`partial` because the approved frame is a standalone `Review customer profile changes` route with
a server-persisted **Reason** field and the current profile PATCH contract (`UpdateProfileDto`)
has no `reason` field to send. Relabeling it `conforms` without that contract would be dishonest,
so it is not relabeled.

Conforming frames include every one of the 24 that already conformed at `e00357c`, plus the
seven frames advanced this round:

| Frame | Title | What closed the gap | Evidence |
|---|---|---|---|
| C03 | Personal information & contact | bottom action row (Edit profile / Add contact / Add address / Add identity metadata) + profile card's "Review profile change" | driven · real-backend · `r4-c03-personal-live.png` |
| C20 | Customer 360 · Overview (active) | two-column composition: Profile overview label/value list + Recent activity + grouped Readiness & operating decision + Wallet & service context | driven · real-backend · `r4-c20-overview-live.png` |
| C21 | Customer 360 · Overview (suspended) | same composition re-read after lifecycle suspension (ACCOUNT = Suspended) | driven · real-backend · `r4-c21-suspended-overview.png` |
| C28 | Customer information saved | left Saved information card (Customer / Changed section / Verification status / green Reopen inset / Reopen button) + Partial and uncertain writes aside | driven · real-backend · `r4-c28-saved.png` |
| M01 | Customer 360 · 390px adaptation | dedicated mobile composition below 720px (Next servicing task / Profile overview / NGN wallet / Activity) | driven · real-backend at 390×844 · `r4-m01-mobile-overview.png` |
| U03 | Find a record or workspace | scoped search over `GET /internal/customers?search=` matching the frame's composition (verified against the comparison montage) | driven · real-backend · `comparisons/u03-approved-vs-implemented.png` |
| C15 | Customer classes (tier-default governance moved below) | two-column class catalogue + dependency checklist | driven · real-backend · `r4-c15-classes-live.png` (commit `6ceedf0`) |

Earlier-turn conforming frames include C01, C02, C05, C06, C07, C08, C09, C10–C14, C16–C19,
C22–C27, C29.

## 4. Partial layout / interaction conformance — 1 of 31

| Frame | Why it is not `conforms` | Wiring | Browser |
|---|---|---|---|
| C04 | review lives inside the Personal information tab (not a standalone route) and the frame's Reason field has no server field in `UpdateProfileDto` to persist to | write | driven |

All other six previously-partial rows (C03, C20, C21, C28, M01, U03) closed this round and are
listed in §3 above. **The Customer module is still not declared "complete" on every axis** — the
write-path evidence matrix in §5 still names the frames whose *only* evidence is jest, and those
remain open work.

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

## 7. Tracker counts (168 frames, every axis sums 168) at this round's tip

- layout: conforms **41** / partial **31** / not-assessed **96**
- api_wiring: wired-read **44** / wired-write **28** / not-assessed **96**
- browser: driven **69** / not-driven **99**
- evidence: real-backend **69** / jest **2** / none **97**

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

## 9. Round update — closing the last six Customers partials (this round)

At `6ceedf0` the Customer module was **24 conforms / 7 partial**. This round closes six of
those seven (C03, C20, C21, C28, M01, U03) and leaves **one** (C04) partial, deliberately:

| Frame | What changed this round | Evidence |
|---|---|---|
| C03 | `CustomerPersonalInformationPanel` bottom action row (Edit profile / Add contact / Add address / Add identity metadata) with the frame's "Design preview · no request is sent until an action is saved" note; profile card header action renamed `Review profile change`; contact/address card-header buttons moved to the row (the two `within(card)` tests were updated to query the row). | `r4-c03-personal-live.png`, `comparisons/c03-approved-vs-implemented.png` |
| C20 | `Customer360Workspace` Overview recomposed: two-column grid (main = Profile overview label/value list + Recent activity card reading the same transactions page; aside = grouped Readiness & operating decision panel with the yellow "No automatic Tier 3 upgrade" note + Wallet & service context); governance cards stay full width below. | `r4-c20-overview-live.png`, `comparisons/c20-approved-vs-implemented.png` |
| C21 | Same Overview composition re-opened after a live lifecycle suspension — the ACCOUNT card reads `Suspended`. | `r4-c21-suspended-overview.png`, `comparisons/c21-approved-vs-implemented.png` |
| C28 | Saved-information region restructured: Customer row, Changed section, Verification status, green "Reopen the saved section" inset, a `Reopen <section>` button that scrolls to that section, plus dismiss; **Partial and uncertain writes** moved to a right-hand aside card. Region text preserved for the existing test. | `r4-c28-saved.png`, `comparisons/c28-approved-vs-implemented.png` |
| M01 | New `CustomerMobileOverview` component rendered below 720px (matchMedia on the workspace + CSS hides the desktop columns), composing Next servicing task / Profile overview / NGN wallet / Activity from the values the workspace already read. Measured 0px horizontal overflow at 390×844. | `r4-m01-mobile-overview.png`, `r4-m01-mobile-full.png`, `comparisons/m01-approved-vs-implemented.png` |
| U03 | Unchanged implementation; verified against the comparison montage and driven live — composition matches, only real server matching differs from the frame's static row. | `comparisons/u03-approved-vs-implemented.png` |

**Test state:** `customer-personal-information` 31/31, `customer-360-workspace` 60/60,
`customer-registration-review-panel` / `customer-configuration-recovery` /
`customer-class-assignment` / `customer-record-search` / `customer-classes-screen` — the
combined run passed 149/149 across 7 suites. One pre-existing failure in
`customer-360.test.tsx` (`WALLET TRANSFER` appears in both the type `<select><option>` and a
table cell after the Activity tab's filter was added in an earlier round) reproduces on the
parent commit and is unrelated to this round; it is recorded here rather than hidden.

**Not claimed:** the C04 standalone route + Reason field (needs an `UpdateProfileDto.reason`
contract), the non-Customer partial modules (Finance 8, Agents 7, Pricing 7, Administration 3,
Risk & identity 3, Support 1, Access 1), and the 96 `not-assessed` rows.
