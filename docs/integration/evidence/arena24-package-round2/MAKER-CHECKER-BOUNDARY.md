# Maker ≠ checker — where the identity rule is tested (2026-12-14)

## Contract (authoritative source)
- `src/authorization/governed-action.registry.ts`: each governed action names `initiatingRoles` and `approvingRoles`, `selfApprovalProhibited: true`, `mfaRequired: true`. In every action these role sets are disjoint (e.g. AGENT_NETWORK_MANAGER → FINANCE_CONTROLLER; OPERATIONS → FINANCE_CONTROLLER; FINANCE_PREPARER → FINANCE_CONTROLLER).
- `src/authorization/privileged-action-approval.service.ts` line ~806: `approval.requesterPrincipalId === command.principal.principalId` → `SELF_APPROVAL_FORBIDDEN`. This is the identity rule. It applies after the role check and before the action fingerprint check.
- `src/authorization/workforce-configuration.ts` validates each rule's roles individually. It does not reject a principal who holds both a maker and a checker role. The catalogue has no incompatible-role list.

## Is dual capacity supported?
Not as a designed capacity. The governed rules keep maker and checker roles in separate populations, and the seeded identities do not hold both. Creating a dual-role principal would be an invalid assignment, so it was not forced in the live disposable environment.

## What is proven, and where
- **Live (5185/5433):** maker and checker are separate sessions with separate roles. A preparer's self-approval is refused with `ROLE_MISSING`. That is a role refusal and does not prove identity separation.
- **Identity rule at its service boundary:** `test/privileged-action-approval.service.spec.ts` (3/3 pass). It asserts `SELF_APPROVAL_FORBIDDEN` when the requester approves, and again when the requester also holds `FINANCE_PREPARER` and `FINANCE_CONTROLLER` with `privileged:approve` scope. That is the same-principal dual-capacity case, exercised at the service boundary. It is not a live fixture.
- Existing integration specs cover the same refusal (for example `test/b9-workforce-approvals.integration.spec.ts`, `test/arena4-maker-checker-concurrency.integration.spec.ts`), not run in this turn.

## Result
The identity rule is verified at its supported boundary (unit spec). Live identity-level separation is not claimed. ROLE_MISSING is not presented as proof of it.
