# Arena 12 — Tier 3 trusted address evidence: decision request and current boundary

- **Status:** decision required (owner: Compliance / Product). Until it is recorded, Tier 3 stays
  unreachable **by design**, not by omission.
- **Date:** 2026-11-30
- **Branch:** `arena/2aa91943-monienaija`, based on `460d911fb024bb9a0a4736e20a071dab0da113e6`
- **Scope:** backend + Admin Web only. No live provider, no commercial rule change, no mobile work.
- **Evidence:** `docs/integration/evidence/arena12-tier2-tier3/`,
  `test/arena12-evidence-promotion-boundary.integration.spec.ts` (8/8 passing),
  `test/tier2-tier3-ceiling-coverage.integration.spec.ts` (4/4 passing).

## 1. What is already true (verified, not assumed)

Tier 3 is defined by the tier decision policy: it is reached only when Level 1 and Level 2 are
satisfied **and** `tier3HasAdditionalRequirement(policy)` is true **and** at least one additional
(non-BVN/NIN) evidence type is actually held. That last clause is what makes Tier 3 impossible
today, and it is impossible in three independent layers:

| Layer   | What blocks it                                                                                                                                    | Where                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Storage | `kyc_consents.kind`, `kyc_verification_attempts.kind`, `kyc_identity_claims.kind` are `character varying(3)` with `CHECK (kind IN ('BVN','NIN'))` | migrations `…0009`, `…0034`                                                           |
| Service | `KycWorkforceVerificationService.verifyRegisteredIdentity` and `PostgresKycStore.reserve`/`grantConsent` accept only `'BVN' \| 'NIN'`             | `src/kyc-verification/kyc-workforce-verification.service.ts`, `postgres-kyc.store.ts` |
| Reading | `KycTierEvidenceReader` maps `a.kind` directly to a tier evidence type; no address source exists                                                  | `src/kyc-verification/kyc-tier-evidence.reader.ts`                                    |

The Tier 3 _provider_ contract exists but is unregistered: `DojahAssuranceKycProvider` +
`DojahDocumentedAddressContract` implement `ADDRESS_VERIFICATION` against Dojah's documented
`POST /api/v1/kyc/address` and polling endpoint, and already degrade closed (PENDING/FAILED →
`REVIEW`, completed-without-positive-indication → `UNKNOWN`). `ADDRESS_VERIFICATION` is in
`KYC_ASSURANCE_CAPABILITIES` but lives in `kyc-future-capabilities.ts`, which is not a registered
capability set, so no governed provider route can select it.

**Proved by test, not by reading:** with an APPROVED tier policy whose Level 3 requires BIOMETRIC
or ADDRESS_VERIFICATION, a customer holding every identity evidence type the store can accept
resolves `LEVEL_2` — never Level 3 — and the enforced ceiling stays at the Level 2 cap
(`test/arena12-evidence-promotion-boundary.integration.spec.ts`).

## 2. The decision that is required

**Which trusted address-evidence store is authoritative for Tier 3, and who may attest to it?**

The options are genuinely different products, not formatting choices:

1. **Provider-verified digital address (Dojah `ADDRESS_VERIFICATION`)**, recorded as a new
   non-identity evidence kind. Requires: widening `kind` on three tables (forward migration), a
   registered capability + governed provider route, a consent notice covering address data, an
   adapter activation decision (contract review, entitlement, credential, launch approval), and a
   retention rule for the collected address.
2. **Documentary proof of address (utility bill / bank statement) reviewed by an officer**, recorded
   as an `AUTHORIZED_REVIEW`-provenance evidence row. Requires: the documentary review workflow and
   reviewer permissions that `CustomerProofOfAddressService.capabilities()` currently hard-returns
   `false` for, plus object storage (today `POA_UPLOADS_ENABLED=false`), plus a decision on what
   makes a document sufficient.
3. **Physical address verification by a field officer**, recorded as a review finding. Requires the
   assign-physical / submit-findings workflow that does not exist yet.

Decision needed on three points, in this order:

- **(a) Which store is authoritative** (1, 2, 3, or an ordered combination)?
- **(b) What is the evidence kind code and its lifetime?** e.g. `ADDR` / `POA` with a validity
  window, since `decideTier` refuses expired evidence and the schema must be able to express it.
- **(c) Who holds the approving function** (`kyc.approve` today belongs to SUPER_ADMIN and
  COMPLIANCE) and does a Tier 3 upgrade additionally require maker≠checker? Note the existing gap:
  `POST /customers/:id/kyc-assessment` applies `kyc.approve`/`kyc.reject` without a maker/checker
  separation — only tier _policy_ versions enforce maker≠checker today.

Until (a)–(c) are recorded, writing a migration that widens `kind` would create a facility with no
approved meaning, and an Admin Web control that could "upgrade to Tier 3" would be a control with
nothing behind it. **So the batch deliberately stops at the boundary and proves the boundary holds.**

## 3. What was verified instead (independent of the decision)

Run against fully migrated disposable PostgreSQL, `NODE_ENV=test`, enforcement ON:

| Property                                                                                  | Result |
| ----------------------------------------------------------------------------------------- | ------ |
| Trusted, current BVN+NIN evidence supports LEVEL_2 and its own approved cap               | pass   |
| Expired evidence (lapsed NIN) cannot promote; the ceiling does not become the Level 2 cap | pass   |
| Expired consent cannot promote, even with a provider MATCH and a VERIFIED claim           | pass   |
| Evidence awaiting provider review cannot promote (escalates rather than ignoring)         | pass   |
| An attempt the provider never confirmed (no claim) cannot promote                         | pass   |
| An abandoned provider call (no attempt) cannot promote                                    | pass   |
| An approved Tier 3 policy requiring address/biometric evidence promotes nobody            | pass   |
| The store structurally cannot hold address/biometric evidence (3 `varchar(3)` + CHECKs)   | pass   |

Admin Web / runtime agreement for the tier that _is_ reachable (LEVEL_2) is proved separately by
`scripts/arena12-tier2-walkthrough.cjs`: the approved default class `STANDARD (TIER_DEFAULT)`, the
displayed `MAX_AMOUNT_PER_TX` of NGN 7,500,000 sourced `TIER_POLICY`
(rule `79153594-ea77-4f89-be23-26f1de875cac`, profile `T1_INSTITUTION_TIER_CAP_L2`), a below-cap
transfer `COMPLETED`, an above-cap transfer refused `422 LIMIT_MAX_AMOUNT_EXCEEDED`, and an
independent second workforce session reading the same class and ceiling.

## 4. Definition of done for Tier 3 (for whoever picks this up)

1. Decision (a)–(c) recorded as an ADR under `docs/decisions/ADR/`.
2. Forward migration (>= `1785753600911`) widening `kind`, with the CHECK extended to the approved
   code list only — never a free-text kind.
3. Registered capability + governed provider route (or reviewer workflow), behind the existing
   maker/checker and launch-approval gates.
4. `KycTierEvidenceReader` reading the new kind with consent, attempt, claim, identity revision and
   expiry binding — the same five-part binding BVN/NIN already gets.
5. The same negative matrix as §3 extended to the new kind: pending, expired, unverified and
   contradictory address evidence must all refuse promotion.
6. Admin Web dossier showing the address evidence and its provenance, and the runtime ceiling
   agreeing with the resulting tier.
7. Migration-count and head-pin expectations updated: `migration-inventory.spec.ts` (179 → 180),
   `migration-chain.integration.spec.ts`, `production-readiness.service.ts`, and the four specs that
   pin `1785753600910`.
