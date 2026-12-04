# Arena 1 — replay notes

**Subject:** Customer 360 / registration review showed **"Eligible for financial activity: Yes"**
beside **"Operating decision: No eligibility decision recorded"** while fee configuration was
outstanding.

**What was completed:** each label traced to its source, the screen compared against real
transaction admission on a disposable database, and the confirmed display defects fixed so staff
can distinguish (a) staff activation, (b) a recorded eligibility decision, and (c) a restriction
that blocks a specific transaction — with the reason and the next action shown where the operator
is authorized to see them.

**Code:** GitHub only. Draft PR #80 on `shyne240/monienaija`, branch
`arena/e65d6cbb-monienaija`, draft and unmerged.

**Environment:** disposable PostgreSQL (`monienaija_elig_disposable`), real Nest `AppModule`,
production Admin Web bundle in real Chromium (Blink). Synthetic fixtures only — no real customer
data, no credentials in this folder.

---

## 1. The three labels, three sources

| Screen label (before) | Source | What it actually meant |
| --- | --- | --- |
| "Eligible for financial activity: **Yes**" | `GET /internal/customers/:id/registration-review` → `financialEligibility`, produced by `CustomerFinancialEligibilityService` | The **live admission gate**. Reads KYC, tier, limits and restrictions. It never reads `customer_eligibilities`. |
| "Operating decision: **No eligibility decision recorded**" | `GET /customers/:id/eligibility`, which answered **404** | No governance row in `customer_eligibilities`. **The normal V1 state** — nobody refused anything. |
| fee configuration **outstanding** | `effectiveConfiguration.evaluateInManager` | An **activation-time** requirement. It does not block a transfer. |

The screen was not lying. It was answering three different questions in one voice, and the label
staff read as a refusal ("Yes, eligible") was in fact the answer that admits customers.

## 2. Admission, measured not assumed

On the disposable database, with real HTTP calls:

- A **missing fee rule does not refuse a transfer.** The fee snapshot is recorded after posting as
  `NOT_CONFIGURED` and the transfer still reaches `COMPLETED`.
- A **missing limit profile blocks agent movement only** (`LIMIT_PROFILE_MISSING`, 503). Customer
  admission is deliberately not tightened.
- Only `BLACKLISTED`, `FROZEN` and `CONFIGURATION_REVIEW` restrictions hard-block admission.

## 3. Defects confirmed and fixed

1. **An admission answer presented as a recorded decision.** The gate answer is now labelled
   "Transaction gate at admission" → "Would admit" / "Would refuse", and states explicitly that it
   is *not* a recorded eligibility decision.
2. **A customer who could transact was reported `INELIGIBLE` / `canOperate: false`.**
   `operatingStatus()` treated the absence of a row as a refusal. Absence now has its own name,
   `NO_DECISION_RECORDED`, with block reason `ELIGIBILITY_DECISION_NOT_RECORDED`. Recorded refusals
   keep the refusal wording, and a restriction still outranks the absence, so a real block is never
   hidden.
3. **The refusal carried no reason.** `registration-review` now returns
   `financialEligibilityReason` and `financialEligibilityMessage`, so a refusing gate shows the
   gate's own reason and a next action instead of a bare `NOT_ELIGIBLE`.

Next-action wording is scoped to the `customer.activate` permission: an operator without it is told
the remedy is not theirs rather than shown an action they cannot take. No reviewer identity is
exposed on any of these surfaces.

KYC, class assignment and transaction admission policy are unchanged. The shared KYC and limits
files (`src/kyc-verification/*`, `src/limit-catalog/*`) were read only, never modified.

---

## 4. Browser walkthrough — three customers, three fresh sessions

Each customer was opened through the normal staff path (Customers menu → search → Open Customer
360°) in its **own new browser context with its own fresh workforce sign-in**, so nothing carried
over from the previous view can explain what is seen.

### A. A customer who CAN TRANSACT

- Transaction gate: **"Would admit"**, explicitly "not a recorded eligibility decision".
- Operating decision: **"No decision recorded"** — not `INELIGIBLE`, and no block wording anywhere.
- Server agreed: `operating-status` → `NO_DECISION_RECORDED`, `decisionRecorded: false`;
  `registration-review` → `financialEligibility: ELIGIBLE`.
- Screenshot: `01-a-can-transact-customer360.png`, `02-a-can-transact-three-answers.png`.

### B. A customer BLOCKED BY MISSING COMMERCIAL CONFIGURATION

- Transaction gate: still **"Would admit"** — the missing fee rule genuinely does not refuse a
  transfer.
- Staff activation: **"Not possible yet"**.
- The outstanding requirement names the gap and the remedy: *"WALLET_TO_CASH: fee not_configured;
  WALLET_TRANSFER: fee not_configured — Next action: configure the missing fee or limit rule for
  this product and class, then re-open this review."*
- Server agreed: `registration-review` → `financialEligibility: ELIGIBLE`, `outstanding` contains
  `commercial_configuration`.
- Screenshot: `03-b-missing-commercial-configuration.png`, `04-b-three-answers.png`.

### C. ELIGIBILITY CANNOT BE DETERMINED

Simulated with a disposable `CONFIGURATION_REVIEW` restriction, which makes the policy the gate
needs unreadable. Removed again at the end of the run.

- Transaction gate: **"Would refuse"**, with the gate's own reason: *"Customer commercial
  configuration requires review before financial access"*, and a next action.
- Operating decision card states both facts separately: **"No decision recorded"** *and* *"an active
  CONFIGURATION_REVIEW restriction is in force. That is a restriction blocking specific transactions
  — not staff activation, and not an eligibility decision."*
- Server agreed: `registration-review` → `NOT_ELIGIBLE` with that message;
  `operating-status` → `NO_DECISION_RECORDED`, `decisionRecorded: false`.
- Screenshot: `05-c-eligibility-undetermined.png`, `06-c-refusal-with-reason.png`.

## 5. Test results

| Suite | Result |
| --- | --- |
| `apps/admin-web` Customer 360 | 41 passed |
| `apps/admin-web` registration-review panel | 14 passed |
| `test/customer-eligibility.service.spec.ts` | 9 passed (includes new three-way distinction tests) |
| `scripts/arena1-operating-decision-browser-acceptance.cjs` (real Chromium) | 5/5 checks passed |
| `test/v1-frozen-restriction-admission.integration.spec.ts` | 14 passed |
| `test/v1-admin-authorization-customer-read-01.integration.spec.ts` | 54 passed |
| Root `npm test` | 3598 tests passed; 7 suites killed by sandbox OOM and re-run individually — both re-run pass |

`npm run lint`, both `tsc --noEmit` runs, and `prettier --check` on `src/**` and `test/**` are clean.

## 6. Still open

- Draft PR #80 remains **unmerged** by design.
- The refusal wording for `CONFIGURATION_REVIEW` is the gate's existing message. A dedicated
  operator-facing remedy for that specific restriction type would belong with the commercial
  governance work, not this display fix.
