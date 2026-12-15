# Arena 21 Matrix Dispositions — Current Source Reconciliation (Arena 24 batch)

**Matrix reconciled:** `N01N25-DISCREPANCY-MATRIX.md` (tested at `55bf2f8`; Drive `1yVelptITDHRz19fAgnoFbmUnLLmUpImb`).
**Code revision for this record:** `ebcacd1` (Notifications batch 2), on top of `4929f71` (Arena 33 R7/R7b integration) and `fa5dbc6` (F1 verification record).
**Scope:** dispositions for every item in sections 1–3 of the matrix. Each row cites current-source or browser evidence. "Fixed" means verified in current source and, where stated, in the browser.
**Ownership:** shared shell items (S1–S5) are coordinator-owned and are listed as remaining, not changed here. Customer 360 items remain governed by Arena 35 decisions A and B. Neither "Preview message" nor "Confirm and send" was changed.
**Constraints kept:** `customer.staff_message` stays SMS-only. The server guard at `notification-registry.service.ts:669` is unchanged. No send, approve, execute, submit or configuration change was made. No permissions were granted.

## 1. P0 — Functional defect

| Item | Disposition | Evidence |
|---|---|---|
| F1 EMAIL registry fan-out 400 for `customer.staff_message` | **Fixed** (verified closed; not rerun) | Fix `10e22a6`, ancestor of HEAD. Live read-only Email tab check: no registry-unavailable banner, no "channel EMAIL is not available", zero HTTP 400. PG: `arena21-customer-notification` 4/4; `notification-registry` 10/10. Record: `ARENA21-RECONCILIATION-AT-CURRENT.md`. |

## 2. P1 — Structural and layout items

### A. Governance flow surfaces (N05, N06, N15, N18, N19, N21, N22, N23)

| Matrix gap | Disposition | Evidence / remaining |
|---|---|---|
| Decision checks card ("Independent MFA decision", "No send and no activation") — N05, N21 | **Partial, implemented** | `ebcacd1`: `approval-decision-checks` list in the Direct Workforce Approval panel: different authorized checker, Approve and Execute separate, approval sends no message. Browser (SUPER_ADMIN): count 1. |
| CURRENT \| PROPOSED exact-content diff — N05, N18, N21 | **Remaining** | Not implemented. Needs the current active value in the inspector. Not in this batch. |
| Activation screen (Revalidate note, "v1 until activation", Proposed version, Preview active-version result, "No delivery side effect") — N06, N22 | **Remaining** | Strings absent from source. Execute is prohibited for browser checks, so the live post-execute state cannot be driven here. |
| Application receipt ("Application: Applied", "Message sent: No", Reopen, Verification guidance) — N15, N19, N23 | **Partial, implemented** | `ebcacd1`: `change-applied-receipt-<id>` line "Applied to the saved configuration. Message sent: No." on APPLIED rows. Browser (SUPER_ADMIN): 4 applied rows. Reopen and verification cards are remaining. |
| Event-review specifics (current/requested gate, Maker line, separate-stages note, No-delivery-promise card) — N18 | **Partial** | Decision-checks list applies to pending rows. Current→requested gate comparison and Maker/version lines remain. |

**Source-check note:** the approvals queue is still a table with a row Inspect action. A focused single-proposal review page per frame is not built. It is a structural rebuild of eight frames and is remaining. The Customer/Approvals layout is not claimed as conforming.

### B. Delivery surfaces (N09, N10, N25)

| Matrix gap | Disposition | Evidence / remaining |
|---|---|---|
| N09 masked DESTINATION column absent | **Remaining** | `f56ee43` changed recipient to type with a Diagnostics UUID. A masked destination column is not present. |
| N10 Meaning line, "Do not send another", Receipt boundary, Attempt history | **Partial (largely present)** | Present in the inspector: `view.meaning`, `delivery-recovery-callout` ("Do not send another"), `delivery-receipt-boundary`, `delivery-attempt-history`. Presentation remains a right-hand drawer, not a full page. |
| N25 SIMULATED labelling, "No real message claimed", Device receipt Not verified, Attempt history | **Partial** | Present: `delivery-simulated-label` (inferred from console reference), "Device receipt: Not verified". Missing: state pill reads "Accepted by provider" not "SENT / SIMULATED", and the "No real message claimed" line. Already recorded in overlay. |

