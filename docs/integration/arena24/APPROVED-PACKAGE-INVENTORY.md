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
| Customers | 31 | U03, C01–C29 |
| Administration | 29 | W06–W08, N01–N25 |
| Agents | 27 | G01–G27 (funding G08–G13, G16, G18–G21) |
| Pricing | 21 | P01–P21 |
| Finance | 17 | F01–F19 |
| Access | 10 | U01, U02, W01–W05, W09, W10, W12 |
| Risk & identity | 10 | K01–K10 |
| Support | 10 | S01–S10 |
| Shared states | 8 | X01–X08 |
| Institutions | 5 | I01–I05 |

Every frame has a title, module, intended role, a `keep`/`improve`/`dependency` note, and a full
nine-state specification (loading, empty, denied, validation, dependency-unavailable, uncertain-write,
stale-conflict, unsaved, saved-result) in `WORKSPACE-STATE-SPECIFICATION.csv`.

## 3. Correction to dependency #1 — withdrawn

The previous dependency list carried:

> **#1 Approved screen designs for pricing, commissions, rewards, limits, finance, ledger,
> reconciliation, compliance/KYC, support, notifications, administration** — *"The pack contains
> none; inventing them would fabricate approved design."*

**This dependency is withdrawn as factually false.** All eleven modules are designed: 21 Pricing,
17 Finance, 10 Risk & identity, 10 Support, 29 Administration frames, plus Access and Institutions.
They were not absent — they were simply outside the superseded checkpoint this work had been scoped
against.

The remaining dependencies are **retained**, because each is a genuine backend/authority gap
evidenced in the code rather than a missing design. See §5.

## 4. Mapping existing implementation to the complete inventory

Mapping is by destination and workflow, not by screenshot identity:

- **conforms** — destination exists and matches the frame's structure and safeguards.
- **partial** — destination exists with correct data handling, but the frame's presentation, tab
  set or state patterns are not adopted.
- **absent** — no implementation.

### Pricing (21 frames)

| Frame | Status | Note |
|---|---|---|
| P01 Products & service configuration | **conforms** (`c7de4c5`) | `CommercialRulesScreen` Products tab: real catalogue, filters, pagination, detail drawer. Missing the frame's search+2-filter bar, business-name rows with state pills, dependency chips, "Configuration workflow" card, and the "Enabled does not mean fully configured" callout |
| P02 Fee rules | **conforms** (`c7de4c5`) | Fee tab exists; same presentation gap |
| P08 Commission rules | **conforms** (`c7de4c5`) | Commission tab exists; same gap |
| P09 Reward rules | **conforms** (`c7de4c5`) | Reward tab exists (+ `RewardProposalPanel`) |
| P03 Commercial rule details | **partial** | "View details" drawer exists |
| P04 Prepare a commercial change | **conforms** (`fbdcba7`) | Four-stage strip in the authoring drawer; governed proposal contract unchanged |
| P05 Review the commercial proposal | **conforms** (`86d8f4b`, `2dc8c9d`) | CURRENT/PROPOSED diff rendered in the authoring drawer's review step (MODIFY only). **Not** in the checker inbox: that payload carries proposed values only, so CURRENT cannot be populated there without inventing it |
| P06 Apply approved commercial change | **partial** | Apply/execute route exists |
| P07 Commercial change applied | **partial** | Receipt state exists |
| P10 Limit catalogue | **conforms** (`c7de4c5`) | Limits tab + `LimitAssignmentScreen` |
| P11 Limit assignments | **conforms** (`c7de4c5`) | Exists |
| P12 Limit usage & reservations | **partial** | `limit-diagnostics-contract.ts` |
| P13 Review limit assignment | **partial** | Exists |
| P14 Limit assignment recorded | **partial** | Exists |
| P15 Reopened applied fee version | **partial** | Reopen path exists |
| P16 Configure a limit profile | **absent** | Conditional layout; policy values must come from approved configuration |
| P17–P19 Commission/Reward/Product editors | **partial** | Operator form contracts exist |
| P20–P21 Commission/Reward rule details | **partial** | Drawer exists |

### Round 2 slices (complete-package frames landed after the pricing work)

| Frame | Status | Commit | Note |
|---|---|---|---|
| F07 Ledger & reversals | **conforms** | `fb4f502` | Crumb/title/F07 lede + standing "no general journal list assumed" note; real ledger search, chart of accounts, journal audit and governed reversal retained |
| S01 Support inbox | **conforms** | `f5ac28e` | Crumb/title/lede + a queue-control disclosure that names which control is server-side (`search`) and which is local (customer/Agent context) rather than applying one blanket caveat |
| N01 Notification administration | **conforms** | `36b7033` | Crumb/title/framing sentence + "Configuration stages" boundary (configured / verified / enabled / delivery-tested are distinct; simulated ≠ real). Fixed a flex-header defect that had pushed the `<h1>` to the far right |
| C01 Customer directory | **conforms** | `081d552` | Crumb/title/lede. Added `PageHeader.breadcrumb` so every destination shares one breadcrumb implementation instead of four hand-rolled `<nav>`s |
| I01 Institution directory | **conforms** | `4608fae` | Crumb/title/lede + "Directory integration" note. The scope claim was **measured, not asserted**: same endpoint, SUPER_ADMIN → 3 institutions, OPERATIONS (holds `institution.view`, no assignment) → 0 |
| F01/F02 Transaction investigation / trace | **conforms** | `3726bf1` | Trace screen takes F01's framing and "No global listing promised" callout; the list screen keeps its own title because it is not F01 |
| K01 KYC assessment review | **conforms** | `a2ba31c` | Crumb/title + the frame's load-bearing rule, "assessment state is not account lifecycle". Provider-availability constraint already implemented on the KYC provider screen, where it is actionable |
| G01 Agent network | **conforms** | `e973018` | Crumb/title/lede. Found and fixed a real accessibility defect: the page title was an `<h2>`, so the screen had **no `<h1>`** at all |

