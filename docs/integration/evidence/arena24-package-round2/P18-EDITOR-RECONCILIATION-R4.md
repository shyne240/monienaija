# P18 reward rule editor reconciliation (round 4)

Role: finance-preparer, normal navigation: Products & pricing → Reward rules → New reward rule. The editor is opened, not submitted. No write request.
Viewport 1440×1000. Editor state assertion (accepted only if all pass): fields "Beneficiary type", "Reward type", "Calculation model" present; heading "Reward rule editor" present; "Exact payload before approval" present.

## Captures
- Before (scrolled; the proposals panel sits above the editor, so the first capture is not top-aligned): `assets/p18-editor-before-scrolled-1440x1000.png`.
- After (editor heading aligned to viewport top): `assets/p18-editor-after-top-1440x1000.png`.
- Approved: `approved-renders/proposed/P18.png`.

## Change made (presentation only)
"After application" side card: compact label/value rows (Result / Effective state / Registry) with short values; the longer statements are kept as a note below. Same factual content. Shared with the commission and product editors (common component, `CommercialAuthoringDrawer.tsx`), so the commission and product editors receive the same card treatment; their captures are not yet verified.

## Region result (sidebar / top bar / content, threshold 24)
- Sidebar: 6.88% (shared shell residual).
- Top bar: 11.16% (identity and environment, see SHELL-RECONCILIATION-R4.md).
- Content: 8.47% before (scrolled, not comparable) → 7.87% after (top-aligned).

## Structural differences (not corrected; recorded)
1. The implemented editor is preceded on the same page by the reward proposals panel and the "Approved change · apply" panel. The approved frame is the editor alone.
2. The implemented editor adds a four-stage strip (Prepare / Independent review / Apply / Saved result) and a "Nothing is written until two people agree" explainer. These describe the existing governed workflow; they are kept.
3. The approved frame has a single "Rule-specific draft" card with select fields for beneficiary, reward type and model; the implementation uses its own field set (Entry timezone, Product, Currency, Beneficiary type, Reward type, Calculation model, Calculation basis, amounts, Customer KYC level, Campaign code, UUID scopes, effective window, Priority, Active, Reason). The approved fields are placeholders ("Supported beneficiary", "Named product · NGN"); the real fields come from the existing contract and are kept.
4. The approved "Shared independent-review pattern" button has no supported backend action. Recorded as a design limitation; not implemented.

## Withdrawn
The earlier P18 comparison (reward registry list captured as the P18 frame, 74% sidebar readings from stale captures) is withdrawn from conformance calculations.

## Tests
authoring and reward suites: m2-commercial-authoring-surfaces, reward-authoring-drawer, reward-proposal-panel, arena24-p21-reward-window-details, m2-commercial-authoring-contract, commercial-apply-panel, a18-institution-enrolment-execution: 96/96 pass. `tsc` exit 0.

## Classification
Layout: visually-unverified (structural differences 1–4 remain). Functional: editor reachable and state-asserted through normal navigation; not submitted.
