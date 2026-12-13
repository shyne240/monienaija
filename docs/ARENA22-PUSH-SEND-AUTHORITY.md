# ARENA 22 — Push send authority: existing mapping and the gap

Status: **MAPPING COMPLETE, TWO NAMED CAPABILITIES PROPOSED, NOT IMPLEMENTED.**
Date: 2026-12-12 (UTC). Branch `arena/b27181af-monienaija`. Nothing pushed, merged or deployed.

The owner's instruction, verbatim in effect:

> Reuse existing customer-send authority only for customers. Do not extend it implicitly to Agents
> or staff. Map existing authority for those recipients; where absent, submit a concrete
> named-capability and scope proposal before enabling their send actions. Continue independent
> transport/client work meanwhile.

This document is that mapping. It answers one question per audience: **what existing authority
already allows a staff member to send a message to this recipient, and if nothing does, what exactly
is missing?** It proposes; it does not implement, and it enables nothing.

---

## 1. What already exists (verified in code, not assumed)

| Control                                                          | Where                                          | What it bounds                                                               |
| ---------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------- |
| `notification.customer_send`                                     | `admin-customer-notification.controller.ts:23` | Who may send a staff-authored message to a **customer**                      |
| `notification.view_deliveries`                                   | `admin-customer-notification.controller.ts:24` | Who may read delivery history                                                |
| `ALLOWED_WORKFORCE_TYPES = ['OPERATOR','PRIVILEGED']`            | Same controller, `requireFunction`             | Which workforce types may reach the surface at all                           |
| `principal.readOnlyPrincipal` refusal                            | `requireFunction`, re-checked in the service   | Read-only staff cannot send, whatever their function grants                  |
| `InstitutionWorkforceScopeService.assertCanAccessCustomerRecord` | `institution-workforce-scope.service.ts:265`   | Whether _this_ staff member may touch _this_ customer                        |
| Route policy for the three customer-notification routes          | `route-policy-registry.ts:2570-2600`           | Function code per route, `WORKFORCE_SESSION` auth mode, denied-attempt audit |
| Preview → confirm → send                                         | `customer_notification_send_previews`          | No blind send; destination and consent re-resolved at confirm                |
| Audit                                                            | `AuditService` on preview, send and quota      | Attribution per message                                                      |

**Critical detail most likely to be missed:** the institution scope check is implemented as
`assertCanAccessCustomerRecord(principal, customerId)`, and it resolves scope by looking up
`customer_institution_enrolments` for that customer. Its `ASSIGNED_INSTITUTIONS` and
`UNASSIGNED_DIRECT_ONLY` modes are both defined entirely in terms of **customer enrolment**. It is
a per-customer predicate. There is no code path in it that could answer a question about an agent
or a staff principal.

---

## 2. Mapping by recipient audience

### 2.1 CUSTOMER — existing authority is sufficient (reused, unchanged)

`notification.customer_send` + the customer-record scope check + preview/confirm + audit already
answer "may this staff member message this customer". **No new capability is required, and none is
proposed.** Per the owner's instruction, this authority is reused for customers **only**.

### 2.2 AGENT — **no authority exists. This is the gap.**

Searched exhaustively; nothing authorizes a staff-initiated message to an agent:

- `notification.customer_send` is named for and gated on a customer record. Its scope check cannot
  evaluate an agent id — `assertCanAccessCustomerRecord` would look up enrolments for a value that
  is not a customer.
- There is no `notification.agent_send`, `notification.staff_send`, or equivalent in the function
  catalogue. The only notification functions are `customer_send`, `view_deliveries`, `test_send`
  (a connectivity check with fixed content) and `provider.*` (configuration).
- The agent routes (`/agents/me/*`) are **AGENT-authenticated self-service**, not a staff surface.
  An agent may read its own receiving number; nothing there lets a staff member message an agent.
- `agent_notification_preferences` exists and governs whether an agent receives SMS. A preference
  is consent, not authority to send.

**Conclusion: absent.** Sending to an agent today is impossible, and that is correct rather than
merely unimplemented.

### 2.3 STAFF — **no authority exists, and it needs a different justification than agents.**

Same catalogue search: no function code covers messaging a staff principal. Institution scope does
apply here (a principal may only address colleagues assigned to an institution it is itself
assigned to), but scope is a _bound_, not a _grant_: it can only narrow a send that some function
code already authorises. It cannot authorise one by itself, and no such code exists.

