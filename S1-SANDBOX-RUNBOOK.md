# S1 Sandbox Runbook — Customer BVN via Governed Routing (Dojah Alternative Path)

**Arena session:** `3be49e6b` · **Task thread:** Arena 20 · **Branch:** `arena/3be49e6b-monienaija`
**Status: PREPARED — EXECUTION NOT AUTHORIZED.** Every item in §12 must be explicitly authorized before §7 runs.
**Companion helper:** `scripts/arena20-s1-flag-guard.cjs` (value-blind backup/apply/restore/verify for the four temporary gates; offline-tested against a throwaway fixture only).

---

## 0. Scope

**In scope:** disposable database, fictitious customer created through the normal application path, zero-call readiness checkpoint, governed maker/checker route configuration, exactly **one** outbound sandbox request (Dojah Validate BVN), sanitized results, automatic restoration of temporary configuration, cleanup.

**Out of scope / never in this run:** repeats of R1 (Dojah address lookup) or R2 (Monnify auth), any OTP probe, Monnify or Robase calls, transfers, address submission, real-person data, real money, production hosts, pushes, merges, deployment, APK activity.

**Reused standing results:** R1 = direct-provider sandbox address-lookup acceptance (HTTP 200 / Completed / valid shape; not submission, not e2e). R2 = direct-provider Monnify sandbox authentication acceptance (HTTP 200 + token). Both stand; neither is repeated.

**Pre-existing condition — compromised pending rotation:** the Monnify _banking_ sandbox key values were exposed in conversation earlier and are treated as **compromised pending owner rotation** (dashboard rotation → reinstall via the presence-only installer). S1 does not use them (KYC-tier `MONNIFY_*` stays empty; Dojah keys were never exposed). No banking Monnify path may be exercised until rotation completes.

---

## 1. Execution environment and isolation

- **Arena sandbox cannot run S1's provider leg** — provider egress is blocked there (both hosts failed before any HTTP response; restriction treated as still in effect). S1 runs **only on the owner's machine**, which has proven reachability (R1/R2).
- **Disposable database only:** `npm run test:pg` disposable cluster. Never touch the shared test PG `:5432` (pid 116081); no migrations against it.
- Isolated test environment: local boot-api (`node scripts/arena20-boot-api.cjs`), testbed `.env` (values never printed), `NODE_ENV` non-production, `DOJAH_VERIFICATION_ENV=sandbox`.
- Workspace hygiene: no credential files in Git; `.env` and `.env.s1-backup` are git-ignored and mode 600.

## 2. Contract basis (reconciled against current official Dojah documentation)

|          | **Validate BVN (used by S1)**                                               | Lookup BVN (not used)                                                        |
| -------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Endpoint | `GET /api/v1/kyc/bvn`                                                       | `GET /api/v1/kyc/bvn/full`                                                   |
| Purpose  | Match name/DOB against BVN; per-field `status` + `confidence_value`         | Retrieve holder record (name, gender, DOB, phones, base64 image; masked BVN) |
| Params   | `bvn` (required), `first_name`, `last_name`, `dob` (optional, `yyyy-mm-dd`) | `bvn` (required)                                                             |
| Auth     | `Authorization: <secret as-is, NOT Bearer>` + `AppId` (both required)       | same                                                                         |
| Errors   | 400 (unknown BVN → `{"error":"BVN not found"}`), 401, 402, 404, 424, 429    | same table                                                                   |
| Polling  | **None — single synchronous GET**                                           | none                                                                         |
| Sandbox  | `bvn=22222222222` @ `https://sandbox.dojah.io`                              | same                                                                         |

Notes from the official Lookup page: Dojah **no longer sells BVN Basic/Advance for direct API integrations** — BVN Validate is the API-available product. The application contract is **match** (`{match: boolean}`), so the adapter's existing `GET /api/v1/kyc/bvn` is the correct endpoint; `/full` would change the contract to record retrieval and pull unnecessary PII. The adapter was **not** using POST (the transport hardcodes GET; an earlier plan note misstated it). Error mapping in code: `400 "BVN not found"` → `match:false`; `401/403` → `AUTH_FAILED`; all other non-2xx (incl. 402/404/424/429) → `OUTCOME_UNKNOWN` fail-closed, never retried. NIN endpoint was not re-verified this turn (out of scope).

## 3. Fictitious customer (normal application path only)

Entirely fictitious details — created through the standard registration/onboarding session flow (no direct table inserts):

