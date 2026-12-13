# Slice D — Agent funding workflow (approved frames B1–B3, C1, C3)

**EVIDENCE CLASSIFICATION:** every result below is **real-browser integrated** against a real
NestJS API and a real PostgreSQL database. No route interception, no mocked ApiClient, no
fixture-shaped responses. Later sections separate the parts that are still only fixture-tested.

Run date: 2026-12-13 · local only · nothing pushed.

---

## 1. What the workflow is

The approved design (`design-proposals/arena24/src/screens-b.js`, `screens-c.js`) specifies the
funding workflow as six steps across two different people:

| Frame | Function | Actor | What it is |
|---|---|---|---|
| B1 | `b1AgentSelection` | Maker | Choose the Agent by business name, never by identifier |
| B2 | `b2RequestForm` | Maker | Prepare the request; naira in, minor units out |
| B3 | `b3ReviewAndSubmit` | Maker | Review the exact instruction, then submit |
| B4 | `b4Submitted` | Maker | Result and reopening |
| C1 | `c1ApprovalsInbox` | Checker | Decisions waiting on you |
| C2 | `c2RequestDetail` | Checker | The request in detail |
| C3 | `c3ApprovedThenExecuted` | Checker | Approval is not execution |

The design's central claim is stated in frame B1 and repeated in B3: *the maker cannot approve
their own request, and approval does not move money.* Both are enforced by the API, not by the
screen, and this slice exercised both against the real service.

---

## 2. The end-to-end run (all through the UI)

Two principals, both seeded through the supported `scripts/local-dev-seed-11-roles.js` fixture:

- Maker — `agent-network-manager@monienaija.local` (role `AGENT_NETWORK_MANAGER`, 81 scopes
  including `agent.fund` / `agent.defund`, MFA).
- Checker — `finance-controller@monienaija.local` (role `FINANCE_CONTROLLER`, 37 scopes including
  `privileged:approve`, `privileged:execute`, `agent.fund`, `agent.defund`, MFA).

The two are provably distinct principals in the recorded audit trail:

```
requesterPrincipalId  …local-admin-credential:c7a390b2d0839c1bddcb19db5fb0c7f1
approvedBy            …local-admin-credential:287e947a9ed20b7e3cfd99ad8e7ffd04
```

### Sequence, with the HTTP each step produced

1. **Maker, B1** — the picker lists ACTIVE Agents by business name and reads each one's
   `financial-position`. `GET /internal/agents?status=ACTIVE` → 200,
   `GET /internal/agents/{id}/financial-position` → 200 for each row.
2. **Maker, B2** — entered `1250.50` naira. The screen showed
   "Sent as 125,050 minor units."
3. **Maker, B3** — three attestations had to be answered before Submit enabled.
   `POST /internal/agents/6d5622ef…/fund-request` → **201**.
4. **Read-back at the API** — `amountMinor: "125050"`. The naira→kobo conversion is exact.
5. **Checker, C1** — queue row showed "Expires in 14 min" (derived from the server's
   `approvalExpiresAt`), `FUND · NGN 1,250.50`, the maker, and the reason.
6. **Checker, approve** — `POST /internal/a2/workforce/approvals/78e890de…/approve` → **201**.
   Row then read `PENDING / APPROVED`.
7. **Checker, execute** — the control stayed disabled until "I reviewed this Agent, amount,
   direction and business reason" was ticked. `POST /internal/agents/funding-requests/78e890de…/execute`
   → **201**, `COMPLETED`, `replayed: false`.
8. **Read-back** — request `EXECUTED / CONSUMED`; Agent balance
   `5000000` → `5125050` minor units, i.e. exactly the earlier posting plus this one.

Zero console errors at every step.

---

## 3. The proof that matters: money moved exactly once

The Agent's wallet did not exist before this slice. At the end of it:

```
balanceMinor: 5125050
walletId:     b0c26f1a-2551-4745-b305-30f05a70fdba
```

