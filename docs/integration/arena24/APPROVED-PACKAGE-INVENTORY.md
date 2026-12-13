# ARENA 24 — approved package inventory, reconciled

**Purpose.** This file exists because the completion brief asked for implementation of "all
remaining approved modules: pricing, commissions, rewards, limits, finance, ledger/reversals,
reconciliation, compliance/KYC, support, notifications and administration", and the approved
package does not contain them. That is a fact about the package, not a judgement about the
brief, and it needs to be written down before it turns into either silently-skipped work or
invented design.

Revision: local HEAD as of this commit. Local only; nothing pushed.

---

## 1. What the approved package actually contains

`design-proposals/arena24/build.js` enumerates every frame the pack produces. There are **thirteen**,
and the pack's own `AUDIT.md` §5 states "Thirteen frames" and lists the same set:

| # | Frame | Function | Status in this build |
|---|---|---|---|
| A1 | Customer search | `a1SearchResults` | implemented · real-browser integrated (Slice A) |
| A2 | Customer 360 | `a2Customer360` | implemented · real-browser integrated (Slice C, read side) |
| M1 | Customer 360 at 390px | `m1Customer360Mobile` | implemented · mobile shell re-verified at 390px this session (nav opens, zero horizontal overflow, zero console errors) |
| B1 | Find the Agent | `b1AgentSelection` | implemented · real-backend integrated (Slice D) |
| B2 | Prepare the request | `b2RequestForm` | implemented · real-backend integrated (Slice D) |
| B3 | Review | `b3ReviewAndSubmit` | implemented · real-backend integrated (Slice D) |
| B4 | Submitted | `b4Submitted` | implemented · real-backend integrated (`bea6851`) |
| B5 | Denied (Finance Preparer) | `b5DeniedForPreparer` | implemented (`b15db73`) |
| C1 | Approvals inbox | `c1ApprovalsInbox` | implemented · real-backend integrated (Slice D) |
| C2 | Request detail | `c2RequestDetail` | implemented · real-backend integrated (`3a87754`) |
| C3 | Approved → execute | `c3ApprovedThenExecuted` | implemented · real-backend integrated (Slice D) |
| S1 | Design system | `tokenSheet` | reference sheet — not a screen |
| S2 | State library | `statesSheet` | reference sheet — adopted as the shared state components (Slice A) |

**There are no frames for pricing, commissions, rewards, limits, finance, ledger/reversals,
reconciliation, compliance/KYC, support, notifications or administration.** Not drawn, not
specified, not in the pack.

## 2. What the package does say about those modules

`AUDIT.md` §4 proposes a *navigation* grouping that names them:

```
Finance   Ledger · Reconciliation · Platform funds · Banking
Pricing   Fees · Commission · Rewards · Products · Limits
Risk      KYC queue · Compliance · Fraud
Platform  Workforce · Roles · Approvals · Health · Audit · Notifications
```

That is a label-and-ordering proposal, and the pack is explicit about its boundary two rules later:
"**Every entry maps to an existing `AdminView`. No destination is invented; the regrouping is a
label and ordering change only.**"

So the approved package makes exactly two claims about those modules:

1. Their **navigation grouping and labels** should change (job-shaped, not entity-shaped).
2. Nothing else about them was designed.

## 3. What this means for the completion brief

Implementing "the pricing module" to an approved design is not possible, because no approved
design for a pricing screen exists. Producing one would mean inventing layouts and hierarchy that
no owner has approved, which every instruction in this brief forbids ("Do not invent policy,
permissions, endpoints, financial values"; "preserve all its design… boundaries").

The work that *is* authorised and independently executable is therefore:

- **A.** Finish the frames that do exist and are unfinished: B4, B5, C2. ← **done**
- **B.** ✅ **Applied** (`39c00cc`). Apply the approved **navigation regrouping** from `AUDIT.md` §4, which is a genuine
  approved design decision covering exactly those modules, and which fixes the defect the pack
  says is worst (a Controller's daily queue buried under Platform). Its rule — "nothing that is
  rendered is dead" — also requires either giving `cashToCashOps`/`cashIn`/`cashOut` screens or
  removing their entries.
- **C.** ← **in progress.** Close the Slice D acceptance gaps that need no new design: reopened persisted results,
  refusal paths, independent approval distinct from execution.

Anything beyond this — new screen designs for eleven modules — needs an owner decision, and is
recorded as an open dependency rather than guessed at.

## 4. Open dependencies recorded, not resolved

| # | Dependency | Owner | Why it blocks |
|---|---|---|---|
| 1 | Approved screen designs for pricing, commissions, rewards, limits, finance, ledger, reconciliation, compliance/KYC, support, notifications, administration | Design owner | The pack contains none; inventing them would fabricate approved design |
| 2 | Read contract for Agent class funding capability | Product + API | B1 cannot pre-check the rule the API enforces at submission |
| 3 | Read contract for wallet attribution | Product + API | Same; the only attribution read needs a customer-facing scope on another resource |
| 4 | `agent.view` grant for FINANCE_CONTROLLER, or a name-bearing projection on the funding queue | Product + security | C1 cannot show a business name to the checker without one of these |
| 5 | Global maker request list | Product + API | B4's "requests you prepared — last 7 days" exists only per-Agent today |
| 6 | Fee/commission pricing contract reachable at prepare time | Product + API | B2 shows "not estimated" instead of guessing |

Items 2–6 are the same five dependencies the package itself raised in `AUDIT.md` §7. None of them
was resolved by implementing more frontend.
