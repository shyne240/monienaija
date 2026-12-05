# Arena 12 — mandatory limits for customer-initiated outbound transfers

Status: **implemented behind an OFF gate, draft PR, not merged.** Production behaviour is unchanged
until Operations measures real coverage and Product/Risk approve a rollout.

Scope: **customer-initiated `WALLET_TO_BANK` and `WALLET_TRANSFER` only.**

Explicitly unchanged: inbound credits (`BANK_TO_WALLET` and any recipient leg), every other customer
money flow, and agent admission rules (`AgentTransactionAuthorizationService` keeps its existing
`requireConfiguration` / `strictConfiguredRules` semantics — see §6).

---

## 1. What the change does

Before Arena 12, a customer could initiate an outbound transfer with **no limit profile at all**, or
with a profile that held **no rule for that product and direction**, and the payment was admitted.
`LimitEnforcementService` returned `allowed: true` for both "nothing resolved" cases unless the
caller asked for strictness, and no customer money path asked for it. That is the gap closed here.

Arena 12 adds one explicit opt-in — `requireApplicableLimit` — and one rollout flag.

| Flag | Default | Effect |
| --- | --- | --- |
| `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` | `false` | When `true`, a customer-initiated outbound `WALLET_TO_BANK` / `WALLET_TRANSFER` is refused unless an **applicable** limit rule governs it. |

With the flag **off** (the shipped default) every lane behaves exactly as it did before this change.
This is deliberate: defaulting to fail-closed would refuse transfers for every customer whose profile
has not been authored yet, on the day the release lands. Rollout is a decision, not a side effect —
see §7.

## 2. Where the requirement is applied

Two call sites, both customer-initiated, both before any financial write:

| Lane | Entry point | Gate |
| --- | --- | --- |
| Wallet → Bank | `FinancialCommitmentService.initiate` | `requireApplicableLimit: true` on the customer enforce call |
| Wallet Transfer | `TransferService.createTransfer` | `requireApplicableLimit: true` on the **OUTGOING source** leg only |

`src/transfer/transfer-participant-limit.ts` forwards the fact only when
`participant.type === 'CUSTOMER'`, so an agent leg keeps its own rules, and the recipient's
`INCOMING` leg is never required to carry a limit — a customer being paid is outside this change.

Both services take `ConfigService` as an **optional** last constructor argument, so the existing
manual constructions in the test suites keep compiling and keep their old behaviour when no config
is supplied.

## 3. What "applicable" means, and what refusal looks like

The engine reuses its existing selection and thresholds; Arena 12 adds no new rule vocabulary and no
new error codes.

* A profile must resolve (assignment, or an approved institution tier mapping).
* That profile(re) must hold at least one **active, effective** rule for the product, currency and
  direction.
* Then the existing thresholds apply unchanged: `amount > limit` for a per-transaction ceiling,
  `used + reserved + amount > limit` for a windowed amount, and `used + reserved + 1 > count` for a
  windowed count.

Refusals:

| Situation | HTTP | Code |
| --- | --- | --- |
| No profile resolves | 503 | `LIMIT_PROFILE_MISSING` |
| Profile resolves, no rule for this product/direction | 503 | `LIMIT_PROFILE_MISSING` |
| Amount above a per-transaction ceiling | 422 | `LIMIT_MAX_AMOUNT_EXCEEDED` |
| Windowed amount or count breach | 422 | `LIMIT_DAILY_AMOUNT_EXCEEDED`, `LIMIT_WEEKLY_COUNT_EXCEEDED`, … |

The two 503 causes share a code (support tooling depends on the code, not on parsing prose) but
carry **different messages**: `No limit profile is assigned …` versus `No applicable limit rule is
configured …`. The Admin Web preview reports them as different outcomes (§5), and the operations
playbook in §8 keys off exactly that distinction.

Behavioural note: a `WALLET_TRANSFER` refused with a 422 persists **one non-monetary `FAILED`
transfer row** (existing product behaviour, so the customer sees why) and writes no journal, no
balance change, no commitment and no limit counter. A `WALLET_TO_BANK` refusal at 503 rolls the
whole transaction back, so it leaves not even that row.

## 4. Proof

* `test/arena12-customer-outbound-limits.integration.spec.ts` — 18 tests on fully migrated
  disposable PostgreSQL, driving the real `FinancialCommitmentService.initiate` and
  `TransferService.createTransfer`:
  * no profile, and profile-with-no-matching-rule, for both lanes → refused before any write;
  * within-limit → admitted, with exactly one usage/reservation of the right amount;
  * above per-transaction limit → refused;
  * cumulative breach → refused with `used`/`reserved` **exactly** as they were;
  * flag off → both missing-configuration states still admit (the production posture);
  * preview versus admission, for **both** lanes and in **both** switch states: the preview's
    outcome, refusal reason and requirement state match what admission then does (the refusal reason
    only while the requirement is on; a breach of an applicable rule is refused either way), the
    preview writes nothing, and every refusal leaves the money state unchanged;
  * enforced KYC-tier path with **institution-attributed disposable wallets**: a tier profile with
    no rule for the direction refuses (503), an unconfigured institution refuses with a different
    message (503), a covering tier profile admits (with the resolved `customerKycTier`), and an
    amount above the tier cap refuses with `LIMIT_MAX_AMOUNT_EXCEEDED` leaving counters at zero.
* `test/v1-bank-direction-preview-runtime-parity.integration.spec.ts` — the preview reports the
  admission decision for a supplied amount (`WITHIN_LIMIT`, `WOULD_REFUSE` with code/dimension/limit/
  observed), and `MISSING_PROFILE` / `MISSING_RULE` when configuration is absent — with the
  applicable refusal reason while the requirement is on, and with an explanation that the missing
  configuration does not trigger it while it is off — without reserving anything.