`5,000,000` (first posting, driven through the API) `+ 125,050` (second posting, driven through
the UI) `= 5,125,050`. No double-posting despite two executions, and the B1 selector now renders
the funded Agent as **₦51,250.50** while the unfunded Agent still reads **No wallet yet** — the
screen reconciles the ledger rather than caching a guess.

---

## 4. Two refusals, recorded as evidence

A refusal is a result when it is the rule the design says should apply:

- **Funding an ineligible Agent fails server-side.** Posting a fund request for
  `DEMO-AGENT-CASHOUT-001` (class without `AGENT_FUNDING`) returned
  `403 SERVICE_NOT_PERMITTED — "Agent does not have AGENT_FUNDING capability"`. Frame B1 is drawn
  to surface this *before* an amount is typed. This build cannot pre-check it: the Agent class
  exposes no funding-capability flag and no read contract exposes wallet attribution. The screen
  says so in plain words instead of showing a green tick it did not earn, and the API still fails
  closed. **Dependency:** a read contract for class capability and wallet attribution.
- **The approve route rejects fields it does not define.** `{"reason": …}` returned
  `400 VALIDATION_ERROR: property reason should not exist`; the DTO's field is `comment`. The
  recorded approval comment came from the DTO that actually exists.

---

## 5. Design conformance — frame by frame

| Frame | Retained | Changed, with reason | Deviation |
|---|---|---|---|
| **B1** | Search by business name or reference; ACTIVE-only filter; per-candidate eligibility; explicit ineligible reason | Direct UUID entry demoted into a disclosure rather than removed: a checker acting on a handoff token and integration harnesses both need it | Wallet attribution and class capability are **not** pre-checked — no read contract. Stated to the operator; enforced at submission |
| **B2** | Prepare-not-move framing; naira entry with minor units shown; approver preview; quick amounts; retry key captured; approval window stated | Approval window states the real 900 s default from `privileged-action-approval.service.ts:1127` | Fees/commission shown as "Not estimated here" — no pricing contract at prepare time |
| **B3** | Exact-value review; three attestations; "you cannot approve" note; object timeline | Attestations start **unticked** (a pre-ticked attestation is not one) | "Agent float after posting" is shown as **not shown**, with the reason: a projected balance would be arithmetic fees may contradict |
| **B4** | Result state and reopening | Rendered by the existing retained-instruction and recovery controls | Not re-drawn as a standalone frame |
| **C1** | Queue as a primary destination; decision window as remaining time; never a bare identifier | Approvals moved out of Administration into a leading "Decide" section | Agent business name is genuinely unreadable here (`agent.view` not held by the Controller), so the row names the short identifier **and says why** rather than printing a UUID as if it were a name |
| **C2** | Request detail with maker, reason, expiry, handoff package | Carried by the existing checker panel | Not re-drawn as a standalone frame |
| **C3** | Approval ≠ execution; separate execute step; journal receipt | Execute requires an explicit review attestation before enabling | — |

---

## 6. Honest limits of this slice

- **B4 and C2 are not drawn to the frames.** They exist functionally (recovery controls, checker
  panel) but were not rebuilt to the approved layout.
- **The design's masked forms** (`AG-••••1042`, `FR-••••9182`) are not implemented. The API sends
  full references and identifiers; masking them here would obscure the value the operator needs to
  act on without changing what is authorised.
- **C1's "4 waiting" style badge counts and grouped list** are not implemented. The queue shows
  one flat, server-filtered list.
- **The mobile frame (m1) was not re-verified** in this slice.
- The database is a disposable local cluster; the 11-role fixture seeds fixed passwords and is
  refused outside `NODE_ENV=development` with `LOCAL_DEV_SEED_CONFIRM=disposable-local-database`.
  Nothing here is evidence about production readiness, which still reports its 8 attestation
  blockers unchanged.

---

## 7. Revision

Local HEAD at capture: see `git log` in this directory's parent. These commits are **local only**;
the remote branch is at `55bf2f8` and remote CI has therefore not seen any of this work.
