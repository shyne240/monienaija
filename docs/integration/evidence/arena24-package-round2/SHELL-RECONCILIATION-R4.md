# Shared shell reconciliation (round 4)

Scope: one shared visual correction in `apps/admin-web/src/screens/authenticated/one-shell.css`. Separate commit for review. Reversible by restoring the two lines.

## Measured geometry (1440×1000, pixel scan; analysis only)
| Item | Approved | Implemented before | Implemented after |
|---|---|---|---|
| Icon rail edge | x = 64 | x = 72 | x = 64 |
| Sidebar edge (border) | x = 267 | x = 279 | x = 266–267 |
| Top bar | ≈ 61 px | 64 px (grid row) | 64 px (unchanged, not corrected) |

## Change
- `.mn-shell` grid at ≥1024px: 280px → 267px (rail 64 + sidebar 203).
- `.mn-shell__sidebar` grid at ≥1024px: 72px rail → 64px rail.
- Collapsed shell (72px) and mobile/drawer layouts unchanged.

## Region difference (sidebar x<280; top bar y<64; content), threshold 24, same frame size
| Frame | Sidebar before → after | Top bar before → after | Content before → after |
|---|---|---|---|
| P16 limit catalogue | 10.13 → 6.88 | 11.11 → 11.16 | 8.25 → 8.26 |
| P17 commission list | 10.14 → 6.89 | 11.12 → 11.16 | 8.47 → 8.47 |
| P18 reward list (list only, see note) | 10.12 → 6.88 | 11.12 → 11.16 | 8.42 → 8.40 |
| P19 products | 10.10 → 6.86 | 11.12 → 11.16 | 8.49 → 8.49 |

Note: the P18 row compares the registry list, not the approved reward rule editor; withdrawn from conformance.

## Classification of the remaining differences
- Geometry (sidebar/rail): corrected; residual sidebar difference is typography and item text.
- Typography / font availability: the design token resolves to `system-ui` stack; no Inter font is loaded and none is installed in this sandbox. Environmental and an owner decision (adding a font package is a dependency change, not made here).
- Dynamic identity and environment: top-bar user block shows the signed-in role ("FINANCE PREPARER") versus the approved "Demo operator"; the approved "PROPOSED · SYNTHETIC DATA" badge and "Authorised commercial maker" sub-label are design-state labels, not production shell content. Not added.
- Search placeholder: "Search customers and workspaces…" versus approved "Find in permitted workspaces… Ctrl K". Wording is product-owned; left unchanged.
- Information architecture: approved frames show a Pricing-only sub-nav inside the sidebar; the implemented shell shows the global role-filtered navigation. This is an IA difference and is not corrected by CSS. Navigation functionality and permission filtering are unchanged.
- Top bar height: 64 px implemented versus ≈61 px approved; not changed (affects every screen; needs review).

## Regression checks
- jest: m1-shell (16), m1-shell-sidebar-scroll-n01, g01-agent-directory-layout, transaction-history-link-navigation: 32/32 pass.
- Captures: `assets/shell-before-*` and `assets/shell-after-*` for Transaction History, Notifications, Fee rules (super-admin) and Commission rules, Products (finance-preparer).

## Not claimed
No frame is newly classed as conforming by this change. Visual conformance remains separate from functional acceptance.
