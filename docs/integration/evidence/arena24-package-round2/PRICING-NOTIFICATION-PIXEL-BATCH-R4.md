# Pricing and notification pixel comparison batch (round 4)

Status: comparisons run; material differences found; implementation of the differences NOT completed in this batch. No frame is described as conforming.

Method: approved frames from `google_drive/MonieNaija-Full-Size-Design-Screens.zip` (`proposed/<ID>.png`, 1440×1000), compared with existing live captures in `assets/` using `tools/pixel-compare.py` at threshold 24. Captures were taken earlier from the live stack under normal navigation (read-only or previously recorded). Metrics are whole-frame and include shell chrome, so they are not a conformance measure on their own.

## Results

| Frame | Live capture | Mean abs channel diff | Pixels over threshold | Changed bbox |
|---|---|---|---|---|
| P15 | `p15-fee-readback-wallet-1440.png` | 15.674 | 10.831% | full frame |
| P16 | `p16-profile-rule-summary-1440.png` | 26.058 | 38.156% | full frame |
| P18 | `p18-page-reopened-1440.png` | 26.779 | 43.461% | full frame |
| P19 | `p19-products-read-1440.png` | 16.350 | 10.802% | full frame |
| N02 | `n02-events-1440-fixed.png` | 18.228 | 11.466% | full frame |
| N03 | `n03-preview.png` | 19.417 | 12.851% | full frame |
| N04 | `n04-email-preview.png` | 20.441 | 13.777% | full frame |
| N09 | `n09-deliveries-live.png` | 18.250 | 11.471% | full frame |

P17 is not in this table: its capture is 1440×2412 and needs a matching full-page approved comparison first.
P20 and P21: no live capture exists. Not compared.

## Material differences (visual review)

P15 (approved "Commercial rule details", Fees tab):
- Approved: a rule-detail card ("Fee demo rule · version 4") with a separate "Exact API conversion" side card, a Products/Fees/Commissions/Rewards/Limits/Assignments tab strip, and a narrow pricing sub-nav. Sample values are marked illustrative.
- Implemented: a "Fee rules" registry with product/currency/active-flag filters, a "Configuration workflow" card, and an effective-fee preview. Full workforce-console navigation.
- Difference is compositional (detail vs registry), not only chrome. Material.
- The approved "Prepare governed change" control has no supported backend action in this build. Record as a design limitation. Do not implement it as a working control.
- Approved sample values (₦25 flat, 0.50%) must not become default production pricing. The implementation correctly shows "No policy invented".

P16, P18: difference above 38% of pixels, with the same full-frame pattern. These need a review of the composition before any conformance claim.
P19, N02, N03, N04, N09: 10–14% of pixels over threshold. Full-frame changes indicate shell and typography differences. Each needs a side-by-side review before it is called a material or non-material difference.

## Not done in this batch

- Implementing the P15 detail composition (approved two-column rule detail with exact conversion card and tab strip). This is the next material change.
- P16/P18 composition review, P19 review, N-frame side-by-side review.
- P17 full-page comparison; P20/P21 captures.
- Browser verification of P20/P21 needs a governed rule created through a proposal. That has not been authorised.

## Layout status

All compared frames stay `visual-unverified` for conformance, with partial composition differences recorded above. Visual conformance is separate from functional acceptance.
