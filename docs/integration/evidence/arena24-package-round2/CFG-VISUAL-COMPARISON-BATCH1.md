# C/F/G visual comparison: batch 1 (partial)

Status: partial. Not a conformance claim. Viewport 1440x1000.

Reference: approved renders extracted from `google_drive/MonieNaija-Full-Size-Design-Screens.zip` (`proposed/C01..G01`, 74 frames), kept local in `approved-renders/cfg/` (not committed, 9.1 MB). Checksums are the zip member CRCs.

Live captures: read-only, navigation clicks only, zero writes recorded. Fixture roles logged in successfully (customer-service, agent-network-manager, operations, finance-preparer).

## G01 Agent directory vs live Agent network

| Element | G01 approved | Live (agent-network-manager) | Result |
|---|---|---|---|
| Shell | dark icon rail, side nav with "AGENTS" group, "CONFIGURED ACCESS" footer | different sidebar grouping, "MonieNaija One" header, no configured-access footer | differs |
| Page | "Agent network" with directory search, status and scope filters, agent table with Open Agent | "Who are you funding?" funding and defunding view under the same heading | differs |
| Top actions | "New onboarding application" button | not present on this view | differs |
| Footer banner | "COMPLETE ADMIN DESIGN · G01 · NOT IMPLEMENTED" | none | expected (design marker) |

Conclusion: G01 is not conforming. The live Agent directory tab did not render the G01 table in this capture; the live tab shows the funding view. Recorded as a layout gap, not a permission issue. No endpoint or permission was added.

Screenshots: `/tmp/vis2/anm-agents-network-1440.png`, `/tmp/vis2/anm-agent-directory-1440.png` (outside the repo).

## Remaining in batch 1

- C01 and C15 (customer-service directory and classes): live captures exist at `/tmp/vis2/cs-*.png`. Not compared yet.
- F01 and F02 (operations transaction history): capture at `/tmp/vis2/ops-transaction-history-1440.png`. Not compared yet.
- P20 and P21 are approved renders for pricing; not in this batch.
