# S1 Sandbox Runbook — Customer BVN via Governed Routing (Dojah Alternative Path)

**Arena session:** `3be49e6b` · **Task thread:** Arena 20 · **Branch:** `arena/3be49e6b-monienaija`
**Status: PREPARED (corrected revision) — EXECUTION NOT AUTHORIZED.** Every item in §12 must be explicitly authorized before §7 runs.
**Helpers:** `scripts/arena20-s1-run-wrapper.cjs` (execution wrapper) · `scripts/arena20-s1-outbound-guard.cjs` (outbound budget preload) · `scripts/arena20-s1-flag-guard.cjs` (value-blind fallback) · `scripts/arena20-s1-offline-tests.cjs` (offline proof, 26/26).

---

## 0. Scope

**In scope:** disposable database, fictitious customer through the normal application path, zero-call readiness checkpoint, governed maker/checker route configuration, exactly **one** outbound sandbox request (Dojah Validate BVN), sanitized results, process-scoped configuration with verified restoration, cleanup and documented recovery.

**Out of scope / never in this run:** repeats of R1 (Dojah address lookup) or R2 (Monnify auth), any OTP probe, Monnify or Robase calls, transfers, address submission, real-person data, real money, production hosts, pushes, merges, deployment, APK activity.

**Reused standing results:** R1 = direct-provider sandbox address-lookup acceptance (HTTP 200 / Completed / valid shape). R2 = direct-provider Monnify sandbox authentication acceptance (HTTP 200 + token). Neither is repeated.

**Pre-existing condition — compromised pending rotation:** the Monnify _banking_ sandbox key values were exposed in conversation earlier and are treated as **compromised pending owner rotation**. S1 does not use them (KYC-tier `MONNIFY_*` stays empty; Dojah keys were never exposed). No banking Monnify path may be exercised until rotation completes.

## 1. Execution environment and isolation

- **Supported strategy: isolated Linux** — WSL2/Ubuntu on the owner's machine, or any isolated Linux host. The boot harness provisions a **socket-only** PostgreSQL cluster whose provenance contract (`kyc-registration-completion.service.ts:28-62`) requires a unix socket at an absolute path, the disposable marker, the `cluster.json` manifest, role `kyc_synthetic`, and a `kyc_batch2_<32hex>` database. PostgreSQL on native Windows has no unix sockets, so a native-Windows run would require weakening that contract — **not permitted**. (Windows remains fully supported for the PowerShell validator tests and for editing `.env`; the flag guard is CRLF-safe for Windows editors.)
- **Arena sandbox cannot run S1's provider leg** — provider egress is blocked there; restriction treated as still in effect. The API + DB + provider legs run only where R1/R2 proved reachability (owner's machine, isolated Linux).
- **One deterministic lifecycle, one database:** the boot harness's own disposable cluster (see §5). `npm run test:pg` is the PG integration-suite runner and is **not part of S1**. The shared PostgreSQL instance (`:5432`, pid 116081) is never touched — the harness uses an ephemeral port and its own socket directory only.
- Workspace hygiene: no credential files in Git; `.env` is git-ignored, mode 600, and is **never modified by the wrapper** (§4).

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

Dojah no longer sells BVN Basic/Advance for direct API integrations — BVN Validate is the API-available product. The application contract is **match** (`{match: boolean}`), so the adapter's existing `GET /api/v1/kyc/bvn` is correct; `/full` would change the contract and pull unnecessary PII. Error mapping: `400 "BVN not found"` → `match:false`; `401/403` → `AUTH_FAILED`; all other non-2xx → `OUTCOME_UNKNOWN` fail-closed, never retried. NIN endpoint not re-verified this pass (out of scope).

## 3. Fictitious customer (normal application path only)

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

Two **distinct** institution-scoped workforce principals act as maker and checker (maker ≠ checker).

## 4. Configuration — process-scoped primary, file fallback

**Primary (used by the run): process-scoped, zero file mutation.** `scripts/arena20-s1-run-wrapper.cjs` spawns the boot harness with the four gates set **only in the child process environment**. `dotenv/config` never overrides pre-set process env (mechanism proven by offline test WR-07), so the owner's `.env` is untouched. The wrapper hashes `.env` before and after every run and fails with exit 97 (`FATAL`) if it ever changes (proven by WR-05). Temporary gates (all `false` at rest in the file): `KYC_CUSTOMER_VERIFICATION_ENABLED`, `KYC_PROVIDER_CONTRACTS_REVIEWED`, `KYC_PROVIDER_LIVE_CALLS_ENABLED`, `DOJAH_VERIFICATION_ENABLED`.

**Fallback (only if a file edit is ever unavoidable): the corrected value-blind guard.** CRLF-safe byte-preserving edits; duplicate or missing gate lines are rejected (never appended); backup carries a sha256+length integrity sidecar (`.env.s1-backup.meta`) that is verified before apply/restore; restore puts back **only the four gate values**, keeps any unrelated line modifications (reported by line number only), verifies, then deletes backup + meta. Output is boolean/class only — never a file value.

