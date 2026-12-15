# Module reconciliation (round 4)

Generated from `FRAME-CONFORMANCE.csv` and checked against source paths and commit subjects. Replaces the broad statements "not started" in `UAT-RECORD.md` for these modules. Layout status and functional acceptance are separate columns. Conformance is not claimed: `conforming` is 0 across all modules.

| Module | Frames | partial | visual-unverified | not-assessed | Source evidence | Implementation commits |
|---|---:|---:|---:|---:|---|---|
| Customers | 31 | 3 | 28 | 0 | see Customers / Agents / Finance / Pricing evidence docs | see crosswalk notes and CURRENT-INDEX |
| Agents | 27 | 11 | 2 | 14 | see Customers / Agents / Finance / Pricing evidence docs | see crosswalk notes and CURRENT-INDEX |
| Finance | 17 | 10 | 7 | 0 | see Customers / Agents / Finance / Pricing evidence docs | see crosswalk notes and CURRENT-INDEX |
| Pricing | 21 | 19 | 2 | 0 | see Customers / Agents / Finance / Pricing evidence docs | see crosswalk notes and CURRENT-INDEX |
| Administration | 29 | 9 | 1 | 19 | `NotificationManagementScreen.tsx`, `NotificationOperationsScreen.tsx`, `WorkforceAdminScreen.tsx` | 36b7033 (N01 framing and configuration boundary); 63ee6e2 (N12 messaging authority status tab); ce289a7, 5017ce8, 93c65a6, 91eb1b4, 0e65090, ee9db87, fc71721 (notification work); f4d9ca1 (N25 attempt history) |
| Support | 10 | 1 | 1 | 8 | `SupportTicketsScreen.tsx` | f5ac28e (S01 inbox framing, queue-control disclosure); 60cecb4 (S01/S02 live tracker) |
| Institutions | 5 | 0 | 1 | 4 | `InstitutionDirectoryScreen.tsx`, `InstitutionWorkspaceScreen.tsx`, `CustomerInstitutionPanel.tsx` | 4608fae (I01 directory framing and scope claim); 80cd490, 516511b (C08 enrolment composition and Manage enrolment handoff) |
| Risk & identity | 10 | 3 | 1 | 6 | `RiskFraudScreen.tsx`, `ComplianceScreen.tsx` | a2ba31c (K01 KYC assessment review framing); fd87eab (K01/K02/K04/K05 tracker overlay) |
| Access | 10 | 1 | 0 | 9 | see Customers / Agents / Finance / Pricing evidence docs | see crosswalk notes and CURRENT-INDEX |
| Shared states | 8 | 0 | 0 | 8 | `amount.tsx`, `DesignGallery.tsx` | d258b4c (shared workflow states and value primitives); 409b73b (adopted in customer directory); 87160ac (adopted in institution and agent directories) |
| **Total** | **168** | **57** | **43** | **68** | | |

Conforming (verified against an approved render, layout axis): **0**.

## Frames still not assessed, by module (exact IDs from the crosswalk)

- **Agents** (14): G04, G14, G15, G16, G17, G18, G19, G20, G22, G23, G24, G25, G26, G27
- **Administration** (19): N05, N06, N07, N08, N10, N11, N13, N14, N15, N16, N17, N18, N19, N20, N21, N22, N23, N24, W07
- **Support** (8): S03, S04, S05, S06, S07, S08, S09, S10
- **Institutions** (4): I02, I03, I04, I05
- **Risk & identity** (6): K03, K06, K07, K08, K09, K10
- **Access** (9): U01, U02, W02, W03, W04, W05, W09, W10, W12
- **Shared states** (8): X01, X02, X03, X04, X05, X06, X07, X08

## Corrections to earlier statements

- "Administration, Support, Risk, Institution and shared-state modules: not started" (UAT-RECORD, round 3) is **incorrect**. Each module has source screens and commits listed above. The remaining work is frame-level comparison and acceptance, not module build.
- "Notification management, across customers, agents and staff: still tracked, not started" is **incorrect**. N01, N02, N03, N04, N09, N12 and N25 have implementation commits. The frames still not assessed are listed above.
- "Conformance status: 48 claimed but visually unverified; 52 partial" predates the current crosswalk. Current totals are in `CURRENT-INDEX.md`.

## Limits

- Source paths and commit subjects are verified in this record. Layout status is not, except where a documented comparison exists.
- A module with partial status has implemented screens. It does not mean its approved frames conform.
