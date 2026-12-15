# Arena 23 — customer identity authority blocker handoff

Status: incomplete, fail closed. Branch `arena/122e86c9-monienaija`, base `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`. Workspace source and uncommitted changes are the review material; nothing was pushed, deployed, merged, or sent. This is not a remediation-complete or governance-acceptance claim.

## Existing authority path

* `src/authorization/workforce-administration.controller.ts`, `establish`: passes an ID token through `A2WorkforceOidcService.validate` before `A2WorkforceSessionService.establish`.
* `src/authorization/workforce-oidc.service.ts`, `validate`, `claims`: validates JWS/JWKS and issuer/audience/token times; captures issuer, subject, `auth_time`, AMR and signing key. MFA classification accepts `mfa` AMR and its existing 60-second skew. It does not establish that an OIDC subject represents a named human.
* `src/authorization/workforce-session.service.ts`, `establish`, `validate`, `resolve`, `principal`: stores assertion evidence and `authenticatedAt`, validates the session token and resolves current active assignments and catalogue roles; `OPERATOR`/`PRIVILEGED` indicate capability, not proof of human identity. Validation refreshes role/scope/last-seen fields, not the MFA `auth_time`. `src/authorization/workforce-authentication.entity.ts` defines the session row.
* `src/authorization-catalogue/authorization-catalogue-runtime.service.ts`, `evaluateFunctionAccess`: evaluates active non-read-only catalogue roles and role-function access types. It is not itself proof of current assignment, identity, or action-specific authority. `PrivilegedActionApprovalService.hasCatalogueFunctionCapacity` treats absent catalogue or unrecognized roles as allowed for legacy compatibility, so is unsuitable unmodified for this action.
* `src/authorization/privileged-action-approval.service.ts`, `requestInTransaction`, `decideInTransaction`, `consumeInTransaction`, `recordProtectedDecision`, `recordProtectedConsumption`: generic maker/checker and protected payload evidence. `src/authorization/governed-action.registry.ts` defines existing action-specific roles/functions. The reserved action is not registered there. Its `requireCustomerIdentityAuthority` currently unconditionally throws for request, cancel, decide and consume.
* `src/authorization/protected-authority.service.ts`, `dataSource`, `requireVerifiedDataSource`, `inspect`; `src/authorization/protected-authority.config.ts`; migrations `1785753600501` and `1785753600502`: separate database credential, protected checker/consumption evidence and existing guard/RLS model. Migration `1785753601303-CreateCustomerIdentityGlobalScope.ts` adds action-specific RLS and payload/grant guards and assignment/history storage.

## Trust and missing dependency

With a correctly configured and verified separate authority login, 0501 protects workforce sessions, assignment evidence, catalogue writes and checker/consumption evidence from ordinary runtime database credentials. Evidence persisted by the normal OIDC validation path is therefore useful within that threat model. This does not protect against arbitrary application-process compromise holding the authority credential, database owner compromise, synthetic internal service calls, or a malicious/incorrect identity provider. `establish` accepts an evidence object and does not independently reverify its signature; its trust depends on the calling boundary. Inspect actual deployment grants and both data sources rather than infer protection from a string or session timestamp.

The action has no completed transaction-bound adapter that (a) binds a request to the actual protected active session and verified `auth_time`/MFA evidence, (b) establishes named-human eligibility from an authoritative identity source, (c) resolves current active non-read-only role assignment and exact action-specific maker/checker capacity without the compatibility fallback, and (d) consumes the exact approved payload in the same protected transaction as the grant. The existing OIDC/session model supplies identity and MFA evidence, not demonstrated human classification; the correct authoritative human-eligibility source and the applicable maker/checker function/access-type mapping have not been established in this checkout. This is an evidence/integration dependency, not a request to revisit the approved 24-hour or five-minute policies. Merely calling `requireVerifiedDataSource()` verifies the database connection boundary, not those human, authorization or payload conditions. The standalone freshness predicate is not wired and is not proof of MFA.

## Fallback threat, precisely

