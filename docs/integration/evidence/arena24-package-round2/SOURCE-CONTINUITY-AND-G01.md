# Source continuity and G01 (round checkpoint)

## Branch and ancestry
- Branch: `arena/2e7ff539-monienaija` (active).
- Base: `aa6e706` (merge of PR #111), an ancestor of HEAD.
- HEAD at the time of this record: see `git rev-parse HEAD` after the commit that adds this file.
- Ancestors present: `6bc6fa9` (notification continuation checkpoint), `e9e1aa0` (P18/P19 closeout Drive link), `9b0c8eb`, `c1a3e45`, `f063faf` (batch 1 record).

## Notification management: correction
The earlier statement "notification management is tracked but not started" is wrong for this checkout. The following are present in the tree and history:
- `NotificationManagementScreen.tsx`, `NotificationOperationsScreen.tsx`, `NotificationAudienceStatus.tsx`, `notification-delivery-outcome.ts`, `notification-test-send-outcome.ts`, `notification-redesign.css`.
- Commits `ce289a7` (N02/N09 events and deliveries tables), `5017ce8` (N10 delivery inspector), `93c65a6`, `91eb1b4`, `0e65090`, `36b7033` (N01 framing), `ee9db87`.
Remaining notification scope should be stated by frame, not as "not started". Frame-level status is still to be checked against the approved renders.

## Pricing closeout
`e9e1aa0` is present as an ancestor. The P18/P19 closeout document and Drive link exist.

## G01 (Agent directory)
- Commit `865b0c0`: the Agent directory leads the page; onboarding applications and funding sit below it under their existing gates; table columns Agent/business (business name with reference beneath), Class, Status, action; "New onboarding application" directory entry gated like the applications section.
- Tests: `apps/admin-web/__tests__/g01-agent-directory-layout.test.tsx` (7 tests) plus 11 existing agent suites: 12 suites, 102 tests passing. `tsc --noEmit` exit 0.
- Live capture at 1440×1000 as agent-network-manager (read-only, zero writes): `/tmp/vis2/anm-directory-after-1440.png`.

Remaining G01 differences (recorded, not hidden):
- Action label is "View", not "Open Agent". Changing it would rewrite about 20 test call sites with no functional gain. Recorded as a wording difference.
- Status control is a tab set, not the "All Agent statuses" dropdown. Functional and accessible; recorded as a difference.
- "Current scope" control is not implemented. No supported scope-selection endpoint was found, so it is a design limitation.
- The Class column shows the raw class ID for this role because the class catalog is not loaded for it. This is the existing unresolved-class fallback. Fixing it needs a class-read scope; permissions were not widened.
- The G01 footer "COMPLETE ADMIN DESIGN · G01 · NOT IMPLEMENTED" and "Design preview · no request is sent" are design markers and are not reproduced.
- Visual conformance is still not claimed. G01 is "implemented against approved frame; comparison captured" and the crosswalk entry should stay `visual-unverified` until a documented side-by-side review is accepted.