```bash
node scripts/arena20-s1-flag-guard.cjs backup  .env
node scripts/arena20-s1-flag-guard.cjs apply   .env
node scripts/arena20-s1-flag-guard.cjs verify  .env
node scripts/arena20-s1-flag-guard.cjs restore .env     # always, in every outcome
```

Non-secret enums may be printed for assertions: `DOJAH_VERIFICATION_ENV` must read `sandbox`; `NOTIFICATION_SMS_PROVIDER` must read `console`.

## 5. Deterministic lifecycle (single owner: the boot harness)

```bash
node scripts/arena20-s1-run-wrapper.cjs        # starts everything; Ctrl-C = controlled stop
```

1. **Startup** — wrapper hashes `.env`, spawns `node -r scripts/arena20-s1-outbound-guard.cjs scripts/arena20-boot-api.cjs` with process-scoped gates; harness provisions a fresh disposable cluster (ephemeral port, socket-only, marker + `cluster.json`, role `kyc_synthetic`, `kyc_batch2_<32hex>` DB, full migration chain).
2. **Readiness** — wrapper waits for `ARENA20_API_READY on <port> (… db <name> run=<dir>)`, then probes `http://127.0.0.1:<port>/`. The API and the fund sidecar both bind **loopback only** (hardened this pass; provenance flags untouched).
3. **Isolation verification** — wrapper checks the marker file, the manifest (`listenAddresses` must be `''`, socket directory basename starts with `socket`); any mismatch aborts before any dispatch (proven by WR-08).
4. **Teardown** — on child exit, Ctrl-C, or SIGTERM: the harness's own shutdown handler (registered immediately after cluster start) closes the API + sidecar, stops the cluster, removes the run directory and unlinks the notification capture file; the wrapper then independently verifies run dir and capture file are gone and that the `.env` hash is unchanged. Reported as `S1-WRAPPER-DONE … env_unchanged=true runDir=… notifications=…` (proven by WR-02/03/04).

**Hygiene:** the notification capture file (`<tmp>/arena20-notifications.json`, mode 600) is a functional test seam holding synthetic OTP codes/phones — it is never read into diagnostics and is deleted at teardown; the console notification provider logs only `{event, channel}` (no body, no destination); the wrapper passes all child output through a redaction stream (authorization/AppId values, key patterns, JWTs, phones, e-mails, opaque tokens — proven by WR-01); `LOG_LEVEL` stays `silent`; raw logs remain local and are never shared — only the §10 template leaves the machine.

## 6. Zero-call readiness checkpoint (before any dispatch — outbound budget must be 0/1)

1. Wrapper READY line shows `gates=process-scoped outbound-guard=active budget=0/1 loopback=ok isolation={…}` and `S1-WRAPPER-DONE … env_unchanged=true` is guaranteed at exit.
2. Value-blind enums: `DOJAH_VERIFICATION_ENV=sandbox`, `NOTIFICATION_SMS_PROVIDER=console`.
3. `GET /internal/kyc/providers` → version incremented; `routes.BVN = {MONNIFY, DOJAH}` exactly as §7's proposal; history shows maker ≠ checker.
4. `POST .../customer-kyc/availability` `kind=BVN` → resolves provider + `routeVersion` (expected DOJAH via existing pre-dispatch fallback because KYC-tier Monnify stays not-ready). Governed resolution only — **no dial**.
5. Consent prerequisites present (notice version + ownership key — value-blind).
6. Fictitious customer exists via the normal registration path; no Dojah/Monnify request lines in the logs so far.
7. **No R1/R2/OTP probes are performed as "readiness checks."**

Stop the run if any assertion fails — fix forward only after re-authorization.

## 7. Execution sequence (only after §12 authorization)

Proposed governed configuration (maker `POST /internal/kyc/providers/proposals` with UUID `requestId` (idempotent replay), `expectedVersion`, `reason: "ROUTING_CHANGE"`; checker `POST …/proposals/:id/approve`):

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

| Step | Action                                                               | Expected                                                                                                                                                          | Outbound |
| ---- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| E1   | Register fictitious customer (normal path)                           | customer + session established                                                                                                                                    | 0        |
| E2   | Readiness checkpoint §6                                              | all assertions pass                                                                                                                                               | 0        |
| E3   | Consent, kind `BVN` → consentId                                      | consent bound to provider + routeVersion                                                                                                                          | 0        |
| E4   | Verify: `kind=BVN`, `identifier=22222222222`, fresh UUID `requestId` | attempt recorded; route re-asserted pre-dispatch; **one** `GET https://sandbox.dojah.io/api/v1/kyc/bvn?bvn=22222222222&…` (budget enforced by the outbound guard) | **1**    |
| E5   | Record sanitized outcome                                             | `match: true` or `match: false` are both valid completed sandbox outcomes; `OUTCOME_UNKNOWN` → §9 stop                                                            | —        |

