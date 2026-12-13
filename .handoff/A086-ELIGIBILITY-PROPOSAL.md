# A086 — minimal Agent-visible eligibility, and what it deliberately does not expose

## The constraint

A086 asks the claim screen to show a beneficiary identity/verification state. The Agent App
**cannot** read KYC: `GET /api/v1/customers/:id/kyc` requires the workforce function `kyc.view`,
which no Agent holds. Every Agent-reachable endpoint returns only `status` / `ownerType` / `display`
for a beneficiary.

Two things were explicitly ruled out for this round:

- granting Agents `kyc.view`;
- exposing full customer assessment records to the Agent App.

So the question is not "how do we show KYC" but "what is the *minimum* a claim screen needs to say
something true about eligibility". This document records what already existed, what was added, and
what remains a proposal that needs a decision.

## What the authorized claim contract already told us

The claim path already enforced customer identity correctly, server-side, at four gates
(`src/agent/agent-cash-to-cash-claim.service.ts`):

| Gate | Condition | Remedy for the Agent |
|---|---|---|
| Wallet redemption, pre-check | `customers.kyc_status != 'APPROVED'` | customer must complete verification |
| Wallet redemption, in-transaction re-check | same, re-read under the settlement transaction | same |
| Wallet redemption | current assessment missing, not `APPROVED`, or `expires_at` past | customer needs a current assessment |
| Cash payout (`AGENT_CASH`) | `assertCurrentApprovedKyc` fails | as above, before any cash is handed over |

All four **fail closed** and ran before OTP consumption. Enforcement was therefore never the gap.

The gap was that three of the four threw a bare `ForbiddenException` whose only signal was a prose
message. The Agent App consequently pattern-matched text:

```ts
if (/identity not verified|KYC/i.test(msg)) { … }
```

That is the real defect: correctness depended on a human-readable sentence not being edited.

## What already existed and was reused

The service had **already** solved this for Agent-side preconditions, with a documented rationale
(`preconditionFailure`, `AGENT_NOT_ACTIVE` / `AGENT_SUSPENDED` / `AGENT_CLASS_INACTIVE` /
`AGENT_CLASS_SERVICE_NOT_PERMITTED` / `AGENT_CLASS_CONFIGURATION_INVALID`), and a test suite
(`test/agent-cash-to-cash-precondition-codes.spec.ts`) asserting the codes are distinct. The
convention puts the code in **both** `error` and `code` in the response body and on the exception.

The customer-identity gates simply had not been brought into it.

## What this round changed

Three gates now use the same convention. No new mechanism, no policy change, no new endpoint:

| Code | Gate | HTTP |
|---|---|---|
| `CUSTOMER_IDENTITY_NOT_APPROVED` | wallet redemption, pre-check and in-transaction re-check | 403 |
| `CUSTOMER_KYC_ASSESSMENT_NOT_VALID` | wallet redemption, current assessment not valid/expired | 403 |
| `CUSTOMER_CASH_PAYOUT_KYC_NOT_CURRENT` | cash payout, current approved assessment required | 403 |

The Agent App now reads the code where present and falls back to prose only for servers deployed
before this change (`describeCashToCashClaimError`), so it degrades rather than breaking.

**What each code reveals:** one boolean eligibility fact, scoped to the payout being attempted.

**What none of them reveals:** the assessment record, the assessor, the KYC status enum, any
timestamp, any document, or any history. An Agent learns "this payout may not proceed, for identity
reasons" — not what is in the customer's identity file. That is the line that keeps A086 fail-closed
instead of turning the claim path into a KYC read channel.

## Verification

- `test/agent-cash-to-cash-precondition-codes.spec.ts` — asserts each code, that the customer-side
  codes are distinct from each other, and that a `PENDING` customer is **refused**, never passed.
- `apps/agent-mobile/__tests__/agent-api.test.ts` — asserts the code **alone** selects the identity
  copy, using deliberately unhelpful prose (`'Forbidden'`), so a prose-matching regression fails; and
  that an unknown code falls back rather than guessing.

## Still open — needs a product decision, not code

The design frame also implies a **positive** state ("verified"). The Agent App cannot render one
honestly, because there is no Agent-readable approved/not-assessed value on the claim path, and
the design's own footnote says *"exact identity/limits workflow remains policy-gated; no invented
approval"*.

Three options, none taken unilaterally this round:

1. **Leave as-is (current).** Agent sees the rule and a specific refusal reason. Cannot pre-check a
   customer before entering OTP and PIN. Lowest risk; a failed claim costs an OTP round-trip.
2. **Add a narrow boolean to the claim preflight.** e.g. `identityEligible: boolean` on the existing
   beneficiary-resolution response, derived from the same predicate the settlement uses. Gives the
   Agent a pre-flight answer without exposing assessment data. Needs a decision on whether a
   pre-auth eligibility bit is acceptable to expose, and must be derived from the same source of
   truth as the gate or the two can disagree.
3. **Expose a scoped Agent-readable KYC read.** Rejected here: it is a new read surface over
   identity data, and the request explicitly ruled it out.

Option 2 is the only one that would close A086 completely, and it is a security/product decision
about exposing an eligibility bit — not a UI task. It is recorded here rather than implemented.

## Not claimed

- A086 remains **partial**. The notice states the rule and declines to claim verification.
- No identity policy was invented, relaxed, or reinterpreted.
- No Agent was given `kyc.view`, and no assessment record reaches the Agent App.
- Enforcement behaviour is unchanged; only the refusal's machine-readable form changed.
