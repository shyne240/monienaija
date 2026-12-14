# Approved-versus-implemented visual comparisons (round 5)

Each row: the approved full-resolution frame on the left, the implementation captured live from
the running console (real backend, real browser, 1600px unless noted) on the right, in one montage
PNG. The implementation column is a measured capture at the SHA named — not a mock-up.

| Frame | Montage | Implemented capture | SHA | State at capture |
|---|---|---|---|---|
| C03 Personal information & contact | `c03-approved-vs-implemented.png` | `../assets/r4-c03-personal-layout.png` | `790c1d4` | CUSTOMER_SERVICE on Zainab Ibrahim, Personal information tab |
| C04 Review customer profile changes | `c04-approved-vs-implemented.png` | `../assets/r4-c04-review-layout.png` | `4098ced` | SUPER_ADMIN editing Tunde Adeyemi, middle name typed → Effect aside |
| M01 Customer 360 · 390px adaptation | `m01-approved-vs-implemented.png` | `../assets/r4-m01-390.png` | `2095bbd` | CUSTOMER_SERVICE at 390×844, mobile drawer → Customer 360 |
| U03 Find a record or workspace | `u03-approved-vs-implemented.png` | `../assets/r4-u03-search.png` | `95aba70` | CUSTOMER_SERVICE query "Zainab" → result row |

`*-approved.png` and `*-implemented.png` are the individual halves of each montage.

Honest reading of each comparison:

- **C03** — two-column card composition, header, tabs and the two inset blue notes match; the frame's
  bottom action row is not adopted (actions stay per-card).
- **C04** — Before/after table on the left, Effect aside on the right match; the frame's standalone
  route + Reason field are not adopted (the profile PATCH contract has no reason field).
- **M01** — single-column cards and scrollable tabs match; the frame is a responsive *proposal*, so
  this is a measured 390px capture, not device acceptance.
- **U03** — heading, search field, RESULT/CONTEXT table with Open Customer 360 and the
  Search-integration note match; only customer rows are returned (no workspace rows).