### C. Customer messaging (N12, N13, N14)

| Matrix gap | Disposition | Evidence / remaining |
|---|---|---|
| N12 audience-authority matrix (Customer, Agent, Staff, Groups) with "Not enabled", "No capability grant", "What this preserves" | **Present in source; browser re-check pending** | `NotificationAudienceStatus.tsx` has Agent and Staff rows marked "Not enabled" (`enabled: false`); "No capability grant" and "What this preserves" strings found in source. This batch did not re-drive the Customer 360 panel in the browser. |
| N13 "Confirm this exact message" card and preview | **Present in source** | Card text present in `Customer360Workspace.tsx`. Preview page is not a dedicated route (design deviation, Arena 35 decision A). Labels "Preview message" and "Confirm and send" preserved, not reopened. |
| N14 Saved send record card and outcome-meaning card | **Remaining (Arena 35 dependent)** | "Saved send record" and "Simulation is not delivery" absent. Post-confirm receipt is unreachable without a real send, which is prohibited. |

### D. Composition (N01, N03, N07, N08, N17, N20)

| Frame / gap | Disposition | Evidence / remaining |
|---|---|---|
| N01 overview composition | **Partial** | Recorded in `ARENA24` overview work (`0fca54f`, `60c303c`, `f14ceaa`): PUSH "Not supported", Manage messages, Operational work, Custom messaging scope present. Existing signals sit below the approved composition. |
| N03 single-viewport editor with side-by-side preview | **Remaining** | Not changed. |
| N07 Push channel row, per-row Review config, Provisioning tasks card | **Partial** | Push row "Not supported" present. Provisioning tasks card absent. |
| N08 single configuration-proposal form and Stage separation card | **Remaining** | Absent. Fail-closed keyring banner is honest (see P2 note). |
| N17 "Unchanged until application" card and gate-is-not-dispatch semantics | **Partial, implemented** | `ebcacd1`: `event-gate-application-notice` in the event drawer ("Unchanged until application", "Gate is not delivery … Message sent: No"). Browser (SUPER_ADMIN): present, drawer closed without saving. Layout comparison of the drawer is not documented, so layout stays visual-unverified. |
| N20 provider-proposal review card and Saved result contract | **Remaining** | Absent. |

### E. Shared shell (S1–S5) — coordinator-owned, not changed here

| Item | Disposition | Evidence / remaining |
|---|---|---|
| S1 per-frame titles and breadcrumbs | **Remaining** | Single workspace title remains. |
| S2 tab model (eight design tab names, "Send message" entry) | **Remaining** | Tab set unchanged. "Send message" lives in Customer 360. |
| S3 sidebar entries | **Partial** | "Monnify credentials" present in `Layout.tsx`. "Provider settings" absent. Routing change is required, so it is not made here. |
| S4 design-only footers | **Not required** | Design-only affordance. |
| S5 prose density | **Remaining** | Tabs still lead with governed-operations prose. |

## 3. P2 — Typography, overflow and minor

| Item | Disposition | Evidence / remaining |
|---|---|---|
| Human event labels vs raw codes in N02/N05/N09/N10/N18 | **Partial** | Human labels in drawer headings; table columns still show codes. |
| Horizontal overflow at 1440 (N02 events, N17 events) | **Unverified in this batch** | `f56ee43` widened the N02 Actions column. Overflow was not re-measured. Marked unverified, not fixed. |
| N02 "Propose event change" footer; "Gate is not delivery" note | **Partial** | Note added in the drawer (`ebcacd1`). Footer label not changed. |
| N09 page-scoped state counts vs dataset-level framing | **Remaining** | Unchanged. |
| N11 "Result rules" sidebar | **Remaining** | Guidance cards partly cover it. Not changed. |
| N08/N20 red "Server Secret Encryption Key Not Configured" banner | **Environmental, not a defect** | Honest fail-closed state in the test stack. Must not be loosened. |

## 4. Shared-fix list (matrix section 2)

