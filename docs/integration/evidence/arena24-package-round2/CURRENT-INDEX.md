# ARENA 24 — CURRENT INDEX (single entry point)

**Last updated:** 2026-12-14 · branch `arena/2e7ff539-monienaija` (local only; nothing pushed/merged/deployed) · tip `3dc43b9`

## Which revision is which

| Thing | Full SHA | Meaning |
|---|---|---|
| **Documentation/code tip (this index)** | see `git -C . rev-parse HEAD` at commit `a4f52fe`+ | latest local commit |
| **Code revision exercised live** | `3dc43b9` (C03/C20/C21/C28/M01/U03) / `6ceedf0` (C15) / `516511b` (C08) / `430271f` (C07) / `0f3e03c` (C05) / `f9aa66a` (C23) / `59ad48b` (C16) / `0d65546` (C10) / `7aeba4c` (C14) / `d9cb437` (C22) | frames changed + driven this round |
| **Last full jest run in one process** | `aaccac1` (1585 passed) | resident reference; per-suite runs are green at each commit |
| **Base of the branch** | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` | `arena/5-main-web-integration` |

## Current artifacts (Google Drive folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`, all public reader)

> IDs are filled in by the publish step below; the files listed here are the ONLY "current" ones.

| Artifact | Local path | Role |
|---|---|---|
| Frame conformance CSV | `docs/integration/arena24/FRAME-CONFORMANCE.csv` | 168 rows, every axis sums 168 |
| Checkpoint | `docs/integration/evidence/arena24-package-round2/CHECKPOINT.md` | revision ledger, counts, ownership |
| Customer reconciliation | `docs/integration/evidence/arena24-package-round2/CUSTOMER-MODULE-RECONCILIATION.md` | per-frame Customer claim, no overstatement |
| Visual comparisons | `docs/integration/evidence/arena24-package-round2/comparisons/` | approved-vs-implemented montages (C03, C04, C15, C20, C21, C28, M01, U03, + earlier) |
| Walkthroughs | `docs/integration/evidence/arena24-package-round2/WALKTHROUGH-ROUND4.md` | ROUND4/earlier walkthroughs remain valid for their SHAs only |
| Screenshots | `docs/integration/evidence/arena24-package-round2/assets/r4-*.png`, `r4-u03-search.png`, `r4-m01-390.png` | real-browser, sanitized |

## Honest status in one paragraph

All 31 Customers rows are **assessed**: **30 `conforms`, 1 `partial`** at `3dc43b9` — the module
is **not declared complete**. The only remaining partial is **C04** (standalone review route + a
server-persisted Reason field that `UpdateProfileDto` has no field for). This round closed C03
(bottom action row + Review profile change), C20/C21 (two-column Overview with Recent activity and
grouped Readiness & operating decision + Wallet & service context), C28 (Saved information +
Partial and uncertain writes aside), M01 (dedicated mobile composition below 720px) and verified
U03/C15. Every Customer write path has been driven live: registration wizard C10–C13, saved-draft
C14, profile/contact/address/identity/OTP C24–C27 + C29, draft overview C22, class assignment C16,
class catalogue C23, class governance C15, institution enrolment C08, proof of address C05, activity
C07. Finance has F10 and F14 assessed. Across all 168 frames: layout 41 conforms / 31 partial /
96 not-assessed, api_wiring 44 read / 28 write / 96 not-assessed, browser driven 69, evidence 69
real-backend / 2 jest / 97 none. The 96 `not-assessed` are frames with no overlay entry — not a
claim of conformance.
