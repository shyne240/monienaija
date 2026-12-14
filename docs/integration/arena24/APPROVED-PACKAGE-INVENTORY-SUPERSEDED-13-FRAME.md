# ARENA 24 — approved package inventory (CORRECTED)

**This file replaces the earlier 13-frame reconciliation, which was scoped against the superseded
comparison checkpoint (`design-proposals/arena24/`) and was therefore wrong about the size and the
completeness of the approved package.** The superseded file is preserved as
`APPROVED-PACKAGE-INVENTORY-SUPERSEDED-13-FRAME.md` for traceability; its per-frame notes on the 13
Arena proposal frames remain true about *those thirteen frames* and are still used below.

## 1. Verified retrieval (step 1 of the corrected directive)

All package artifacts were retrieved anonymously and parsed. Nothing failed; nothing was inferred.

| Artifact | Drive ID | Retrieved | Local |
|---|---|---|---|
| START-HERE.txt | `1qeQoRM584gc4RdqU4bN8udRWOwnsZ9a-` | text | read |
| IMPLEMENTATION-HANDOFF.txt | `1QAWe8W_6pg1jAeOcZPDJAWxRThe6A0kD` | text | read |
| DESIGN-COVERAGE.csv | `1i-Mln_s08eiHc94lAhmcLS_Hoj5JSRo1` | **168 rows** | `google_drive/` |
| WORKSPACE-STATE-SPECIFICATION.csv | `15MCouwelxjHB--QZFs2wNawVp_mLZikG` | **168 rows** | `google_drive/` |
| MonieNaija-Complete-Admin-Web-Design.pdf | `1GF8slRO3cuzCs64m-ri5VuYW8CBps4gQ` | 306 pages | folder |
| Module PDFs (14) | folder `1_VxVal5qe-S12Et5uXiPePLk6I8oykLg` | 14 files | downloaded |
| Full-Size-Design-Screens.zip | `1_zUt-Ml9V5MF39ZOCMo9hdCRChA9e7WB` | **206 PNGs** (175 proposed + accepted dashboards + retained foundations) | `/tmp/screens` |

**Frame count verified three ways, agreeing:**

- `DESIGN-COVERAGE.csv` parses to exactly **168** data rows.
- `WORKSPACE-STATE-SPECIFICATION.csv` parses to exactly **168** rows (same frame IDs — every frame
  carries a state specification).
- START-HERE.txt states "168 new/revised frames + 21 retained primary frames".

The package is the 168-frame package. The earlier "13 frames" figure was the count of *selected
Arena proposal comparison frames* that the package itself maps — not the package.

## 2. The complete inventory, by module

`DESIGN-COVERAGE.csv` is the authoritative per-frame list. Distribution:

| Module | Frames | Frame IDs |
|---|---|---|
| Customers | 31 | U03 C01–C29 (with C20–C29 added in the revised set) |
| Administration | 29 | W06–W08, N01–N25 |
| Agents | 27 | G01–G27 excluding G20–G27 duplications; incl. funding G08–G13, G16, G18–G21 |
| Pricing | 21 | P01–P21 |
| Finance | 17 | F01–F19 |
| Access | 10 | U01 U02 W01–W05 W09 W10 W12 |
| Risk & identity | 10 | K01–K10 |
| Support | 10 | S01–S10 |
| Shared states | 8 | X01–X08 |
| Institutions | 5 | I01–I05 |

Every frame has: a title, a module, an intended role, a `keep`/`improve`/`dependency` note, and a
full nine-state specification (loading, empty, denied, validation, dependency-unavailable,
uncertain-write, stale-conflict, unsaved, saved-result) in `WORKSPACE-STATE-SPECIFICATION.csv`.

## 3. Correction to dependency #1 — withdrawn

The previous dependency list carried:

> **#1 Approved screen designs for pricing, commissions, rewards, limits, finance, ledger,
> reconciliation, compliance/KYC, support, notifications, administration** — *"The pack contains
> none; inventing them would fabricate approved design."*

**This dependency is withdrawn as factually false.** All eleven modules are designed: 21 Pricing,
17 Finance, 10 Risk & identity, 10 Support, 29 Administration frames, plus Access and Institutions.
They were not absent — they were simply outside the superseded checkpoint this work had been scoped
against.