A staff-to-staff message is also a genuinely different risk from staff-to-customer: it is
peer-to-peer within an authority hierarchy, and it can be used to impersonate operational direction
("transfer the funds", "approve this") to a colleague. That risk does not appear in the
customer-send surface, which addresses the public.

**Conclusion: absent.**

---

## 3. Proposal — one named capability per audience (for approval, not implemented)

Two separate capabilities, not one. A single `notification.send` covering all three audiences would
hand a staff-to-customer ability the power to message colleagues, which is a strictly larger grant
than the one being justified.

### 3.1 `notification.agent_send`

| Field             | Proposed value                                                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Function code     | `notification.agent_send`                                                                                                                                                   |
| Scope statement   | Authorizes a **single** staff-authored message to **one** agent, on channels that agent has consented to, within the sending principal's existing institutional assignment. |
| Who may hold it   | `OPERATOR` and `PRIVILEGED` workforce types only, matching the existing customer-send allowlist. Never `readOnlyPrincipal`.                                                 |
| Resource checked  | The **agent's own institution** via the existing `AgentInstitutionResolver`, plus the sender's reach via the existing `assertCanAccessInstitution`. See §3.3.               |
| Explicitly NOT    | Cross-institution targeting; any agent outside the sender's assignment; batch or group addressing; any security/OTP event type.                                             |
| New governance    | None. Reuses `AuditService`, preview → confirm, and the existing delivery pipeline.                                                                                         |
| CAPS / THRESHOLDS | **None proposed.** The owner directed that caps and thresholds not be invented. If one is wanted later, it is their number, not mine.                                       |

### 3.2 `notification.staff_send`

| Field             | Proposed value                                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Function code     | `notification.staff_send`                                                                                                                                                                                                                        |
| Scope statement   | Authorizes a **single** staff-authored message to **one** named staff principal, within the same institution, on channels that principal has consented to.                                                                                       |
| Who may hold it   | `PRIVILEGED` only. **Not** `OPERATOR` — messaging a peer is an escalation relative to messaging a customer, and the agent case above is already the larger of the two operational surfaces. This is a proposal for the owner to narrow or widen. |
| Resource checked  | The **target staff principal's** ACTIVE `workforce_institution_assignments` rows intersected with the sender's own assignments. Both stores already exist; nothing new is needed.                                                                |
| Explicitly NOT    | Any message presented as operational direction to take a financial or security action; any security/OTP event type; cross-institution; batch.                                                                                                    |
| New governance    | None beyond the two items below.                                                                                                                                                                                                                 |
| CAPS / THRESHOLDS | **None proposed**, per the same instruction.                                                                                                                                                                                                     |

### 3.2b Staff recipients: the authoritative affiliation source, and the ambiguous cases

**Source of the recipient's affiliation.** `workforce_institution_assignments`
(`principal_id`, `institution_id`, `status IN ('ACTIVE','REVOKED')`, `revoked_at`). This is the
same table that establishes a _sender's_ reach, which is what makes the comparison meaningful: both
parties are described by the same governed store, not by two different notions of "belongs to".

`principal_id` is `VARCHAR(160)`, not a UUID, so a staff recipient is not required to be a UUID — and
the push destination row stores `staff_principal_id` as the same `VARCHAR(160)`. The two join.

**Deliberately NOT the source:** `institution_agent_affiliations`. That table holds _agent_ to
institution relationships and carries an `agent_id UUID` foreign key to `agents`. A staff principal
is not an agent, has no `agents` row, and the `AgentInstitutionResolver` reads only
`institution_agent_affiliations` and `financial_institutions`. **It therefore says nothing about
staff affiliation, and must not be used to establish it.** Using it would either fail the UUID shape
check or, worse, silently resolve against an unrelated id.

**Multiple institutions.** Not an error and not a pick-one situation: the unique index
`uq_workforce_institution_active (principal_id, institution_id) WHERE status='ACTIVE'` allows a
principal to hold several simultaneous ACTIVE assignments. The rule is **intersection, not
existence**:

    sendable ⟺ assignments(sender) ∩ assignments(recipient) ≠ ∅

