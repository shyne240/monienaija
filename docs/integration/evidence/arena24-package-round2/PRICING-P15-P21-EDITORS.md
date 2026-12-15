# Pricing P15–P21 — editors, details and read-back

Branch `arena/2e7ff539-monienaija`. Local only. Test database 5433, API 3100, admin-web 5185. Synthetic records only. No production change, no provider call, no real message.

## Governed chains (supported API routes; no direct rule-row inserts)

| Record | Maker (FINANCE_PREPARER) | Self-approve | Checker approve (FINANCE_CONTROLLER) | Execute | Replay | Result |
|---|---|---|---|---|---|---|
| Commission rule (P17/P20) | `POST /internal/commission-rules` → approval `db4eba30-7259-40bb-b59d-7e209f5078fa` (201) | 403 `ROLE_MISSING` | 201 | `execute-create` 201 | 409 consumed | rule `23d499ed-7a28-4ed6-ab73-8e8aa4ca0c32` |
| Reward rule (P18/P21) | `POST /internal/reward-rules` → approval `9e9b59df-0b53-4c10-9918-eb6028940f2a` (201) | 403 `ROLE_MISSING` | 201 | `execute-create` 201 | 409 consumed | rule `275cadf0-d509-4ca7-bc59-50d8abc6a3ca` |
| Product description (P19) | `PATCH /internal/products/CUSTOMER_FUNDING` (version 1) → approval `4ad82860-c80f-4bf8-aed4-c93e856e0890` (200) | 403 | 201 | `execute-modify` 200, version 1→2 | 409 consumed | description changed; status, enabled and configuration unchanged |
| Stale product change (P19 refusal) | `PATCH` with version 1 after bump → approval `b4302554-39e2-4aa9-b10d-f23b7e7ec2d1` (200) | — | 201 | `execute-modify` **409 "Version conflict — stale version"** | — | product stays at version 2 |

Refusals recorded in the same run:
- A commission maker request for an Agent target by FINANCE_PREPARER returns 404 `Commission agent unavailable` (no scope for that Agent). The rule was therefore created as a PLATFORM-recipient rule with no target.

Scripts: `tools/governed-chain-api.py`, `tools/maker_comm.py`, `tools/check_comm.py`, `tools/exec_comm.py`, `tools/reward.py`, `tools/p19.py`.

## Details drawers (P20/P21)
Reopened after a fresh login (`tools/p20-p21-details-read.cjs`). Gaps implemented before this check:
- The reward drawer had no effective window, priority or active flag. It now shows them, with Lagos and UTC labels (`RewardWindowTerms`, `components/RewardTerms.tsx`).
- Both drawers now show the rule ID.
- Commission reopened: `Configured commission · v1`, Platform, no specific target, Percentage, Transaction fee only, `0.25%`, priority 10, active Yes, `2026-12-16 01:00 WAT (Lagos)` / `2026-12-16 00:00 UTC`, open-ended.
- Reward reopened: `Saved reward rule · v1`, Wallet Transfer, Customer, Cashback, Percentage, Fee, `0.1%`, untargeted, priority 10, active Yes, same instants.
- Captures: `assets/p20-commission-details-reopened-1440.png`, `assets/p21-reward-details-reopened-1440.png`.
- Not verified: rule-type identity in the authoring drawer (not driven).
- Tests: `apps/admin-web/__tests__/arena24-p21-reward-window-details.test.tsx` (2/2). Commercial, reward, commission, fee and applied-fee suites: 16 suites, 190 tests passing.

## P15 — reopened fee rule compared with the approved proposal
| Item | Value |
|---|---|
| Approval (FEE_RULE_CREATE, CONSUMED) | `9b315053-10ff-4d86-9a01-048e519ab7f0`, consumed 2026-12-14T21:42:17.631Z |
| Rule row | `b7e11b94-eb96-4bc6-b0aa-175416d29f61`, WALLET_TRANSFER, NGN |
| Row created_at | 2026-12-14T21:42:17.631Z (same instant as the approval consumption) |
| Effective from (inclusive) | 2026-12-15T08:00:00Z = 2026-12-15 09:00 WAT (Lagos) |
| Effective until | open-ended |
| Flat fee | 2500 minor units = ₦25.00 |
| Rate | 50 bps = 0.50% |
| Priority / active | 0 / Yes |
| Version | 1 |

