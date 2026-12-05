# Arena 1 — replay notes

**Subject:** Customer 360 / registration review showed **"Eligible for financial activity: Yes"**
beside **"Operating decision: No eligibility decision recorded"** while fee configuration was
outstanding.

**What was completed:** each label traced to its source, the screen compared against real
transaction admission on a disposable database, and the confirmed display defects fixed so staff
can distinguish (a) staff activation, (b) a recorded eligibility decision, and (c) a restriction
that blocks a specific transaction — with the reason and a next step the operator can actually take.

**Code:** GitHub only. Draft PR #80 on `shyne240/monienaija`, branch
`arena/e65d6cbb-monienaija`, draft and unmerged.

**Unchanged by design:** the API contract, permissions and transaction rules. Only display wording
and its tests changed in this revision.

**Environment:** disposable PostgreSQL (`monienaija_elig_disposable`), real Nest `AppModule`,
production Admin Web bundle in real Chromium (Blink). Synthetic fixtures only — no real customer
data, no credentials in this folder.

---

## 1. The three labels, three sources

| Screen label (before) | Source | What it actually meant |
| --- | --- | --- |
| "Eligible for financial activity: **Yes**" | `GET /internal/customers/:id/registration-review` → `financialEligibility`, produced by `CustomerFinancialEligibilityService` | The **live per-transaction check**. Reads KYC, tier, limits and restrictions. It never reads `customer_eligibilities`. |
| "Operating decision: **No eligibility decision recorded**" | `GET /customers/:id/eligibility`, which answered **404** | No governance row in `customer_eligibilities`. **The normal V1 state** — nobody refused anything. |
| fee configuration **outstanding** | `effectiveConfiguration.evaluateInManager` | An **activation-time** requirement. It does not block a transfer. |

The screen was not lying. It was answering three different questions in one voice, and the label
staff read as a refusal ("Yes, eligible") was in fact the answer that admits customers.

## 2. Admission, measured not assumed

- A **missing fee rule does not block a transfer.** The fee snapshot is recorded after posting as
  `NOT_CONFIGURED` and the transfer still reaches `COMPLETED`.
- A **missing limit profile blocks agent movement only** (`LIMIT_PROFILE_MISSING`, 503).
- Only `BLACKLISTED`, `FROZEN` and `CONFIGURATION_REVIEW` restrictions hard-block admission.

## 3. What the screen says now

"Transaction access" replaced "Transaction gate at admission", and the answer is one of three plain
outcomes — never an internal status word:

| Outcome | Plain answer | What the screen adds |
| --- | --- | --- |
| `ALLOWED` | **Passes the current eligibility check** | That this is today's answer, not a recorded decision, and that each transaction is still checked again when attempted. |
| `BLOCKED` | **Transactions blocked** | The reason, and the next step — or a plain statement that this screen has no remedy. |
| `UNDETERMINED` | **Could not check transaction access** | That it is neither a pass nor a block, and that nothing was decided. |

Raw values (`NOT_ELIGIBLE`, `GATE_DENIED`, lifecycle status, active restrictions, evaluated-at) stay
available under a **"Technical details for support"** disclosure, so they never compete with the
plain outcome but support can still work a ticket.

A check that never ran is no longer shown as either a pass or a block: the third outcome is
separate, and is labelled as such.

The activation next step names the exact affordance: **"open the Overview tab above, then choose
Activate under Customer lifecycle actions and confirm the change"** — not "the governed lifecycle
route".

### 3a. Revision — the contradictions this pass removed

Reviewed the whole Customer 360 page again on the two fixtures that disagreed with themselves
(`t1-tiertwo-e0117653`, ACTIVE and restricted; `t1-sender-807de2f6`, DRAFT with no wallet). Four
sentences contradicted the card beside them; only display copy and its tests changed.

| Where | Said before | Says now |
| --- | --- | --- |
| Transaction access, `CONFIGURATION_REVIEW` remedy | "**Staff activation stays blocked** until it is cleared" — on an **ACTIVE** customer whose activation panel read **Complete** | "…**blocks their transactions. Staff activation is already complete**, so this is not an activation problem; this screen has no control to lift the restriction — ask the commercial configuration owner to clear it." A **DRAFT** customer keeps "Staff activation cannot complete until it is cleared." |
| Transaction access, passing check | "Passes the current eligibility check" with no limit on what that means — on a DRAFT customer with no wallet and no activation | "…That is the live check, not a recorded eligibility decision, and it is **not a claim that they can transact today**: anything still outstanding — staff activation, or the customer's own wallet setup — can stop a transaction, and each transaction is checked again when it is attempted." |
| Summary tile "Transaction access" | the raw `NOT_ELIGIBLE` code | the same plain status the answer above uses; the gate's own sentence is appended when it has one, and `NOT_ELIGIBLE` / `GATE_DENIED` stay in **Technical details for support** |
| Readiness card | "**Both must be clear** before the customer can be activated" — i.e. the customer's wallet gated staff activation | "Only the **1 staff step** must be clear before staff can activate this customer. The customer step is the customer's own wallet setup, taken in their app — **it does not block staff activation** and it is not something staff can do for them." An ACTIVE customer keeps "Neither count blocks the activation already recorded." |