* Untouched-lane evidence: `a5-payment-lifecycle`, `a6-settlement-lifecycle`,
  `wallet-to-bank-lifecycle`, `tier1-runtime-ceiling`, `a14-otp-hardening`, and five agent suites
  (`a16`, `a17`, `v1-agent-05`, `v1-agent-history-01`, `v1-agent-mfa-api-01`) all pass unchanged.

## 5. Admin Web

`apps/admin-web/src/screens/authenticated/CommercialPreviewPanel.tsx` renders the
`limits.decision` block. The backend computes it with the preview's own read-only projection
(`src/limit-catalog/outbound-limit-decision.ts`) over the rules the shared applicability helper
selected. Admission does **not** call that module — `LimitEnforcementService` evaluates the same
selected rules in its own loop — so preview and admission are two evaluators kept in agreement by
the preview-versus-admission tests in §4, not one shared evaluator. The panel distinguishes:

* `WITHIN_LIMIT` — a payment of this size is inside every applicable limit;
* `WOULD_REFUSE` — names the blocking code, dimension, limit and observed total. This holds in both
  switch states: an applicable rule that breaches is enforced regardless of the rollout gate;
* `MISSING_PROFILE` — no profile governs this customer;
* `MISSING_RULE` — a profile governs but holds no rule for this product/direction.

  For these two, `requirementActive` says whether `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` is on for the
  backend instance that answered. While it is **on**, the panel shows the refusal reason admission
  would throw (`LIMIT_PROFILE_MISSING`, 503 before any write). While it is **off**, the same state is
  rendered as missing configuration that does **not** trigger the requirement, with no refusal
  reason — never as an allowance, and never as a refusal that would not happen.

* `NOT_EVALUATED` — no amount supplied, or the rules use dimensions this projection does not model
  (for example a wallet-balance ceiling). Never rendered as a pass.

The limits section is guarded before it is read: a withheld (`RESTRICTED`) projection carries no
body, so the panel checks the status first and reports the restriction instead of reading a decision
that is not there.

The commercial preview screen is shared with other workstreams, so the UI edit stays in the same
draft PR for review, and any conflicting change from another branch should be reconciled in review
rather than pre-emptively restructured.

## 6. Deliberately out of scope

* **Inbound credits** — `BANK_TO_WALLET` / `INCOMING` legs. A customer being paid must not be
  refused for a limit they were never asked to configure.
* **Other customer money flows** — agent cash, redemption, provider refunds.
* **Agent admission** — unchanged; the agent path in `transfer-participant-limit.ts` keeps
  `strictConfiguredRules` and its own `requireApplicableLimit` opt-in, which is not driven by this
  flag.

## 7. Rollout decision (open)

Do **not** flip `CUSTOMER_OUTBOUND_LIMITS_REQUIRED` to `true` in this PR, in staging, or in
production. The sequence is:

1. Operations runs the coverage query (§8) against a read replica and records the numbers.
2. Operations lists the customers whose access would change and tells Customer Support.
3. Product and Risk review the measured numbers together with the rollout plan.
4. Only then does a separate change set the flag, with its own review.

A useful fact for the review: customers whose institution tier policy is already **enforced**
already fail closed today when their tier profile lacks a rule. They are therefore *not* newly
refused by this change — the population that grows is only the one with no assignment and no tier
mapping.

## 8. Operations — identifying customers whose access would change

The read-only query is committed in this repository at
`docs/sql/arena12-outbound-limit-coverage.sql`.

Run it against a read replica (or any read-only role). It writes nothing and takes no blocking
locks:

```bash
psql "$REPLICA_URL" \
  -v product=WALLET_TO_BANK -v direction=OUTGOING -v currency=NGN \
  -f docs/sql/arena12-outbound-limit-coverage.sql
```

(Replace the `$1/$2/$3` placeholders with `:'product'`, `:'direction'`, `:'currency'` if you prefer
psql variables; the file documents both bindings.)

It returns one row per bucket:

| Bucket | Meaning | What the customer experiences after rollout |
| --- | --- | --- |
| `COVERED` | at least one applicable rule exists | admitted exactly as today |
| `NO_RULE` | a profile resolves, but it has no rule for this product and direction | refused `503 LIMIT_PROFILE_MISSING` ("No applicable limit rule…") |
| `NO_PROFILE` | no active CUSTOMER/GLOBAL assignment resolves | refused `503 LIMIT_PROFILE_MISSING` ("No limit profile is assigned…") |

`NO_RULE` is almost always an authoring mistake (a rule entered for the wrong direction, or for the
wrong product) and is usually cheap to fix **before** rollout. `NO_PROFILE` is the population that
needs an assignment decision: either author a profile, or accept the refusal.

To turn the counts into a work list, append the customer identifiers instead of the rollup — the
query's `classified` CTE already carries `customer_id`:

```sql
SELECT bucket, customer_id FROM classified ORDER BY bucket, customer_id;
```

Repeat the run for `WALLET_TRANSFER` / `OUTGOING` / `NGN`. Both lanes must be measured; a customer
covered for one is not necessarily covered for the other.

Record the numbers (date, bucket counts per lane, and the work-list size) in the rollout decision
record before Product/Risk review.

## 9. Operational notes

* No schema change and no error-code change: this is admission logic plus a read-only preview.
* Nothing new writes to `limit_usages` / `limit_reservations` outside the existing reservation path.
* The preview performs no reservation, no usage increment and no journal — it runs in a READ ONLY
  transaction and is safe to open against production data as an operator.
* Rollback is a single flag change; no data migration to reverse.