A sender assigned only to A who addresses a recipient assigned to A and B is allowed, and the send is
bounded to that shared institution. A sender assigned only to A addressing a recipient assigned only
to B is refused. Neither party's full assignment list is disclosed — the recipient sees a message, not
an institution inventory.

**Ambiguous affiliation.** Two distinct cases, both fail closed:

- _Recipient with NO ACTIVE assignment_ — not addressable. There is no institution to authorize
  against, so a message cannot be scoped. This is a refusal, **not** a platform-wide fallback: an
  unassigned principal is not implicitly everyone's colleague.
- _Recipient affiliations present but the sender holds the platform-authority function_ —
  `InstitutionWorkforceScopeService.PLATFORM_FUNCTION` (`institution.attribution.view`) short-circuits
  `assertCanAccessInstitution`. That is an existing governed grant, so it is honoured — but it is a
  **separate, auditable function code**, not a side effect of holding `notification.staff_send`. A
  platform-wide sender must hold the platform function explicitly.

**Platform staff as recipients.** A principal with no ACTIVE assignment cannot be targeted by a
non-platform sender (above). A platform-function holder may target any principal who has at least one
ACTIVE assignment, since the intersection with "all institutions" is non-empty. Note this still
requires the recipient to be _assigned somewhere_ — platform authority widens whom the sender may
reach, it does not manufacture an affiliation for an unassigned recipient.

### 3.3 Exact composition for Agents

Two independent resolutions, in this order, both against governed stores and neither substitutable
for the other:

```
STEP 1  recipient institution       AgentInstitutionResolver.resolve(manager, agentId)
        reads                       institution_agent_affiliations (status <> 'TERMINATED')
                                    × financial_institutions (status, deleted_at)
        yields                      RESOLVED(institutionId)  |  unresolved(reason)

STEP 2  sender reach                InstitutionWorkforceScopeService.assertCanAccessInstitution(
                                      principal, resolution.institutionId)
        reads                       workforce_institution_assignments
                                      WHERE principal_id = sender AND institution_id = <step 1>
                                        AND status = 'ACTIVE'
                                    OR sender.scopes includes the platform function

THEN    compare institutions        the message is scoped to step 1's institution, which step 2
                                    has just authorised the sender to act within

AND     the function code           notification.agent_send   (proposal §3.1)
AND     not readOnlyPrincipal
```

Refusal points, each with its own reason rather than a generic denial:

| Step 1 outcome                               | Result                                                               |
| -------------------------------------------- | -------------------------------------------------------------------- |
| `NO_AFFILIATION`                             | refused — an agent with no institution cannot be scoped              |
| `AFFILIATION_SUSPENDED`                      | refused — suspension is not affiliation                              |
| `CONFLICTING_AFFILIATION`                    | refused — never pick one                                             |
| `INSTITUTION_MISSING` / `INSTITUTION_CLOSED` | refused                                                              |
| `NOT_CONFIGURED` (schema absent)             | refused, and reported as a deployment fault, not a permission denial |
| non-UUID agent id                            | refused before any query                                             |

**Step 1 does not authorize anything on its own.** It answers "which institution is this agent in".
Step 2 answers "may this sender act inside that institution". A sender holding
`notification.agent_send` but not assigned to the agent's institution is refused by step 2 — which is
why the function code alone must never be treated as sufficient.

**There is no transaction to reuse here.** `AgentInstitutionResolver` requires an `EntityManager` and
takes `FOR SHARE` locks by design, because its original caller posts money. A push send is not a
financial posting, so the send path should pass `lock: 'NONE'` and accept that the affiliation may
change between authorization and delivery — which is already covered, because destination
eligibility is revalidated at send time against the session, and a revoked session suppresses the
delivery regardless of affiliation.

### 3.3b Why the Agent resolver is not reused for staff

`AgentInstitutionResolver` opens with `institution_agent_affiliations`, whose `agent_id` is a
`UUID FOREIGN KEY REFERENCES agents(id)`. A workforce principal has **no** `agents` row, and
`staff_principal_id` is `VARCHAR(160)`. The resolver additionally rejects any non-UUID id outright.
So it is structurally incapable of resolving staff affiliation, and I am not assuming otherwise:
staff affiliation comes from `workforce_institution_assignments` (§3.2b), a different table with a
different key type and a different status vocabulary (`ACTIVE/REVOKED` vs
`ACTIVE/SUSPENDED/TERMINATED`).

