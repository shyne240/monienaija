# Arena 12 — Tier 3: tracing the existing workforce proof-of-address and Dojah flows

- **Status:** trace complete; smallest implementation change identified and started.
- **Date:** 2026-11-30
- **Branch:** `arena/2aa91943-monienaija`, checkpoint `627a0924`, base
  `460d911fb024bb9a0a4736e20a071dab0da113e6` (merged integration `e5258cc3`)
- **Predecessor:** `docs/verification/ARENA12-TIER3-ADDRESS-EVIDENCE-DECISION.md` — it stopped at
  the boundary and named three owner decisions; this document resolves _which existing store can
  answer them technically_ and what the smallest build is.
- **Scope held:** backend + Admin Web. No live provider call, no commercial rule change, no mobile
  work, no change to any other KYC decision.

## 1. The Tier 3 decision path, as the code actually walks it

A tier is never decided by whoever edits a row. Walking the real path from an officer's screen to a
ceiling:

| Step | Code                                                                   | What it decides                                                                                                                                                                                                                                                               |
| ---- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | `KycWorkforceReviewService.review` (`kyc-workforce-review.service.ts`) | Builds the blocker list. At `nextLevelFor(customer.kyc_level) === 'LEVEL_3'` it pushes `TIER_3_ADDRESS_WORKFLOW_UNCONFIGURED` (:836) and refuses to present Tier 3 as available.                                                                                              |
| 2    | `KycWorkforceVerificationService.verifyRegisteredIdentity`             | The only way a workforce principal may add evidence. It is typed to `'BVN' \| 'NIN'` and calls `PostgresKycStore.reserve`/`grantConsent`, which re-validate `['BVN','NIN']`.                                                                                                  |
| 3    | `KycTierEvidenceReader.read` (`kyc-tier-evidence.reader.ts`)           | Reads evidence back with a five-part binding: live consent **of the same kind and identity revision**, a completed attempt, a `VERIFIED` ownership claim bound to that attempt, the attempt's own `expires_at`, and the _current_ `kyc_customer_identity_revisions.revision`. |
| 4    | `KycTierDecisionService` / the approved tier policy                    | Level 3 needs Level 1 + Level 2 satisfied, a policy that has an additional requirement, and at least one **non-BVN/NIN** evidence type actually held.                                                                                                                         |
| 5    | `KycTierTransitionService.administrativeAssessment`                    | Writes the assessment, moves `customers.kyc_level`, and raises or clears `CONFIGURATION_REVIEW` when the tier cannot resolve an approved class and a fee rule.                                                                                                                |
| 6    | `CustomerFinancialEligibilityService.require` → limit resolution       | Refuses financial access while `CONFIGURATION_REVIEW` is active; otherwise the ceiling comes from the approved institution tier policy.                                                                                                                                       |

So the Tier 3 gap is entirely in **steps 1–3**: nothing the store can hold is a type the policy accepts
as "additional", and step 1 says so explicitly to officers.

## 2. Can any existing store supply verified status, provenance, validity and customer linkage?

Three candidate stores exist today. Each is assessed against the four properties the task requires.

### 2.1 Documentary Proof of Address (`src/customer-proof-of-address/`)

`CustomerProofOfAddressService.capabilities()` returns, in code,
`documentaryReviewEnabled: false`, `physicalVerificationEnabled: false`,
`tier3OrWalletChangesEnabled: false`. The screen `CustomerProofOfAddressPanel.tsx` reads exactly
those flags. Uploads are scanned and stored; **nothing in the service ever moves a document to a
reviewed/approved state**, there is no reviewer decision method, and `POA_UPLOADS_ENABLED` is off by
default. What exists is a _collection_ facility, not a verification facility.

- Verified status: **no** — no approved/rejected transition exists.
- Provenance: partial — uploader principal and malware scan, not an attesting reviewer.
- Validity: **no** — no expiry, no policy.
- Linkage: **no** — no binding to an assessment or to an identity revision.

### 2.2 Physical address verification (`customer-physical-address-verification.entity.ts`)

The schema is more complete than the code: `status` (`PENDING…DECIDED`), `outcome`
(`VERIFIED`/`REJECTED`), `assigned_officer_principal_id`, `submitted_by_principal_id`,
`decided_by_principal_id`, `visit_date`, `evidence_report_reference`, and CHECK constraints that
already force a decided outcome to name all three principals — a real maker/checker shape.