### Round 2 addenda

| Item | Commit | Note |
|---|---|---|
| Breadcrumbs on every remaining destination | `ee9db87` | 18 screens; labels taken from the live nav config. Failures exposed by running the whole suite are recorded in the commit |
| P05 diff wired | `2dc8c9d` | Maker review step of a MODIFY. Exposed and fixed a UTC-vs-WAT label contradiction and an ambiguous "CHANGED but never submitted" row |
| Full jest suite green | `ee9db87` | 149 passed / 1 skipped suites, **1584 passed, 0 failed** |

**Screens still without a level-one heading:** none. Every screen routed from `Layout.tsx` now
renders a `PageHeader`/`<h1>`; the remaining files without one are sub-components (panels, drawers,
selectors), where an `<h1>` would be wrong.

### Previously completed against the superseded checkpoint (RETAINED — do not redo)

| Superseded frame | Complete-package frame | Status |
|---|---|---|
| A1 Customer search | U03 | implemented |
| A2 Customer 360 | C02 | implemented |
| M1 Customer 360 @390px | M01 | implemented, re-verified at 390px |
| B1 Find the Agent | G08 | real-backend integrated |
| B2 Prepare the request | G08 | real-backend integrated |
| B3 Review | G09 | real-backend integrated |
| B4 Submitted | G10 | `bea6851` |
| B5 Denied | X03 | `b15db73` |
| C1 Approvals inbox | G21 | real-backend integrated |
| C2 Request detail | G11 | `3a87754`, real-backend integrated |
| C3 Approved → execute | G12 / G13 | `e823030`, journal-verified |
| S1/S2 reference sheets | X01–X08 | adopted as shared state components |

## 5. Genuine dependencies retained (backend/authority, not design)

| # | Dependency | Owner | Evidence in code |
|---|---|---|---|
| 2 | Read contract for Agent class funding capability | Product + API | G08 cannot pre-check the rule the API enforces at submission |
| 3 | Read contract for wallet attribution | Product + API | The only attribution read needs a customer-facing scope on another resource |
| 4 | `agent.view` for FINANCE_CONTROLLER, or a name-bearing projection on the funding queue | Product + security | G11 cannot show a business name to the checker |
| 5 | Global maker request list | Product + API | G10's "requests you prepared" exists only per-Agent |
| 6 | Fee/commission pricing contract reachable at prepare time | Product + API | G09 shows "not estimated" instead of guessing |
| 7 | Exact write contracts for C15/C16/C23 (customer class), I05 (institution create), K09 (tier policy), K10 (KYC provider), P16 (limit profile) | Product + API | The pack marks these **conditional layouts**; no schema or authority supplied. Implement honest unavailable states |
| 8 | Staff directory for support assignee selection | Product + API | S01 must not show a fake staff list |

Dependencies 7 and 8 are named by the handoff itself: "Conditional positive layout only: original
absent, policy/DTO not approved. Never use invented thresholds." and "Assignee selection requires an
authorized source; no fake staff directory."

## 6. Execution order being followed

Per handoff §Execution order and the corrected directive:

1. ✅ Source/dependency reconciliation (this file).
2. Shared navigation and components — largely present; corrected for the §4 regrouping.
3. One complete Customer journey (C01 → C02 → C29 → C18 → C20).
4. Agent journeys including funding — **done and persisted**; extend to G01–G07, G14–G27.
5. Commercial configuration → finance investigation/reversal → risk → support → notifications →
   administration.

Work proceeds module by module with implement → verify → commit → crosswalk → publish.

## Current revision b7af0f8 — Agent onboarding G05/G06/G07
- G05: live refusals, draft save/reopen, single submit; frame comparison in G05-G06-G07-FRAME-COMPARISON.md. Institution selector not on form (no contract field).
- G06: review detail (application card, rejection reason, approval-not-activation callout, evidence aside). Browser-accepted. Approve sends no reason.
- G07: activation (approved-application card, activation callout, After activation aside, "Activate approved Agent"). Browser-accepted. Sits inside the review detail.
- Lifecycle: approval creates a PENDING Agent linked to the application; activation updates that same Agent to ACTIVE; retries create no duplicate.
- Index: CURRENT-INDEX.md (Drive ARENA24-CURRENT-INDEX-b7af0f8). Publication: PUBLICATION-b7af0f8.md.