### 3.3c The institution resolvers DO exist — corrected finding

My first draft of this document said no affiliation resolver existed and that one would have to be
written. That was wrong, and I verified it in code rather than leaving the claim standing. Two
authoritative, already-governed mechanisms exist:

**Agent side — `src/institution/agent-institution-resolver.ts`** (`AGENT_INSTITUTION_RESOLVER`)
resolves the agent's institution from `institution_agent_affiliations` joined to
`financial_institutions`. It returns a discriminated union, never `null`, and distinguishes
`NO_AFFILIATION`, `AFFILIATION_SUSPENDED`, `CONFLICTING_AFFILIATION`, `INSTITUTION_MISSING`,
`INSTITUTION_CLOSED` and `NOT_CONFIGURED`. It refuses a non-UUID agent id. It is explicitly
documented as derived only from the authenticated agent identity — never from a caller-supplied
identifier, token claim or default.

**Staff side — `InstitutionWorkforceScopeService`**
(`src/institution/institution-workforce-scope.service.ts`). Two methods matter:

- `assertCanAccessInstitution(principal, institutionId)` — checks an ACTIVE
  `workforce_institution_assignments` row for `principalId`, or a platform-authority function.
  **This takes only `principalId` and `scopes`, so it is already principal-type-agnostic** and
  applies unchanged to a workforce principal sending to an agent.
- `institutionIdsForPrincipal(principalId)` — that principal's ACTIVE assignments.

So the send authority composes from existing parts rather than needing a new resolver:

    SEND AUTHORIZED  ⟺  function code held (proposal §3.1 / §3.2)
                     ∧  principal is not read-only
                     ∧  agent: agentInstitutionResolver.resolve(...) = RESOLVED
                     ∧  staff: assertCanAccessInstitution(sender, resolvedInstitution)

This is why `assertCanAccessCustomerRecord` must NOT be reused: it is the wrong _question_
("is this customer enrolled where I am assigned"), not merely the wrong type. The agent's
institution comes from the agent's own affiliation row; the sender's reach comes from the sender's
assignment row; the two are compared as institutions. No customer enrolment is consulted, and no
affiliation data is invented — an agent with `NO_AFFILIATION` is simply not addressable.

**What genuinely remains to be built** is therefore small and is _not_ an authority mechanism:

1. A thin `canSendToAgent` / `canSendToStaff` composition over the two resolvers above, plus its
   tests (including: suspended affiliation, sender not assigned to that institution, conflict).
2. The preview → confirm surface for the new audiences, mirroring the customer one.
3. The function-code entries in the catalogue and their role mapping.

Item 3 is the part that needs your decision. Items 1–2 are mechanical once §3.1/§3.2 are approved.

### 3.3 What genuinely has to be built before either capability can be granted

Both capabilities need a resolver the system does not have: **"which institution is this agent /
staff principal affiliated with, and is the sender assigned to it?"** Today's equivalent
(`assertCanAccessCustomerRecord`) is customer-enrolment-shaped and cannot be generalized by
renaming it. Building that resolver is the real work, and it belongs with the institution-scope
owner, not in this branch.

---

## 4. What is deliberately NOT proposed

- **No caps, thresholds, rate limits or approval counts.** The owner directed that these not be
  invented. The earlier draft's 500 / 100 / 5-per-hour figures remain withdrawn.
- **No security-event exclusions as a new rule.** `SECURITY_DIRECT_ONLY` already excludes them
  structurally, for every audience; nothing new is needed and nothing new is claimed.
- **No group, audience or bulk capability.** Remains disabled and out of scope.
- **No implicit extension of `notification.customer_send`.** It is reused for customers and
  nothing else.

---

## 5. Consequence for implementation

| Work                                                              | Blocked by this? | Notes                                                                                                   |
| ----------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------- |
| Shared FCM transport                                              | **No**           | Implemented. Transport is audience-agnostic.                                                            |
| Destination registration + lifecycle (agent, staff)               | **No**           | Implemented: each principal manages its **own** destination. Self-registration is not a send authority. |
| Delivery pipeline, resolver eligibility, sweep                    | **No**           | Implemented.                                                                                            |
| Staff **composing** a message to an agent or another staff member | **Yes**          | Needs `notification.agent_send` / `notification.staff_send` above.                                      |
| Staff composing a message to a customer                           | **No**           | Existing `notification.customer_send`, unchanged.                                                       |