| Field                  | Value                                                       |
| ---------------------- | ----------------------------------------------------------- |
| First name             | `Nkiru`                                                     |
| Last name              | `Fictitious`                                                |
| Date of birth          | `1991-02-01`                                                |
| Phone                  | `08000000000`                                               |
| Email                  | `s1.fictitious@example.invalid`                             |
| Address (unused in S1) | `1 Fictitious Close, Fictitious District, Fictitious State` |
| BVN identifier         | `22222222222` (official Dojah sandbox value)                |
| NIN (unused in S1)     | `70123456789` (official sandbox value)                      |

Institution: whatever the normal testbed registration path creates for this customer; two **distinct** institution-scoped workforce principals are used for maker and checker (maker ≠ checker, independent approval preserved).

## 4. Temporary configuration with automatic restoration

```bash
# value-blind: prints only the four booleans + backup state — never any other value
node scripts/arena20-s1-flag-guard.cjs backup .env     # creates .env.s1-backup (fails if one exists)
node scripts/arena20-s1-flag-guard.cjs apply  .env     # sets the four S1 gates to true (refuses without backup)
node scripts/arena20-s1-flag-guard.cjs verify .env     # four booleans + backup presence
# ... run §5-§7 ...
node scripts/arena20-s1-flag-guard.cjs restore .env    # byte-restores from backup, verifies, deletes backup
```

Temporary gates (testbed only; all `false` at rest): `KYC_CUSTOMER_VERIFICATION_ENABLED`, `KYC_PROVIDER_CONTRACTS_REVIEWED`, `KYC_PROVIDER_LIVE_CALLS_ENABLED`, `DOJAH_VERIFICATION_ENABLED`. Restoration is mandatory in every outcome, including stops (§11). Non-secret enums may be printed for assertions: `DOJAH_VERIFICATION_ENV` must read `sandbox`; `NOTIFICATION_SMS_PROVIDER` must read `console`. No other `.env` value is ever displayed.

## 5. Governed configuration — maker/checker (no direct row inserts)

Endpoints (source: `kyc-provider-governance.controller.ts`): `GET /internal/kyc/providers` (view/version/history), `POST /internal/kyc/providers/proposals` (maker), `POST /internal/kyc/providers/proposals/:id/approve` (checker), `POST /internal/kyc/providers/proposals/:id/reject`.

Proposed configuration (validated offline against `validateProviderConfiguration`: MONNIFY/SYNTHETIC keys required, candidate-capability lists permit `BVN`/`NIN` on both providers, each routed code must carry the capability in the same config, primary ≠ fallback):

```json
{
  "providers": {
    "MONNIFY": { "enabled": true, "capabilities": ["BVN", "NIN"] },
    "DOJAH": { "enabled": true, "capabilities": ["BVN", "NIN"] },
    "PREMBLY": { "enabled": false, "capabilities": [] },
    "SYNTHETIC": { "enabled": false, "capabilities": [] }
  },
  "routes": {
    "BVN": { "primary": "MONNIFY", "fallback": "DOJAH" },
    "NIN": { "primary": "MONNIFY", "fallback": "DOJAH" }
  }
}
```

- Maker submits with `requestId` (UUID — idempotent replay: same maker + same config + same version replays instead of duplicating), `expectedVersion` from the view, `reason: "ROUTING_CHANGE"`.
- Checker (different principal) approves; version increments atomically with history row (maker_id/checker_id recorded).
- **Expected dispatch:** KYC-tier Monnify stays not-ready (its `MONNIFY_*` credentials remain empty and `MONNIFY_VERIFICATION_ENABLED` stays false — untouched by S1), so pre-dispatch readiness selects the configured **fallback DOJAH** — the existing, documented fallback-before-invocation behavior (`kyc-provider-governance.service.ts`: "Never fallback after an invoked request"). No fallback logic is added, changed, or invented.
- Institutional scope, consent binding, idempotency, and the no-fallback-after-invocation rule are untouched — S1 only exercises them.

## 6. Zero-call readiness checkpoint (before any dispatch — outbound counter must be 0)

1. `flag-guard verify` → four gates `true`, backup `present`.
2. Value-blind enums: `DOJAH_VERIFICATION_ENV=sandbox`, `NOTIFICATION_SMS_PROVIDER=console`.
3. `GET /internal/kyc/providers` → version incremented; `routes.BVN = {MONNIFY, DOJAH}` exactly as §5; history shows maker ≠ checker.
4. `POST .../customer-kyc/availability` with `kind=BVN` → resolves a provider + `routeVersion` (expected: DOJAH via fallback). **This path performs governed resolution only — no provider dial** (verified offline: availability → `providerRoute` → `governance.resolve`, no transport call).
5. Consent prerequisites present (notice version + ownership key configured — value-blind booleans).
6. Fictitious customer exists via normal registration path; boot-api log shows **zero** Dojah/Monnify request lines so far.
7. **No R1/R2/OTP probes are performed as "readiness checks."**

