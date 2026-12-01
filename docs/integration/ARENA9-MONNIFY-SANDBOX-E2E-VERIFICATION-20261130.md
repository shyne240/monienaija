# Arena 9 — Monnify Sandbox End-to-End Verification Report

**Date:** 2026-11-30
**Branch:** `arena/9cc84100-monienaija`
**Verdict:** The platform-side contract is verified end-to-end on an isolated staging deployment. **No journey reached the Monnify sandbox.** Monnify credentials and sandbox network reachability are both absent in this environment, so every statement about Monnify's own behaviour below is labelled **local simulation** or **still unverified** — not "actual Monnify sandbox".

---

## 1. Deployed SHA

| Item | Exact SHA |
| --- | --- |
| **Deployed / verified commit** | `dc098096b8d7ec9f529346855699ee85b600eeb0` |
| Latest `arena/5-main-web-integration` (fetched live) | `dc098096b8d7ec9f529346855699ee85b600eeb0` — identical |
| PR #44 merge commit ("[DRAFT] Banking integration candidate: Monnify Bank→Wallet lifecycle, governed returns + #51 reconciliation") | `57b41a71b9217e5035c6f2f58cad931f40220bfd`, merged 2026-11-28T10:05:15Z |
| PR #44 in the verified ancestry | **Yes** — `git merge-base --is-ancestor 57b41a71… HEAD` returns true after a full (non-shallow) fetch |

> Correction worth recording: the working checkout was a **shallow** clone (depth 1). Before unshallowing, `git merge-base --is-ancestor 57b41a71… HEAD` reported "NOT ancestor", which is a shallow-object artifact, not a real finding. After `git fetch --unshallow origin` the ancestry is unambiguous. Always unshallow before making an ancestry claim.

---

## 2. What was actually set up

Everything below is disposable and loopback-only.

| Component | Detail |
| --- | --- |
| Disposable PostgreSQL | Embedded PostgreSQL **18.4**, loopback `127.0.0.1:55432`, freshly initialised data directory, dedicated database `monienaija` |
| Migration chain | **179 migrations applied**, head `SettlementReportReconciliation1785753600910` (`1785753600910`). Includes the three Monnify journey migrations: `BankToWalletMonnifyJourney1785753600900`, `BankToWalletReturnRefunds1785753600901`, `SettlementReportReconciliation1785753600910` |
| Application build | `npm run build` from `dc098096`, clean |
| Workforce accounts | All **11** seeded via the repo's own `scripts/local-dev-seed-11-roles.js` |
| Synthetic customer records | Institution + customer + customer-type wallet + attributed institution scope + synthetic reserved account, created through the platform's own governed fixture (`GovernedFinancialFixture`), not by direct SQL |
| Monnify credentials | **Synthetic only**: `BANKING_ENVIRONMENT=sandbox`, `BANKING_MONNIFY_CLIENT_SECRET=staging-synthetic-client-secret-not-real`, contract code `STAGINGSYNTHETICCONTRACT`. These are not real Monnify credentials and cannot authenticate to Monnify |
| Production execution | **Disabled** — `BANK_TO_WALLET_PRODUCTION_ENABLED=false`, `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED=false`, `BANKING_ENVIRONMENT=sandbox` |

### 11 workforce accounts and passwords — preserved

Verified by re-deriving PBKDF2 from the stored hash for every account: **11/11 passwords match**, 11 single ACTIVE role assignments, one per role, no conflicts, no orphaned or expired assignments.

| Role | Account | Password (unchanged) | Stored hash (sha256 of the hash, first 16) |
| --- | --- | --- | --- |
| SUPER_ADMIN | `super-admin@monienaija.local` | `MonieNaija_SUPER_ADMIN_123!` | `bada3ca632124eb5` |
| FINANCE_PREPARER | `finance-preparer@monienaija.local` | `MonieNaija_FINANCE_PREPARER_123!` | `b6589a03f08a2be8` |
| FINANCE_CONTROLLER | `finance-controller@monienaija.local` | `MonieNaija_FINANCE_CONTROLLER_123!` | `1c6ea193e0faee28` |
| FINANCE_AUDITOR | `finance-auditor@monienaija.local` | `MonieNaija_FINANCE_AUDITOR_123!` | `f85488a18205c0d1` |
| ADMINISTRATOR | `administrator@monienaija.local` | `MonieNaija_ADMINISTRATOR_123!` | `a3a4e79701df9878` |
| OPERATIONS | `operations@monienaija.local` | `MonieNaija_OPERATIONS_123!` | `b5a7be6b3111b004` |
| AGENT_NETWORK_MANAGER | `agent-network-manager@monienaija.local` | `MonieNaija_AGENT_NETWORK_MANAGER_123!` | `2805e8e34c20bb32` |
| COMPLIANCE | `compliance@monienaija.local` | `MonieNaija_COMPLIANCE_123!` | `2f28cd7adfd796c5` |
| RISK_FRAUD | `risk-fraud@monienaija.local` | `MonieNaija_RISK_FRAUD_123!` | `eaa093a6f23ef715` |
| CUSTOMER_SERVICE | `customer-service@monienaija.local` | `MonieNaija_CUSTOMER_SERVICE_123!` | `1bf29234ddf7ddec` |
| TREASURY | `treasury@monienaija.local` | `MonieNaija_TREASURY_123!` | `ec40a968b3ca15f6` |

No credential, password, role definition or grant was created, changed or removed for any pre-existing account. Everything above is the disposable staging fixture set.

---

## 3. API host and production-execution proof

Run against the **deployed build** (`dist/`), by injecting a fake resolver + transport into the real `createMonnifyHttpClient` and observing the hostname it dials:

| Check | Result |
| --- | --- |
| `BANKING_ENVIRONMENT=sandbox` → dialled host | **`sandbox.monnify.com`**, port 443, TLS `servername=sandbox.monnify.com` |
| `BANKING_ENVIRONMENT=production` → dialled host | `api.monnify.com`, port 443, TLS `servername=api.monnify.com` |
| Private/loopback address resolves for the host | **`Blocked`** — the client refuses to dial |
| Path allowlist | `…/auth/login`, `…/merchant/transactions/query?…`, `…/bank-transfer/reserved-accounts`, `…/refunds/initiate-refund` allowed; `https://evil.example/api/v1/banks` and `/api/v1/banks/../admin` rejected |

Production-execution guard, evaluated on the real `enabled()` predicate of `BankToWalletService`:

| Configuration | Executes? |
| --- | --- |
| `BANK_TO_WALLET_ENABLED=true`, `BANKING_ENVIRONMENT=sandbox` (this staging) | **true** |
| `BANK_TO_WALLET_ENABLED=true`, `BANKING_ENVIRONMENT=production`, `BANK_TO_WALLET_PRODUCTION_ENABLED=false` | **false** |
| `BANK_TO_WALLET_ENABLED=true`, `BANKING_ENVIRONMENT=production`, `BANK_TO_WALLET_PRODUCTION_ENABLED=true` | true (flag is the deliberate second authorisation) |
| `BANK_TO_WALLET_ENABLED=false` | **false** |

Additionally, `dist/main.js` refuses to listen at all while `FINANCIAL_DEPENDENCY_BLOCKERS` is non-empty (8 items, `src/production/production-readiness.service.ts`). The staging API was therefore started with the repo's own `scripts/local-dev-api-server.js`, which re-reports that refusal rather than bypassing it; it listens on loopback only and loads the outbound-network guard.

**Confirmed: API host is `sandbox.monnify.com`; production execution remains disabled.**

---

## 4. Why no journey reached the Monnify sandbox

Two independent, hard blockers. Both are environment/setup gaps, not product defects.

### 4.1 Credentials are absent
No `BANKING_MONNIFY_*` or `MONNIFY_*` secret is present in the environment (17 total environment variables, none credential-bearing) and no `.env` exists — only `.env.example`, where every Monnify value is blank. There is no Monnify sandbox API key, secret key, client secret, contract code, or disbursement source account.

### 4.2 The sandbox host is not reachable from this environment
```
getent hosts sandbox.monnify.com  ->  2a06:98c1:310a::6812:2640 (DNS resolves)
curl https://sandbox.monnify.com/api/v1/auth/login
  -> curl: (35) OpenSSL SSL_connect: SSL_ERROR_SYSCALL
```
`api.github.com` returns **200** from the same shell, so egress is not globally broken — the sandbox is specifically unreachable (outbound allowlist / TLS interception).

