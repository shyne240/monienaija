# G06 / G07 governed review and activation chain (API-level, disposable)

Application: AGENT-APP-9B88BDEC (id 1e3bd739-e1ca-4274-b415-5af366550429), submitted via G05 run AGT-G05-108242.
Environment: local API 127.0.0.1:3100 behind 5185 proxy; disposable synthetic data.

| Step | Actor | Call | Result |
|---|---|---|---|
| 1 | AGENT_NETWORK_MANAGER (submitter) | POST /internal/agents/applications/:id/approve | 403 REQUEST_ERROR, separation of duties refusal (submitter cannot approve) |
| 2 | SUPER_ADMIN | POST .../review | 200, status UNDER_REVIEW |
| 3 | SUPER_ADMIN | POST .../approve | 200, status APPROVED |
| 4 | AGENT_NETWORK_MANAGER | POST .../activate | 200, Agent AGT-G05-108242 ACTIVE, originApplicationId set, version 2 |

DB confirmation (pg 5433): agent_applications AGENT-APP-9B88BDEC = APPROVED (version 5);
agents AGT-G05-108242 = ACTIVE with origin_application_id = the application id.

Not evidenced here:
- Activation was run by the manager, not SUPER_ADMIN as the plan said. Both hold agent.activate; the plan is updated accordingly.
- No G06 UI (review detail with decision reason, "Approval is not activation" callout, review-evidence aside) has been built or driven.
- No G07 activation UI has been built or driven.
- Activation refusal for an unapproved application was not tested.
