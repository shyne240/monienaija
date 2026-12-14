# ARENA 24 — Dependency register (backend / authority gaps)

**Scope:** the genuine backend/authority gaps that remain after the complete-package scope
correction. Dependency #1 ("no approved designs") is withdrawn as factually false. These seven
(dependencies #2–#8) are each evidenced in the code, not asserted. Each one is a gap the frontend
cannot close by writing more UI: implementing the operation would mean inventing a contract,
authority, or financial value, which the brief forbids.

**What a dependency blocks, precisely:** it blocks the **operation** (the write, the pre-check, the
name-bearing read). It does NOT block layout work around it — the honest unavailable state that
names the missing contract is itself the correct, conforming presentation of a conditional frame.
Where a frame depends on a missing contract, the tracker (`FRAME-CONFORMANCE.csv`,
`remaining_dependency` column) records it against the exact frame.

---

## Register

| # | Missing contract | Exact gap | Affected frames | Next owner |
|---|---|---|---|---|
| 2 | Agent class funding capability read | No read contract exposes whether an Agent's class is funding-eligible; the API enforces the rule at submission only, so the UI cannot pre-check it. | G08 (Prepare Agent funding) | Product + API |
| 3 | Wallet attribution read | The only attribution read requires a customer-facing scope on another resource; there is no staff-scoped read for the funding queue. | G08, G11 | Product + API |
| 4 | `agent.view` for FINANCE_CONTROLLER, or a name-bearing projection on the funding queue | The checker inbox deliberately does not require `agent.view`, so a row cannot show the Agent's business name. It names the Agent UUID and states the withholding instead of guessing. | G11 (Independently review funding), G21 (Funding approvals inbox) | Product + security |
| 5 | Global maker request list | G10's "requests you prepared — last 7 days" exists only per-Agent; there is no global list keyed by maker across Agents, so it cannot be shown. | G10 (Funding request submitted) | Product + API |
| 6 | Prepare-time fee/commission pricing contract | No pricing contract is reachable at submission time, so a fee/commission estimate cannot be computed; the screen shows "not estimated" rather than guessing. | G09 (Review funding before submission) | Product + API |
| 7 | Exact write contracts for conditional layouts | No schema or authority for the write side of: customer class, institution create, tier policy, KYC provider, limit profile. The pack marks these "conditional positive layout only: original absent, policy/DTO not approved". | C15/C16/C23 (customer class), I05 (institution create), K09 (tier policy), K10 (KYC provider), P16 (limit profile) | Product + API |
| 8 | Staff directory for assignee selection | Assignee selection requires an authorized source; no fake staff list may be shown. Narrowed: `GET /internal/support/assignable-staff` exists and is used; the screen fails honestly when it is unavailable. | S01 (Support inbox), S03 (Review the customer reply) | Product + API |

---

## How each dependency is represented on screen (never fabricated)

- **#2 / #3 / #6** — pre-checks and estimates are rendered as honest "not available / not estimated"
  states; the submit control still exists and the server re-verifies at execution. No pass/fail tick
  is drawn over an unperformed check.
- **#4** — the funding queue row names the Agent and says why the business name is unavailable; it
  never substitutes an identifier for a name silently.
- **#5** — the "requests you prepared" summary is not drawn rather than drawn empty (an empty card
  would read as "you prepared nothing", which is a different claim).
- **#7** — the conditional frames render the layout and an explicit unavailable/not-configured
  state; the operation is unavailable, the layout is not.
- **#8** — the assignee picker uses the governed endpoint and fails closed; it never shows an
  invented staff list.

## Out of frontend scope (recorded, not tracked as frame dependencies)

Production deployment, provider activation (Monnify etc.), real notification delivery, and the
isolated-PostgreSQL CI suite. These are platform/release decisions, not per-frame contracts.

## Tracking

Each affected frame carries the exact dependency text in the `remaining_dependency` column of
`FRAME-CONFORMANCE.csv`, generated from `frame-conformance-overlay.json`. When a contract lands,
update the overlay entry (and the frame's axes together — a new contract does not by itself mark
any axis complete), re-run `python3 scripts/arena24-frame-conformance.py`, and re-drive the frame.
