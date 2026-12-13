# ARENA 22 — Consolidated capability / role / scope approval table

**Nothing in this table is granted.** Every row is PROPOSED and inert. `functionCode: null` in
`workforce-push-send.controller.ts` and `workforce-push-send.module.ts` refuses every request
regardless of role, and an HTTP test proves that against the running application.

## 1. The four bounded items (owner scope) and their state

| #   | Item                                            | Implementation                     | Live?                                      |
| --- | ----------------------------------------------- | ---------------------------------- | ------------------------------------------ |
| 1   | Shared FCM transport                            | Present, shared with customer push | Registered but no workforce path activated |
| 2   | Ordinary Agent Android push                     | Implemented, ungranted             | **No**                                     |
| 3   | Staff browser push                              | Implemented (STAFF_WEB scope)      | **No**                                     |
| 4   | Individual custom messages + governed templates | Implemented, ungranted             | **No**                                     |
| —   | Groups / bulk                                   | **Disabled**                       | **No**                                     |

## 2. Capability / role / scope — one explicit row each

Every row is PROPOSED and ungranted. "Allowed" describes what the code would permit **if** the
function code were granted; today `functionCode: null` refuses all of it.

| #   | Capability                          | Role                    | Allowed?                                                                                                        | Institution scope                                                                                                 | Platform-wide? |
| --- | ----------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | `notification.agent_send`           | `OPERATIONS`            | **Allowed (proposed)**                                                                                          | Sender assigned to the recipient's affiliated institution; recipient affiliation `ACTIVE`, institution `APPROVED` | **No**         |
| 2   | `notification.agent_send`           | `FINANCE_PREPARER`      | **Allowed (proposed)**                                                                                          | same                                                                                                              | **No**         |
| 3   | `notification.agent_send`           | `AGENT_NETWORK_MANAGER` | **Allowed (proposed)**                                                                                          | same                                                                                                              | **No**         |
| 4   | `notification.agent_send`           | `FINANCE_CONTROLLER`    | **Denied**                                                                                                      | —                                                                                                                 | No             |
| 5   | `notification.agent_send`           | `FINANCE_AUDITOR`       | **Denied** (read-only principal)                                                                                | —                                                                                                                 | No             |
| 6   | `notification.agent_send`           | `SUPER_ADMIN`           | **Denied by default** — no implicit grant; must be granted explicitly through the catalogue like any other role | —                                                                                                                 | **No**         |
| 7   | `notification.staff_send`           | `FINANCE_CONTROLLER`    | **Allowed (proposed)**                                                                                          | Sender and recipient both `ACTIVE` in the SAME persisted institution; intersection, never existence               | **No**         |
| 8   | `notification.staff_send`           | `FINANCE_AUDITOR`       | **Denied** (read-only principal; a read-only role may not author messages)                                      | —                                                                                                                 | No             |
| 9   | `notification.staff_send`           | `OPERATIONS`            | **Allowed (proposed)**                                                                                          | same as row 7                                                                                                     | **No**         |
| 10  | `notification.staff_send`           | `FINANCE_PREPARER`      | **Denied**                                                                                                      | —                                                                                                                 | No             |
| 11  | `notification.staff_send`           | `SUPER_ADMIN`           | **Denied by default** — same reasoning as row 6                                                                 | —                                                                                                                 | **No**         |
| 12  | `notification.staff_send`           | `AGENT_NETWORK_MANAGER` | **Denied**                                                                                                      | —                                                                                                                 | No             |
| 13  | **Platform-wide messaging**         | _any role_              | **Denied** — `platformSendScope: null`; `institution.attribution.view` is explicitly not a send grant           | n/a                                                                                                               | **Denied**     |
| 14  | Groups / bulk                       | _any role_              | **Denied** — out of scope, not implemented                                                                      | n/a                                                                                                               | **Denied**     |
| 15  | Automatic system/transaction events | _system_                | **Unchanged** — not governed by this table and NOT subject to the Option B sender check                         | existing rules                                                                                                    | existing       |

**Explicitly not present anywhere in this table:** an implicit or inherited `SUPER_ADMIN` grant, any
platform-wide exception, and any read-capability-to-send widening. Rows 6 and 11 deny `SUPER_ADMIN`
by default precisely because "administrator therefore messenger" is the assumption that turns an
administrative flag into a broadcast capability.