So the independent work the owner asked to continue meanwhile — transport and client — is
unblocked and underway; only the send actions for the two new audiences wait on a decision.

---

## 6. Approval table — the single decision the owner has to make

Neither capability is granted. `workforce-push-send.service.ts` ships with `functionCode: null`
for both audiences, so every request is refused with `SEND_CAPABILITY_NOT_GRANTED` regardless of
role, and an HTTP test proves that against the running application.

|                                       | `notification.agent_send`                                                                                                                                                                                    | `notification.staff_send`                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| **Status**                            | PROPOSED — ungranted                                                                                                                                                                                         | PROPOSED — ungranted                                                   |
| **Proposed holder roles**             | `OPERATOR`, `PRIVILEGED` — the same workforce types the existing customer-send surface admits                                                                                                                | `PRIVILEGED` only                                                      |
| **Existing functions relied on**      | `notification.customer_send` is **not** reused. The new code would be additive; the pre-conditions below reuse existing authorities                                                                          | same                                                                   |
| **Institution scope: recipient side** | the agent's own `institution_agent_affiliations` row (ACTIVE), institution must be `APPROVED`                                                                                                                | the recipient's `workforce_institution_assignments` rows (ACTIVE)      |
| **Institution scope: sender side**    | `workforce_institution_assignments` for the sender, same institution                                                                                                                                         | the same table, the same institution — intersection, not existence     |
| **Ambiguity rule**                    | `CONFLICTING_AFFILIATION` refuses                                                                                                                                                                            | two shared institutions refuse at preview; the chosen one is persisted |
| **Platform-wide exception**           | **NONE — path disabled.** `institution.attribution.view` is a _read_ authority over attribution and is explicitly NOT consulted for sending. `platformSendScope: null` closes the branch for every principal | same, same `null`                                                      |
| **Separate send scope needed?**       | Yes, if platform-wide messaging is ever wanted: a dedicated send-scope function granted on its own merits. Proposed, not created; no such function exists today                                              | same                                                                   |
| **Read-only principals**              | refused (`READ_ONLY_PRINCIPAL`)                                                                                                                                                                              | refused                                                                |
| **Caps / thresholds**                 | none proposed — not invented                                                                                                                                                                                 | none proposed                                                          |
| **Is `PRIVILEGED` alone sufficient?** | **No.** It grants nothing by itself: the function code must be held, the sender must be assigned to the institution (or hold the platform function), and the recipient must be deliverable                   | **No.** Same three conditions, and the role list is narrower           |

Two notes the owner should weigh:

1. **`PRIVILEGED` is a taxonomy flag, not a send grant.** `WorkforceSessionService.principal()` sets
   `type: 'PRIVILEGED'` when the principal's roles carry the catalogue's `administrative_capability`
   flag. That is a statement about administrative breadth, not about messaging. Treating it as
   sufficient would let any administrator message any agent or colleague in their institution
   without a function code ever being granted, which is why the service checks the function first
   and refuses when it is absent.
2. **The platform exception is gone, and that was a correction, not a preference.** The previous
   revision of this document proposed reusing `institution.attribution.view` as the platform-wide
   send path on the grounds that it "already exists and is auditable". That reasoning was wrong:
   auditability of a read capability says nothing about whether it should confer a write power, and
   reusing it would have silently widened every attribution reader into a cross-institution
   messenger. `SendCapabilityPolicy.platformSendScope` now exists so the distinction is explicit in
   the type, ships as `null` for both audiences, and a test proves a principal holding
   `institution.attribution.view` (and even a fabricated `notification.platform_send`) is still
   refused with `SENDER_NOT_ASSIGNED_TO_INSTITUTION`. **If platform-wide messaging is ever wanted it
   needs its own send-scope decision, which is a separate approval and is not requested here.**

### What "enabling" would take

Set `functionCode` in `SEND_CAPABILITIES` (controller) and in the module factory, add the code to
the authorisation catalogue seed, map it to the roles above, and add it to the route policy's
`requiredFunctions`. Four places, all named in comments, none of them done here.

---

## 7. Locking, the race window — measured, then closed

The previous revision of this section argued that "each read happens inside one transaction", and
concluded from READ COMMITTED plus repeated reads that "there is **no** window in which we read an
authorization state that never existed." **That conclusion was not established by the evidence
offered.** Reading repeatedly inside one transaction says nothing about what a _competing_
transaction is allowed to commit. So this branch now demonstrates the interleaving instead.