`ProtectedAuthorityService.dataSource` falls back to runtime; `PrivilegedActionApprovalService.authoritySource` can also fall back directly when the service is absent. In an environment with weak/co-located owner-like runtime privileges or without the action-specific DB guards, code could record or accept a forged approval/consumption through the ordinary runtime connection; a caller able to mutate approval/evidence rows could fabricate a maker/checker or substitute the payload. The legacy catalogue helper's allow-on-unknown behavior would compound this if reused. This is a configuration-dependent attack path, not a claim that a normal separated runtime login can currently bypass 1303: 1303 denies the reserved runtime writes and its DB guards require payload-bound protected evidence, and the application explicitly denies the reserved action. In the properly separated configuration, fallback should fail, not successfully govern the action. Arbitrary application-process compromise with authority credentials remains outside this DB credential boundary.

## Recommended bounded solution and work remaining

Use the existing protected-authority and approval machinery, not a parallel authority system: implement one action-specific service/transaction adapter that first calls `requireVerifiedDataSource`, then uses that same manager to lock and verify the authenticated workforce session, current role assignments and catalogue capacities, and the protected assignment. Bind human eligibility to an authoritative named-person workforce identity contract; do not interpret principal type, email, role or an arbitrary claim as proof without that contract. Define the action's maker/checker capacity using the actual approved catalogue/access model rather than the discarded guess. Bind request reason, subject and validity interval to the approval payload/digest; require a distinct verified checker; consume once and insert the exact grant atomically using the existing DB guards. Retain at most 24-hour explicit expiry, no renewal and no automatic SUPER_ADMIN scope. Add protected, attributed revocation with reason, history and controlled `audit.view`/`audit.search`-authorized readable reason review; redact general audit/log output and avoid broad plaintext access.