The operating-decision card also gained **Technical details for support** in its *no decision
recorded* branch (operating status code, "Eligibility decision recorded: no", active restrictions),
so the plain "No decision recorded" headline is never the only thing support has to work with.

Nothing under `/api/v1/**`, no permission, and no lifecycle or eligibility rule changed: the same
endpoints return the same values, and the browser run re-reads them to prove it.

### 3b. Final integration review — the handoff for a `CONFIGURATION_REVIEW` block

The blocked screen named **two different owners for one restriction**: the governance card said the
lift "is done by risk/compliance", the review panel said "ask the commercial configuration owner".
Both implied a supported route. Neither exists, so both were replaced with one true statement.

**Traced end to end.**

| Step | Finding |
| --- | --- |
| Who writes the row | `KycTierTransitionService.applyTierConfigurationReviewRestriction` — when the customer's approved class has no effective fee/limit rule, or when the tier rule evaluation throws. It records the cause in the row's `reason`. |
| Who clears it | The same method, but only by re-running that evaluation with a complete configuration as the actor, or by a non-financially-eligible tier. |
| Which routes reach that service | The background tier-reassessment worker (`KycTierWorker` → `processBatch`), and a KYC assessment decision. A decision cannot be recorded while an approved assessment at the same level exists, so the queue offers no clear action for this customer. |
| What the API offers | `GET /customers/:id/restrictions` only. `DELETE`, `PATCH` and `PUT` on `/customers/:id/restriction` all answer **404**; there is no deactivate route. Verified against the running API. |
| What the KYC queue offers | The restriction is invisible to it. `GET /internal/kyc/tier-reviews` returns rows for `HOLD_FOR_REVIEW` evaluations and manual holds; this customer's latest evaluation reason is `TIER_2_REQUIREMENTS_MET`, so it is not listed. |
| What Risk & compliance offers | `ComplianceScreen` and `RiskFraudScreen` contain no restriction control at all. |

**Conclusion: there is no supported handoff.** Both cards now render the single exported constant
`CONFIGURATION_REVIEW_NO_REMEDY`: the restriction is placed by the KYC tier transition, it is
cleared only by re-running that evaluation against a complete configuration, and until that
capability exists it is a **platform limitation, not a task for the operator reading the page**.
The `BLACKLISTED`/`FROZEN` wording still names risk/compliance — that is genuinely their decision —
but no longer implies this page hands the case over.

Nothing about the API, the permissions, the admission gate or the lifecycle changed; the only edits
are strings and the tests that pin them.

## 4. Defects confirmed and fixed

1. **An admission answer presented as a recorded decision** → now labelled Transaction access, with
   each-attempt wording.
2. **A customer who could transact was reported `INELIGIBLE` / `canOperate: false`** →
   `operatingStatus()` reports absence as `NO_DECISION_RECORDED`, with block reason
   `ELIGIBILITY_DECISION_NOT_RECORDED`. Recorded refusals keep refusal wording; a restriction still
   outranks the absence.
3. **The refusal carried no reason** → `registration-review` returns `financialEligibilityReason`
   and `financialEligibilityMessage`, surfaced as a reason plus a next step.

No remedy is invented. Where the product has no control for this operator — a
`CONFIGURATION_REVIEW`, `BLACKLISTED` or `FROZEN` restriction cannot be lifted from this screen, and
a missing permission blocks the action — the screen says so explicitly instead of pointing at an
action that would fail.

---

## 5. Browser walkthrough — three customers, three fresh sessions

Each customer was opened through the normal staff path (Customers menu → search → Open Customer
360°) in its **own new browser context with its own fresh workforce sign-in**.

Screenshots are **full-page captures taken from the top of the document**, so the sticky header
stays at the top and the review panel is visible below it. Element-only shots were replaced because
they hid the header context; a scrolled full-page capture was also unusable, because Chromium paints
fixed chrome at the scroll offset and drew the sidebar across the middle of the page.

A full-page capture already contains every card on the page, so each customer now has **one**
capture; the panel positions the run relies on are still asserted individually against the
unscrolled document. Capturing the same page again under a second file name produced byte-identical
images, which is not a second piece of evidence.

### A. ALLOWED

- Transaction access: **Passes the current eligibility check**, with the each-attempt explainer
  **and** the explicit "not a claim that they can transact today" limit — this is the DRAFT fixture
  with no wallet, so the stronger reading would have been false on this very customer.
- Readiness: **Not activated yet**, `1 outstanding staff step · 1 outstanding customer step`, and
  the customer's wallet named as their own step that does not block activation.
- Summary tile: **Passes the current eligibility check** — the same plain status, no raw code.
- Operating decision: **No decision recorded** — not `INELIGIBLE`, and no block wording anywhere.
- Server agreed: `operating-status` → `NO_DECISION_RECORDED`, `decisionRecorded: false`;
  `registration-review` → `financialEligibility: ELIGIBLE`.
