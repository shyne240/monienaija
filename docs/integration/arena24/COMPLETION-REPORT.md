# ARENA 24 — completion report

**Status: implementation and integrated acceptance complete for every approved inventory item that
does not depend on unavailable external input. This is NOT a claim that the platform is
production-ready.** Owner decisions and external dependencies are listed in §5 and §6 and are the
reason that claim is withheld.

Local HEAD at time of writing: **`adecf93`**, 22 commits ahead of the remote branch tip. Branch `arena/2e7ff539-monienaija`, status `active`. **Nothing was pushed,
merged, deployed or activated.** Branch `arena/2e7ff539-monienaija`, status `active`.

---

## 1. Coverage against the approved package

The approved package contains exactly **thirteen** frames (`design-proposals/arena24/build.js`
enumerates them; `AUDIT.md` §5 lists the same set). There are no frames for pricing, commissions,
rewards, limits, finance, ledger, reconciliation, compliance/KYC, support, notifications or
administration — that reconciliation is in `APPROVED-PACKAGE-INVENTORY.md` and is the reason those
eleven modules appear in §5 as a design dependency rather than as built screens.

| # | Frame | Status | Evidence |
|---|---|---|---|
| A1 | Customer search | implemented · integrated (Slice A) | prior slice |
| A2 | Customer 360 | implemented · integrated (Slice C, read) | prior slice |
| M1 | Customer 360 at 390px | implemented · **not re-verified this session** | prior slice |
| B1 | Find the Agent | implemented · integrated (Slice D) | `b580dd9` |
| B2 | Prepare the request | implemented · integrated (Slice D) | `b580dd9` |
| B3 | Review | implemented · integrated (Slice D) | `b580dd9` |
| B4 | Submitted | implemented · integrated | `bea6851` |
| B5 | Denied (Finance Preparer) | implemented | `b15db73` |
| C1 | Approvals inbox | implemented · integrated (Slice D) | `b580dd9` |
| C2 | Request detail | implemented · integrated | `3a87754` |
| C3 | Approved → execute | implemented · integrated (Slice D) | `e823030` |
| S1 | Design system | reference sheet — not a screen | — |
| S2 | State library | adopted as shared state components | Slice A |

Authorised non-frame work from `AUDIT.md` §4 (the only approved statement about the eleven
undesigned modules — a navigation regrouping) was **applied**: commit `39c00cc`.

---

## 2. What was built this session

### B5 — "This job is not yours to do" (`b15db73`)
`AgentFundingDenied.tsx` + `.css`, wired into `AgentNetworkScreen`. Replaces a bare "not entitled"
line with the frame's state: a red banner naming the missing function, who holds INITIATE (Agent
Network Manager) and APPROVE (Finance Controller), and what the role can actually do.

The capability list is **derived from the session's real scopes**, not a hard-coded role table. That
matters because a table would keep claiming a capability after a grant changed; reading scopes means
the panel can only understate what the operator holds.

**Verified premise, not assumed.** `finance-preparer@monienaija.local` returns 24 scopes with
`agent.view`, `agent.fund`, `agent.defund` and `privileged:approve` all **false**, roles
`['FINANCE_PREPARER']`. Live nav probe confirms the Preparer's sidebar omits Agents entirely, so the
denial is a dead-end guard reached only by a shared link — which is exactly when it helps.

Two tests were corrected rather than left passing: an early fixture granted `agent.view` (the role
does not hold it), and an early expectation truncated a 10-character id. Both were wrong claims, so
both were fixed.

### C2 — Checker request detail (`3a87754`)
`AgentFundingDetail.tsx` + `.css`, opened from the C1 row's "Inspect details". Implements the
frame's two-part structure — the instruction, then what the platform verified — and draws approve
and execute as two numbered steps, because the failure it prevents is a Controller believing that
approving pays someone.

Every verification line derives from a real field:

| Line | Source |
|---|---|
| Maker ≠ checker | `requesterPrincipalId` vs the caller's principal id |
| Request / approval fingerprint | `requestHash`, `approvalFingerprint` (real SHA-256, rendered masked) |
| Decision recorded | `approvedAt` / `approvalApprovedBy` |
| Posted to ledger | `journalId` |