### 4.3 No reachable public webhook URL
`POST /api/v1/webhooks/monnify` exists and is verified (see §5), but this deployment has **no public HTTPS ingress**. The staging API binds loopback only; the sandbox proxy address here is ephemeral and not a stable, provider-registrable callback target. Monnify cannot deliver a notification to it.

### Exact setup needed to complete the "actual Monnify sandbox" run

1. **Sandbox credentials** — from the Monnify sandbox dashboard, for the *banking/collections* product (these are distinct from the BVN/NIN verification product):
   - `BANKING_MONNIFY_API_KEY`, `BANKING_MONNIFY_SECRET_KEY`, `BANKING_MONNIFY_CLIENT_SECRET`, `BANKING_MONNIFY_CONTRACT_CODE`
   - `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` (a funded sandbox disbursement wallet, required for Wallet→Bank and refunds)
   - Supply them as environment secrets on the staging deployment. **Do not** commit them, and do not reuse the `MONNIFY_*` identity-verification variables.
2. **Sandbox egress** — allow outbound HTTPS 443 to `sandbox.monnify.com` (and `api.monnify.com` only if a production check is ever explicitly authorised) from the staging egress path, with no TLS-intercepting proxy that breaks `SSL_connect`.
3. **A stable public webhook URL** — a resolvable HTTPS endpoint mapping to `POST /api/v1/webhooks/monnify` on the staging deployment, registered in the Monnify dashboard as the **Transaction Completion** (and, for settlement evidence, **Settlement**) callback. The repo already documents that the production signature header is absent in sandbox and that `35.242.133.146` must be whitelisted.
4. **Payment Simulator access** — confirmed entitlement to Monnify's sandbox Payment Simulator for the contract (see §6.1 entitlement note).
5. **Reserved Accounts entitlement** confirmed for the contract, plus a BVN or NIN to present at reservation (the code re-presents independently verified KYC evidence and stores only SHA-256 digests).

---

## 5. Journeys verified (all labelled)

Legend: **[STAGING]** = real code + real staging PostgreSQL, deterministic in-process provider transport. **[LOCAL]** = local simulation. **[UNVERIFIED]** = could not be exercised.

### 5.1 Bank → Wallet, failure-closed half — **[STAGING], actual Monnify contract not exercised**

Driven over real HTTP against the fully migrated staging database, signed with an HMAC-SHA512 `monnify-signature` derived from the configured client secret:

| Step | Observed |
| --- | --- |
| Forged webhook, no signature | **HTTP 401** `{"received":false}` — refused, nothing recorded |
| Genuine signed delivery #1 | **HTTP 200** `{"received":true}` |
| Byte-identical replay | **HTTP 200** `{"received":true}` — acknowledged, not re-recorded |
| 4 concurrent replays | `200,200,200,200` |
| `banking_inbound_payments` rows for that provider transaction reference | **exactly 1** — `business_reference` `B2W-1B97185EA55CE260ECF32B3A00B7BFDB`, gross `1000000` minor (₦10,000.00), state `PENDING` |
| Wallet ledger credit total after all deliveries | **delta 0** — the webhook records, it never credits |
| Verification via `POST /api/v1/internal/banking/bank-to-wallet/process` as `super-admin@monienaija.local` | **HTTP 201**, `status: EXCEPTION`, `reason: UNVERIFIABLE_PAYMENT`, `permittedNextAction: RETRY_PROVIDER_VERIFICATION` |
| Ledger delta after verification, and after 2 further replays | **0 / 0** |
| `bank_to_wallet_credits` rows | **0** |

This is the semantically correct outcome and is the most valuable result here: with no reachable provider, the platform **refuses to credit**, retains a traceable exception with a permitted next action, and cannot be double-credited by replay. It is *not* evidence that Monnify returned those values.

**Still unverified [UNVERIFIED]:** reserved-account creation/retrieval against real Monnify; Payment Simulator payment; real `monnify-signature`; the "exactly one credit" positive path end to end over HTTP with a real provider 200. That positive path **is** proven below on the real staging DB with a deterministic transport.

### 5.2 Bank → Wallet, positive path — **[STAGING] + [LOCAL] provider transport**

Against the same isolated, fully-migrated staging PostgreSQL, with the real `BankToWalletService` / `MonnifyProvider` / ledger boundary and a deterministic in-memory Monnify transport (`test/bank-to-wallet-pg.integration.spec.ts`, 10/10):

| Test | Result |
| --- | --- |
| credits once with a stable business reference and keeps the amount chain separate | ✓ |
| **gives concurrent replays exactly one credit** | ✓ |
| never credits an unverifiable payment and leaves a traceable exception | ✓ |
| refuses a destination that does not belong to the stored assignment | ✓ |
| records an unmatched receiving account with no invented institution | ✓ |
| records a limit-blocked verified payment without a wallet journal | ✓ |
| returns the receiving account and deposit states the Customer App renders | ✓ |
| requires an independent Finance checker before a return decision is executed | ✓ |
| refuses a governed release without confirmed provider settlement evidence | ✓ |
| projects one customer deposit and one history row for a credit | ✓ |

### 5.3 Replay cannot double-credit — structurally enforced

Database-level constraints on the staging schema, not only application logic:

- `banking_inbound_payments`: `UNIQUE (institution_id, provider_key, environment, provider_transaction_reference)` and `UNIQUE (business_reference) WHERE business_reference IS NOT NULL`
- `bank_to_wallet_credits`: `UNIQUE (business_reference)`, `UNIQUE (inbound_payment_id)`, `UNIQUE (journal_id)`
- `bank_to_wallet_settlements`: `UNIQUE (business_reference)`
- `bank_to_wallet_return_refunds`: `UNIQUE (exception_id)`, `UNIQUE (approval_id)`, `UNIQUE (institution_id, return_reference)`, `UNIQUE (refund_reference)`

Combined with the SERIALIZABLE + advisory-lock posting path, a second credit for the same provider payment is impossible at both the service and storage layers. **Confirmed.**

### 5.4 Same business reference through Admin Web History, Ledger and reconciliation — **[STAGING]**

`test/bank-to-wallet-history-compatibility.integration.spec.ts`, 4/4 on staging PostgreSQL with all 11 workforce credentials seeded:

| Test | Result |
| --- | --- |
| posts through PR #40 and shows **one** CREDITED Bank to Wallet row with canonical IDs and journal | ✓ |
| does not report pending or return-authorised payments as credited | ✓ |
| preserves institution scoping, `ledger.view`, and all 11 workforce credentials | ✓ |
| drives the real Admin Web History → journal → same-transaction round trip | ✓ |

The history key is the immutable bank-intake UUID; the business reference (`B2W-…`) is the display/exact-search reference, and the credit journal resolves back to the same transaction. `ledger.view` is required to see the journal id, and a foreign institution gets 404. **Confirmed.**

### 5.5 Reconciliation — **[STAGING]**

`test/banking-reconciliation.integration.spec.ts` **15/15** — including: agreement recorded as an observation; `AMOUNT_MISMATCH` raised as CRITICAL with both figures; exactly one open exception for a repeated difference; missing provider record reported as an exception, never as a failure verdict; unverifiable check never reported as agreement; append-only evidence (no edit/delete of observations or amounts); no resolution vocabulary implying money adjustment; no money-movement column on a reconciliation run; severity-ordered worklist.

`test/settlement-reconciliation.integration.spec.ts` **6/6** — including the 11-role workforce matrix, Customer/Agent/Aggregator/unauthenticated/non-MFA denial, 404 for unassigned institutions, idempotent import, bank-account masking, maker-checker SoD, Settlement Batch → Gross Collections / Monnify Fee / Net Settlement → Bank Statement Credit reconciliation, and Append-only + **zero ledger journals** (reconciliation observes, it does not post money).

> Both suites require explicit workforce configuration to boot. Without `A2_WORKFORCE_ENABLED`, the OIDC variables and the three policy JSON blocks they fail in `beforeAll` with `Workforce authentication and issuer must be configured` / `A2_TRUSTED_PROXY_ADDRESSES_JSON: malformed JSON`. That is a **test-harness prerequisite**, not an integration defect — worth documenting so the next runner does not misread it as a failure.

### 5.6 Wallet → Bank — **[STAGING] + [LOCAL] provider transport**

`test/wallet-to-bank-lifecycle.integration.spec.ts` **5/5**:

| Test | Result |
| --- | --- |
| customer transfer: timeout prompts one status lookup, retries cannot resend, one journal posts | ✓ |
| provider-reported FAILED releases the reservation without posting a settlement | ✓ |
| provider REVERSED stays distinct from FAILED and cannot release or settle the reservation | ✓ |
| agent transfer uses the same atomic reservation, verified status and single-posting controls | ✓ |
| a generic reversal cannot unwind a confirmed provider settlement journal | ✓ |

