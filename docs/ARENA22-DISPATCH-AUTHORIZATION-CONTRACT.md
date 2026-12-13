# ARENA 22 — Dispatch authorization contract (proposal)

## 0. Why this document exists

The previous report said dispatch "revalidates destination and session" and left it there. That
wording invites the reader to assume the other authorization conditions are somehow covered too.
They are not. This document separates the two things that were being conflated:

- **Durable authorization** — the decision made at confirmation. It must _survive_ ordinary
  lifecycle noise, otherwise a message approved at 10:00 becomes unsendable at 10:05 because
  someone edited an unrelated affiliation row.
- **Conditions that must cancel a queued delivery** — changes that mean _this message should no
  longer arrive at all_, not merely that its paperwork changed.

## 1. Measured baseline — what dispatch actually does today

`test/arena22-workforce-push-dispatch-authorization.integration.spec.ts` applies each condition
**after** a real preview→confirm and records the observed outcome. These are results, not opinions:

| #   | Condition applied after confirm      | Observed outcome | Covered today? |
| --- | ------------------------------------ | ---------------- | -------------- |
| 1   | Sender's send permission revoked     | `SENT` (1)       | **No**         |
| 2   | Recipient affiliation `SUSPENDED`    | `SENT` (1)       | **No**         |
| 3   | Institution no longer `APPROVED`     | `SENT` (1)       | **No**         |
| 4   | Recipient assignment revoked (STAFF) | `SENT` (1)       | **No**         |
| 5   | Recipient session terminated         | `SKIPPED`        | **Yes**        |
| 5b  | Recipient account `SUSPENDED`        | `SKIPPED`        | **Yes**        |

So dispatch currently covers **2 of 6**. Both of those come from the existing resolver
(`agents.status`, session liveness); neither is a workforce-authorization check. Conditions 1–4 are
recorded as sent — a suspended-affiliation agent still receives the message today.

This corrects my earlier framing twice over: destination/session checks do **not** cover 1–4, and
condition 5b was already covered by the resolver rather than only by the session.

## 2. The contract now implemented (recipient side)

Recipient-side eligibility is **implemented**. It runs in `NotificationChannelResolverService`,
which the processor already consults before any provider call, and it judges eligibility against the
institution **persisted on the delivery payload** (`payload.workforceAuthorization
.authorizedInstitutionId`, written by `recordDelivery`). It never recomputes an intersection — a
different institution is a refusal, not a re-address.

| Condition after confirm                          | At dispatch   | Suppression reason                             |
| ------------------------------------------------ | ------------- | ---------------------------------------------- |
| Recipient affiliation `SUSPENDED`                | **Cancelled** | `RECIPIENT_AFFILIATION_SUSPENDED`              |
| Recipient affiliation gone/terminated            | **Cancelled** | `RECIPIENT_AFFILIATION_REVOKED`                |
| Affiliation moved to another institution         | **Cancelled** | `RECIPIENT_AFFILIATION_CHANGED`                |
| Institution closed / not `APPROVED` / deleted    | **Cancelled** | `INSTITUTION_NOT_APPROVED`                     |
| Staff recipient assignment revoked               | **Cancelled** | `RECIPIENT_ASSIGNMENT_REVOKED`                 |
| No persisted institution on a workforce delivery | **Cancelled** | `AUTHORIZATION_CONTEXT_MISSING`                |
| Account suspended                                | **Cancelled** | `AGENT_NOT_DELIVERABLE` (pre-existing)         |
| Session terminated                               | **Cancelled** | `PUSH_TOKEN_DEPENDENCY_MISSING` (pre-existing) |

Two properties that make this safe rather than merely strict:

- **It is scoped to workforce deliveries.** The check fires only when the delivery carries a
  workforce authorization context, or when its event type is `workforce.push_message` (which then
  fails closed if the context is missing). A customer SMS/PUSH has no such context and is untouched
  — asserted by a regression test.
- **It never guesses.** A workforce delivery whose context is absent or unreadable is suppressed
  rather than treated as "no checks required", because "missing context" is precisely how a bypass
  would be built.

**Residual window.** Between the resolver's read and the provider call there is a sub-second window
in which an affiliation could change. Closing it would mean holding a share lock across a network
call to the provider, coupling an external dependency to database lock time. Bounded and accepted.

## 3. Sender authority at dispatch — Option B (owner-approved, implemented)

The owner selected **Option B**: a queued staff-authored custom message is cancelled if the sender
no longer holds the required authority at dispatch.

Implemented checks, in `workforceSenderIneligible`, run for any delivery carrying a workforce
authorization context:

| Check                                                         | Failure reason                     |
| ------------------------------------------------------------- | ---------------------------------- |
| Sender is attributable at all                                 | `SENDER_AUTHORITY_UNAVAILABLE`     |
| At least one ACTIVE catalogue role assignment                 | `SENDER_PERMISSION_REVOKED`        |
| Not every remaining role is read-only                         | `SENDER_READ_ONLY`                 |
| Sender still assigned to the PERSISTED institution (`ACTIVE`) | `SENDER_INSTITUTION_SCOPE_REVOKED` |
| Persisted institution present                                 | `AUTHORIZATION_CONTEXT_MISSING`    |

**The capability is checked, not just the role.** A principal can keep every role assignment ACTIVE
and still lose the send function, because the catalogue's `authorization_role_functions` row is what
carries it. `workforceSenderIneligible` joins `a2_finance_role_assignments` → `authorization_roles`
→ `authorization_role_functions` and requires an ACTIVE row for the exact `function_code` recorded
on the delivery. The capability code is written onto the delivery payload at confirmation
(`payload.workforceAuthorization.capabilityCode`), so dispatch re-checks the capability the message
was actually sent under rather than inferring one.

**Missing authority or an unavailable dependency always refuses.** If the attribution row cannot be
read, the look-up throws, or no sender is recorded, the delivery is suppressed with an explicit
reason. "Cannot verify" is never treated as "authorized" — that is the single most likely way a
check like this gets defeated in practice.

### 3.1 Scope: individual custom messages only

Applies to deliveries that carry a workforce authorization context. **Automatic system and
transaction events never carry one**, so they are structurally excluded rather than special-cased —
there is no code path that could apply sender-revocation rules to `deposit.completed` or
`agent.suspended`. A test asserts a non-workforce delivery never produces a `SENDER_*` reason.

### 3.2 Audited cancellation reason

Each suppression writes `last_error` to the delivery row with one of the codes above, and the
attribution row already records `sender_principal_id` and `authorized_institution_id` per delivery.
A cancellation is therefore attributable to (message, sender, institution, reason) without reading
logs.

### 3.3 Residual race — what this does NOT do

The check runs immediately before the provider call. Between that read and the provider accepting
the message there is a window in which a revocation can land.

- **It cannot be closed by this design.** Closing it would mean holding a database lock across a
  network call to FCM, coupling provider latency to lock duration.
- **It cannot recall anything already submitted.** Once the provider accepts a message it is out of
  our control; there is no withdrawal API in use, and this branch does not claim one.
- A test pins this explicitly: a revocation after the provider accepted the send does **not** undo
  it, and `last_error` stays null because the delivery genuinely succeeded.

**The guarantee is: no message is submitted after a successful negative check. It is not: no
message reaches a revoked sender's recipient.**

## 4. Status

Implemented: recipient-side eligibility (8 checks) and sender-side authority under Option B (5
checks), with 16 tests in `arena22-workforce-push-dispatch-authorization` plus the worker
integration suite. The capability remains ungranted and no send route is enabled.