**Version 1 explained.** It is the rule-row optimistic-lock version (`fee_rules.version`), set to 1 when the row is created by the consumed approval. It is not the approval's identity and not a template version. Three other `FEE_RULE_CREATE` approvals with the same fingerprint (`1f876953…`, `67eadb4a…`, `b2712407…`) are still REQUESTED. They are earlier disposable attempts that were never executed, so they produced no extra rule rows.

The fee list now shows naira and percentages (`Flat fee ₦25.00`, `Rate 0.50%`). Raw minor units and bps remain in the stored-fields disclosure and at the API boundary. Capture: `assets/p15-fee-readback-wallet-1440.png`.

## P17 and P18 editors (not browser-driven)
The authoring drawers were not exercised in the browser. Each governed chain above ran through the supported API against the real backend. The browser editor remains a dependency for a later round.

## P19 product configuration
The product catalogue has two governed contracts. This round exercised `product.modify` (`PATCH /internal/products/:code`), which covers name, description, status, enabled and configuration status. The Products editor drawer ("Propose a governed change", `#authoring-description`, `#authoring-reason`) submits this maker request. Browser run this round: the maker drawer sent `PATCH /internal/products/CUSTOMER_FUNDING` (200) → approval `a27f51ed-5fa3-4622-8638-51e1de307bea` REQUESTED; checker approve (201) → APPROVED; the Approvals inbox under the APPROVED filter then showed the execute action, and the execute was performed in the UI → CONSUMED at 2026-12-15T11:04:44Z; product version 2→3, description changed, status, enabled and configuration unchanged. The earlier missing-from-DOM observation was caused by the inbox list filter, not by the approval: the item is listed only under APPROVED and was consumed by the time of the second check. The stale-version refusal is recorded above. Product-governance records (`product.governance`, `/internal/product-governance/records`) are a separate contract and were not exercised.

## Dependencies recorded
- Agent-target commission and reward rules need a FINANCE_PREPARER scope that includes the Agent. Not granted here.
- Authoring-drawer browser runs for P17, P18, P20 and P21.
- P19 browser run is complete for the description change; other `product.modify` fields (status, enabled, configuration) are not exercised in the browser.

## P15 operational status (date window and active flag)
The date window and the active flag are separate facts. The fee list shows "Date window (dates only)" and "Operational status (flag and dates)" side by side. A rule is applied only when its flag is on and its window contains the instant.

Browser read (`/tmp/p15/combos-browser.cjs`, read-only, WRITES []), with four rows on the disposable DB:
| Row | Flag | Date window | Operational status |
|---|---|---|---|
| Real WALLET_TRANSFER rule `b7e11b94-…` | Yes | In window | Active and in date window |
| SYNTHETIC-P15-FIXTURE scheduled | Yes | Scheduled | Not applied yet: starts later |
| SYNTHETIC-P15-FIXTURE in window, flag off | No | In window | Not applied: flag off |
| SYNTHETIC-P15-FIXTURE ended | Yes | Ended | Not applied: window ended |

The three fixtures are direct DB rows labelled `SYNTHETIC-P15-FIXTURE`, not governed writes. Screenshot: `assets/p15-operational-combinations-1440.png`.

## Approved-versus-rendered comparison (P15/P16, this round)
- **Reference available:** the approved package contains the written frame row (`package/DESIGN-COVERAGE.csv`) and the state specification (`package/WORKSPACE-STATE-SPECIFICATION.csv`). It contains no rendered approved image for P15–P21. The images under `docs/admin-m2` and `docs/admin-one` are earlier implementation captures, not approved frames, so they are not used as the reference.
- **Contract limitation (justified):** a pixel comparison to an approved image is not possible from the repository. The comparison is therefore against the written keep/improve/dependency text and the X01–X08 state rules.
- **P15 against its row** ("Recorded minor-unit and basis-point precision; reopened applied rule shows the new saved version"): met for precision and reopen. The window label now states eligibility only ("Active and in date window"). Transaction selection needs resolver or transaction evidence, which this list does not read.
- **P16 against its row** ("UI proposal over inspected limit catalogue controller; policy values from owner-approved configuration"): profile create and edit use the controller; the UI does not invent policy values; the rule count comes from the registry total and never sets configuration status.
- **Still open for P15/P16:** rendering against an approved image is not possible until such an image exists in the approved package.