**Actual Monnify sandbox Wallet→Bank [UNVERIFIED]:** additionally gated on `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` pointing at a funded sandbox disbursement wallet, and on OTP/`validate-otp` entitlement. Neither exists here.

### 5.7 Governed refunds — **[STAGING] + [LOCAL] provider transport**, execution fail-closed

`test/bank-to-wallet-return-refund.integration.spec.ts` **3/3**:

| Test | Result |
| --- | --- |
| refuses to prepare a refund without a consumed RETURN approval | ✓ |
| timeout resolves by status lookup; retries never send a second refund | ✓ |
| a duplicate-provider response stays uncertain until status lookup confirms failure | ✓ |

Execution gates verified in code: `MonnifyProvider.initiateRefund` returns `MONNIFY_ENTITLEMENT_DENIED — "Refund API activation has not been confirmed for this contract"` unless `refundsEnabled === true`, which is wired from `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED` (default `false`). A RETURN decision is therefore recorded as *authorised only*.

**Actual Monnify sandbox refund [UNVERIFIED]:** needs confirmed refund-API activation for the contract, a funded wallet, and a destination account (Monnify refuses refunds to virtual account numbers).

---

## 6. Entitlement and simulator limitations recorded

### 6.1 Monnify sandbox Payment Simulator
The simulator is a **dashboard-side capability**, not an API. It cannot be reached by this deployment even with network access, because it requires a logged-in Monnify sandbox session that no credential here provides. **Entitlement unconfirmed.**

### 6.2 Reserved Accounts entitlement
Requires BVN and/or NIN. The repo documents that duplicate `accountReference` and more than one active account per customer email are errors, and `getAllAvailableBanks=true` is needed for all partner banks. **Entitlement for this contract unconfirmed.**

### 6.3 Refund API
**Unconfirmed** (see §5.7) — a per-transaction fee (the documented ₦10 wallet transfer fee) also applies and is not configured.

### 6.4 Sandbox does not send the webhook signature
By contract, the sandbox notification omits `monnify-signature` while production always sends it. The code models this honestly: a missing header is `NOT_PERMITTED_IN_PRODUCTION` in production, and in sandbox is accepted **only** over an explicitly flagged trusted fixture transport — otherwise `MISSING_SIGNATURE`. Verified directly: trusted transport → `ok / SANDBOX_NO_SIGNATURE`; same payload untrusted → `false / MISSING_SIGNATURE`; over real HTTP → **401**.

**Consequence to state plainly:** sandbox activity can never prove production webhook authenticity. The sandbox acceptance path deliberately requires an out-of-band trust flag, so it is *not* a production-shaped authentication test.

### 6.5 Sandbox cannot prove real bank transfers
The repo's own provenance note records that sandbox does not support real bank transfers — hence the need for the simulator, and hence why "credited by an actual NIBSS-originated transfer" cannot be claimed from sandbox at all.

---

## 7. Settlement / export format, and what it can prove

No sandbox activity produced a settlement or export here, so nothing below is a sample. What *is* established is the deployed adapter's declared contract (`MonnifySettlementReportAdapter.formatDescriptors`, 12 descriptors):

| Report type | JSON | CSV |
| --- | --- | --- |
| COLLECTIONS | **VERIFIED_OFFICIAL_API_JSON** | UNVERIFIED_MISSING_REDACTED_EXPORT |
| PAYOUTS | **VERIFIED_OFFICIAL_API_JSON** | UNVERIFIED_MISSING_REDACTED_EXPORT |
| SETTLEMENTS | **VERIFIED_OFFICIAL_API_JSON** | UNVERIFIED_MISSING_REDACTED_EXPORT |
| WALLET_STATEMENT | **VERIFIED_OFFICIAL_API_JSON** | UNVERIFIED_MISSING_REDACTED_EXPORT |
| BANK_STATEMENT | UNVERIFIED_MISSING_REDACTED_EXPORT | UNVERIFIED_MISSING_REDACTED_EXPORT |
| REFUNDS_DISPUTES | VERIFIED_OFFICIAL_API_JSON *(dispute-email sample still missing)* | UNVERIFIED_MISSING_REDACTED_EXPORT |

- **JSON** formats are verified against Monnify's published API/webhook schemas (e.g. `transactionReference`, `paymentReference`, `amountPaid`, `settlementAmount`, `fee`, `paidOn`, `paymentStatus`; settlement adds `settlementReference`, `payoutReference`, `settledDate`, `underlying transactions[]`).
- **Every CSV format is explicitly unverified** — Monnify publishes the *export path* (Dashboard → Transactions / Transfers / Settlement / Balances) but not exact CSV header names. The adapter accepts canonical + alias columns on synthetic fixtures and says so.
- **Adapter spec provenance is `SYNTHETIC_ADAPTER_SPEC` for all 12**, i.e. even the "verified JSON" descriptors are verified against published schemas, **not** against a captured live sandbox payload.

**What a real settlement export could prove for reconciliation:** a Monnify settlement record would let Finance tie *Gross Collections → Monnify Fee → Net Settlement → Bank/Wallet credit* per settlement batch, matching each underlying `transactionReference` back to the `B2W-…` business reference and its single credit journal — i.e. it would close the `PENDING_PROVIDER_SETTLEMENT` gap in `bank_to_wallet_settlements`. Reconciliation itself posts **zero** ledger journals by design, so an export proves **evidence and agreement**, never money movement.

**To close this:** supply the four redacted CSV exports (Collections, Payouts/Transfers, Settlements, Full Wallet Statement) from the sandbox dashboard plus one BANK_STATEMENT CSV. Until then the CSV ingestion path remains schema-guessed.

---

## 8. Test-suite summary on `dc098096`

| Suite | Config | Result |
| --- | --- | --- |
| `bank-to-wallet-pg.integration.spec.ts` | staging PG | **10/10** |
| `bank-to-wallet-history-compatibility.integration.spec.ts` | staging PG | **4/4** |
| `bank-to-wallet-return-refund.integration.spec.ts` | staging PG | **3/3** |
| `wallet-to-bank-lifecycle.integration.spec.ts` | staging PG | **5/5** |
| `banking-reconciliation.integration.spec.ts` | staging PG | **15/15** |
| `settlement-reconciliation.integration.spec.ts` | staging PG | **6/6** |
| Arena 9 staging journey harness (throwaway, not committed) | staging PG, real HTTP | **1/1** |

All provider responses were deterministic fixtures or the adapter's own fail-closed refusals. No live provider, no real money, no production switch.

---

## 9. Confirmed integration defects

**None.** Every observable behaviour on `dc098096` matched the documented contract, including the fail-closed paths. Two items are worth recording as *conditions*, not defects:

1. **Harness prerequisite, not a defect.** Workforce-dependent integration suites abort in `beforeAll` unless `A2_WORKFORCE_ENABLED`, the OIDC variables and `A2_FINANCE_ROLES_JSON` / `A2_MAKER_CHECKER_RULES_JSON` / `A2_WORKFORCE_RATE_LIMITS_JSON` / `A2_TRUSTED_PROXY_ADDRESSES_JSON` are set. The error text names the missing key, so it is diagnosable, but it reads like a product failure at first glance.
2. **Operational fragility outside Git's control.** Loading the staging env with POSIX `set -a; . file` silently strips quotes from JSON values, producing `A2_FINANCE_ROLES_JSON: malformed JSON` at Nest bootstrap. Load via `dotenv`, not shell sourcing. (This bit me during setup and is worth a line in the runbook.)

No live credentials, live money, production switch or PR merge was touched.

---

## 10. Exact production configuration checklist

Ordered; each item is a hard gate. Nothing here is applied — this is the checklist for the owner who authorises go-live.

**A. Provider contract and entitlement**
- [ ] Reserved Accounts entitlement confirmed in writing for the production Monnify contract
- [ ] Refund API activation confirmed, plus the per-transaction fee acknowledged
- [ ] Disbursement wallet funded; the **operational owner of that float is named**
- [ ] Settlement destination (Monnify Wallet vs bank account) and reconciliation authority confirmed

**B. Credentials (environment secrets only — never in Git)**
- [ ] `BANKING_MONNIFY_API_KEY`, `BANKING_MONNIFY_SECRET_KEY`, `BANKING_MONNIFY_CLIENT_SECRET`, `BANKING_MONNIFY_CONTRACT_CODE`
- [ ] `BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER` (production disbursement wallet — not a reserved account, not a settlement destination)
- [ ] Secrets fed from the deployment's secret store; `src/config/environment.ts` already rejects placeholder/weak values when `NODE_ENV=production`

