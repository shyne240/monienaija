# Arena 24 — Notifications batch 3 browser acceptance

Scope: CURRENT | PROPOSED inspector, stage cards, Test-Send Result rules, Provider configuration
stage card, and the tab breadcrumb/heading. Code under test: `04d9494` plus the local Result-rules
layout fix committed after it (see the commit record below).

## Method

- Browser: Chromium (Playwright), viewport 1440 px, against the local admin-web dev server.
- Probe: read-only. It opens tabs and drawers and closes them. It never clicks Save, Approve,
  Reject, Execute, Submit, Send or Activate.
- Write capture: every POST, PATCH, PUT and DELETE response is recorded. Both runs recorded `writes: []`.
- Navigation: normal sidebar (Administration › Notifications), then the grouped top tabs
  (Approvals; Send message › Controlled test-send; Providers › Provider configuration).

## Results

| Check | SUPER_ADMIN | FINANCE_AUDITOR |
| --- | --- | --- |
| Notifications nav visible | yes | yes |
| Overview heading "Notification administration", no tab suffix in breadcrumb | yes | yes |
| Approvals breadcrumb and heading show the active tab | yes | yes |
| Inspector opens on an existing change (EVENT_TRIGGER_CONFIG, EMAIL gate) | yes | yes |
| CURRENT \| PROPOSED table shows saved value and proposed value; "differs" marks a real change | yes (Disabled · differs → Enabled) | yes |
| Stage card: Approval, Application, Delivery (Delivery: no message sent) | yes | yes |
| Close then reopen the same inspector | yes (same comparison) | not separately re-checked |
| Result rules aside (Test-Send) | yes | yes |
| Test-Send breadcrumb "Controlled Test-Send" | yes | yes |
| Provider configuration stage card and breadcrumb | yes | yes |
| Leave Test-Send, return to Overview, reopen Test-Send | yes | not separately re-checked |
| Write requests during the run | none | none |

Layout at 1440 px: the inspector, the stage card, the Result rules (after the two-column fix) and the
breadcrumb are readable in the captured screenshots. The screenshots remain local and are not
published yet, because the inspector view contains recorded identifiers that need redaction first.

## Comparison helper behaviour (read from source and observed)

- Saved values come from the loaded live registry. A value that was not loaded shows "Not loaded".
  A proposed field that the change does not carry shows "Not in this proposal".
- Only recorded fields are shown (proposed subject, body and gate values; saved gate and active
  template from loaded state). No secret, credential or raw provider error is rendered.
- Approval does not imply application or delivery. The stage card states Application as
  "Not applied" for APPROVED and REJECTED, and Delivery as "No message sent by this change"
  in every state.

## Not verified in this batch

- Refusal states for the Test-Send write controls on FINANCE_AUDITOR were not re-probed here.
  The earlier N11 UI-disabled evidence covers that boundary and is not repeated.
- Focused review pages (N05, N18, N21), activation and receipt cards (N06, N15, N19, N22, N23),
  provider composition (N03, N07, N08, N20) and the N14 saved-send card are not implemented in
  this batch.

## Navigation variation

Provider settings is reached as Providers › Provider configuration (grouped top tab, existing
sub-tab). It is kept as a documented navigation variation. A separate sidebar route was not added,
because it would change the shared navigation policy and the unsaved-change guard.

## Pending integration

- Arena33 R8 client-validation fix `1bc383580f8eaaafd31cf4bb03792ba1a0e1788f`: integrated locally at `5f02cd4` (not pushed).
- Arena33 R9–R11 `c80d0c53e10863dd753f170ef18558954c155aa9`: independently reviewed by Arena21 (no blocking findings); integrated locally at `6b12b43` (not pushed). See `PRICING-R9-R11-INTEGRATION-ARENA24-RECORD.md`.

## Commit record

- `04d9494`: batch 3 implementation.
- Local follow-up: Result rules definition-list layout (two columns), type-checked with `tsc` exit 0.