| # | Shared fix | Disposition |
|---|---|---|
| 1 | EMAIL fan-out (F1) | **Fixed** (`10e22a6`). |
| 2 | Approvals focused inspector | **Partial** (decision checks). CURRENT\|PROPOSED and focused page remaining. |
| 3 | Activation/receipt states | **Partial** (applied receipt line). Revalidate, Reopen and verification cards remaining. |
| 4 | Delivery inspector and list | **Partial** (N10 and N25 largely present). Masked destination column remaining. |
| 5 | Customer messaging panel | **Present in source**; browser re-check pending. Saved send record card remaining (Arena 35). |
| 6 | Shared shell | **Remaining** (coordinator). |
| 7 | Overview composition | **Partial** (N01). |
| 8 | Provider status/config | **Remaining** (Provisioning tasks, Stage separation, Saved result contract). |

## 5. Blocked or contract-dependent

- Post-execution receipts for N06, N15, N19, N22, N23 require Execute, which is prohibited in browser acceptance. Not claimed.
- N14 post-confirm receipt requires a real send, which is prohibited.
- Arena 35 decisions A (in-panel flow vs standalone N13 route) and B (wording) are governed by Arena 35. Current wording is preserved. Arena 35's implementation status was not obtained in this batch because no published Arena 35 branch was identified for it.
- Role boundary: FINANCE_CONTROLLER's normal navigation has no Notifications entry (Decide, Overview, Dashboard, Agents, Institutions, Finance, Products & pricing, Administration). This is a role-scope fact. Permissions were not widened, and the approvals checks above were verified as SUPER_ADMIN only.

## 6. Browser evidence (this batch)

| Check | Role | Result | Writes |
|---|---|---|---|
| Event drawer "Configure Triggers" opened, notice present, closed without save | SUPER_ADMIN | `event-gate-application-notice` present, both statements shown | `[]` |
| Approvals panel decision checks | SUPER_ADMIN | `approval-decision-checks` present (count 1) | `[]` |
| Applied receipt line on APPLIED rows | SUPER_ADMIN | 4 rows | `[]` |
| Notifications navigation reachability | FINANCE_CONTROLLER | No Notifications entry in normal navigation; probe stopped at navigation | `[]` |

Probe: `/tmp/vis3/b2_probe.cjs` (local). Screenshots were written to `/tmp/vis3/` and are not published in this batch.

## 7. Verification commands (this batch)

- `apps/admin-web`: `npx tsc --noEmit` → exit 0 (after `4929f71` and after `ebcacd1`).
- Jest: `arena24-p15-p21-composition`, `arena24-p17-p19-editor-page`, `commercial-authoring`, `commercial-rules`, `notification-management`, `notification-overview`, `m1-shell`, `notification-audience` → 9 suites, 126 tests passed (after R7 merge).
- Jest: `notification|arena4|arena6|m1-shell` → 22 suites, 192 tests passed (after `ebcacd1`).

## 8. Integrated Arena 33 R7 (reviewed)

- Source: `arena/68f7b849-monienaija`, fetched explicitly. Published tip `fecdab826b2c185d60cffa57004174330c2c71e6`.
- Commits after `c06fd446`: `d46d9ee` (R7: P19/P17 maker receipt, persisted return banner, live evidence) and `fecdab8` (R7b: create-mode receipt honesty, operator-friendly proposal banner).
- Integrated locally as merge `4929f71` (`--no-ff`). Files: `CommercialRulesScreen.tsx` (registry banner and change-history re-verification), `arena24-p15-p21-composition.test.tsx`, a record, and `assets/r7/*`.
- Reviewed: no backend, endpoint, grant or activation change. Arena 33 reports no approval or execution during its runs. Its record says in-memory banner does not survive hard reload, and persisted proposals reappear in change history. Its run was on disposable local PostgreSQL.
- Pricing P19 receipt acceptance is complete at Arena 33; no governed submission was made here.

## 9. Remaining work (ordered by leverage)

1. CURRENT\|PROPOSED diff and focused single-proposal review page for N05, N18, N21 (structural).
2. Activation and application receipt cards (Revalidate, Reopen, verification) for N06, N15, N19, N22, N23.
3. N09 masked DESTINATION column; N25 state pill "SENT / SIMULATED".
4. N07 Provisioning tasks; N08 Configuration-proposal form and Stage separation; N20 review card.
5. N03 single-viewport editor; N11 Result rules sidebar.
6. Shared shell S1–S3 (coordinator).
7. N14 Saved send record card (Arena 35 dependent).
8. Browser re-check of N12 audience matrix and N02/N17 overflow at 1440.
