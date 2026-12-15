# ARENA 24 — P18 and P19 closeout (through the owning workflows)

## P18 reward editor
Recovered outcome of the aborted run (persisted records only, no new write):
- Request `5b581dc7-c2cd-415d-a805-2c7ce3063436` (REWARD_RULE_CREATE, CASHBACK, 0.15%, effective 2026-12-29), requested 11:39:11 UTC by the preparer session.
- Approved 11:39:18 by the controller principal `…287e947a…`, a different principal and session from the requester.
- Consumed 11:39:20. Created reward rule `9672aaf5-b575-40bd-ab40-89e6bc33aa71`, version 1, created by the controller principal.
- The maker's proposal list shows this request as "Applied — rule saved".

Fresh complete run (`/tmp/p18r/p18fresh.cjs`):
| Step | Result |
|---|---|
| Page composition | Heading present, side panel present, no dialog |
| Refusal attempt (review with no reason) | Zero writes. No alert text captured, so no validation message is claimed |
| Maker submit | `POST /internal/reward-rules -> 201`. Receipt: "Your proposal is with an independent Finance Controller", reference `cb616304-f580-4f76-9457-ad9bd09ffdad` (`assets/p18-maker-receipt-page-1440.png`) |
| Controller approve | `POST …/approvals/cb616304…/approve -> 201` |
| Controller execute | `POST /internal/reward-rules/changes/cb616304…/execute-create -> 201` |
| Reopened | Row `9b843099-8349-473c-823b-114c04638da9`, effective 2026-12-30, "Not applied yet: starts later" |

## P19 product configuration
Trace: Products → row "View details" → "Propose a governed change" (product.modify). Applying an approved product change is in the Products tab's "Approved change · apply" panel, not in the Approvals inbox. The inbox full evaluation states that "the owning workflow must execute the approved change".

Run (`/tmp/p19r/p19run.cjs`, `p19apply2.cjs`, `reopenP19.cjs`):
| Step | Result |
|---|---|
| Editor opened by normal navigation | Page heading, side panel, no dialog |
| S1 editor held at loaded version 3 | — |
| S2 submit (page run) | `PATCH /internal/products/CUSTOMER_FUNDING -> 200` (request `1e3e516e…`, version 3). Receipt text not captured |
| S1 submit after S2 (stale editor) | `PATCH … -> 200` (request `055804de…`, version 3). This was not stale at request time, because the version had not yet advanced |
| Controller approve 1e3e516e | `POST …/approve -> 201` |
| Controller apply 1e3e516e (Products tab panel) | `POST /internal/products/changes/1e3e516e…/execute-modify -> 200`, "Commercial change applied" |
| Controller approve 055804de | `POST …/approve -> 201` |
| Controller apply 055804de (now stale, v3 vs v4) | `POST …/execute-modify -> 409`. Alert: "The server refused this application (for example, the record changed since approval). The approval is still open." (`assets/p19-stale-refusal-409-1440.png`) |
| Reopened product | Version 4, description "P19 page run: synthetic description, configuration only." (`assets/p19-reopened-product-v4-1440.png`) |

Notes:
- The stale case was not planned as a true stale request at submit time. The second request carried the same version as the first, and the stale refusal happened at application, which matches the backend contract (`execute-modify` checks the version).
- Two approvals were left open after this run: `b4302554…` (earlier probe, approved and unconsumed, pre-existing) and `055804de…` (refused, still approved). Neither was executed again.