### 7.1 What was measured

`test/arena22-workforce-push-concurrency.integration.spec.ts` parks the confirming transaction
_inside_ its delivery insert using a test-only `BEFORE INSERT` trigger that sleeps, so every
authorization read has already succeeded but the row is not yet written. A second database
connection then commits `UPDATE workforce_institution_assignments SET status='REVOKED'`.

Observed before the fix: **the revocation committed immediately and the delivery was still written**
afterwards, authorized by a read taken before the revocation. That is a real check-then-act gap, and
the earlier document's claim that it did not exist was false.

### 7.2 The fix, and why it is not a feature flag

The confirm path now takes `FOR SHARE` on exactly the rows its decision depends on:

| Table                                    | Predicate                                   | Lock        |
| ---------------------------------------- | ------------------------------------------- | ----------- |
| `institution_agent_affiliations` (AGENT) | the recipient agent's live affiliation      | `FOR SHARE` |
| `workforce_institution_assignments`      | recipient's ACTIVE assignment to that inst. | `FOR SHARE` |
| `workforce_institution_assignments`      | sender's ACTIVE assignment to that inst.    | `FOR SHARE` |
| `financial_institutions`                 | that institution, `status='APPROVED'`       | `FOR SHARE` |

`FOR SHARE` is the weakest lock that expresses "this row must not change while I rely on it". It
does not block readers, only writers, and only on these four narrow predicates — not the tables. It
uses the mechanism the codebase already relies on (`assertCanAccessInstitution` takes the same kind
of lock when given a manager), so no new locking concept is introduced. There is **no production
feature flag** to compare strategies: the shipped behaviour is the single recommended approach.

The same test now asserts the property that matters: while the confirm is parked, the competing
revocation **has not committed**; it waits for the confirm transaction to end. Verified by removing
the `FOR SHARE` on the sender's assignment and watching exactly that assertion fail.

### 7.3 The residual window that remains

With the lock, the authorization state cannot change _during_ the confirm. What remains is
deliberate and bounded:

1. **The worker dispatch revalidates destination and session, not sender authority.** A revocation
   committing _after_ the confirm transaction ends does not cancel a delivery that was already
   authorized. `arena22-workforce-push-dispatch` asserts this explicitly, so it is a stated boundary
   rather than an omission.
2. **Raw payload contents are not revalidated at dispatch**, beyond the existing safety screening.
3. **Lock hold time is the confirm transaction**, which is short (one insert plus reads). At
   workforce-message volumes this is not a contention concern; if it ever became one, the fix is to
   narrow the read set, not to drop the lock.

### 7.4 Dispatch-time revalidation, stated precisely

The owner asked for an exact split. At dispatch (`NotificationDeliveryProcessor.processOne`):

| Concern                       | Rechecked at dispatch? | Where it is enforced instead                            |
| ----------------------------- | ---------------------- | ------------------------------------------------------- |
| Destination still live        | **Yes**                | `push_device_tokens` revocation + resolver              |
| Session still authenticated   | **Yes**                | session status/expiry → `PUSH_TOKEN_DEPENDENCY_MISSING` |
| Sender's send authority       | **No** (by design)     | confirm transaction, under `FOR SHARE`                  |
| Recipient affiliation         | **No** (by design)     | confirm transaction, under `FOR SHARE`                  |
| Persisted institution context | **No** (by design)     | persisted on the preview and re-checked at confirm      |

Rationale for the "No" rows: a queued message was authorized when confirmed; re-deriving a mutable
institutional graph at dispatch would let an unrelated administrative change silently destroy
already-approved work, and would make delivery timing decide authorization. The asymmetry is
intentional: a _device_ that is gone must not receive, but a _decision_ already made stands.

**Error, not silence.** Every refusal is an explicit reason code (`SEND_FUNCTION_REVOKED`,
`SENDER_NOT_ASSIGNED_TO_INSTITUTION`, `RECIPIENT_NOT_ASSIGNED`, `AGENT_AFFILIATION_SUSPENDED`,
`AUTHORIZATION_CONTEXT_CHANGED`, `RECIPIENT_NOT_DELIVERABLE:*`), never a generic denial.