For issuance/reissuance, on every request verify active human, non-read-only status, exact `customer.credentials.issue` function, active unexpired global assignment, and verified MFA assertion `auth_time` in the preceding five minutes (reject missing, future or unverifiable values; existing A2 validation's clock skew is not an issuance freshness extension). Lock/check scope and perform credential mutation, history/audit and session invalidation in one authoritative transaction, with a consistent lock order shared with revocation. Check required table privileges for that transaction explicitly; do not split checks and mutations across independent commits. Preserve `/me/password` current-session rebind/revoke-others and distinct initial temporary rotation. Leave containment in place until acceptance passes; manual unlock remains disabled.

Dependencies: locate/establish trustworthy human eligibility and authoritative mapping of maker/checker catalogue capacities, plus a protected transaction with all necessary table privileges and same database identity. If these facts can be derived from existing approved workforce contracts, use them; otherwise coordinate with their owner rather than guessing or silently broadening roles. Do not change Arena 18's checkout or integrate unpublished Arena 20 work. Arena 20 handoff is `audit-artifacts/arena23-arena20-contract-handoff.md`.

Remaining tests: real authenticated request → independent approval → exact-payload protected grant → authorized issuance → protected revocation → denied issuance on distinct runtime/authority logins; self-approval, altered payload, missing/unknown function, absent/wrong/expired scope without cleanup, non-human/read-only, stale/missing/future/unverifiable MFA, absent/fallback/different-database authority and unauthorized reason review; real authoritative concurrent grant/revoke/issue and forced audit/history/session rollback and retry; preserve self-change/initial-rotation regression. Label direct-service and doubled-connection tests separately and do not count synthetic owner-inserted evidence as governance. Recheck migration 1303 collision before publication; run branch chain and isolated combined 1302→1303 separately.

## Policy clarification

The removed provisional policy was an uncommitted experimental `CUSTOMER_IDENTITY_GLOBAL_GRANT_ACTION` entry in `src/authorization/governed-action.registry.ts` that guessed `workforce.role.assign`, SUPER_ADMIN maker and FINANCE_CONTROLLER checker. It was removed because its applicability had not been established, not because the approved issuance capability was withdrawn. The approved `customer.credentials.issue` function seed and `SUPER_ADMIN` EXECUTE role-function seed remain in `src/authorization-catalogue/authorization-catalogue.seed.ts`; the route requires that function in `src/authorization/route-policy-registry.ts`. They do not grant global scope, and normal issuance/reissuance remains blocked by `CredentialMutationContainmentGuard` on `src/admin/admin-customer-credentials.controller.ts`. Manual unlock/legacy mutation containment remains in `src/customer-authentication/customer-authentication.controller.ts`. The protected reserved action remains listed in `protected-authority.actions.ts` but its service hooks fail closed. No approved grant workflow has been removed: it has not yet been implemented.

## Source and patch manifest

The following is the complete `git status --short` manifest when this handoff was written, including this untracked handoff itself. `M` means modified tracked source, `??` means untracked file. Review tracked changes using `git diff HEAD -- <path>` and untracked files directly; `git diff` alone does not include untracked content. Do not publish local environment files, secrets, dependencies or test database data. The repository and these uncommitted files remain in `/home/user/monienaija`.

```text
 M src/admin/admin-customer-credentials.controller.ts
 M src/authorization-catalogue/authorization-catalogue.seed.ts
 M src/authorization/privileged-action-approval.service.ts
 M src/authorization/protected-authority.actions.ts
 M src/authorization/protected-authority.service.ts
 M src/authorization/route-policy-registry.ts
 M src/customer-app/customer-app.controller.ts
 M src/customer-app/dto/rotate-initial-customer-credential.dto.ts
 M src/customer-authentication/customer-authentication.controller.ts
 M src/customer-authentication/customer-authentication.service.ts
 M src/customer-authentication/dto/create-authentication-credential.dto.ts
 M src/customer-authentication/dto/create-mfa-enrollment.dto.ts
 M src/customer-authentication/dto/create-mfa-method.dto.ts
 M src/customer-authentication/dto/create-password-reset-request.dto.ts
 M src/customer-authentication/dto/create-recovery-code.dto.ts
 M src/customer-authentication/dto/create-trusted-device.dto.ts
 M src/customer-authentication/dto/issue-password-reset-token.dto.ts
 M src/customer-authentication/dto/record-failed-authentication.dto.ts
 M src/customer-authentication/dto/rotate-password.dto.ts
 M src/customer-authentication/dto/unlock-credential.dto.ts
 M src/customer-authentication/dto/update-authentication-credential.dto.ts
 M src/customer-authentication/dto/update-mfa-enrollment.dto.ts
 M src/customer-authentication/dto/update-mfa-method.dto.ts
 M src/customer-authentication/dto/update-password-reset-request.dto.ts
 M src/customer-authentication/dto/update-password-reset-token.dto.ts
 M src/customer-authentication/dto/update-recovery-code.dto.ts
 M src/customer-authentication/dto/update-trusted-device.dto.ts
 M src/production/production-readiness.service.ts
 M test/arena4-customer-journey.integration.spec.ts
 M test/migration-chain.integration.spec.ts
 M test/migration-identity-renumber-upgrade.integration.spec.ts
 M test/migration-inventory.spec.ts
 M test/protected-authority-boundary.integration.spec.ts
 M test/stage10-recovery-migration.integration.spec.ts
 M test/stage8-financial-engine-migration.integration.spec.ts
?? audit-artifacts/arena23-arena20-contract-handoff.md
?? audit-artifacts/arena23-authority-blocker-handoff.md
?? audit-artifacts/arena23-credential-review.md
?? src/authorization/customer-credential-mfa-freshness.ts
?? src/customer-authentication/credential-mutation-containment.guard.ts
?? src/migrations/1785753601303-CreateCustomerIdentityGlobalScope.ts
?? test/arena23-credential-containment.integration.spec.ts
?? test/arena23-credential-containment.spec.ts
?? test/arena23-customer-credential-mfa-freshness.spec.ts
?? test/arena23-global-scope-storage.integration.spec.ts
?? test/arena23-protected-authority-opt-in.spec.ts

```
