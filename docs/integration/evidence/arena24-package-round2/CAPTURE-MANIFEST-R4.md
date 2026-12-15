# Capture manifest (round 4, resumable)

Base revision: `8fac975` (P15 checkpoint). Tools: `tools/batch-pricing-capture.cjs` (one login per role, per-frame failure isolation; reads `MN_PREPARER_PASSWORD` from the environment), `tools/region-breakdown.py` (sidebar / top bar / content difference, analysis only), `tools/pixel-compare.py`.
Viewport: 1440×1000. Rendering: same local stack, same fonts as earlier captures. Session material is not stored in this repository.

## Roles required
- finance-preparer (Pricing read and governed proposal entry; fee and reward authoring entry).
- finance-auditor (read-only; refusal and disabled-action checks).
- super-admin (read; used for registry read only; not an entitled proposer in this build).
- Notification roles: to be confirmed per frame before capture (not yet mapped).

## Completed
| Frame | Role | Evidence | Status |
|---|---|---|---|
| P15 rule page | preparer, auditor | `assets/p15-rule-detail-after-preparer-1440x1000.png`, `assets/p15-rule-detail-after-auditor-1440x1000.png` | Implemented at `063f605` and `8fac975`; not conforming (structural shell + dynamic values) |
| F02 region analysis | none (existing captures) | `assets/f02-trace-page-v3-1440x1000.png` vs `approved-renders/cfg/F02.png` | Sidebar 10.32%, top bar 10.51%, content 5.58% over threshold. Shell dominates. |
| P16/P17/P19 list captures | preparer | batch run (see below) | Captured; approved screen state to be confirmed |
| P18 reward list | preparer | batch run | Captured, but the approved P18 is the Reward rule editor, so the comparison is invalid |

## Batch run (one login, 4 frames, 12 s after login)
- P17 commission list captured (rows 3); P18 reward list captured (rows 4); P19 products captured (rows 9); P16 limit catalogue captured (rows 3). Captures are in `/tmp/vis3/batch`, not yet published.

## Shell finding (common to all frames)
Every compared frame (P15, P16–P19, N02, N03, N04, N09) differs by about 10–12% in the sidebar and top bar. The approved frames use a narrow dark rail with a separate sidebar and a top bar with a search field and a "PROPOSED · SYNTHETIC DATA" badge. The implemented shell differs in width, typography and order. This is one shared correction, not a per-frame fix. Not implemented in this checkpoint: it changes every screen and needs review.

## Pending (resume here)
1. P18: capture the Reward rule editor through the existing "New reward rule" action as the preparer, without submitting. Compare with `approved-renders/proposed/P18.png`. The approved "Shared independent-review pattern" button is an unsupported control; record it as a design limitation.
2. P17: confirm whether the approved frame is the commission editor or the list; capture the matching state; compare the full page.
3. P16: confirm the approved state (limit profile editor vs list) and capture it.
4. P19: confirm the approved state (product apply panel) and capture it.
5. P20/P21: read-only read-back of the governed rule state; then the authorization request. No activation.
6. N01–N25: group by role and shared component; capture per role; no real notification is sent.
7. Signed-out accessibility check and Drive publication after the captures are reviewed.

## Counts (168 frames)
Unchanged in this checkpoint: layout conform 0; partial 57; visually unverified 43; not assessed 68. No frame is newly classed as conforming.