But **no service in `src/` references the entity at all** (grep: only the entity file itself). There
is no assign-physical, no submit-findings, no decide. It is an unused table.

- Verified status: representable in SQL, **unreachable in code**.
- Provenance: good shape, no writer.
- Validity: **no** — no expiry, no lifetime policy.
- Linkage: **no** — `residential_address_id`, not an assessment or revision.

### 2.3 Governed KYC evidence store (`kyc_consents` + `kyc_verification_attempts` + `kyc_identity_claims`)

This is the store BVN/NIN already use, and it is the only one wired into the tier decision.

- **Verified status: yes**, and it is the strictest of the three — a provider `MATCH` attempt plus a
  `VERIFIED` claim, both bound to the attempt, and a live consent of the same kind _and_ the same
  identity revision.
- **Provenance: yes** — provider code, provider reference, the reserved/completed attempt row, and
  the writer. The writer rule is the one weak point analysed in §4.
- **Validity: yes, structurally** — `kyc_verification_attempts.expires_at` is already read by
  `KycTierEvidenceReader`, and the schema already forbids the two meaningless combinations
  (`MATCH` without expiry, non-`MATCH` with expiry).
- **Linkage: yes** — consent → attempt → claim → identity revision, and the reader is already called
  with the customer id from the assessment path.

Its only true gap is **representation**: `kind` is `character varying(3)` with
`CHECK (kind IN ('BVN','NIN'))` on three tables (migrations `…0009`, `…0034`), and three TypeScript
call sites re-validate the same pair. That is a widening problem, not a modelling problem.

**Conclusion: the governed KYC evidence store is the authoritative Tier 3 address store.** It is the
only candidate that can supply all four properties, and it is the only one the tier decision already
consumes. Building a second verification facility beside it would duplicate the consent, attempt,
claim and revision binding that is the entire value of this store.

## 3. The provider seam already exists and degrades closed

`DojahAssuranceKycProvider` + `DojahDocumentedAddressContract`
(`dojah-assurance-kyc.provider.ts:74-126`) implement `ADDRESS_VERIFICATION` against Dojah's
documented `POST /api/v1/kyc/address` and the `?reference_id=` poll. They already return
`REVIEW` for pending/failed and `UNKNOWN` for a completed visit with no positive indication or no
collected address (`:125`). `ADDRESS_VERIFICATION` is already a member of
`KYC_ASSURANCE_CAPABILITIES`, and `validateProviderConfiguration`
(`kyc-provider-governance.service.ts:64-90`) already accepts the four-code route map.

Nothing here needed a live call or a new contract: the deterministic seam
(`KYC_ADDRESS_DETERMINISTIC_FIXTURES`, ignored whenever `NODE_ENV=production`) plugs into the same
contract, so every test and the browser walkthrough exercise the real adapter shape.

## 4. The one gap that is a policy question, not an engineering one

`KycTierEvidenceReader` trusts a `kyc_consents` row. For BVN/NIN the customer granted it themselves
through the registration journey. For address evidence a _workforce principal_ grants it on the
customer's behalf, which means the consent row alone no longer proves the customer consented — it
proves someone said so.

The smallest honest fix is provenance, not policy: the address service writes a `kyc_private_audit`
row (`CONSENT_GRANTED` / `WORKFORCE_MFA`) in the same transaction as the consent, and the evidence is
only readable when that audit row exists for that consent id. Proved both ways in the spec: with the
audit row the evidence is read as `ADDRESS_VERIFICATION`; without it the rows exist and the evidence
is simply absent.

## 5. Owner decisions — named exactly

The predecessor document asked which store is authoritative, what the code and lifetime are, and who
approves. Engineering can now answer two of the three; one remains genuinely the owner's.

**Settled by the trace (no owner input needed):**

- **(a) Which store** — the governed KYC evidence store, kind `ADDR`. Rationale in §2; the
  alternatives either cannot express validity and linkage (§2.1, §2.2) or have no writer at all.
- **(c) Who approves** — the existing configurable `kyc.approve` function, which the catalogue grants
  to `SUPER_ADMIN` and `COMPLIANCE`. No new role is invented, and the pair stays configurable
  through the catalogue. Separation is enforced three deep: `PrivilegedActionApprovalService`
  (self-approval forbidden, MFA required), the submitter/approver predicate on
  `kyc_tier3_address_upgrade_requests`, and the service's own check.

