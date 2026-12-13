# Arena 24 — shared pack

Folder: **Arena 24 — MonieNaija Admin Web audit & proposed designs**
https://drive.google.com/drive/folders/1tNhv8ng8ZTKHVThxUsgHvXTt-Ki01mz7

Sharing: `anyoneWithLink` → **reader** (set on the folder, inherited by all 17 items).
Nothing here is confidential: proposed designs and audit notes only. No product code,
no scripts, no credentials, no customer data — every name, amount and reference in the
frames is illustrative.

## Read in this order

| # | File | What it is |
|---|------|-----------|
| 1 | [Usability audit (Google Doc)](https://docs.google.com/document/d/1mTawWvF0BdUcRrzQ-k-SIHxGOhs2rwSgnkhcZufmsW8/edit) | The written argument: role/nav inventory, prioritised problems, proposed navigation, dependencies, coverage limits |
| 2 | [Walkthrough PDF (11 pages)](https://drive.google.com/file/d/1PMp9x8zdWDCq0pssPcFzWue6oR2T7C24/view) | Narrative version with every screen in place |
| 3 | [Audit & design report (HTML)](https://drive.google.com/file/d/1Eq78UvqWmJntkfKJFJlSdEYCOcCBevSH/view) | Self-contained; images inlined, no external requests. Download and open in a browser |
| 4 | [Clickable prototype (HTML)](https://drive.google.com/file/d/1hTgDoxubV8JartQtK1Q5OiRv655oTBd4/view) | Same frames, clickable hotspots and jumps. Works offline |

Note: Drive renders the two `.html` files as source text. Use **Download**, then open
them locally — that is how they were intended to be read.

## Frames

| Frame | File |
|---|---|
| A1 Customer search | https://drive.google.com/file/d/1uQBPwGxnUKLrOtHNyHGA3cxmRBYjkr6J/view |
| A2 Customer 360 | https://drive.google.com/file/d/1Q-VbXlzp1R8UTC3_AFXAdTVEIu81xsV4/view |
| M1 Customer 360 at 390px | https://drive.google.com/file/d/1_mfMpHYl5KUWNEhcQE-kVXl2q7etgtUf/view |
| B1 Find the Agent | https://drive.google.com/file/d/1KN9FBmHzjbMry6KXGZUQrslJpVlfkPEg/view |
| B2 Prepare the request | https://drive.google.com/file/d/1SFCQWYxbDHKhdSLPWed8brO0vo4ISgJt/view |
| B3 Review before submit | https://drive.google.com/file/d/1hEf6x1ZfFiNlglySbAWQadvV8jqtVhft/view |
| B4 Submitted | https://drive.google.com/file/d/1Km6wNkNRfqMQ0eR0X-99b34dcnPrHJd1/view |
| B5 Denied (Finance Preparer) | https://drive.google.com/file/d/1f6aTDcSVFHLMY7Wj3iWTy53QbSwF5XqC/view |
| C1 Approvals inbox | https://drive.google.com/file/d/11wm8S0M4NisYwnGOGb0C6yPb4N1X4VRG/view |
| C2 Request detail | https://drive.google.com/file/d/19fkHOf-P-pOJYySF7FyvAx4GvRNxpOyv/view |
| C3 Approved, now execute | https://drive.google.com/file/d/1RjDUX-9PQQrHpf-Ik4blF0uDFdRfnM6t/view |
| S1 Design system tokens | https://drive.google.com/file/d/1kUzujzhWTmkZe0LNRuU0fMexIPoUaE-x/view |
| S2 State library | https://drive.google.com/file/d/1x-zwh98GRJ0wDhf8Bx31N5iBDLviXlhU/view |

## Provenance

Every claim in the audit carries a tag — `[REPO]`, `[DOCS]`, `[PRODUCT]` or `[ILLUSTRATIVE]`.
The three granted-but-dead views (`cashToCashOps`, `cashIn`, `cashOut`), the 38-of-48
reachability count and the Finance Preparer gap are all `[REPO]`; the six dependencies
before shipping are listed at the end of the audit.

---

## Implementation — Slice A (shared foundation)

Revision `d258b4c`, branch `arena/2e7ff539-monienaija`. Anyone with the link, Viewer.

```text
https://drive.google.com/drive/folders/1BRG76Ba4JIrjt4x3DrHUkneH5vGz2V8U
```

Contents: test summary, running frame crosswalk, and eleven real-browser screenshots of the ten
shared states plus the full gallery. Synthetic data only; no credentials or customer PII.

---

## Implementation — Slice B (Institution + Agent directories)

Revision `2564ad6`, branch `arena/2e7ff539-monienaija`. Anyone with the link → Viewer
(verified: `anyoneWithLink` reader permission present).

```text
https://drive.google.com/drive/folders/1Ul1WnleOnBpMaizIK2_mTJNVo9_kvHSB
```

Contents: Slice B summary, results JSON with the exact staff scopes, updated crosswalk, and eight
real-browser screenshots across both directories. Synthetic data only.

## Source state recorded this turn

Branch `arena/2e7ff539-monienaija`, base `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`.

```text
local HEAD  2564ad6  (after this turn's local commits)
remote SHA  55bf2f823be274d1354e0b86ff91d4892e85a681  (pushed in the prior turn; preserved as-is)
PR          none — no pull request has been opened for this branch
CI          Admin Web: success. Backend (isolated PostgreSQL suites): failure,
            not attributable to this branch (zero backend files changed), cause
            unreadable from this sandbox.
```

---

## Implementation — Slice C (Customer 360, read side)

Revision `345912c`, branch `arena/2e7ff539-monienaija`. Anyone with the link → Viewer.

```text
https://drive.google.com/drive/folders/1sJQLtyeYkS-oCxQtoxqLwwKPZcfNzZVO
```

Contents: Slice C summary, results JSON (four runs, exact scopes), and three real-browser
screenshots — full functions, narrow functions, and the malformed-envelope case.

Read side only. Write journeys are **not** claimed: they need a backend that can persist and
refuse, which this environment does not have.
