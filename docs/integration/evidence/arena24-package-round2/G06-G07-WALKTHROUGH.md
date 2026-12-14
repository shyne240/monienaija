# G06 review detail and G07 activation: real-browser acceptance (disposable)

Surface: Agents → Onboarding applications → Inspect details (admin-web via 5185 → API 3100).
Scripts: G06-G07-LIVE-ACCEPTANCE.cjs.txt (browser), G06-API-REFUSALS.sh.txt (bearer-token API refusals). Run output: G06-G07-LIVE-RUN.json.
Fixtures: created as the submitting principal (AGENT_NETWORK_MANAGER) through the public create/submit routes. The decisions and activation are all browser actions.

| # | Step | Principal | Observed | Evidence |
|---|---|---|---|---|
| 1 | Queue → Inspect details (submitted application) | AGENT_NETWORK_MANAGER (submitter) | Approve and Reject disabled; separation-of-duties reason shown; no Activate control | r8-g06-1-submitter-refused.png |
| 2 | Unapproved (SUBMITTED) application | AGENT_NETWORK_MANAGER | "Activation is not available until the application is APPROVED. It is currently SUBMITTED." No Activate button | r8-g06-2-unapproved-no-activate.png |
| 3 | Independent review: Mark under review → Approve | SUPER_ADMIN (not the submitter) | Status UNDER_REVIEW then APPROVED; approval creates a linked PENDING Agent (agent_id set) | DB before/after in run JSON |
| 4 | Activation review (Linked Agent PENDING → ACTIVE) → Activate as Agent | SUPER_ADMIN | Result panel "Activated"; one ACTIVE Agent AGT-G06-A<run> | r8-g06-3-approved-activation-review.png, r8-g06-4-activation-result.png |
| 5 | Open Agent record from the result | SUPER_ADMIN | Agent record opens with the reference | r8-g06-5-reopened-agent.png |
| 6 | Reload, Load applications, Inspect again | SUPER_ADMIN | Linked Agent shown with id; application remains APPROVED (activation does not change the application status) | r8-g06-6-reopened-application.png |
| 7 | Duplicate: manager (holds agent.activate, not the approver) double-clicks Activate | AGENT_NETWORK_MANAGER | Exactly one Agent row for the application (ACTIVE); same agent id; second click ignored by the UI guard and the backend is idempotent | r8-g06-7-duplicate-safe.png; DB rows |

API refusals and recovery (G06-API-REFUSALS.sh.txt):
- Submitter approve on an application → 403 separation-of-duties refusal.
- SUPER_ADMIN activate on an unapproved (SUBMITTED) application → 409 "Only APPROVED applications can be activated"; the application stays SUBMITTED with no Agent row.
- Repeat activation on an already ACTIVE application → 200 with the same Agent id; no second row.

Not done here:
- Activation was not refused for an application that was never approved in a second browser state beyond the 409 above; the UI refusal is the absence of the control.
- The G05 approved-frame comparison was not produced in this turn.
- Earlier interrupted runs left PENDING `AGT-G06-*` Agents from fixtures (disposable). Approval creates a PENDING Agent by backend design; the UI treats that as the activatable state.