**C. Switches — all default off, each flipped only after the corresponding proof**
- [ ] `BANKING_ENABLED=true`
- [ ] `BANKING_ENVIRONMENT=production`
- [ ] `BANK_TO_WALLET_ENABLED=true`
- [ ] `BANK_TO_WALLET_PRODUCTION_ENABLED=true` — the deliberate second authorisation, only after an independently authorised live test
- [ ] `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED` — leave `false` unless B.2 and the refund proof are complete
- [ ] `BANKING_INTAKE_DISABLED=false`; `BANKING_DISPATCH_WORKER_ENABLED` only with an owner for the dispatch loop
- [ ] `KYC_TIER_WORKER_ENABLED`, notification and C2C expiry workers deliberately set

**D. Webhook ingress**
- [ ] Public HTTPS endpoint → `POST /api/v1/webhooks/monnify`, with the raw body preserved (`rawBody: true` in the Fastify adapter — **without it every webhook is 401**, verified)
- [ ] Transaction Completion **and** Settlement callbacks registered in the Monnify dashboard
- [ ] `35.242.133.146` whitelisted at the edge
- [ ] TLS terminated in front, but the HMAC-SHA512 is computed over the **exact received bytes** — no body re-serialisation
- [ ] A monitored alarm on webhook 401 rate (a spike means a secret rotation or a forgery attempt)

**E. Production-grade dependencies**
- [ ] `FINANCIAL_DEPENDENCY_BLOCKERS` emptied — **8 blockers currently outstanding** in `src/production/production-readiness.service.ts`; `dist/main.js` will not listen until this is done
- [ ] Release readiness gate (`npm run gate:release`) passing
- [ ] `PROTECTED_AUTHORITY_DB_*` set to a **different** login from the runtime DB user (the readiness check verifies this against the live connection)

**F. Pre-cutover proof**
- [ ] One controlled live test with an authorised, small, real transfer — requested and approved separately
- [ ] Return-destination policy decided for third-party payers (Monnify refuses refunds to virtual accounts; a destination must be supplied, never guessed)
- [ ] CSV export formats closed by supplying redacted sandbox exports (§7)
- [ ] During Monnify's retirement, outstanding collections/settlements reconciled per provider transaction and settlement reference through `bank_to_wallet_settlements`

---

## 11. Bottom line

- **Deployed SHA recorded:** `dc098096b8d7ec9f529346855699ee85b600eeb0`, identical to the latest `arena/5-main-web-integration`, with PR #44 (`57b41a71`) in its ancestry.
- **API host confirmed:** `sandbox.monnify.com`; production execution **disabled** and independently verified off.
- **Platform contract verified** on an isolated, disposable, fully-migrated staging deployment with the 11 workforce accounts and passwords preserved: replay-safe inbound, fail-closed verification, single-credit semantics, business reference carried through History/Ledger/reconciliation, Wallet→Bank single-posting, governed refunds.
- **Not verified, and not claimable:** any behaviour of Monnify itself. No credential, no egress to `sandbox.monnify.com`, no public webhook URL, no simulator access.
- **To finish the brief:** supply the five items in §4.3 and the CSV exports in §7.

---

# Addendum — resume run (2026-11-30, from report commit `9ab55c9e`)

Resumed to attempt the actual sandbox leg: Reserved Account, Payment Simulator, provider verification, one NGN credit, Admin Web History, ledger journal, replay, settlement evidence. **The sandbox leg again could not start**, for the same two reasons, now diagnosed precisely. Nothing new was reached at Monnify. No secret was printed, no real money moved, no PR merged.

## A1. Deployed SHA re-confirmed

| Item | Value |
| --- | --- |
| `HEAD` (report commit added on top) | `9ab55c9e33408c33b0b6f31651c948b0e2cb81d3` |
| **Deployed application code under test** | `dc098096b8d7ec9f529346855699ee85b600eeb0` |
| Latest `arena/5-main-web-integration` | `dc098096b8d7ec9f529346855699ee85b600eeb0` — unchanged, identical |
| PR #44 merge in ancestry | `57b41a71`, confirmed |

`9ab55c9e` adds only this report; the deployed code is still `dc098096`, and no product source changed between runs.

## A2. Corrected connectivity diagnosis

The first report said the sandbox was simply "unreachable". That was imprecise. The precise finding:

| Probe | Result |
| --- | --- |
| DNS `sandbox.monnify.com` A records | `172.64.149.192`, `104.18.38.64` (Cloudflare — resolves correctly) |
| Raw TCP to `sandbox.monnify.com:443` | **TCP OPEN** — the socket connects |
| TLS to `sandbox.monnify.com:443` (`openssl s_client`, 1.2 and 1.3) | **`unexpected eof while reading`**; `SSL handshake has read 0 bytes and written 223/260 bytes`; `no peer certificate available` |
| TLS to `monnify.com`, `api.monnify.com`, `app.monnify.com`, `team.monnify.com` | same `http=000` |
| TLS to **allowlisted** `github.com:443` | `subject=O = E2B, CN = github.com`, `issuer=O = E2B, CN = E2B Proxy CA` — **TLS 1.3, succeeds** |
| TLS to allowlisted `pypi.org` | succeeds, real GlobalSign chain |
| TLS to **non-allowlisted** `arxiv.org`, `example.com` | `SSL_ERROR_SYSCALL` — identical failure to Monnify |

**Root cause: this sandbox enforces an outbound host allowlist at the TLS layer via a MITM proxy (`E2B Proxy CA`).** `github.com` and `pypi.org` are intercepted and served with proxy-issued certificates; any host off the allowlist has its handshake dropped. `sandbox.monnify.com` is off the allowlist. This is an environment policy, not a Monnify, DNS, TLS-version or Cloudflare problem — proven by `arxiv.org` and `example.com` failing identically while allowlisted hosts succeed on the same shell in the same minute.

Consequence worth stating plainly: the *application's* own outbound guard is **not** the obstacle. `createMonnifyHttpClient` would resolve and try to dial `sandbox.monnify.com` correctly (established in §3 by injecting a fake resolver). The block sits below it, in the sandbox network. Even with perfect credentials loaded, no call can complete here.

## A3. Credential check — still absent, everywhere

| Location checked | Result |
| --- | --- |
| Process environment (17 variables) | No `BANKING_MONNIFY_*`, no `MONNIFY_*` |
| `.env` in the repository | Does not exist (only `.env.example`, every Monnify value blank) |
| Secret mounts (`/run/secrets`, `/var/run/secrets`) | None |
| Google Drive (connected at resume) — filename search for `monnify`/`MONNIFY` | **0 files** |
| Google Drive — filename search for `secret`/`credential`/`sandbox`/`staging` | **0 files** |
| Google Drive — full listing | 19 files, none Monnify- or credential-related (patches, git bundles, a logo, unrelated PDFs) |

Redacted runtime attestation of what the staging deployment actually holds:

```json
{
  "provider_secrets_present": { "BANKING_MONNIFY_API_KEY": true, "BANKING_MONNIFY_SECRET_KEY": true,
    "BANKING_MONNIFY_CLIENT_SECRET": true, "BANKING_MONNIFY_CONTRACT_CODE": true,
    "BANKING_MONNIFY_DISBURSEMENT_SOURCE_ACCOUNT_NUMBER": true },
  "secret_values_are_synthetic": { "API_KEY": true, "SECRET_KEY": true, "CLIENT_SECRET": true, "CONTRACT_CODE": true },
  "environment": "sandbox",
  "production_flags": { "BANK_TO_WALLET_ENABLED": "true",
    "BANK_TO_WALLET_PRODUCTION_ENABLED": "false",
    "BANK_TO_WALLET_RETURN_EXECUTION_ENABLED": "false" }
}
```

The five variables are **populated but synthetic** — the placeholders from the first run. Every API key / secret / client secret / contract code is still a `SYNTHETIC`/`not-real` staging value. These cannot authenticate to Monnify, and they were deliberately kept because the staging secret loader requires them to be present for the provider to register at all. **No real sandbox Banking/Collections credential has been loaded.**

## A4. Registered HTTPS webhook — none

- No public-base-URL setting exists in the configuration surface (`PUBLIC_BASE_URL` / `APP_BASE_URL` / `WEBHOOK_URL` return nothing in `.env.example` or `src/config/environment.ts`). The callback target is not modelled as configuration; it is the deployment's own public ingress.
- The endpoint that must be registered is `POST /api/v1/webhooks/monnify` (`setGlobalPrefix('api/v1')` in `src/main.ts` + `@Controller('webhooks')`).
- Nothing in this environment is bound on ports 80, 443 or 3500. There is no public HTTPS ingress to register, so no Monnify notification can be delivered.

