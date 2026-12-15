# Approved render versus implementation: P15–P21

Approved references: `approved-renders/P15.png` … `P21.png` (from `MonieNaija-Full-Size-Design-Screens.zip`). Implementation captures: `/tmp/p17/*-impl-*-1440.png` (copied into `assets/` where referenced). Browser pass: `/tmp/p17/design-pass.cjs`, read-only, `writes: []`.

| Frame | Approved render elements | Implemented this round | Remaining difference |
|---|---|---|---|
| P15 Fee detail | Exact API conversion panel: "₦25.00 = 2,500 kobo", "0.50% = 50 basis points. Do not treat basis points as percent." | Added `FeeConversionNote` from saved `flat_fee_minor` and `percentage_bps` (browser: ₦25.00 = 2,500 kobo; 0.50% = 50 bps) | Approved uses a side column; implementation is a drawer section below the terms. "Prepare governed change" label differs from "Propose a governed change". Tax component not in the saved fee model (VAT shown as Not set). |
| P16 Profile editor | "Actual policy" panel (Function, Approval, Version, Verification); "Separate configuration and assignment" callout; "Save preview unavailable without approved values" | Added the Actual policy section and the separation callout (browser verified) | Side-column layout not reproduced (drawer). The disabled save-preview control is not added: there is no preview contract for profiles. |
| P17 Commission editor | Rule-specific draft; "After application" panel (Result, Effective state, Registry); "Exact payload before approval" callout | Added After application and exact-payload callouts for commission, reward and product authoring (browser verified, not submitted) | Shared independent-review pattern button not added. Field labels follow the existing commission contract, not the render's placeholder option text. |
| P18 Reward editor | Same as P17 with beneficiary and reward type | Same callouts for reward authoring | Same as P17. |
| P19 Product editor | Same as P17 with product display name, product code, scope, lifecycle | Same callouts for product authoring | Product code remains a canonical catalogue selection; no new product fields. |
| P20 Commission details | Recorded fields; "No estimated policy" panel; "Open rule-specific editor" | Added "No estimated policy" callout after the commission boundary note | Button label stays "Propose a governed change" in the footer; no new endpoint. |
| P21 Reward details | Same as P20 | Added "No estimated policy" callout after the reward boundary note | Same as P20. |

## Not closed this round
- P17–P19 browser submission and reopened-result acceptance through the governed chain were not re-run in this turn; the earlier chains (`d73b926b`, `4a9792a4`, `a27f51ed`) remain the evidence.
- "Shared independent-review pattern" and the disabled "Save preview" controls are not implemented: they need a preview or review contract that the repository does not have.
