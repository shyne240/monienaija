# Evidence Round 15 — A086 preflight implementation and publication

**Commit:** `f62e0286` (on `arena/843c38d0-monienaija`, base `c1274bca`).
**Captured:** 2026-12-13, viewport 412×915 @2x, real Postgres, real API built from this commit.
**Scope:** this round adds the A086 preflight and publishes evidence. No push, merge, deploy, real
messages or APK distribution.

---

## 1. What changed in the product

A086 was previously classified as a **policy gap**: the Agent App had no trusted way to tell whether a
Customer beneficiary's identity evidence was in order, and the notice on the claim screen could only
state the rule without claiming anything about the customer.

That is now implemented as an **advisory, tri-state preflight** on the *existing* authorized
beneficiary-resolution path.

| Property | How it is satisfied |
|---|---|
| Reuses authoritative checks, adds no policy | `IdentityEligibilityService` extracts the settlement predicate rather than re-deriving it. Both call sites share one SQL statement. |
| Minimum disclosure | Response is `verdict`, coarse `reason`, `checkedAt`, `advisory: true`. No assessment, assessor, status enum, timestamp of the assessment, document, BVN or NIN. |
| Three states | `ELIGIBLE`, `INELIGIBLE`, `UNABLE_TO_DETERMINE`. |
| Unavailable ≠ false ≠ approved | A dependency failure returns `UNABLE_TO_DETERMINE/SYSTEM_UNAVAILABLE`. |
| Entitlement, binding, scope | Reuses `requireAgentPrincipal` and `resolveForWalletTransfer`, so an Agent cannot probe arbitrary customer ids. |
| Advisory only | Settlement calls `assertEligible(..., 'SETTLEMENT')`, which refuses **every** non-ELIGIBLE verdict. Inside a transaction an unreadable dependency propagates and rolls back. |

### Why the third state is the point

Collapsing a failed check into either answer is wrong in a different way each time. Reporting
"eligible" is a false approval. Reporting "ineligible" is a false statement *about a real customer*,
and would invite an Agent to turn that customer away. `UNABLE_TO_DETERMINE` is the only answer that
is true when the system could not look.

The design only holds because widening what the Agent is **told** does not widen what the system
**allows**: `assertEligible()` fails closed on `UNABLE_TO_DETERMINE` exactly as it does on
`INELIGIBLE`. That is asserted directly in the tests
(`assertEligible refuses UNABLE_TO_DETERMINE — the preflight cannot widen permission`).

---

## 2. Verification — real API, real database

Captured against the API built from `f62e0286` and the live `mn_cm_audit` database. HTTP responses
below are verbatim.

### 2.1 ELIGIBLE — current approved assessment

Agent `f7f95e3e…`, beneficiary `08011110002` (current assessment approved, expires 2027-01-09):

```
GET /api/v1/agents/me/transfer-recipient/identity-eligibility?identifier=08011110002&redemptionMethod=AGENT_CASH
{
  "ownerType": "CUSTOMER",
  "receivingNumber": "8011110002",
  "display": "Tunde Yusuf",
  "redemptionMethod": "AGENT_CASH",
  "eligibility": {
    "verdict": "ELIGIBLE",
    "reason": "CURRENT_APPROVED_ASSESSMENT",
    "checkedAt": "2026-12-13T08:32:19.051Z",
    "advisory": true
  }
}
```

### 2.2 INELIGIBLE — assessment expired

Beneficiary `08011110003` (current assessment approved but `expires_at` 2026-12-11, i.e. in the past):

```
{
  "receivingNumber": "8011110003",
  "display": "Ngozi Bello",
  "eligibility": {
    "verdict": "INELIGIBLE",
    "reason": "ASSESSMENT_NOT_CURRENT",
    "advisory": true
  }
}
```

### 2.3 Unauthenticated — refused before any lookup

```
GET …/identity-eligibility?identifier=8012345678&redemptionMethod=AGENT_CASH   (no bearer)
401 {"statusCode":401,"message":"Authentication required"}
```

This is deliberately a 401 and not a 404: the route exists, and the caller is stopped before the
resolver runs, so the endpoint cannot be used as an existence oracle.

### 2.4 Final enforcement on the real predicate

`assertEligible()` called directly against the compiled service and the real customer rows
(transcript: `settle-gate-output.txt`, included in this folder):

```
08011110002 customer   AGENT_CASH       expect PASS                    -> ALLOWED ELIGIBLE/CURRENT_APPROVED_ASSESSMENT
08011110003 customer   AGENT_CASH       expect REFUSE (expired)        -> THREW INELIGIBLE/ASSESSMENT_NOT_CURRENT
08011110003 customer   CUSTOMER_WALLET  expect REFUSE (expired)        -> THREW INELIGIBLE/ASSESSMENT_NOT_CURRENT
missing customer       AGENT_CASH       expect REFUSE                  -> THREW INELIGIBLE/CUSTOMER_NOT_ACTIVE

--- unavailable dependency, real driver error shape (SQLSTATE 42P01) ---
PREFLIGHT : {"verdict":"UNABLE_TO_DETERMINE","reason":"SYSTEM_UNAVAILABLE"}
SETTLEMENT: THREW    relation "customer_kyc_assessments" does not exist
```

