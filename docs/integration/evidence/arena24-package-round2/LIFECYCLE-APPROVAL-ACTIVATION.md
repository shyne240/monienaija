# Lifecycle evidence: application → approval → activation (disposable, run 74618)

Captured from the live browser run (G06-G07-LIVE-RUN.json, latest run) and pg on 5433.

| Stage | Application (id / ref / status / agent_id / app version) | Agent (id / ref / status / version / created_at / updated_at) |
|---|---|---|
| Submitted (before approval) | AGENT-APP-C250AD50 / SUBMITTED / agent_id null | none |
| After SUPER_ADMIN approve | AGENT-APP-C250AD50 (id from run JSON `fixtures.A` = 088e72de-4ef3-43a7-af6a-f97654d91c0b) / APPROVED / agent_id 9b807e34-bead-4f23-b029-1c75a8085429 / v4 | 9b807e34-bead-4f23-b029-1c75a8085429 / AGT-G06-A74618 / PENDING / v1 / created 21:11:29.286Z / updated 21:11:29.286Z |
| After activate (SUPER_ADMIN, browser) | same / APPROVED / same agent_id / v4 | same Agent id / ACTIVE / v2 / created 21:11:29.286Z (unchanged) / updated 21:11:31.407Z |
| Reopened application | Linked Agent 9b807e34-… shown in the detail (Activation review) | — |
| Repeat activate (same app, API, 2nd call) | unchanged | same id returned, status ACTIVE, no second row |
| Double-click activate (manager, C = 29ac967f-741f-477a-bdf2-8c1066587bcf) | AGENT-APP-CE5CEBCF / APPROVED / agent_id f508dc1f-… / v4 | exactly one Agent AGT-G06-C74618 (f508dc1f-…) ACTIVE / v2 |

Conclusions, from these rows:
- Approval creates the PENDING Agent and links it to the application (agent_id set). The Agent's created_at is the approval time.
- Activation updates that same Agent row to ACTIVE (same id, same created_at, version 1 → 2). It does not create a new row.
- Retried and double-clicked activation creates no duplicate. The UI guard ignores the second click, and the backend returns the existing Agent for a repeat call.
- The application status stays APPROVED after activation (by design; the Agent is the operational record).

Refusals (no mutation): submitter approve → 403; SUPER_ADMIN activate on SUBMITTED → 409; both leave the application SUBMITTED with no Agent row (run 74618, B = 6a415135-e51c-4bdc-9aa2-2ef9c142f381).
