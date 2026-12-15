# ARENA 24 P17–P18 editor page composition and browser acceptance

Approved references: `approved-renders/P17.png` (commission rule editor) and `approved-renders/P18.png` (reward rule editor).

## Implemented composition
- Commission, reward and product authoring now render as a page (`presentation="page"`), not a dialog.
- Breadcrumb `Pricing / <editor>`, H1 title, lede, and a "Back to rules" control.
- Two columns: left "rule-specific draft" (stage strip, form, review, receipt, history), right side column holding the "After application" panel.
- The after-application panel is outside the form, so it remains visible during review.
- Fee authoring keeps its existing drawer, and limit profile editing keeps its drawer.

## Browser acceptance (page composition, disposable DB)
| Step | Result | Evidence |
|---|---|---|
| P17 prepare | Page heading, side panel present, no dialog | `assets/p17-page-prepare-1440.png` |
| P17 review (exact payload) | Platform, 0.30%, effective 2026-12-28 09:00 WAT shown | `assets/p17-page-review-1440.png` |
| P17 submit | `POST /internal/commission-rules -> 201`, "Proposal recorded" | `/tmp/p17p/maker.json` |
| P17 controller approve | `POST …/approvals/df50a279…/approve -> 201` | `/tmp/p17p/checker.json` |
| P17 apply | `POST /internal/commission-rules/changes/df50a279…/execute-create -> 201` | `/tmp/p17p/checker.json` |
| P17 reopened | Rule saved, "Not applied yet: starts later", rule `bbf99025-ed78-494f-8f22-14d6236b5914` | `assets/p17-page-reopened-0.30-1440.png` |
| P18 prepare, review, submit | Page composition used. Maker receipt values were not captured, because the script aborted before writing output | — |
| P18 controller approve and execute | Run in the same script; the registry confirms the saved rule | — |
| P18 reopened | Row `9672aaf5-b575-40bd-ab40-89e6bc33aa71`, CASHBACK, NGN, PERCENTAGE, FEE, effective 2026-12-29, "Not applied yet: starts later" | `assets/p18-page-reopened-1440.png` |

## Not done in this round
- P19 product editor page: the Products tab in this view exposes no product edit entry that I could locate (`/tmp/p17p/p19probe.json`), so the P19 page composition is not browser-accepted here. Earlier P19 governed change `4ad82860…` / `a27f51ed…` remains the evidence on the earlier surface.
- P18 maker receipt and the explicit refusal path on the page were not recorded this round.
- P15/P16/P20/P21 remaining composition differences: not re-assessed in this round.
- "Save preview" and the "Shared independent-review pattern" control remain not implemented, because no backend contract exists for them.