The remaining dependencies (#2–#6 from the earlier list) are **retained**, because each is a genuine
backend/authority gap evidenced in the code rather than a missing design. They are restated in §5
below alongside the contract dependencies the handoff itself names.

## 4. What is already implemented against the 168-frame package

Mapping is by destination and workflow, not by screenshot identity. Column meanings:

- **conforms** — the destination exists and matches the frame's structure and safeguards.
- **partial** — the destination exists with correct data handling, but the frame's presentation,
  tab set, or state patterns are not adopted.
- **absent** — no implementation.

### Pricing (21 frames)

| Frame | Status | Note |
|---|---|---|
| P01 Products & service configuration | **partial** | `CommercialRulesScreen` Products tab exists with real catalogue, filters, pagination and detail drawer. Missing: frame's search+2-filter bar, business-name rows with state pills and dependency chips, right-hand "Configuration workflow" card, "Enabled does not mean fully configured" callout, breadcrumb, preview footer |
| P02 Fee rules | **partial** | Fee tab exists; same presentation gap |
| P08 Commission rules | **partial** | Commission tab exists; same gap |
| P09 Reward rules | **partial** | Reward tab exists (+ `RewardProposalPanel`) |
| P03 Commercial rule details | **partial** | "View details" drawer exists |
| P04 Prepare a commercial change | **partial** | `CommercialAuthoringDrawer` exists over the governed proposal contract |
| P05 Review the commercial proposal | **partial** | Approval review exists in approvals workspace |
| P06 Apply approved commercial change | **partial** | Apply/execute route exists |
| P07 Commercial change applied | **partial** | Receipt state exists |
| P10 Limit catalogue | **partial** | Limits tab + `LimitAssignmentScreen` |
| P11 Limit assignments | **partial** | Exists |
| P12 Limit usage & reservations | **partial** | `limit-diagnostics-contract.ts` |
| P13 Review limit assignment | **partial** | Exists |
| P14 Limit assignment recorded | **partial** | Exists |
| P15 Reopened applied fee version | **partial** | Reopen path exists |
| P16 Configure a limit profile | **absent** | Conditional layout; policy values must come from approved configuration |
| P17–P19 Commission/Reward/Product editors | **partial** | `commission-operator-form.ts`, `reward-operator-form.ts`, `fee-operator-form.ts` exist |
| P20–P21 Commission/Reward rule details | **partial** | Drawer exists |

### Previously completed against the superseded checkpoint (retained — do not redo)

- A1/A2/M1 (Customer search, Customer 360, 390px) — implemented; M1 re-verified at 390px.
- B1/B2/B3 → now G08/G09 — Prepare Agent funding, review before submission. Real-backend integrated.
- B4 → now G10 — Funding request submitted (`bea6851`).
- B5 → now X03/G11 denied state (`b15db73`).
- C1 → now G21 — Funding approvals inbox. Real-backend integrated.
- C2 → now G11 — Independently review funding (`3a87754`). Real-backend integrated.
- C3 → now G12/G13 — Approved → execute → executed. Persisted, journal-verified.
- Shared states X01–X08 — adopted as shared components in Slice A; each frame's state is specified
  in `WORKSPACE-STATE-SPECIFICATION.csv` and must be checked per destination.

## 5. Genuine dependencies retained (backend/authority, not design)

| # | Dependency | Owner | Evidence in code |
|---|---|---|---|
| 2 | Read contract for Agent class funding capability | Product + API | B1/G08 cannot pre-check the rule the API enforces at submission |
| 3 | Read contract for wallet attribution | Product + API | The only attribution read needs a customer-facing scope on another resource |
| 4 | `agent.view` for FINANCE_CONTROLLER, or a name-bearing projection on the funding queue | Product + security | G11 cannot show a business name to the checker |
| 5 | Global maker request list | Product + API | G10's "requests you prepared" exists only per-Agent |
| 6 | Fee/commission pricing contract reachable at prepare time | Product + API | G09/B2 shows "not estimated" instead of guessing |
| 7 | Exact write contracts for C15/C16/C23 (customer class), I05 (institution create), K09 (tier policy), K10 (KYC provider), P16 (limit profile) | Product + API | The pack marks these **conditional layouts**; no schema/authority supplied. Implement as honest unavailable states |
| 8 | Staff directory for support assignee selection | Product + API | S01 must not show a fake staff list |

Dependencies 7 and 8 are named by the handoff itself ("Conditional positive layout only: original
absent, policy/DTO not approved"; "Assignee selection requires an authorized source; no fake staff
directory").

## 6. Execution order being followed

Per handoff §Execution order and the corrected directive:

1. ✅ Source/dependency reconciliation (this file).
2. Shared navigation/components — largely present; corrected for §4 regrouping.
3. One complete Customer journey (C01→C02→C29→C18→C20).
4. Agent journeys incl. funding — **done and persisted**; extend to G01–G07, G14–G27.
5. Commercial configuration → finance investigation/reversal → risk → support → notifications →
   administration.

Work proceeds module by module with implement → verify → commit → crosswalk → publish.