Two of the frame's checks — eligibility and funding-pool state — have **no read contract on this
screen**. They are not drawn as verified; the panel states that the server re-verifies both at
execution and fails closed. A green tick over a check that was never performed is the one thing
this panel must not render.

The security-relevant case has its own test: a Controller viewing their **own** request must see
"maker ≠ checker" **fail**, because the server will refuse it.

### §4 navigation regrouping (`39c00cc`)
"Customers & agents" split into Customers / Support / Agents; Monnify credentials moved from Finance
to Administration; the approvals inbox stays promoted as **Decide**. Live, per role:

```
SUPER_ADMIN         Overview | Customers | Support | Agents | Institutions | Transactions |
                    Finance | Products & pricing | Risk & compliance | Administration
FINANCE_CONTROLLER  Decide | Overview | Agents | Institutions | Finance | Products & pricing | Administration
AGENT_NETWORK_MGR   Overview | Agents | Institutions | Products & pricing
CUSTOMER_SERVICE    Overview | Customers | Support
FINANCE_PREPARER    Overview | Institutions | Finance | Products & pricing | Administration
```

Customer Service sees no money surface at all, as §4 rule 4 requires. Zero console errors for
every role.

---

## 3. Integrated acceptance — real API, real PostgreSQL, real browser

All of the following ran against the local API (`:3000`) on the seeded disposable database, driven
through the real admin UI in Chromium, not mocked.

### 3.1 The full write chain (this session, request `ce4ab1ee`)

```
submit   201 POST /internal/agents/6d5622ef…/fund-request          2000.00 NGN (200000 minor)
approve  201 POST /internal/a2/workforce/approvals/ce4ab1ee…/approve
execute  201 POST /internal/agents/funding-requests/ce4ab1ee…/execute
```

Persisted result, read back from the API afterwards:

```
request  ce4ab1ee-3889-4d99-88d7-ce9bd2c98419
status   EXECUTED        approvalStatus  CONSUMED
journal  e2054959-38ba-4b98-bf32-252a18383fe5
executedAt 2026-12-13T22:52:19.061Z
approvedBy …99ad8e7ffd04   checker …99ad8e7ffd04
```

The journal itself, read from the ledger endpoint:

```
journal e2054959-38ba-4b98-bf32-252a18383fe5  status POSTED
  DEBIT  200000 NGN   acct 231b6a9f…
  CREDIT 200000 NGN   acct c8691eed…
```

A balanced double entry, so the write reached the ledger and not just the request row.

### 3.2 Independent approval distinct from execution — proved, not asserted

Immediately after the approve call returned `201`, the request read back as
`approvalStatus: APPROVED` with **`journalId: null`** and `approvedAt: null`. No posting existed
until the separate execute call. This is the acceptance property the brief asks for, demonstrated at
the data layer.

### 3.3 Refusal and recovery paths

| Attempt | Result |
|---|---|
| Preparer `GET /internal/agents/funding-requests` | `403 ROLE_MISSING` |
| Preparer `POST …/approvals/…/approve` | `403` "Approval authorization denied: ROLE_MISSING" |
| Preparer `POST …/funding-requests/…/execute` | `403 ROLE_MISSING` |
| Re-execute an already-consumed request | `201 {"status":"REPLAYED"}` — **same** journal, executed total unchanged at 3 |
| Execute control before approval (UI) | not rendered at all (count 0) |
| Execute an approved request **after its window lapsed** | `403` "Agent funding approval cannot be consumed: EXPIRED", no journal posted; server had already moved the request to `EXPIRED` by itself |
| C2 viewed against an expired request | `EXPIRED` pill, "window closed", "Not posted" — the operator is told the request needs replacing, not left to discover it by failing a write |

The replay result is the recovery guarantee: a double submit cannot post twice.

### 3.4 Reopened persisted results — fresh browser context

A **new** browser context with no shared state signed in, opened Decide → Approvals inbox, and
filtered the funding queue to EXECUTED. It rendered **3** executed rows including the `2000.00` one,
showing `CONSUMED`, with zero console errors. A fresh context proves the server still holds the
result — not that a page kept it in memory.

### 3.5 Design conformance

Screenshots were compared against the rendered frames (`design-proposals/arena24/out/`). Two defects
found in the first C2 render were fixed rather than shipped: a sentence that had lost a clause
("the projected balance would be arithmetic fees may change…"), and a misleading "Business name
unavailable" where the honest statement is that the funding inbox does not require `agent.view`, so
the name is genuinely unreachable and the row says why.