Stop the run if any assertion fails — fix forward only after re-authorization.

## 7. Execution sequence (only after §12 authorization)

| Step | Action                                                                                                                   | Expected                                                                                                                                                                                    | Outbound |
| ---- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| E1   | Register fictitious customer (normal path; console notification only)                                                    | customer + session established                                                                                                                                                              | 0        |
| E2   | Readiness checkpoint §6                                                                                                  | all assertions pass                                                                                                                                                                         | 0        |
| E3   | `POST .../customer-kyc/consent`, kind `BVN`                                                                              | consent row bound to provider + routeVersion                                                                                                                                                | 0        |
| E4   | `POST .../customer-kyc/verification` — `kind=BVN`, `identifier=22222222222`, fresh UUID `requestId`, `consentId` from E3 | attempt recorded; route re-asserted pre-dispatch; **one** `GET https://sandbox.dojah.io/api/v1/kyc/bvn?bvn=22222222222&first_name=…&last_name=…&dob=…` with `Authorization`+`AppId` headers | **1**    |
| E5   | Record sanitized outcome                                                                                                 | `match: true` **or** `match: false` are both valid completed sandbox outcomes (the match value is recorded, not mandated — sandbox synthetic semantics); `OUTCOME_UNKNOWN` → §9 stop        | —        |

## 8. Outbound request budget

- **Hard cap for S1: 1 (one) HTTPS request total** — the single Validate-BVN GET in E4. BVN Validate has no polling (official docs: synchronous); no auth probe (headers ride inside the call); the transport performs **no retries and no redirects** (source-verified); registration/consent/availability/status are local (console notification only).
- Enforcement is structural (one verify invocation, retry-free transport) plus observation: record the observed count in §10; any expectation of a second outbound request → immediate §9 stop.

## 9. Stop conditions (stop, do not retry, do not print anything secret)

- `AUTH_FAILED` (401/403) → stop; credential issue; no retry, no key shuffling.
- `OUTCOME_UNKNOWN` → stop (this collapses documented 402/404/424/429 and shape failures — never retried; capture only field names if shape inspection is needed).
- Observed outbound count would exceed **1** → stop.
- Any non-sandbox host, DNS/TLS anomaly, redirect, or production evidence → stop immediately (standing rule: rate-limit/lockout/production evidence halts everything).
- Route/provider mismatch at checkpoint, consent↔route conflict, or version conflict → stop before dispatch.
- `400 "BVN not found"` → **not a stop**: it is the documented completed outcome `match:false`.
- Any proposal/config divergence, maker==checker, or missing backup → stop before dispatch.

## 10. Sanitized result template (no bodies, no credentials, no non-synthetic PII)

```
S1 result — date: <UTC> — revision: <commit SHA> — arena: 3be49e6b
checkpoint.all_passed: <true|false>   gates: <4×boolean>   enums: sandbox/console <ok|mismatch>
route.version: <n>   maker≠checker: <ok>   selected.provider: <DOJAH|...>   consent.bound: <ok>
outcome: <match-true | match-false | outcome-unknown | stopped:<reason>>
http.status_class: <2xx|4xx|n/a>   outbound.count: <0|1>   retries: 0
notes: <field names / classifications only>
```

## 11. Cleanup and restoration (mandatory, all outcomes)

1. `flag-guard restore .env` → four gates back to `false`, backup deleted (guard verifies byte-identity first).
2. Stop boot-api; tear down the disposable PG cluster (test:pg teardown) — the fictitious customer disappears with it.
3. `git status` → no `.env`, no backups, no fixture files tracked; working tree contains only intended commits.
4. Record final outbound count and any deviations in the result template; report sanitized result for review.

## 12. Authorization checklist (all currently UNCHECKED)

- [ ] Four temporary gate flags flipped via guard (testbed `.env`, with automatic restoration)
- [ ] Governed proposal + independent checker approval (§5 JSON)
- [ ] Fictitious customer creation through the normal registration path
- [ ] Consent (BVN) + one verification dispatch with synthetic BVN `22222222222`
- [ ] Outbound budget = 1 to `sandbox.dojah.io` only
- [ ] Cleanup/restoration executed and verified

_No provider calls, flag changes, credential installation, configuration activation, pushes, merges, or deployment are authorized by this document._