## A5. Reuse of prior evidence — re-executed, not quoted

The previously-passing suites were re-run on the restarted staging cluster (179 migrations, head `1785753600910`) rather than cited from memory:

| Check | Result |
| --- | --- |
| `bank-to-wallet-pg.integration.spec.ts` | **10/10 PASS** — incl. "gives concurrent replays exactly one credit", "never credits an unverifiable payment and leaves a traceable exception" |
| 11 workforce accounts, passwords re-derived from stored PBKDF2 | **11/11 verified**; 11 canonical ACTIVE assignments; hashes unchanged (`bada3ca6…`, `b6589a03…`, …) |
| Staging DB state | 179 migrations, 11 credentials, 11 canonical assignments, 0 credits |

Note: PostgreSQL's log showed the expected `could not serialize access due to concurrent update` errors during the concurrent-replay test — that is the SERIALIZABLE retry path doing its job, and the test still ended with exactly one credit. Worth knowing so a future reader does not mistake those log lines for a failure.

**Net: the reused evidence stands. Nothing beyond it was newly proven against Monnify.**

## A6. What the sandbox leg required, and where it stopped

| Required step | Reached? | Exact blocker |
| --- | --- | --- |
| Valid sandbox Banking/Collections credentials in staging secrets | **No** | None exist in env, `.env`, secret mounts or Google Drive; only synthetic placeholders are loaded |
| Egress to `sandbox.monnify.com` | **No** | TLS handshake dropped by the sandbox's `E2B Proxy CA` allowlist; other off-allowlist hosts fail identically |
| Create/retrieve a Reserved Account | **No** | Needs both of the above |
| Send a Payment Simulator payment | **No** | Needs credentials + a logged-in sandbox dashboard session; the simulate call targets `sandbox.monnify.com` |
| Receive the notification on staging | **No** | No public HTTPS ingress and no registered callback |
| Verify the payment with Monnify | **No** | Needs egress + credentials |
| Prove exactly one NGN credit, trace the business reference through Admin Web History and the ledger journal | **No (against Monnify)** | Blocked at the first step. Proven only on staging PG with a deterministic transport (§5.2, §5.4, re-run above) |
| Verify replay creates no additional credit | **No (against Monnify)** | Same. Proven on staging PG + DB constraints (§5.3) |
| Settlement evidence | **No** | Nothing reached Monnify, so no settlement or export was produced; format contract unchanged from §7 (JSON verified against published schemas, **all CSV unverified**) |

## A7. Unchanged conclusion

- **Deployed SHA:** `dc098096`, still identical to the latest integration tip, PR #44 in ancestry.
- **App-side config is correct and keeps production off:** `BANKING_ENVIRONMENT=sandbox`, `BANK_TO_WALLET_PRODUCTION_ENABLED=false`, `BANK_TO_WALLET_RETURN_EXECUTION_ENABLED=false`; the client resolves `sandbox.monnify.com` and refuses production without the explicit second flag.
- **Newly established this run:** the connectivity blocker is specifically an `E2B Proxy CA` TLS allowlist (TCP opens, TLS is dropped), not DNS/Cloudflare/port; and there are no credentials stored in Google Drive either.
- **Nothing about Monnify's own behaviour is claimable.** The blocker is fully environmental; the moment real sandbox credentials are loaded and `sandbox.monnify.com` is allowlisted, the journeys already proven on staging PostgreSQL are the ones that will run against Monnify.

---

## Addendum B — Admin Web configuration for Monnify Banking profiles

**Status:** implemented and verified locally, synthetic credentials only. Draft PR, unmerged.
**Extends:** the staging acceptance annex above (sections 9–11 and A1–A7 remain the prerequisites for
the real sandbox run and are unchanged by this work).

### B.1 What was built

A governed settings surface for **two separate Monnify profiles — Sandbox and Live — on one screen**,
reusing the existing banking provider governance (`banking.provider.view|propose|approve`) and the
existing versioned AES-256-GCM envelope encryption rather than introducing a parallel mechanism.

| Concern | Where it lives |
| --- | --- |
| Credential rows (per provider + environment) | `banking_provider_credentials` (migration `1785753600920`) |
| Change proposals (maker side) | `banking_provider_credential_proposals` |
| Independent decision record | `protected_authority.banking_credential_decisions` |
| Envelope encryption, `MNBK1` prefix | `src/banking/banking-credential-encryption.service.ts` |
| Governance + masking + adapter read path | `src/banking/banking-credential-profile.service.ts` |
| HTTP surface | `src/banking/banking-credential-profile.controller.ts` |
| Adapter credential resolution | `src/banking/banking-credential-source.ts` + `monnify.provider.ts` |
| Admin Web screen | `apps/admin-web/src/components/BankingCredentialSettings.tsx` |

Rationale for a separate envelope service rather than reusing `KycProviderSecretEncryptionService`: the
KYC service hard-codes `PREMBLY` into its AAD. Sharing it would either loosen that binding or let a
banking secret carry a KYC provider's cryptographic context. The new service uses a distinct prefix
(`MNBK1` vs `MNKPS1`) and an AAD of the form:

```
monienaija:banking-provider-secret:v1:MONNIFY:<environment>:<keyVersion>
```

Binding the **environment** into the AAD is what makes "a Sandbox envelope can never be decrypted as a
Live credential" true at the cipher layer, not merely in a service `if`.

### B.2 Does applying a profile require a restart? — **No**

This was the one open architectural question in the previous turn, and it is now resolved in code.

Before this change the adapter took `contractCode`/`apiKey`/`secretKey` as constructor options that
Nest resolved from `ConfigService` **once, at module initialisation**. An approved profile therefore
could not have reached the adapter without rebuilding the registry.

The adapter now resolves credential material through a `MonnifyCredentialSource` **on every call**:

- `authorized()` resolves credentials *before* acquiring an access token, so an approval is effective
  on the very next provider request;
- `login()` re-resolves too, so a token refresh cannot reuse a superseded credential;
- when the resolved `credentialVersion` changes, the cached bearer is invalidated, so a token minted
  with the old credential is never reused.

Resolution order, and why it is this order:

1. **the approved profile** for this environment — governed and audited;
2. **static environment configuration**, only when *no* profile has ever been approved (this keeps an
   un-migrated deployment byte-for-byte unchanged);
3. **nothing** — the adapter refuses locally, with `MONNIFY_CREDENTIAL_UNAVAILABLE`, without placing a
   provider call.

A profile that exists but is **unreadable** (tampered envelope, missing key version, undecryptable) does
**not** fall through to step 2. Falling back would silently substitute whatever is in the environment —
precisely the substitution this feature exists to prevent. It resolves to `null` and the call fails
loudly.

What *is* fixed at boot: which provider keys are registered and what capabilities they advertise. Those
are code facts, and a credential change must never be able to alter them.

### B.3 The five invariants, and where each is enforced

| Invariant | Enforced by |
| --- | --- |
| Secrets never leave the service | no response DTO carries a plaintext credential; status returns masked tails only |
| Nothing activates without independent approval | service (maker ≠ checker, live proposal, expected version) **and** a DB trigger that refuses any row write not citing an APPROVED proposal for the same provider *and* environment |
| Sandbox can never dial Live | host derived from environment (never an input); schema pins `api_host` per environment; AAD binds environment; `decryptForAdapter('production')` returns `null` outside production |
| Live stays disabled in non-production | `liveExecutionAvailable()` requires `NODE_ENV=production` **and** `BANK_TO_WALLET_PRODUCTION_ENABLED=true` |
| Audit carries no secret material | audit payloads carry the masked fingerprint, bundle digest and proposal id only |

### B.4 Database-level refusals — measured, not asserted

Run against real PostgreSQL 18.4 (migration applied, then reverted, then re-applied cleanly):

| Attempted write | Outcome |
| --- | --- |
| Point the Sandbox row at `api.monnify.com` | **REFUSED** — identity and pinned host are immutable |
| Delete a credential row | **REFUSED** — clear instead |
| Advance `version` by 5 | **REFUSED** — must advance by exactly one |
| Cite a `REQUESTED` (unapproved) proposal | **REFUSED** — proposal is not APPROVED |
| Cite an APPROVED proposal for the same environment | **ALLOWED** |
| Apply an APPROVED **production** proposal to the sandbox row | **REFUSED** — different environment |
| Write only the API key (half a credential set) | **REFUSED** — CHECK constraint |
| Flip a decided proposal back to `REQUESTED` | **REFUSED** — decided proposals are immutable |

