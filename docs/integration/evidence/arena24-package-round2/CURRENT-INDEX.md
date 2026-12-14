# ARENA 24 — CURRENT INDEX (single entry point)

**Last updated:** 2026-12-14 · branch `arena/2e7ff539-monienaija` (local only; nothing pushed/merged/deployed)

## Which revision is which

| Thing | Full SHA | Meaning |
|---|---|---|
| **Documentation/code tip (this index)** | see `git -C . rev-parse HEAD` at commit `a4f52fe`+ | latest local commit |
| **Code revision exercised live** | `95aba70` (U03) / `2095bbd` (M01) / `4098ced` (C04) / `790c1d4` (C03) | the four frames changed + driven this round |
| **Last full jest run in one process** | `aaccac1` (1585 passed) | resident reference; per-suite runs are green at each commit |
| **Base of the branch** | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd` | `arena/5-main-web-integration` |

## Current artifacts (Google Drive folder `1NbhQQH2PMFkeke-QxZRfhUnk47yhjhaH`, all public reader)

> IDs are filled in by the publish step below; the files listed here are the ONLY "current" ones.

| Artifact | Local path | Role |
|---|---|---|
| Frame conformance CSV | `docs/integration/arena24/FRAME-CONFORMANCE.csv` | 168 rows, every axis sums 168 |
| Checkpoint | `docs/integration/evidence/arena24-package-round2/CHECKPOINT.md` | revision ledger, counts, ownership |
| Customer reconciliation | `docs/integration/evidence/arena24-package-round2/CUSTOMER-MODULE-RECONCILIATION.md` | per-frame Customer claim, no overstatement |
| Visual comparisons | `docs/integration/evidence/arena24-package-round2/comparisons/` | approved-vs-implemented montages (C03, C04, M01, U03) |
| Walkthroughs | `docs/integration/evidence/arena24-package-round2/WALKTHROUGH-ROUND4.md` | ROUND4/earlier walkthroughs remain valid for their SHAs only |
| Screenshots | `docs/integration/evidence/arena24-package-round2/assets/r4-*.png`, `r4-u03-search.png`, `r4-m01-390.png` | real-browser, sanitized |

## Honest status in one paragraph

All 33 Customers rows are **assessed** (8 `conforms`, 25 `partial`) — the module is **not complete**.
13 of the 25 partial frames rest on jest-only evidence; C14's saved-draft summary is `not-wired`.
Finance has F10 and F14 assessed. Across all 168 frames: layout 19/53/96, api_wiring 43/28/1/96,
browser driven 56, evidence 56 real-backend / 15 jest / 97 none. The 96 `not-assessed` are frames
with no overlay entry — not a claim of conformance.