Preserved untouched: independent maker/checker, institutional scope, consent↔route binding, requestId idempotency, and **no fallback after any invoked request** (pre-dispatch readiness only).

## 8. Outbound request budget

- **Hard cap: 1 (one) HTTPS request total** — the single Validate-BVN GET in E4. No polling exists for BVN Validate; no auth probe (headers ride inside the call); the transport performs no retries or redirects.
- **Enforcement (test-only):** `scripts/arena20-s1-outbound-guard.cjs` is preloaded into the API process. It permits exactly one `GET sandbox.dojah.io:443 /api/v1/kyc/bvn?bvn=22222222222…` dispatch, allows loopback traffic (harness internals), allows one provider DNS lookup and a one-shot socket grant for the approved dispatch, and **throws synchronously (`S1_OUTBOUND_REFUSED` / `S1_OUTBOUND_BUDGET`) before any DNS query, socket, or byte** for everything else. TLS options are forwarded by reference — certificate verification is never modified. It is never loaded by application code, so production behavior is unchanged. Offline proof: tests OG-01…OG-10 (mocked transports, zero network).

## 9. Stop conditions (stop, do not retry, do not print anything secret)

- `AUTH_FAILED` (401/403) → stop; no retry, no key shuffling.
- `OUTCOME_UNKNOWN` → stop (collapses 402/404/424/429 and shape failures; never retried).
- Any `S1_OUTBOUND_REFUSED` / `S1_OUTBOUND_BUDGET` from the guard → stop and report (budget or policy breach).
- Wrapper exit 97 (`env_unchanged=false`) or isolation-verification failure → stop before dispatch; investigate.
- Observed outbound count would exceed **1** → stop.
- Any non-sandbox host, DNS/TLS anomaly, redirect, or production evidence → stop immediately (rate-limit/lockout/production evidence halts everything).
- Route/provider mismatch at checkpoint, consent↔route conflict, maker == checker, or missing/corrupt backup (fallback mode) → stop before dispatch.
- `400 "BVN not found"` → **not a stop**: documented completed outcome `match:false`.

## 10. Sanitized result template (no bodies, no credentials, no non-synthetic PII)

```
S1 result — date: <UTC> — revision: <commit SHA> — arena: 3be49e6b
wrapper: state=<…> exit=<…> env_unchanged=true runDir=<…> notifications=<removed> budget=<0|1>/1
checkpoint.all_passed: <true|false>   gates: <process-scoped>   enums: sandbox/console <ok|mismatch>
route.version: <n>   maker≠checker: <ok>   selected.provider: <DOJAH|…>   consent.bound: <ok>
outcome: <match-true | match-false | outcome-unknown | stopped:<reason>>
http.status_class: <2xx|4xx|n/a>   outbound.count: <0|1>   retries: 0
notes: <field names / classifications only>
```

## 11. Cleanup, restoration and recovery

**Normal / exception / controlled interruption (Ctrl-C, SIGTERM):** handled by the wrapper's try/finally + signal handlers — child reaped (SIGTERM, 10 s grace, SIGKILL fallback), run directory and notification capture file verified gone, `.env` hash verified unchanged, `S1-WRAPPER-DONE` printed, exit 0 / non-zero / 130 / 143 respectively (proven by WR-02/03/04). Configuration restoration is inherent: the gates were process-scoped, so nothing in the file ever changed (double-checked by hash every run).

**Abrupt termination (kill -9 of the wrapper):** the wrapper prints `ARENA20_S1_CHILD_PID=<pid>` at spawn — kill that pid (SIGTERM); the harness registers its shutdown handler immediately after cluster start, so SIGTERM/SIGINT stops the API, stops the cluster, removes the run directory and unlinks the capture file (8 s force-exit backstop). `.env` was never modified (process-scoped), so there is nothing to restore. Fallback-mode recovery (only if the file guard was used): `.env.s1-backup` + `.env.s1-backup.meta` remain — verify the meta (`sha256` + length), then run `flag-guard restore .env`; if the working file's gate lines are missing/duplicated, the guard refuses by design — the intact backup is the full original and may be copied over manually after checking the meta.

**Unexpected environment change:** any divergence of `.env` during a run → wrapper exit 97 + `FATAL` line → investigate before any further step (never proceed on a changed environment file).

## 12. Authorization checklist (all currently UNCHECKED)

- [ ] Wrapper execution with process-scoped gates (no file mutation; hash-verified)
- [ ] Governed proposal + independent checker approval (§7 JSON)
- [ ] Fictitious customer creation through the normal registration path
- [ ] Consent (BVN) + one verification dispatch with synthetic BVN `22222222222`
- [ ] Outbound budget = 1 to `sandbox.dojah.io`, enforced by the preload guard
- [ ] Cleanup/restoration executed and verified (or recovery followed after abrupt stop)

_No provider calls, flag changes, credential installation, configuration activation, pushes, merges, or deployment are authorized by this document._