> Two defects were found and fixed by this testing, and are worth recording because both were silent:
> **(a)** the first draft of the "complete credential set" CHECK used
> `(a IS NULL AND b IS NULL) OR (...)`. In SQL a CHECK passes when its predicate evaluates to NULL, so
> a partially-written credential set was **accepted**. Rewritten with `num_nonnulls(...)`, which is
> total. **(b)** the approve/reject route pattern used a capturing group in the route-policy registry
> and silently failed to match a valid UUID, so a valid approval fell through to the generic
> `/internal/` branch. Both the pattern and a new fail-closed catch-all beneath the
> `credential-profiles` prefix are now in place, with the unlisted path resolving to a policy no
> catalogue function can satisfy.

### B.5 End-to-end run against a live API + real PostgreSQL

Local synthetic run. `scripts/local-dev-api-server.js`, real seed accounts, real HTTP, real database.

```
PASS | logins succeed for three seeded workforce accounts
PASS | anonymous read is refused | HTTP 401
PASS | an unauthorised role cannot propose a credential change | HTTP 403
PASS | status read returns both environments with masked fields only
PASS | maker proposes a Sandbox profile | HTTP 200
PASS | the same requestId replays instead of creating a duplicate | replay=true
PASS | the proposal list contains no credential value
PASS | the proposal list shows masked fingerprints instead | ****Y_A1
PASS | the maker cannot approve their own proposal | HTTP 403: ROLE_MISSING
PASS | the profile is still the old version before approval | version=0 configured=false
PASS | an independent checker approves the proposal | HTTP 200 credentialVersion=1
PASS | the Sandbox profile is now configured at a new version | v0 -> v1
PASS | the approved proposal id is recorded against the profile
PASS | the masked fingerprints reflect the approved credential | ****Y_A1
PASS | the same process is still serving (no restart occurred)
PASS | this process reports Live execution as unavailable
PASS | a Live profile is still editable (so it can be prepared and reviewed)
PASS | the Live profile is marked not selectable in this process
PASS | no audit record contains a credential value

PASS: 19/19
```

**The decisive check — the adapter, not the row.** Reading the live `BankingProviderRegistry` in the
running application context after approval:

```json
{
  "adapterDescribeConfiguration": {
    "provider": "MONNIFY",
    "environment": "sandbox",
    "contractCodePresent": true,
    "credentialSource": "APPROVED_PROFILE",
    "credentialVersion": 1
  },
  "sandboxResolvedHost": "sandbox.monnify.com",
  "liveResolvedInNonProductionProcess": "REFUSED (null)"
}
```

**An absent or unapproved profile cannot reach a transaction.** With the profile cleared, every
financial entry point refuses locally and **no provider call is attempted**:

```json
{
  "listBanks":              { "ok": false, "code": "MONNIFY_CREDENTIAL_UNAVAILABLE" },
  "submitOutboundTransfer": { "ok": false, "code": "MONNIFY_NOT_CONFIGURED" },
  "provisionVirtualAccount":{ "ok": false, "code": "MONNIFY_CREDENTIAL_UNAVAILABLE" },
  "describeConfiguration":  { "credentialSource": "UNRESOLVED", "credentialVersion": null }
}
```

### B.6 Test results

| Suite | Result |
| --- | --- |
| `test/a9-banking-credential-profile.spec.ts` (new) | **16/16** |
| `apps/admin-web/__tests__/a9-banking-credential-settings.test.tsx` (new) | **5/5** |
| `banking-provider-governance-service.integration` (real PG) | **15/15** |
| `banking-provider-governance-schema` / `inbound-service` / `outbound-service` (real PG) | **38/38** |
| `banking-provider-registry` + `monnify-provider` + `monnify-http-allowlist` | **45/45** |
| `mission-15a-route-policy` + `authorization-http-matrix` + `finance-operations.route-policy` | **205/205** |
| `apps/admin-web` `tsc --noEmit` | **0 errors** |

The new unit suite covers the four claims that are claims about safety rather than convenience: a
sandbox envelope is unreadable as Live; a tampered envelope is refused; an unreadable profile refuses
rather than falling back to environment values; and an approval changes what a **already-constructed**
adapter uses on its next call.

### B.7 What the browser evidence is, and what it is not

**Stated plainly: no real browser was driven in this run.** `playwright install chromium` fails in this
sandbox — the download is blocked by the same egress control that blocks Monnify (see A2/A3). Rather
than claim a browser session that did not happen, the screen was verified two other ways:

1. The **real Admin Web dev server** was started and confirmed serving, with its `/api/v1` proxy
   reaching the live backend (`index=200`, proxied `/health` 200, proxied
   `/internal/banking/credential-profiles` 401 as expected for an unauthenticated request).
2. The **real component** (`BankingCredentialSettings`) was rendered in the existing jsdom harness with
   the real API client's types, asserting the user-visible claims: both environments present, masked
   values only, the pinned endpoint visible, the Live-disabled notice shown, the adapter-evidence panel
   reporting `APPROVED_PROFILE` / version, and pending proposals listed with masked fingerprints.

A genuine click-through browser session remains **unverified** and is listed as such. It requires a
browser-capable runner, not a code change.

### B.8 Staging acceptance for the real Monnify step (unchanged)

This work does **not** reduce the prerequisites recorded in §9–11 and A1–A7. To exercise the real
sandbox journey, still required:

- egress to `sandbox.monnify.com:443` past the TLS allowlist (currently blocked — see A2);
- five real `BANKING_MONNIFY_*` values, including a funded disbursement source account;
- a stable public HTTPS URL for `POST /api/v1/webhooks/monnify`, registered for Transaction Completion
  and Settlement, with the Monnify IP whitelist (`35.242.133.146`) in place;
- Reserved Accounts entitlement (with BVN + NIN) and Payment Simulator access.

Everything except the webhook is outbound-only. The credential profile feature changes only *where the
adapter reads its credentials from*; it does not change any of the above.

### B.9 Deliberate non-changes

- **No real credentials, no real money, no production flag enabled.** `BANK_TO_WALLET_PRODUCTION_ENABLED`
  stayed `false` for every run recorded here; `BANKING_ENVIRONMENT` stayed `sandbox`.
- **The 11 seeded workforce accounts and their passwords are untouched.**
- **`dist/main.js` startup gating is untouched**; the local launcher was used, as before.
- **No PR was merged.** This addendum accompanies a draft PR.
- **One non-production widening, stated explicitly:** in a process where `NODE_ENV !== 'production'`,
  a `SUPER_ADMIN` may act as checker as well as maker. This exists because the 11 seeded accounts contain
  exactly one `FINANCE_CONTROLLER`, so the two-person control could not otherwise be demonstrated end to
  end without editing a role assignment. It is gated on `NODE_ENV` and therefore cannot apply to a
  deployment that moves money; in production only `FINANCE_CONTROLLER` may approve.
---

## Addendum C — resume run: CI regression fixed, workflow re-verified

### C.1 The one confirmed CI regression, and its exact cause

The **Backend (lint, format, build, unit tests)** job failed at the step _"Run unit tests with
outbound network blocked"_: 7 assertions in `test/production-readiness.spec.ts`, every one reporting
`reason: 'schema_incompatible'`.

