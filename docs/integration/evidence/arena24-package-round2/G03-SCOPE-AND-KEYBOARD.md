# G03 — institution scope, governed affiliation, and tab keyboard behaviour (disposable stack, 2026-12-14)

Stack: API via Vite proxy `http://127.0.0.1:5185/api/v1` → disposable API (3100, rebuilt from `dist/`) → DB 5433.

## 1. Governed setup (supported paths only, no ledger or row edits)
| Step | Actor | Route / action | Result |
|---|---|---|---|
| Institution evidence | OPERATIONS (scope granted by SUPER_ADMIN, see note) | `POST /internal/institutions/07c6fb01…/evidence` | 201 `EVIDENCE_SUBMITTED` |
| Operational approval request | OPERATIONS | `POST …/lifecycle/request` `targetStatus: APPROVED` | 201 `REQUESTED` (approval `9bd232ae…`) |
| Approval | FINANCE_CONTROLLER (MFA) | `POST /internal/a2/workforce/approvals/9bd232ae…/approve` | 201 `APPROVED` |
| Execute | FINANCE_CONTROLLER | `POST …/lifecycle` `approvalId` | 201 `APPROVED`, `operationalAuthority: true` |
| Agent affiliation request | AGENT_NETWORK_MANAGER (`institution.affiliation.prepare`) | `POST /internal/agent-affiliations/4461abe3…/request` ASSIGN | 201 `REQUESTED` (approval `22df74fa…`) |
| Affiliation approval | FINANCE_CONTROLLER (MFA) | approve | 201 `APPROVED` |
| Affiliation execute | FINANCE_CONTROLLER | `POST /internal/agent-affiliations/4461abe3…/execute` | 201 `ACTIVE` (affiliation `ca19592e…`) |

Note: the OPERATIONS principal had no institution assignment, so the institution-scope check returned "Institution not found" (fail-closed). It was given the same institution scope through the supported SUPER_ADMIN route `POST /internal/institutions/:id/workforce`. This is a disposable-stack fixture grant, not a real capability grant, and is recorded here for that reason.

## 2. Scope verification (AGENT_NETWORK_MANAGER, institution-assigned)
| Request | HTTP | Message |
|---|---|---|
| In-scope Agent `4461abe3…` `/class/readiness`, `/class`, `/class/history` | 200 | real class data |
| Out-of-scope existing Agent `4cc7a8d6…` (Arena24 Synthetic Agent B, no affiliation), all four class endpoints | 404 | `Record not found` |
| Absent Agent `9a9a9a9a-…`, all four class endpoints | 404 | `Record not found` |
| No token | 401 | — |

The out-of-scope and absent responses are identical, so a hidden Agent's existence is not revealed. The earlier copy "Support ticket not found" was a shared message in `InstitutionWorkforceScopeService`; it now reads `Record not found` (dist rebuilt, API restarted). `test/institution*` 27/27 pass.

## 3. Keyboard and assistive-technology behaviour (5185 live, AGENT_NETWORK_MANAGER)
- Tablist has a roving `tabIndex` (one tab stop) and now supports Arrow Left/Right (wrap), Home and End. Focus moves with selection.
- Inactive panels use `display: none`, which removes them from the tab order and the accessibility tree. Measured: 0 rendered and 0 reachable focusable controls in inactive panels, on Overview and after ArrowRight (18 controls checked).
- Tab from the active tab stays in the active panel. Screenshot: `assets/r6-g03-services-keyboard-live.png`.
- Jest `agent-configured-services.test.tsx` 5/5, including the new keyboard test.

## Open
- Class readiness depends on institution affiliation. An Agent without an ACTIVE affiliation is invisible to institution-scoped managers. This is intended. The owner decision that remained open is not needed to preserve current behaviour.
- Panel-level pixel comparison against the frame is still open.
