# Arena 12 — outbound-limit preview follows the configuration requirement

Draft PR #79 · this document describes the preview fix applied from Arena 14.

Sanitized. No credentials, no customer data, no hostnames beyond `127.0.0.1`.

## What was wrong

The effective-configuration preview reported a missing limit profile or a missing applicable rule as
a refusal **regardless of `CUSTOMER_OUTBOUND_LIMITS_REQUIRED`**. With the requirement off — the
shipped default — the panel told an operator a customer payment *would be refused*
(`503 LIMIT_PROFILE_MISSING`) while admission in the same configuration **admits** it. The preview
was describing a payment outcome that could not happen.

## What the preview says now

The preview reports the requirement the running backend instance actually has.

| State | Missing profile | Missing rule | Breach of an applicable rule |
| --- | --- | --- | --- |
| Requirement **ON** | refusal, `LIMIT_PROFILE_MISSING` | refusal, `LIMIT_PROFILE_MISSING` | refusal |
| Requirement **OFF** | `requirementActive: false`, `code: null`, no refusal | `requirementActive: false`, `code: null`, no refusal | **still a refusal** |

A breach is a refusal in **both** states: switching the requirement off changes what missing
*configuration* means, not what a configured limit means.

### Requirement ON — verbatim preview notes

Wallet→Bank and Wallet Transfer produce the same decisions; the notes below are the API's own text.

- **Missing profile** — "No limit profile governs this operation. A customer-initiated payment would
  be refused (503 LIMIT_PROFILE_MISSING) before any financial write; a bank credit is outside this
  decision." (`outcome: MISSING_PROFILE`, `requirementActive: true`)
- **Missing rule** — "The governing profiles hold no rule for this product, direction and currency. A
  customer-initiated payment would be refused (503 LIMIT_PROFILE_MISSING) rather than treated as
  unlimited; a bank credit is outside this decision." (`outcome: MISSING_RULE`)
- **Breach** — "The daily amount total of 1400 would exceed the configured limit 1000 for window
  2026-12-05:DAILY:Africa/Lagos. The operation would be refused
  (LIMIT_DAILY_AMOUNT_EXCEEDED)." (`outcome: WOULD_REFUSE`)
- **Per-transaction ceiling** — "Amount 700 exceeds the configured maximum 100 for this transaction.
  The operation would be refused (LIMIT_MAX_AMOUNT_EXCEEDED)."

### Requirement OFF — verbatim preview notes

- **Missing profile** — "No limit profile governs this operation. The configuration requirement for
  customer-initiated outbound payments is OFF (CUSTOMER_OUTBOUND_LIMITS_REQUIRED=false), so a missing
  profile does not trigger it and such a payment is not refused for missing configuration. An
  applicable rule that breaches, an enforced KYC-tier policy and agent money movement are unaffected;
  a bank credit is outside this decision." (`outcome: MISSING_PROFILE`, `code: null`,
  `requirementActive: false`)
- **Missing rule** — the same shape: "…so a missing rule does not trigger it and such a payment is
  not refused for missing configuration. An applicable rule that breaches, an enforced KYC-tier
  policy and agent money movement are unaffected; a bank credit is outside this decision."
- **Breach** — unchanged from the ON state; still `WOULD_REFUSE`, still
  `LIMIT_DAILY_AMOUNT_EXCEEDED`.
- **Per-transaction ceiling** — unchanged; still `WOULD_REFUSE`, `LIMIT_MAX_AMOUNT_EXCEEDED`.

**The off-state note does not promise the payment will pass.** It says only that *missing
configuration* does not refuse it, then names what is still live — a rule that breaches, an enforced
KYC-tier policy, and agent money movement — and states that a bank credit is outside the decision
entirely. The integration suite asserts the off-state note does **not** match "would be refused".

## Restricted preview results

A `RESTRICTED` limits section carries no decision body at all. The panel checks the status **before**
reading `decision.outcome`/`code`, so a withheld projection renders as withheld rather than being
read as an empty or passed decision. Covered by the Admin Web panel test "guards a RESTRICTED limits
section before reading the decision".

## Preview versus admission

Corrected claim: admission does **not** call `limit-catalog/outbound-limit-decision.ts`. That module
is the preview's read-only arithmetic projection; `LimitEnforcementService` evaluates the same
selected rules in its own loop because it locks and increments usage. The two are kept in agreement
by the parity tests, not by sharing one evaluator — for Wallet→Bank and Wallet Transfer, in **both**
switch states, together with four missing/breach scenarios each.

## Shared preview component

The panel the fix touches is also where fee, commission and reward are presented, and Arena 15's
commission work landed there after this branch was cut. The patch was therefore applied **on top of
the current integration tip**, not on #79's original base — applying it to the old base silently
dropped `CommissionBoundary` and `commissionAmount` from the panel. On the built head all three
coexist: the requirement states, the RESTRICTED guard, and the commission boundary/amount
presentation.

## Production enforcement

`CUSTOMER_OUTBOUND_LIMITS_REQUIRED=false` remains the shipped default (`.env.example`, and
`booleanFromEnvironment.default(false)` in `src/config/environment.ts`). This patch changes no
admission code, no production default and no runtime behaviour.