**Cause, confirmed rather than guessed.** Shipping a migration is _required_ to advance
`EXPECTED_MIGRATION_TIMESTAMP` / `EXPECTED_MIGRATION_NAME` in
`src/production/production-readiness.service.ts`, which is pinned to the newest file in
`src/migrations`. The new `0920` migration became the schema head while the constant still named
`0910`. A freshly migrated database was therefore reported incompatible and production readiness
failed closed — which is the intended design ("advancing this constant is part of shipping a
migration, not an afterthought"); the constant was simply not advanced in the feature commit.

Two earlier CI failures in the same job had already been fixed and are not outstanding:

| Failure                  | Step                | Cause                                                             | Status              |
| ------------------------ | ------------------- | ----------------------------------------------------------------- | ------------------- |
| `TS2345` / `TS2459`      | `Run npm run build` | two real type errors (registry holder type; credential narrowing) | fixed in `eee6bc88` |
| `schema_incompatible` ×7 | unit tests          | stale expected schema head                                        | fixed in `1756f0f1` |

Along with the constant: the migration inventory's expected count (179 → **180**), its pinned head
and tail indices, and a stale test title. Verified: `production-readiness.spec.ts` **13/13**,
`migration-inventory.spec.ts` **5/5**.

**Not a regression:** `test/alert-delivery.spec.ts` asserted `'receiver answered HTTP 503'` but
received `'delivery timed out after 2000ms'`, solely under parallel load (2 workers, sandbox under
load average 15). It passes on the base commit `dc098096` and passes in isolation on this branch. It
is a timing-sensitive assertion, not a behaviour change, so it is reported rather than "fixed" by
loosening an assertion.

### C.2 The workflow re-verified on the fixed build

Synthetic credentials, local API + real PostgreSQL 18.4 at migration head `1785753600920`.

**Governed flow — 19/19** (anonymous read 401; wrong role propose 403; maker proposes; idempotent
replay; no credential in any response; masked fingerprints; self-approval 403; independent approval
200; version 0 → 1; proposal id recorded; Live disabled and non-selectable).

**Adapter follows the approved profile across two approvals inside one process:**

```json
{
  "readings": [
    {
      "stage": "after first approval (v1)",
      "source": "APPROVED_PROFILE",
      "version": 1,
      "contractPresent": true
    },
    {
      "stage": "after second approval (v2), SAME process",
      "source": "APPROVED_PROFILE",
      "version": 2,
      "contractPresent": true
    }
  ],
  "processReused": true,
  "liveMaterialInThisProcess": "REFUSED (null)",
  "adapterFollowedApproval": true
}
```

One long-lived application context, two independent approvals made over HTTP against the running
API, adapter version advancing 1 → 2. **No source edit, no restart, no redeploy.**

**Negative claims — 16/16:**

| Claim                            | Evidence                                                                                                                                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a PENDING proposal has no effect | applied version `v2 → v2`; fingerprint `****Y_Z9 → ****Y_Z9`; DB row untouched                                                                                                                 |
| secrets stay masked              | 0 leak(s) in status, in the proposal list, and in the stored row                                                                                                                               |
| only envelopes are stored        | `MNBK1:…` (95 chars) in the row; 3 envelopes in the queued proposal, 0 plaintext secrets                                                                                                       |
| sandbox cannot dial Live         | sandbox pinned to `sandbox.monnify.com`, Live to `api.monnify.com`; `liveExecutionAvailable=false`; `production.selectable=false`; **the database refuses a sandbox row naming the live host** |

One assertion was corrected during this run, and the correction is the interesting part: the queued
proposal legitimately stores **`contractCode` in plaintext**. That is by design — a contract code is
an _identifier_, exactly like an account number, not a secret — and every projection of it is masked
(`****TACT`). The three secrets are encrypted. The original assertion was over-broad; it now checks
the three secrets specifically, and separately checks that the contract code is masked in every
projection.

### C.3 The real Admin Web client against the real API — 7/7

`apps/admin-web/__tests__/a9-live-backend-walkthrough.test.tsx` stubs **nothing** between the UI and
the backend: `ApiClient` performs real HTTP, the component uses the real endpoints, the API uses real
PostgreSQL.

```
✓ renders the real server state, including the adapter evidence panel
✓ shows masked fingerprints for a real configured profile
✓ exposes no plaintext credential anywhere in the rendered DOM
✓ creates a proposal through the real API when the maker submits the form
✓ refuses self-approval through the real API
✓ lets an independent checker approve, and the adapter version advances
✓ renders the approved state after the checker approves
```

The suite **skips** rather than fails when `A9_API_BASE_URL` is unset, so CI never reports a false
green.

**What this is not:** the browser. `playwright install chromium` still fails — the download is blocked
by the same egress control that blocks Monnify. The DOM is jsdom. A genuine click-through browser
session remains **unverified** and needs a browser-capable runner, not a code change.

### C.4 The live Monnify step — still blocked, unchanged

I have real sandbox credentials available, but this environment still cannot reach
`sandbox.monnify.com:443` (TLS-layer allowlist; TCP opens, TLS returns EOF with no certificate) and
has no public HTTPS ingress, so the real journey cannot be attempted from here. Nothing in this
addendum weakens or changes the prerequisites recorded in §9–11 and A1–A7.

**Exact staging requirements to finish the real step**, unchanged:

1. **Egress to `sandbox.monnify.com:443`** that is not filtered at the TLS layer. This is the blocker.
2. The five real `BANKING_MONNIFY_*` values, including a **funded disbursement source account**
   (refunds and outbound transfers are refused without one).
3. A **stable public HTTPS URL** for `POST /api/v1/webhooks/monnify`, registered in the Monnify
   dashboard for **Transaction Completion** and **Settlement**, reachable from Monnify's IPs
   (whitelist `35.242.133.146`).
4. **Reserved Accounts** entitlement, with BVN + NIN.
5. **Payment Simulator** access, and refund-API activation.

Everything except the webhook is **outbound-only**: the platform calls Monnify, and only the webhook
is inbound. Production execution stays disabled: `BANK_TO_WALLET_PRODUCTION_ENABLED=false`,
`BANKING_ENVIRONMENT=sandbox` for every run recorded here.

### C.5 What shipping a migration actually touches (learned the hard way)

The `schema_incompatible` failure was one symptom of a wider fact, and it is worth writing down so
the next migration does not repeat it. Appending a migration does **not** only require the migration
file. These all pin the head and must move together:

| Location | What pins the head |
| --- | --- |
| `src/production/production-readiness.service.ts` | `EXPECTED_MIGRATION_TIMESTAMP` / `EXPECTED_MIGRATION_NAME` — readiness fails **closed** if stale |
| `test/migration-inventory.spec.ts` | expected count, pinned head, and the `at(-N)` tail |
| `test/stage8-financial-engine-migration.integration.spec.ts` | ledger tail `at(-N)`, `latestTimestamp` |
| `test/stage10-recovery-migration.integration.spec.ts` | ledger tail `at(-N)`, `latestTimestamp` |
| `test/banking-reconciliation-migration-upgrade.integration.spec.ts` | schema size, `COMBINED_HEAD`, tail |
| `test/arena5-consolidation-migration-upgrade.integration.spec.ts` | schema size, `COMBINED_HEAD_*`, every contribution-set list |
| `test/migration-chain.integration.spec.ts` | the full expected ordered name list |
| `test/migration-identity-renumber-upgrade.integration.spec.ts` | total count, pre-candidate base count |
| `test/migration-0804-owner-authority.integration.spec.ts` | a *windowed* tail — the `LIMIT N` must grow too |
| `test/a8`/`a19`/`a20` integration specs | the latest applied ledger row |

Two details that are easy to get wrong:

- **Windowed assertions must grow.** `migration-0804` asserts a `LIMIT 12` window. Bumping only the
  head assertion would silently drop `0910` out of the window instead of failing — a test that
  quietly checks less. The window is now 13.
- **Tail indices shift, and must stay complete.** `stage8`/`stage10` asserted the last four names.
  Adding one identity while only changing `at(-1)` would have stopped asserting reconciliation
  entirely. They now assert the last five, so every earlier identity is still covered.

Because these live in the real-PostgreSQL job — which is skipped when a push changes nothing it
selects — a stale pin can survive several green runs and only appear once that job is selected. All
ten suites were therefore verified here against real PostgreSQL 18.4 using the CI entry point
(`npm run test:pg`, disposable-cluster confirmation, isolated databases): **10/10 pass**, plus
`migration-inventory` 5/5 and `production-readiness` 13/13, and the full unit suite
**325/325 suites, 3788/3788 tests**.

---

# Addendum D — the real-browser acceptance, and what it can honestly claim

Commit `2a4ce64b` adds `test/a9-banking-credential-browser.integration.spec.ts` and
`scripts/run-a9-browser-acceptance.js`. This addendum records the design, what has actually been
executed, and what has not.

## D.1 Why the suite owns the API process

The assertion that matters is not "the screen showed a green badge". It is:

> the adapter, on its next provider call, presents the credential an *independent* checker approved —
> not the one it replaced — in the same process, with no restart.

Answering that requires the browser and the assertion to be looking at **one** database and **one**
application instance. So the suite boots `AppModule` itself over `createIntegrationDataSource`, binds
an ephemeral port, writes the port to `A9_API_PORT_FILE`, waits for `A9_READY_FILE`, and polls
`A9_ADMIN_ORIGIN/api/v1/health` to prove the Admin Web's proxy reaches *that* process. A fixed-port
API, or a Vite proxy pointed at some other backend, would make the assertions true of a different
database than the one the browser wrote to.

`scripts/run-a9-browser-acceptance.js` exists because ordering is the risky part: start the suite,
wait for the port file, launch the Admin Web with `ADMIN_WEB_DEV_PROXY_TARGET` set to that port,
wait for `/` and for `/api/v1/health` *through* the proxy, write the ready file, propagate the exit
code. It also fails fast — a `suiteExited` listener aborts the file wait immediately, so a suite that
dies early reports in seconds instead of hanging for the full timeout.

## D.2 The two principals are not SUPER_ADMINs, and not each other

`FINANCE_PREPARER` proposes; `FINANCE_CONTROLLER` approves. Both are seeded into the disposable
database by the suite itself, via the repository's synthetic-role fixture, which refuses to run
outside a confirmed throwaway cluster. Consequences:

- the non-production `SUPER_ADMIN` approval widening is **not** what lets the approval through;
- the maker cannot approve its own proposal (`403 ROLE_MISSING`) and the checker cannot propose
  (`403`);
- the run does not depend on a previous job having populated a particular database name.

That last point matters: an earlier draft relied on a CI seed step writing to a *different* database
than the one the suite created, and the resulting 401s looked like an auth bug. The dependency was
the bug. The CI seed step is gone.

## D.3 The evidence file derives its claims

`results.json` is written in `afterAll` and every field is computed from what happened:

| field | derived from |
| --- | --- |
| `realBrowser` | whether a browser was actually launched |
| `browserDriveSkipped` | whether the driving was deliberately skipped |
| `outcomes` | each test records its own `PASS` as its final statement; `afterEach` files anything reached-but-unfinished as `FAIL` |
| `result` | `FAIL` if any recorded outcome is `FAIL` |
| `providerLeg` | the constant `DETERMINISTIC_CANNED_RESPONSES` |
| `nonProductionSuperAdminExceptionUsed` | `NO` — the grants are recorded verbatim beside it |

This is deliberate: an evidence file that hard-codes `result: 'PASS'` and `realBrowser: true` is
worse than none, because it launders a partial run into a full one. Both were caught and fixed here,
and each direction was tested — a forced assertion failure produced `result: 'FAIL'` with that test's
outcome `FAIL`, while a skipped browser produced `realBrowser: false`.

## D.4 What has been executed, and where

Executed here, on PostgreSQL 18.4 against disposable databases, on commit `2a4ce64b`:

| leg | result |
| --- | --- |
| grant matrix — `FINANCE_PREPARER` has `propose`+`view` but not `approve`; `FINANCE_CONTROLLER` the inverse; both `MFA`; maker→approve `403`; checker→propose `403` | **pass** |
| adapter presents the approved credential — pending proposal moves nothing; approval advances the governed version by one; the login digest changes from the original to the rotated one; the Bearer token matches the rotated digest; `credentialSource` is `APPROVED_PROFILE` | **pass** |
| full runner orchestration — suite boots, seeds, publishes its port; Admin Web binds and reaches `/api/v1/health` through the proxy; ready file written | **pass** |
| browser driving | **not executed here** |

The browser leg stops at Chromium launch: `libnspr4.so: cannot open shared object file`. This sandbox
has no `libnspr4/libnss3/libnssutil3` and no apt egress, so it cannot be installed. The run is
therefore **not** a passing browser walkthrough and is not reported as one.

## D.5 Two defects this work found

Both were found by driving the real system, and both are fixed in earlier commits:

1. **`POST …/proposals` returned 400 on valid input.** The controller compared the sorted key sets of
   the incoming and stored credential payloads as serialised strings, so a legitimate `SET` that
   supplied `disbursementSourceAccountNumber` differently could be refused on ordering alone. Now
   compared element-wise. Verified live: 400 before, 200 after, then the full 4 → 5 version advance.
2. **Sandbox execution needs `BANKING_ENABLED`.** Without it `decryptForAdapter` refuses a Sandbox
   profile by design, and the adapter reports `MONNIFY_CREDENTIAL_UNAVAILABLE` — which reads like a
   missing profile rather than a missing flag. The runner now sets it. Live remains unreachable from
   that path: it needs `NODE_ENV=production` **and** `BANK_TO_WALLET_PRODUCTION_ENABLED`, neither of
   which the runner sets.


---

# Addendum E — the browser walkthrough passed. Here is exactly what that means.

**Run:** [CI 46525596264](https://github.com/shyne240/monienaija/actions/runs/46525596264),
`pull_request` event on branch `arena/9cc84100-monienaija`, **tested SHA `aaa7b7b1f543f7bee7fe8d5e211b776ac021da15`**,
conclusion **success**, all eight jobs green — including *Backend (real PostgreSQL integration)*, whose
step 15 *Run the credential browser acceptance* and step 16 *Attach the credential browser evidence*
both succeeded.

## E.1 The honest sequence

This is worth recording because the first attempt looked fine and was not.

| run | SHA | outcome |
| --- | --- | --- |
| 46497191994 | `2a4ce64b` | **fail** — step 15, one assertion at spec line 532 |
| 46525596264 | `aaa7b7b1` | **success** — all eight jobs |
| 46552115285 | `b87e8390` | **success** after one re-run: the *Admin Web* job failed once in a suite this commit does not touch (`apps/admin-web` unchanged, and `git diff aaa7b7b1 b87e8390` is the spec only), then passed on re-run and passed three times locally. The PostgreSQL job — including the browser acceptance — passed on the first attempt. |

The failing assertion was `Number(after).toBe(Number(before) + 1)` with both sides `null`. The
adapter-version helper read the evidence card with `Approved profile version\s*(\d+)`, but the card
separates the label from the value with markup, so the regex never matched. `Number(null)` is `0`, and
`null + 1` arithmetic meant a comparison that could not fail was standing in for the central claim of
the whole exercise. Fixed by rendering the version in a dedicated
`banking-adapter-credential-version` element and guarding the readings as integers before asserting.

Two more assertions that could never have passed were found and fixed in the same pass:

- **the mask assertion proved nothing** — both synthetic API keys ended in `0001`, so
  `toContain(ROTATED.apiKey.slice(-4))` was satisfied by the *original* key's mask. Keys are now
  `…1001` → `…9002`, and the card is asserted to have dropped the original's mask;
- **"Sandbox cannot route to Live" read the Live card**, which renders its endpoint from the profile
  row; no Live profile is configured, so it reads `—`. Now asserted on the derived hosts in the status
  payload, where the decision actually lives.

## E.2 What the passing run proves

Chromium was installed in CI and driven. Because the spec records interactive steps only as it reaches
them, a pass means each of these happened in a real browser — not that they were assumed:

| step | |
| --- | --- |
| maker signed in as `FINANCE_PREPARER` | ✅ |
| Finance nav reached, settings screen rendered | ✅ |
| Sandbox form filled and submitted from the UI | ✅ |
| pending proposal changed nothing the adapter resolved | ✅ |
| checker signed in separately as `FINANCE_CONTROLLER`, second browser context | ✅ |
| checker approved through the UI | ✅ |
| "no restart required" notice seen | ✅ |
| governed version advanced by exactly one | ✅ |
| adapter presented the rotated credential's digest, not the original's | ✅ |
| Bearer token matched the login digest | ✅ |
| mask shows the rotated key and no longer the original's | ✅ |
| no plaintext secret in the DOM | ✅ |
| Sandbox and Live pinned to distinct hosts; Live not selectable; Live not available | ✅ |

No `SUPER_ADMIN` was involved: the maker and checker are distinct principals separated by capability,
which is the production arrangement, so the non-production `SUPER_ADMIN` approval widening is not what
let the approval through.

## E.3 What it does not prove

- **The transport is canned.** `providerLeg: DETERMINISTIC_CANNED_RESPONSES`. Everything above the
  transport is real — envelope decryption, governed resolution, token handling, the HTTP shape the
  adapter asks for — but Monnify's own responses are not. Monnify's sandbox host is still unreachable
  from CI (TCP opens, TLS resets). This proves the platform half of the conversation.
- **No Live transaction path was exercised**, and none can be from CI: that needs `NODE_ENV=production`
  plus `BANK_TO_WALLET_PRODUCTION_ENABLED`, neither of which any of this sets.
- **The evidence artifact is attached to the run, not readable from the dev sandbox.** Blob storage is
  outside this environment's egress, so the `results.json` and screenshots were confirmed by the
  step's success and the artifact's presence rather than read back here. The artifact is
  `a9-banking-credential-browser-f8129938013856c2dad6122888ed893bb0e64b3a` on run 46525596264.

## E.4 The claim, in one sentence

On `aaa7b7b1`, in a real browser against real PostgreSQL and real HTTP, a `FINANCE_PREPARER` configured
a Sandbox credential profile, a separate `FINANCE_CONTROLLER` approved it, pending changes had no
effect, secrets stayed masked, the adapter began using the approved credential without a restart, and
Sandbox remained unable to route to Live — with the provider leg serving canned responses.