- Screenshot: `01-a-can-transact-customer360.png` — one full-page frame containing the readiness
  card, the governance card and the review answers together, so the reviewer can check that they
  agree without scrolling. The three anchors are asserted to sit below the sticky header on that
  same document rather than stored as separate images.

### B. ALLOWED, but staff activation blocked by missing commercial configuration

- Transaction access: still **Passes the current eligibility check** — the missing fee rule
  genuinely does not block a transaction.
- Staff activation: **Not possible yet**.
- The outstanding requirement names the gap and the remedy: *"WALLET_TO_CASH: fee not_configured;
  WALLET_TRANSFER: fee not_configured — Next action: configure the missing fee or limit rule for
  this product and class, then re-open this review."*
- Screenshot: `02-b-missing-commercial-configuration.png`.

### C. BLOCKED

Simulated with a disposable `CONFIGURATION_REVIEW` restriction, removed again at the end of the run.

- This customer is **ACTIVE**, so staff activation reads **Complete** here and on the readiness card
  (**Staff activation complete**, "Neither count blocks the activation already recorded"). No card on
  the page claims activation is still blocked — that was the contradiction this revision removed.
- Transaction access: **Transactions blocked**, with the reason *"Customer commercial configuration
  requires review before financial access"* and a next step that names no owner, because there is
  none to name — see §3b. The governance card carries the same sentence, so the two cannot
  disagree.
- Summary tile: **Transactions blocked — Customer commercial configuration requires review before
  financial access**; `NOT_ELIGIBLE` / `GATE_DENIED` only in the support disclosure.
- Operating decision card states both facts separately: **No decision recorded** *and* that the
  active `CONFIGURATION_REVIEW` restriction is what blocks this customer's transactions — "not staff
  activation, which is already complete".
- Screenshot: `03-c-blocked-customer360.png` — one full-page frame containing `Staff activation
  complete`, the governance card and `Transaction access: Transactions blocked` together, which is
  exactly the agreement this revision had to prove.

### Recheck results — 6/6 checks

1. Disposable state confirmed: no recorded decisions before the run.
2. A — ALLOWED, with the each-attempt explainer and technical details present.
3. B — ALLOWED while activation is blocked; the missing fee rule named with its remedy.
4. C — BLOCKED, with the reason and an explicit "no remedy here" next step.
5. The three outcomes are mutually exclusive across the three customers.
6. The screen and the server agree for all three.

The A and C screens now also assert the fixed sentences directly: a passing check says it is not a
claim the customer can transact today; the readiness card says the customer's own step does not
block staff activation; the summary tile carries the plain status with no raw code; and an ACTIVE
customer's review card contains no "stays blocked" / "still blocked" / "activation cannot" wording.

The `UNDETERMINED` outcome cannot be produced from a customer-level condition — it needs the
disbursement policy itself to be unreadable — so it is pinned by unit tests rather than by mutating
shared policy state that the other suites depend on.

## 6. Test results

| Suite | Result |
| --- | --- |
| `apps/admin-web` Customer 360 | 44 passed (incl. readiness not gating activation on the wallet, plain summary status, support-only codes) |
| `apps/admin-web` registration-review panel | 23 passed (incl. the three outcomes, no-remedy wording, technical details, exact tab/action, no "activation still blocked" on an ACTIVE customer) |
| `test/customer-eligibility.service.spec.ts` | 9 passed |
| `scripts/arena1-operating-decision-browser-acceptance.cjs` (real Chromium) | 6/6 checks passed |

Re-run for this review on the **combined tree** (`9a6a63d5` merged with integration `4451163a`,
clean automatic merge, tree `f516de47`) — with the API (`nest build`) and the Admin Web bundle built
from that tree, against the reseeded disposable database: **6/6**, including new assertions that
neither card names a handoff and that both carry the same sentence.

The captures in `shots/` are unchanged by that final run: comparing every asserted field between the
two runs, the only difference is the `Evaluated …Z` timestamp, so nothing visible moved and the
screenshots were not re-shot.

The integration branch then advanced twice more while CI ran (`4451163a` → `c1274bca`). Both moves
were reward-proposal and retention work. The combined tree was recomputed at each step — clean
automatic merge both times, no conflicts — and every Customer 360 surface is byte-identical
(`Customer360Workspace.tsx`, `CustomerRegistrationReviewPanel.tsx`, `customer-management.css`,
`customer-registration-review.css`), so the walkthrough result carries over. The combined tree at
`c1274bca` was re-tested: `tsc --noEmit` clean and **1317 admin-web tests passing** across 124
suites.

## 7. Still open

- Draft PR #80 remains **unmerged** by design.
- A dedicated operator remedy for `CONFIGURATION_REVIEW` refusals belongs with the commercial
  governance work. Until that exists, this screen correctly says it has no control for it.
