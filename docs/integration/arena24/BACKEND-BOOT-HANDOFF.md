# Backend boot — blocker resolved locally, and why it was blocking

**Date:** 13 December 2026 · **Revision:** `1d58fb0` (local HEAD)

## Result

The API **does boot** in this environment against a disposable embedded PostgreSQL, using the
repository's own supported local path. Nothing in the production readiness gate was weakened, no
provider was activated, and no KYC evidence was invented.

What previously read as "the backend cannot start" was two separate things:

1. `dist/main.js` refuses to listen while `FINANCIAL_DEPENDENCY_BLOCKERS` is non-empty. **That
   refusal is correct and was left alone.**
2. A *separate, supported* launcher — `scripts/local-dev-api-server.js` — exists precisely so the
   HTTP surface can be exercised against a disposable database. It reports the readiness verdict
   instead of throwing, and re-applies every local safety control. It is not a release path.

## The eight blockers (unchanged, still unverified)

From `src/production/production-readiness.service.ts`:

```text
trusted_kyc_provider_activation_unverified
customer_kyc_consent_notice_and_policy_unverified
identity_key_versions_unverified
effective_kyc_policy_unverified
provider_governance_and_routing_unverified
wallet_ownership_governance_unverified
institution_kyc_tier_limit_governance_unverified
financial_authorization_dependencies_unverified
```

These are **policy and provider-governance attestations**, not missing code. Each requires an owner
to verify a real external fact — a licensed KYC provider being active, an approved consent notice,
published identity key versions, an approved effective KYC policy, provider routing governance,
wallet ownership governance, institution tier-limit governance, and financial authorization
dependencies. **No frontend work can close any of them, and none was attempted.**

Owner: whoever holds provider governance and financial policy sign-off. Not the frontend workstream.

## What did block the boot, and how it was fixed

| Step | Command | Outcome |
|---|---|---|
| Start database | `node start-pg-temp.js` then a persistent launcher | embedded PostgreSQL 18 on `127.0.0.1:5432` |
| Migrations | `npx typeorm-ts-node-commonjs migration:run -d src/config/data-source.ts` | all applied |
| Env | `node scripts/prepare-pg-test-env.js --create-if-missing` | wrote a local `.env` with the **five-role** vocabulary |
| Seed | `node scripts/local-dev-seed-admin.js <email> <password>` | persisted `a2_finance_role_assignments` row |
| Boot | `LOCAL_DB_CONFIRMED_ISOLATED=yes A5_PILOT_EMERGENCY_STOP=true ... node scripts/local-dev-api-server.js` | **Nest application successfully started** |

The one real trip-up: seeding first failed with
`SUPER_ADMIN role is disabled or undefined in configuration`, because `A2_FINANCE_ROLES_JSON` was
empty. `.env.example` documents this in a comment pointing at
`docs/deployment/config/v1-workforce-bootstrap.env.template` and at
`node scripts/prepare-pg-test-env.js`. That script writes the required five-role set, which is what
made the seed succeed. The five roles are `SUPER_ADMIN`, `FINANCE_PREPARER`, `FINANCE_CONTROLLER`,
`FINANCE_AUDITOR`, `ADMINISTRATOR` — `workforceConfiguration()` demands the exact vocabulary.

## Verified working

```text
GET  /api/v1/health                                  -> {"status":"ok"}
POST /api/v1/internal/a2/workforce/local-admin-sessions
     {"email":"arena24.operator@monienaija.local", ...}
     -> 200 with a real bearer token and a real scope list
```

The returned principal carries the seeded role's actual functions (`customer.view`,
`customer.create_wallet`, `agent.activate`, `banking.provider.propose`, …, ~90 scopes), **not** a
mock sandbox grant. That distinction matters: the authority model is now being exercised against
real persisted role assignments.

## Honest limits of this local stack

- It is **`NODE_ENV=development`** on a disposable database with synthetic data only.
- The emergency stop is **on** (`A5_PILOT_EMERGENCY_STOP=true`) and workers are off.
- It reports its own readiness as not-ready, every start. It must never be described as a
  deployment.
- `.env` and `data/` are gitignored; **no credential is committed.**

## Consequence for acceptance language

Frontend acceptance can now be run in two distinct modes, and they must be labelled separately:

| Mode | Proves |
|---|---|
| **Mocked API** (network-layer fixtures) | the client renders correct states for known shapes |
| **Real backend integrated** (this stack) | the client works against real contracts, and writes persist across sessions |

Earlier Arena 24 runs were mocked. Everything below this point should say which it is.
