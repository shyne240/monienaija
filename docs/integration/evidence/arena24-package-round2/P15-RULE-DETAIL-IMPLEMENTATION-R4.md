# P15 rule-detail implementation (round 4)

Status: implemented and browser-verified on the live saved fee rule. Visual conformance is NOT claimed: `visual-unverified` until a reviewed comparison is accepted.

Role: SUPER_ADMIN (normal navigation: Products & pricing → Fee rules → View details on a saved row). Read-only; no write request was sent.
Viewport: 1440×1000. Revision: the commit that contains this file (see `git log -1`).

## What changed
- The registry remains the entry point. A saved fee row opens the rule page inside the same Fees tab; "Back to fee rules" returns to the registry.
- Approved structure reproduced: breadcrumb "Pricing / Commercial rule details", title and lede, tab strip above, two columns (detail card with Product, Currency, Flat component, Rate, Tax component, Effective from, Active flag, Effective window; right column with "Exact API conversion" and "No policy invented" cards).
- While the page is open the parent registry header and the "Configuration workflow" aside are hidden (the approved frame has neither).
- The footer control is "Propose a governed change" (the existing governed proposal action, enabled only when entitled). The approved label "Prepare governed change" is not used as a separate control; no new write path was added.
- Active flag and effective window are separate rows. A date-effective record with `isActive: false` shows "Not active"; the window is reported by the existing `windowState` without changing `isActive`.
- Tests: `m2-commercial-catalogue` (fee row → page → Back, no mutation; active-flag/window separation). 21/21 in that file; fee workflow suites pass.

## Evidence
- Approved reference: `approved-renders/proposed/P15.png` (extracted from the approved archive).
- Before (registry drawer, earlier capture): `assets/p15-fee-readback-wallet-1440.png`.
- After: `assets/p15-rule-detail-after-1440x1000.png`.
- Difference image: `assets/p15-rule-detail-diff-1440x1000.png`.
- Whole-frame comparison: mean abs channel diff 13.411; 11.381% of pixels over threshold 24; changed bbox full frame.

## Dynamic vs structural differences
Dynamic (data, not layout): approved shows sample values (₦25.00, 0.50%, 14 Dec 2026); the live record is ₦1.00, 0.10%, 1 Nov 2026 and shows a "name unavailable" product label because the fixture's product name is not returned for this role.
Rendering: font family and fallback differ from the approved render, which shifts text across the whole frame.
Structural (remaining): an empty band above the tab strip where the parent header was removed; the approved page has no such gap.

## Capability gap (not implemented)
- Approved "Prepare governed change" as a separate action: not implemented. The minimum backend contract needed is an approved fee-change draft endpoint that returns a draft ID and a validation result without writing configuration. The current governed proposal path is used instead.

## Checkpoint 2 (P15 cleanup)
- Empty band above the tabs removed: the registry root (`.mn-cfg`) is hidden while a rule page is open; the rule page supplies its own breadcrumb and title.
- Legacy fee drawer branch removed (unreachable: the fee early return takes precedence whenever a fee row is selected). `FeeTerms` import removed from `CommercialRulesScreen.tsx`; `FeeTerms` component itself is unchanged and still used elsewhere.
- Governed proposal action unchanged; entitlement still from `authoringActions`.
- Role results from normal navigation (no writes sent in any run):
  - finance-preparer: "Propose a governed change" enabled.
  - finance-auditor: present, disabled.
  - super-admin: present, disabled (no fee authoring entitlement for this role in this build).
- Captures: `assets/p15-rule-detail-after-preparer-1440x1000.png` (entitled), `assets/p15-rule-detail-after-auditor-1440x1000.png` (restricted; not visually reviewed in this checkpoint).
- Whole-frame comparison (preparer capture): mean abs channel diff 14.197; 11.585% of pixels over threshold 24. Not a conformance measure; the approved frame shows sample values and no apply panel.
- Structural difference recorded: for the preparer, the existing "Approved change · apply" panel appears above the tabs (parent shell, role-dependent). Not part of the approved P15 frame.
- Tests: m2-commercial-catalogue, fee-operator-workflow, applied-fee-cards, commercial-apply-refresh, approval-apply-refresh-screen: 49/49. `tsc` exit 0.