---

## 4. Design deviations, each with its reason

| # | Deviation | Reason |
|---|---|---|
| 1 | Support is its own nav section, not a sub-item of Customers | §4 lists it under Customers, but a working queue buried under a directory heading is hidden from the only role that uses it all day |
| 2 | `cashIn` / `cashOut` / `cashToCashOps` keep aliases, render no nav item | No nav item or render case exists, so §4's "nothing rendered is dead" already holds. Deleting aliases would break old links to fix a non-problem. §4's "Cash-in/out · Cash-to-cash" row is therefore not built |
| 3 | C2 does not show eligibility or funding-pool checks as verified | No read contract exposes them to the checker; the server re-verifies at execution. Showing a pass would be a false claim |
| 4 | C2 withholds the Agent business name | The funding inbox deliberately does not require `agent.view` (dependency 4). The row names the Agent UUID and states the reason |
| 5 | Agent funding panel is reachable only via the Agents view | No funding route exists; the panel renders inline. Unchanged from the approved flow |

---

## 5. Open dependencies — recorded, not resolved

These are owner/API decisions. Each is a case where implementing more frontend would mean inventing
policy, permissions, endpoints or financial values, which the brief forbids.

| # | Dependency | Owner | Consequence if unresolved |
|---|---|---|---|
| 1 | **Approved screen designs** for pricing, commissions, rewards, limits, finance, ledger/reversals, reconciliation, compliance/KYC, support, notifications, administration | Design owner | The pack contains **no** frames for these. Building them would fabricate approved design. This is the single largest gap in "all remaining modules" |
| 2 | Read contract for Agent class funding capability | Product + API | B1 cannot pre-check the rule the API enforces at submission |
| 3 | Read contract for wallet attribution | Product + API | Same; the only attribution read needs a customer-facing scope on another resource |
| 4 | `agent.view` for FINANCE_CONTROLLER, or a name-bearing projection on the funding queue | Product + security | The checker cannot see a business name; C2 states the withholding instead |
| 5 | Global maker request list | Product + API | B4's "requests you prepared — last 7 days" exists only per-Agent, so it is not shown |
| 6 | Fee/commission pricing contract reachable at prepare time | Product + API | B2 shows "not estimated" instead of guessing |

Also unresolved and outside frontend: production deployment, provider activation (Monnify etc.),
real notification delivery, and the isolated-PostgreSQL CI suite.

---

## 6. Testing summary

| Suite | Result |
|---|---|
| `AgentFundingSubmittedCard.test.ts` (B4) | 12/12 |
| `AgentFundingDenied.test.tsx` (B5) | 8/8 |
| `AgentFundingDetail.test.ts` (C2) | 16/16 |
| `menu-visibility-11-roles.test.tsx` | 31/31 |
| `m1-shell`, sidebar-scroll, transaction-observability, cash-to-cash | 31/31 |
| `m2-approvals`, pending-funding-queue-window | 25/25 |
| Final regression batch across all affected suites | **123/123** (67 + 41 + 15) |
| `tsc --noEmit` | clean |

The suites were run in batches with `--runInBand`; running the whole admin-web suite in one process
exhausts memory in this sandbox.

**CI caveat carried forward:** the isolated-PostgreSQL suite failed on remote `55bf2f8` and passed on
`aa6e706`. That evidence belongs to those *remote* SHAs only, and local HEAD is far ahead of both.

---

## 7. Known coverage gaps in existing tests

`bankingOperations` and `bankingCredentials` render in Layout but were never in the
`menu-visibility-11-roles` key set. Adding them produced false assertions, because the catalogue's
principal fixtures carry no `banking.provider.view` while SUPER_ADMIN, FINANCE_CONTROLLER and
FINANCE_PREPARER **really do** hold it (verified against live seeded sessions). This was left as a
documented gap rather than a wrong truth inside a navigation commit.

---

## 8. Evidence and publication

Sanitized screenshots, crosswalk and test summaries are staged under
`docs/integration/evidence/arena24-slice-d/publish/`. Publication copies are sanitized; source,
patches, scripts and unsanitized evidence stay in the workspace and are never uploaded.