**The decision that is still the owner's — evidence lifetime:**

> **What validity period, in days, makes a verified Nigerian residential address current enough to
> support a Tier 3 upgrade — and is one period right for every channel?**

It is a compliance judgement (how stale may an address be before the customer must be re-verified),
not a technical parameter, so this batch **does not default it**. `KycEvidenceLifetimePolicyService.
expiryFor()` throws when no approved policy is effective, and the governed action
`KYC_EVIDENCE_LIFETIME_CONFIGURE` (maker/checker, both holding `kyc.policy.approve`) is how a period
becomes effective. Consequence, by design: **Tier 3 is unreachable until a lifetime is approved** —
which is a visible, auditable refusal, not a silent 365-day guess. The walkthrough uses 90 days as an
explicitly synthetic fixture and says so on screen.

If the owner instead wants a different kind code than `ADDR` (e.g. `POA`), that is a one-line change
to the migration's kind list plus the reader's mapping — worth naming now, cheap to change before the
migration ships.

## 6. Smallest backend change

1. **Forward migration `1785753601000`** — widen `kind` on the three tables to the approved list
   only (`BVN`,`NIN`,`ADDR`), add `kyc_evidence_lifetime_policies`, add
   `kyc_verification_attempts.evidence_lifetime_policy_id`, add the two guards that make an address
   answer meaningful (`ADDR` must name a lifetime; only a `MATCH` may carry an expiry), an
   immutability trigger on a recorded expiry, and `kyc_tier3_address_upgrade_requests` with the
   submitter≠approver predicate. `down()` refuses while `ADDR` rows exist.
2. **`KycAddressVerificationService`** — resolve the `ADDRESS_VERIFICATION` capability through the
   existing governed route, run the provider, record consent + attempt + claim + audit in one
   transaction, bind the approved lifetime, and never change the tier.
3. **`KycTierEvidenceReader`** — map `ADDR` → `ADDRESS_VERIFICATION` so an approved tier policy can
   match it. Without this the evidence is stored and silently never counted.
4. **`KycTier3UpgradeService`** — request (submitter), approve (independent checker); the approval
   re-evaluates eligibility _at decision time_, so evidence lapsing between request and decision
   refuses the promotion and marks the request `REFUSED`.
5. **`KycTierModule` readiness** — the deterministic address connector is capability-scoped: it
   enables `ADDRESS_VERIFICATION` only, never BVN/NIN or enhanced diligence.

## 7. Smallest Admin Web change

One panel in the existing KYC workspace, next to the consent/identity-verification panel in
`ComplianceScreen.tsx`, plus the dossier view: address evidence status (`VERIFIED` / pending /
expired / absent), its provider reference and recorded window, the approved lifetime's version, and
the two governed actions — _submit address verification_ (`kyc.review`) and _approve Tier 3 upgrade_
(`kyc.approve`, visibly refused for the submitter). `CustomerProofOfAddressPanel.tsx` keeps its
honest `documentaryReviewEnabled: false` flags: a scanned document still does not become evidence.

The screen must show the **resulting tier, default class and effective limit** from the same runtime
source that enforces them, so nobody has to take the screen's word for it.

## 8. First implementation step (next action)

**Run the amended migration on a fresh database, then re-run the whole integration suite.** The
address evidence path is proved end-to-end against disposable PostgreSQL — `test/arena12-tier3-address-
evidence.integration.spec.ts` is **10/10 passing**: an independent checker promotes the customer to
`LEVEL_3`, the runtime gate admits at `LEVEL_3`, and the effective `MAX_AMOUNT_PER_TX` is the Level 3
profile's `NGN 20,000,000` sourced `TIER_POLICY` (synthetic fixture figures, not commercial values) —
while four negative cases refuse promotion. What is not yet true is that the migration has been
replayed from scratch (it was amended in place for the lifetime guard) and that the rest of the KYC
suite still passes with the readiness change.

Order after that: migration-count bookkeeping (CI fails without it), `IdentityKind` widening in
TypeScript, replacing the `administrativeAssessment` `as never` cast, then the Admin Web panel and the
real-browser walkthrough with a deterministic Dojah response.
