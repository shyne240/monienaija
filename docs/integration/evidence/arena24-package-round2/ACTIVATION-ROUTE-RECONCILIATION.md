# Activation route reconciliation (ARENA 24 round 10)

## Finding
The earlier "apps/api/src" path does not exist. The NestJS backend is at the repository root under `src/`. The API runs with global prefix `api/v1` (`src/main.ts`).

## Routes registered in source
Both paths reach the same engine, `AgentLifecycleService.activateFromApplication` (`src/agent/agent-lifecycle.service.ts`):

| Route | Controller | Module | Used by |
|---|---|---|---|
| `POST /api/v1/internal/admin/agents/applications/:applicationId/activate` | `AdminAgentLifecycleController` (`src/admin/admin-agent-lifecycle.controller.ts`, `@Controller('internal/admin/agents')`) | `AdminModule` (`src/admin/admin.module.ts`, in `controllers`) | Admin UI (`AgentNetworkScreen.tsx`) |
| `POST /api/v1/internal/agents/applications/:applicationId/activate` | `AgentLifecycleController` (`src/agent/agent-lifecycle.controller.ts`, `@Controller('internal/agents')`) | `AgentModule` (`src/agent/agent.module.ts`) | Earlier API-only chain (`/tmp/g06.sh`) |

Both controllers gate on `agent.activate` through `AuthorizationService.requireFunction`. The admin controller also restricts principal types to OPERATOR, SERVICE, or PRIVILEGED. Both routes are present in `src/authorization/route-policy-registry.ts` as WORKFORCE_SESSION. `src/capability-registry/capability.seed.ts` names the admin path.

Neither route is hardcoded to SUPER_ADMIN. The activator is whichever principal holds `agent.activate`.

## Served check (running API, 127.0.0.1:3100)
- Unauthenticated POST to each path returns 401 "Authentication required", so both are served.

## Bearer-token refusal and recovery (admin path, `/tmp/g06-api-refusals.sh`)
Output saved as `G06-API-REFUSALS-r10.txt`.
- AGENT_NETWORK_MANAGER approves an application it submitted → 403 separation of duties.
- SUPER_ADMIN activates an UNAPPROVED application (`6a415135-…`, SUBMITTED) → 409 "Only APPROVED applications can be activated". No mutation: application remains SUBMITTED with no Agent.
- Repeat activation of an already-activated application (`088e72de-…`) → 200, same Agent `9b807e34-…`, status ACTIVE.

## Status of earlier evidence
- Run 74618 (browser, admin UI path) and the earlier API chain both succeeded and are preserved. The API chain used the legacy `internal/agents` path and AGENT_NETWORK_MANAGER as activator. It is API-only evidence and is not screen acceptance.
- The unapproved-activation refusal was genuinely missing at bearer-token level. It is now run and recorded above.

## Open
- Activation by a principal other than SUPER_ADMIN that holds `agent.activate` (for example, AGENT_NETWORK_MANAGER through the UI) was verified only through the API chain. Re-verify through the browser only if the UI changes.