## Integration tip during this work

The fix was built and pushed against `c1274bca` (which includes #82). While CI ran, PR #80 landed and
the tip moved to `9a7f6bc8`. The combined tree against the newer tip merges **without conflicts** and
was re-verified: `tsc` clean, limit units 11/11, and the Wallet→Bank / Wallet Transfer parity suite
**18/18** again. Nothing in #80's eligibility work overlaps this preview.

## Collateral finding — a flaky secrecy assertion elsewhere

The first CI attempt on this head failed one batch: `test/v1-sprint1-notification-delivery-authorization.integration.spec.ts`,
at `expect(bodyText).not.toContain('654321')`. The failing value was an opaque provider reference,
`pvr1:external:…32 hex…`, whose hex digest happened to contain the digit run `654321`:

```
pvr1:external:6a03dd32 1654321 e8cf438fcc91803b2
```

That reference is an HMAC-SHA256 digest truncated to 32 hex characters, i.e. 128 random bits. The spec
asserts a six-digit literal never appears **anywhere** in the response JSON, but the JSON legitimately
carries opaque tokens. A measured rate on this construction is about **1 in 500,000 per run** (one hit
in 1,000,000 sampled tokens), so the job is red roughly once in half a million executions.

This is not caused by this change: the diff touches no notification code and no part of that spec, the
same commit's `push` run passed 8/8 including that job, and the spec passes 19/19 locally. It passed on
re-run on the same SHA. The assertion is over-broad — it should check the redacted *fields* rather
than raw substring-absence across a document that carries opaque digests. Left for a separate fix; it
is triaged here so the next red run is recognised immediately rather than misread as this PR.

## CI

Both runs on the pushed head `f6502864`:

| Run | Event | Result |
| --- | --- | --- |
| `47523938157` | `push` — the head commit itself | 8/8 jobs green |
| `47523941676` | `pull_request` — the merge result against base | 7/8 first attempt; failed batch was the collision above; **8/8 green on re-run of the same SHA** |

## Re-review after #83 (proposed Nigeria tier policy)

#83 merged as `8de7ccce` and the tip moved from `9a7f6bc8` to it. The combined tree was rebuilt and the
focused parity re-run.

**Does #83 touch preview or admission?** Not the preview, and not admission either:

- No change to `effective-configuration-preview.service.ts`, `effective-configuration-preview.types.ts`,
  `CommercialPreviewPanel.tsx`, `commercial-preview-contract.ts`, `outbound-limit-decision.ts` or
  `limit-rule-applicability.ts`.
- No change to `LimitEnforcementService`, and `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` appears **zero** times
  in the whole #83 diff.
- The one shared surface #83 does touch is `InstitutionKycLimitPolicyService`, which the preview calls
  for the KYC-tier leg — and the change there adds a `kind IN ('CUSTOMER','UNIVERSAL')` condition to
  `resolveWithManager`. That is a real coupling, so it was tested rather than reasoned about: the
  Wallet→Bank and Wallet Transfer parity still passes 18/18 and the preview decisions are **byte-identical**
  to the pre-#83 capture.

**Is the proposed Nigeria policy inactive by default?** Yes, on three independent checks:

1. The seed flag `NIGERIA_MMO_PROPOSED_DEFAULTS_SEED_ENABLED` is **absent from `.env.example`**, so it is
   unset in any normal deployment; the migration returns early unless it is exactly `'true'`.
2. Even when opted in, seeding additionally requires `NODE_ENV=test` plus proof of an isolated
   socket-only disposable cluster (marker file, manifest, `DB_HOST`/`DB_USER`/`data_directory` match).
3. The table's only permitted state is `status = 'PROPOSED'` (a CHECK constraint), and no code path
   activates a policy from it. The template is reachable **only** through
   `GET …/proposed-nigeria-mobile-money-defaults` on the institution controller — preview and admission
   never read that table.

**Commission preview still shows its estimate.** `commissionAmount('12345','NGN')` renders `₦123.45`, the
"Estimated allocation · <recipient>: <amount> · rule <id>" row is intact in the panel, and the
`CommissionBoundary` note ("a preview estimates an allocation for example inputs") still renders. Verified
with an explicit assertion, not by inspection alone.

## Second re-verification (tip `8de7ccce`)

- Combined tree `2ae62d11`: clean merge, no conflicts · `tsc --noEmit` clean
- `arena12-customer-outbound-limits`: **18/18** — Wallet→Bank and Wallet Transfer, requirement ON and OFF
- `v1-bank-direction-preview-runtime-parity`: **14/14** — fee and commission included
- Admin Web panel + commission form: **32/32**

## Checks on the built head

| Check | Result |
| --- | --- |
| `tsc --noEmit` | clean |
| Admin Web suite (shared preview component) | 124 suites / **1303 tests** passed |
| `arena12-customer-outbound-limits` integration | **18/18** |
| `v1-bank-direction-preview-runtime-parity` integration | **14/14** |
| limit rule governance + transfer limit units | **14/14** |
| fee / commission presentation in parity suite | passed |