**Read-only principals are denied in both capabilities** regardless of role, and dispatch re-checks
it (`SENDER_READ_ONLY`).

|                                            | `notification.agent_send`                                                       | `notification.staff_send`                 |
| ------------------------------------------ | ------------------------------------------------------------------------------- | ----------------------------------------- |
| **Status**                                 | PROPOSED — ungranted                                                            | PROPOSED — ungranted                      |
| **Audience / scope**                       | Agent Android (`AGENT_ANDROID`)                                                 | Staff browser (`STAFF_WEB`)               |
| **Is `PRIVILEGED` type alone sufficient?** | **No** — taxonomy flag, not a grant                                             | **No**                                    |
| **Ambiguity rule**                         | `CONFLICTING_AFFILIATION` → refuse                                              | >1 shared institution → refuse at preview |
| **Persisted institution**                  | On preview AND delivery payload; re-checked by identity at confirm and dispatch | same                                      |
| **Caps / thresholds**                      | None proposed — not invented                                                    | none                                      |

## 3. What granting would require (four places, none done)

1. `SEND_CAPABILITIES` in `workforce-push-send.controller.ts` — set `functionCode`.
2. The module factory in `workforce-push-send.module.ts` — same.
3. The authorisation catalogue seed — add the function code.
4. `route-policy-registry.ts` — add the code to the workforce branch's `requiredFunctions`
   (currently absent precisely because the codes are proposal-only).

## 4. What is explicitly NOT proposed

- No platform-wide messaging authority (no `platformSendScope` value).
- No reuse of `institution.attribution.view` as a send grant.
- No recipient caps, approval thresholds or rate limits (withdrawn earlier; not reintroduced).
- No groups/bulk.
- No change to customer send authority or the existing customer messaging path.
- No re-derivation of institution intersections at dispatch.

## 5. Test reporting — verified at this commit

**Every suite passes. No test in this branch intentionally fails.**

| Suite                                           | Tests | Role                                                                             |
| ----------------------------------------------- | ----- | -------------------------------------------------------------------------------- |
| `arena22-push-reassignment-matrix`              | 23    | eviction closed, binding secret, rotation, replay, concurrency, recovery + reset |
| `arena22-push-registration-retry-scope`         | 7     | retry narrowed to the two live-destination constraints                           |
| `arena22-workforce-push-dispatch-authorization` | 16    | recipient gates + Option B sender gates + residual race                          |
| `arena22-push-audiences`                        | 18    | audience isolation, ownership                                                    |
| `arena22-push-self-registration`                | 15    | scope substitution + binding-secret reassignment                                 |
| `arena22-push-notifications`                    | 42    | FCM payload, scope distinction, token replay refused                             |
| `arena22-push-registration-http`                | 23    | registration HTTP contract                                                       |
| `arena22-workforce-push-send`                   | 21    | preview/confirm authorization                                                    |
| `arena22-workforce-push-dispatch`               | 5     | worker integration (Option B flipped)                                            |
| `arena22-workforce-push-concurrency`            | 5     | `FOR SHARE` + negative control                                                   |
| `arena22-workforce-push-governed`               | 4     | governed path, no trigger shortcuts                                              |
| `notification-migration-upgrade-01`             | 2     | migration compatibility                                                          |
| `arena21-customer-notification`                 | 4     | customer path unaffected                                                         |

**Total: 195 ARENA 22 tests** in this table (the repository total is larger; see the handoff
report). The previous `BASELINE EXPOSURE` item is gone: Option B was approved, so it is
now a required gate rather than a documented exposure. Tests that encoded the superseded
token-reassignment contract were **rewritten, not deleted**, so each policy change is visible in the
diff.

## 6. Remaining gaps

1. **Client implementation of the binding secret** — Arena 20 (Customer Android) and Arena 3 (Agent
   Android). Neither implements the protocol today; see the handoff report §2.
2. **Staff-browser protocol is not chosen.** Arena 22 proposes to own it and recommends WebAuthn;
   awaiting approval. No browser code written.
3. **Physical-device acceptance** still unverified; Firebase credentials remain in governed custody.
4. **Dispatch race** after the final check cannot be closed without holding a lock across provider
   I/O; documented, not claimed.
5. **No capability granted.** Nothing activated.