The last two lines are the whole safety argument in one place: the advisory layer answers
"could not determine", and the binding layer refuses.

---

## 3. Screenshots

**22 images**, unchanged in count from round 14. They are published unchanged and under the same
labelled evidence taxonomy. See `DESIGN-STATUS-CROSSWALK.md` §"Evidence taxonomy" for the
Integrated / Induced / Fixture-only / Native-only split; the table below is the per-frame assignment.

| Evidence | Frame | Kind | What it shows |
|---|---|---|---|
| `A013-c2w-recipient-empty.png` | A013 / A017 | Integrated | Cash→Wallet recipient entry, empty |
| `A025-w2c-recipient-empty.png` | A025 | Integrated | Wallet→Cash recipient entry, empty |
| `A035-c2c-recipient-preflight.png` | A035 / A087 | Integrated | Cash→Cash recipient screen and availability notice — **predates `f62e0286`**, so it shows the pre-implementation notice, not a verdict |
| `A047-claim-step1.png` | A047 | Integrated | Claim entry state |
| `A051-history-all.png` | A051 | Integrated | History, all types |
| `A052plus-filter-*.png` (8) | A052–A059 | Integrated | One per transaction-type filter |
| `A065-pin-manage.png` | A065 | Integrated | Transaction PIN management |
| `A066-pin-change-form.png` | A066 | Integrated | Change-PIN form |
| `A067-pin-validation.png` | A067 | Induced | 2-digit PIN refused by the real validator |
| `A070-support-list.png` | A070 | Integrated | Support list |
| `A071-support-create-empty.png` | A071 | Integrated | New ticket, empty |
| `account-top.png` | A080 area | Integrated | Account page, top |
| `vp412-maxscroll.png`, `vp412-strip-end.png`, `vp360-maxscroll.png` | layout | Integrated | Overflow / strip-end checks at two widths |

### One frame that is now stale, and why it stays

`A035-c2c-recipient-preflight.png` was captured *before* this implementation. It is included
unmodified and labelled as such rather than quietly replaced, because replacing it would imply a
capture that could not be taken.

The claim form — the screen that would display a verdict — **cannot mount in this web build**. It is
gated on `SecureStorage.getDurable`, which throws on web by design because expo-secure-store is
native-only. Captured blocker: `A086-web-storage-gate.png` shows the exact state:

> "Claim recovery storage is unavailable. Do not start another claim; contact support."

`A086-web-storage-gate.png` is published as **blocker evidence**, not as an A086 pass. It shows why
the verdict cannot be photographed on web; it does not show a verdict.

---

## 4. Tests

| Suite | Result |
|---|---|
| `test/agent-identity-eligibility.spec.ts` (new) | 16/16 — tri-state evaluation, unavailable dependency, changed eligibility, fail-closed |
| `test/agent-identity-eligibility-preflight.spec.ts` (new) | 10/10 — unauthorized lookup, binding, malformed method, minimum disclosure |
| `apps/agent-mobile/__tests__/a086-identity-eligibility-preflight.test.tsx` (new) | 4/4 — advisory never blocks, `UNABLE_TO_DETERMINE` never reads as approved/refused |
| Backend agent suites (`src/agent`, precondition codes, new specs) | 9 suites / 54 tests |
| Mobile suite | **37 suites / 494 tests** (was 36 / 490) |
| `test/agent-cash-to-cash-precondition-codes` | 9/9, machine codes unchanged |

### Lint, reported separately from test execution

- **Source lint:** `apps/agent-mobile/src/**` → **0 problems**. Backend touched files → **0 problems**.
- **Test lint:** **554 findings** (554 errors, 0 warnings) across `apps/agent-mobile/__tests__/**`.
  This is the **unchanged baseline** recorded in `LINT-TRIAGE.md`; the three new test files contribute
  zero. Findings are not suppressed, and no rule was weakened.

Test lint findings and test *execution* are separate facts: 494 tests pass while 554 lint findings
exist in the test tree. Neither number implies the other.

---

## 5. What this round did not do

- **No screenshot of a live verdict.** The web durable-storage gate blocks the claim form. This is a
  capture limitation; the verdict itself is verified at the API and database layer (§2), and the
  screen logic is verified in jsdom (§4). A native capture remains the honest way to close it.
- **No CI run.** Every figure above is from local execution. Native Android acceptance remains open.
- **No push, merge, deploy, real messages or APK distribution.**
