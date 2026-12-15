# ARENA 24 — consolidated UAT record (Pricing closeout)

Scope: Pricing rows used in this round. Environment: disposable test database on port 5433, synthetic data only, local admin sessions. Nothing here is live-provider acceptance. Simulated and fixture evidence is labelled as such.

Revision key: `24e997c` = P17/P18 page composition and tests; `c1a3e45` = P18/P19 closeout and conformance overlay; `e9e1aa0` = index Drive link. Revisions are the commit that holds the code or evidence the row relies on.

| # | Use case | Expected result | Actual result | Outcome | Evidence type | Revision | Remaining gaps |
|---|---|---|---|---|---|---|---|
| 1 | P17 commission page: prepare → review exact payload → submit | Page composition, exact payload shown, one governed request | Page heading and side panel present, no dialog. Review shows Platform, 0.30%, effective 2026-12-28 09:00 WAT. Submit `POST /internal/commission-rules -> 201` | Pass | Real backend, browser, disposable DB, synthetic | 24e997c | Visual comparison with `approved-renders/P17.png` not done |
| 2 | P17 controller approve and apply | Approval recorded by an independent controller; create executed once | Approve `…/approve -> 201`; `execute-create -> 201` | Pass | Real backend, browser, disposable DB | 24e997c | None for the flow |
| 3 | P17 reopened result | Saved rule visible with server state | Rule `bbf99025-ed78-494f-8f22-14d6236b5914`, 0.30%, "Not applied yet: starts later" | Pass | Real backend, browser read | 24e997c | None |
| 4 | P17 agent-recipient proposal | Refusal at the form, or server refusal | Not a refusal. Proposal accepted `POST /internal/commission-rules -> 201`, then rejected by the controller. The earlier probe was not a server-side refusal | Recorded, not a refusal test | Real backend, browser | earlier `d73b926b` chain | No clean refusal test for the Agent recipient on the page |
| 5 | P18 aborted run recovered without a new write | Persisted records prove the outcome | Request `5b581dc7…` requested by the preparer session, approved 11:39:18 by a different principal, consumed 11:39:20, rule `9672aaf5…` version 1. Maker list shows "Applied — rule saved" | Pass (from records) | Real backend, database read, disposable DB | c1a3e45 | Maker receipt text for that run was never captured |
| 6 | P18 fresh complete run | Receipt, independent approval and execute, reopened row | Receipt "Your proposal is with an independent Finance Controller" (`cb616304…`). Approve 201, `execute-create` 201. Reopened `9b843099…`, effective 2026-12-30 | Pass | Real backend, browser, disposable DB | c1a3e45 | Refusal attempt (no reason) produced no captured alert, so no validation message is claimed |
| 7 | P19 product configuration: normal navigation to the editor | Products → row details → Propose a governed change | Editor reached, page composition present | Pass | Real backend, browser | c1a3e45 | Maker receipt text not captured. Request sent as `PATCH … -> 200` |
| 8 | P19 apply through the owning workflow | Approved change applied once through the Products apply panel | `execute-modify -> 200`, "Commercial change applied", product version 4 with the page-run description | Pass | Real backend, browser, disposable DB | c1a3e45 | None for this flow |
| 9 | P19 stale-version application | Refused by the version check, approval stays open | `execute-modify -> 409`. Alert: "The server refused this application (for example, the record changed since approval). The approval is still open." DB confirms `055804de…` APPROVED, unconsumed | Pass (refusal) | Real backend, browser, disposable DB | c1a3e45 | See rows 10–11 |
| 10 | Open approval `055804de…` (stale) | Withdraw or cancel if supported, otherwise let expire | Cancel is only for REQUESTED approvals by the requester. This approval is APPROVED, so no supported cancel path exists. It expires at 2026-12-15 12:04:13Z. Not replayed | Open, labelled stale | Database read | this record | Expires at 12:04:13Z. Not re-executed |
| 11 | Open approval `b4302554…` (earlier probe) | Withdraw or cancel if supported, otherwise let expire | Expired at 10:50:56Z. The stored status is still APPROVED: expiry is evaluated when read, not written back. Not replayed | Open, labelled expired | Database read | this record | Stored status not transitioned. Cancel not supported for APPROVED |
| 12 | P15 fee detail exact API conversion | Exact conversion shown from saved values | ₦25.00 = 2,500 kobo; 0.50% = 50 bps shown | Pass | Real backend, browser, read only | a500bfb | Renders show a side column; implementation is a drawer section |
| 13 | P16 profile editor actual-policy and separation callouts | Callouts present, no write | Present, `writes []` | Pass | Real backend, browser, read only | 87562fb / a500bfb | Side-column layout not reproduced |
| 14 | P20/P21 "No estimated policy" callout | Callout present on detail | Implemented. Not re-verified in the browser this round | Not verified in browser | Code only | a500bfb | Browser check and render comparison pending |
| 15 | "Save preview" control on P16 | Supported contract | No backend preview contract exists | Boundary, not implemented | Design contract | — | Documented limitation. Do not invent an endpoint |
| 16 | Shared independent-review pattern button | Supported contract | No backend contract for this control | Boundary, not implemented | Design contract | — | Documented limitation |

## Conformance status for C/F/G (layout axis)

- Verified conforming against an approved render: **0**.
- Claimed but visually unverified: **48** (40 C/F/G and 8 others). Approved renders exist in the archive for C, F and G (`proposed/Cxx`, `Fxx`, `Gxx`). No comparison is documented for any of them.
- Partial: 52. Not assessed: 68.
- API and browser acceptance rows are kept separately. Their outcomes are not changed by the layout correction.

## Not done in this record

- Visual batch against the approved C/F/G renders. The live screens for those frames need role logins that are not recorded in this session, so no comparison was made this round.
- Remaining P15/P16/P20/P21 composition differences were not re-assessed.
- Administration, Support, Risk, Institution and shared-state modules: not started.
- Notification management, across customers, agents and staff: still tracked, not started.
