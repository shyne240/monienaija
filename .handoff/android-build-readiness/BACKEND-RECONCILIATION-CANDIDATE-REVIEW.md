# Arena 3 — Backend reconciliation candidate: review handoff (local only; NOT pushed, NOT merged)


> **UPDATE 2026-12-14 — TRANSPORT COMPLETED.** The backend reconciliation candidate is no longer local-only.
> It was pushed for review to `refs/heads/handoff/agent3-backend-reconcile` at
> `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (refs/heads/reconcile/agent-backend-arena22-push-scoped;
> normal push, no force). It is **not merged**, not deployed, no provider activated, no capability
> granted. See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` (Drive doc id
> `10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg`). The Muse APK task is stopped and was not restarted;
> see `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` (Drive doc id `16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs`).
> Statements below describing the candidate as "not pushed"/"local only" are a pre-transport snapshot.

Sanitized. No secrets, tokens, credentials, signing material, APKs or source code are included.
Everything below is factual state measured on the candidate commit; nothing is claimed that was not run.

**Status: the candidate is complete and locally preserved. It is NOT on any remote and NOT merged into
any shared branch. Transport is proposed below and requires exact authorization before any push.**
The Agent test-APK transport (`refs/heads/handoff/agent3-test-apk` @
`9e3b6b8844039561b51b32d47763f78e43d05b52`) was verified on `origin` and was not repeated or altered.

## 1. Revisions

| Item | Value |
|---|---|
| **Base commit** | **`a7fb62dc44e6c300a620195dd9207b65972c4128`** — baseline with the Agent contracts (6-digit passcode / 4-digit PIN, A086 preflight, `CUSTOMER_IDENTITY_NOT_APPROVED`, A088 recovery), 185 migrations |
| Merge source | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` — Arena 22 push tip, reachable on `origin` as `origin/arena/b27181af-monienaija` |
| Merge-base | `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` |
| **Candidate HEAD** | **`e0a21b9732171c96c53fa4d3b92b90c544aa01a1`** (tree `6a01167151bacfbd9b0f6e736ace809028d22acf`) |
| Parent chain | `e0a21b97` → `e134c3ee` (merge commit; parents `a7fb62dc` + `1d8669d7`) → `a7fb62dc` |
| Local branch | `reconcile/agent-backend-arena22-push-scoped` (worktree `/tmp/reconcile-scoped`) |
| `e134c3ee` vs `e0a21b97` | **one test-only commit**: `test/nigeria-mobile-money-admin-workflow.isolated-pg.test.ts` only (`toHaveLength(186)`→`195`, `slice(-11)`→`slice(-20)`). No `src/`, migration or configuration file differs. |
| Commits not on `origin` | **56** = 54 baseline commits above `354a0459` + the merge + the test fix (`git rev-list --count e0a21b97 --not --remotes=origin`). `1d8669d7` itself **is** on `origin`. |
| Remote state | **Not on any remote.** No `refs/heads/reconcile/*`, no `refs/heads/handoff/agent3-backend-reconcile`. |

Because the baseline tip `a7fb62dc` is not itself on `origin`, a push of the candidate ref carries those
56 commits. `a7fb62dc` is an ancestor of the candidate, so a reviewer who fetches the ref can diff
`git diff a7fb62dc44e6c300a620195dd9207b65972c4128..e0a21b9732171c96c53fa4d3b92b90c544aa01a1`
directly (that commit is reachable in the fetched history).

### Proposed transport (awaiting authorization — NOT executed)

| Item | Value |
|---|---|
| Proposed ref | `refs/heads/handoff/agent3-backend-reconcile` |
| Proposed SHA | `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` |
| Command (only after authorization) | `git push origin refs/heads/reconcile/agent-backend-arena22-push-scoped:refs/heads/handoff/agent3-backend-reconcile` |
| Fast-forward? | New ref only; pushes no existing branch. 56 commits, no force. |

No push was performed. Merging or activating the candidate is not requested by this handoff.

## 2. Change scope and manifest

`git diff --shortstat a7fb62dc HEAD` → **92 files changed, 15845 insertions(+), 365 deletions(-)**;
**44 added, 48 modified, 0 deleted, 0 renamed**, all under `src/` or `test/` plus 3 companions.
Full annotated list: `BACKEND-RECONCILIATION-CANDIDATE-MANIFEST.txt` (same folder).

| Group | Files | Notes |
|---|---|---|
| `src/notification/**` | 31 | push controller/service, FCM + console providers, defaults v3/v4, workforce push send, staff customer notifications |
| `src/migrations/` | 10 added | see §3 |
| `src/admin/`, `src/app.module.ts`, `src/config/environment.ts` | 4 | module wiring, env schema, admin notification controller/module |
| `src/authorization/**`, `src/authorization-catalogue/**` | 2 | route policy + catalogue seed (see §4) |
| `src/customer-app/**`, `src/customer-authentication/**` | 4 | logout push revocation hook + session `lineage_id` only (see §4) |
| `src/privacy/erasure.service.ts`, `src/production/production-readiness.service.ts` | 2 | push-aware erasure/readiness |
| `test/**` | 36 (17 added, 19 modified) | Arena 22 push suites, migration-chain expectations, isolated ledger tail, `test/support/pg-harness.ts` |
| Companions | 3 | `.env.example`, `.gitignore`, `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md` |
| **No change** | — | `package.json`, `package-lock.json`, `tsconfig.json`, jest configs, eslint config, `apps/**` — **zero files, no new npm dependency** |

## 3. Migrations

`src/migrations/*.ts`: **185 → 195**, 10 added, **0 removed, 0 renamed**; baseline set remains a strict
prefix. Head stays `1785753602006-InstallationBindingSecret` (baseline head was
`1785753601300-SharedCustomerDailyOutboundAllowance`).

| Added | Sorts |
|---|---|
| `1785753601001-CreatePushDeviceTokens` | before baseline head `…1300` |
| `1785753601002-PushNotificationProviderChannel` | before baseline head `…1300` |
| `1785753601301-CustomerOneToOneNotifications` | after `…1300` |
| `1785753602000-BindPushTokenToInstallationSession` | after |
| `1785753602001-AuthenticationSessionLineage` | after |
| `1785753602002-PushPendingRevocations` | after |
| `1785753602003-ExpandPushAppScopesAndAudiences` | after |
| `1785753602004-WorkforcePushSendPreviews` | after |
| `1785753602005-WorkforcePushMessageEvent` | after |
| `1785753602006-InstallationBindingSecret` | after (new head) |

The chain was replayed from empty on a disposable PostgreSQL; the 195-row ledger is asserted by
`test/migration-chain` (20 tests) and by the isolated admin-workflow ledger-tail assertion (195 rows,
last 20 identities pinned from `…0813` upward).

## 4. Credential contracts, eligibility, recovery, containment, authorization

### Customer credential contracts and containment — intact

| Check | Result |
|---|---|
| `src/customer-authentication/**` — 44 of 46 files | **Byte-identical to baseline** (all 18 DTOs + controller/service/runtime/execution files unchanged; only `authentication-session.entity.ts` and `authentication-session.service.ts` differ) |
| `src/customer-authentication/authentication-session.entity.ts` | +11 lines: nullable `lineage_id` column only |
| `src/customer-authentication/authentication-session.service.ts` | +10/−1: new login records `lineageId = sessionId`; a rotation carries `revoked.lineageId ?? revoked.id` forward so push eligibility survives token refresh |
| `src/customer-app/customer-app.controller.ts` | +20 lines: **after a successful logout**, best-effort `pushDeviceTokenService.revokeAllForCustomer(customerId, 'SESSION_EXPIRED')` inside `try/catch`; failure cannot turn logout into an error |
| `src/customer-app/customer-app.module.ts` | +3 lines: imports `PushTokenModule` |
| `src/customer/**` and all other `src/customer-*` | **Unchanged** |
| Total diff over `src/customer-authentication` + `src/customer-app` + `src/customer` | **4 files, +43 / −1** |

No customer credential field, rule, endpoint, error code, rate limit or lockout path was changed.

### Baseline Agent contracts — intact

| Contract | Present at `e0a21b97`? |
|---|---|
| 6-digit passcode / 4-digit PIN (`src/agent-authentication/credential-format.ts`, 5 DTOs, controller) | **Yes — baseline, unchanged** |
| Rotate credential requires `newPasscode`; `newPassword` rejected | **Yes** (`rotate-initial-credential.dto.ts`) |
| A086 advisory preflight `GET /api/v1/agents/me/transfer-recipient/identity-eligibility` | **Yes** (`src/agent/identity-eligibility.service.ts` present, unchanged) |
| Machine-readable `CUSTOMER_IDENTITY_NOT_APPROVED` refusal | **Yes** (unchanged) |
| A088 recovery (`POST /agents/cash-to-cash/recover-funding`, `POST /agents/cash-out/recover`) + both A088 suites | **Yes — 0 controller files changed** |

### Authorization for the new routes

18 route/method pairs were added vs baseline (`src` decorator census), **0 removed**. Policies:

| Added route | Policy |
|---|---|
| `POST/GET/DELETE /api/v1/agents/me/push-tokens` | falls under the existing `/agents/me/*` branch: `allowedPrincipalTypes:['AGENT']`, `agentAccess:'SELF'`, `customerAccess:'NONE'` |
| `POST/GET/DELETE /api/v1/customers/me/push-tokens`, `…/pending-revocation`, `…/pending-revocation/claim` | falls under the existing `/customers/me/*` branch: `allowedPrincipalTypes:['CUSTOMER']`, `customerAccess:'SELF'`, `agentAccess:'NONE'` |
| `POST /api/v1/internal/notifications/workforce-push/**` (4 preview/confirm paths: `agents/:agentId/previews`, `agents/previews/:previewId/confirm`, `staff/:principalId/previews`, `staff/previews/:previewId/confirm`) | explicit branch: `WORKFORCE_SESSION`, `allowedPrincipalTypes:['OPERATOR','PRIVILEGED']`, `customerAccess:'NONE'`, `agentAccess:'NONE'`, `aggregatorAccess:'NONE'`. **Review point:** the route deliberately declares **no** `requiredFunctions`; the capability ships **disabled** — `SEND_CAPABILITIES[*].functionCode = null`, so the controller and service refuse every request (including `PRIVILEGED`) with `SEND_CAPABILITY_NOT_GRANTED`. Enabling either audience requires setting the code and adding it to the catalogue seed/role mapping (not done). |
| `POST/GET /api/v1/internal/notifications/me/push-tokens` | explicit branch: `WORKFORCE_SESSION`, `['OPERATOR','PRIVILEGED']`, `customerAccess:'NONE'`, `agentAccess:'NONE'` |
| `GET/POST /api/v1/internal/customers/:customerId/notifications{,/previews,/previews/:previewId/confirm}` | explicit branch: `WORKFORCE_SESSION`, `['OPERATOR','PRIVILEGED']`, `requiredFunctions:['notification.view_deliveries' \| 'notification.customer_send']`, `agentAccess:'NONE'`, `aggregatorAccess:'NONE'`. **Review point:** `customerAccess:'SELF'` is used here as the workforce sentinel (the comment in `route-policy-registry.ts` explains `NONE` would reject every resource carrying `customerId`); the controller still resolves `InstitutionWorkforceScopeService` and `requireFunction` on every request. |

No push route is public; no customer/agent route gained a new principal type or function.

### Environment and repository containment

- `.env.example`: `NOTIFICATION_PUSH_LINK_KEY=` (empty) and `NOTIFICATION_PUSH_PROVIDER=none` — **dark by
  default**; no SMS/EMAIL behaviour change.
- `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md`: adds `NOTIFICATION_PUSH_LINK_KEY` (SECRET)
  and `NOTIFICATION_PUSH_PROVIDER` (ENVIRONMENT_SPECIFIC) — the inventory test reads this file.
- `.gitignore`: adds `google-services.json`, `GoogleService-Info.plist` (+ `**/` forms) and
  `audit-artifacts/arena22-preservation/`, `audit-artifacts/drive-export/`.
- No signing material, keystore, service-account JSON, `.env` or APK in the tree; no `apps/**` change.
- Secret-regex scan over the handoff docs: clean.

## 5. Executed compatibility results

All results below were produced in this sandbox on the candidate worktree with its own `npm ci` install.

### Static and unit

| Check | Result |
|---|---|
| `tsc --noEmit -p tsconfig.json` on `e0a21b97` | **exit 0**, empty output |
| Unit suites (16 unique, 159 tests): credential-format, identity-eligibility ×2, precondition codes, claim-transaction, push route-policy, FCM provider, migration inventory, environment inventory, arena21 route-policy, 6 customer-auth/login suites | **PASS** — logged batches: 10 suites / 107 tests, 6 suites / 52 tests (customer-auth), 7 suites / 57 tests (re-run; includes 6 customer-auth + arena21 route-policy, already counted) |
| Client route coverage: 41 `api/v1/...` paths extracted from the pushed client (`9e3b6b88:apps/agent-mobile/src`) matched against 826 decorator-derived candidate routes | **41 of 41 served** on `e0a21b97` (and on baseline `a7fb62dc`; the 18 new routes are additive) |

### Real-PostgreSQL integration suites — 41 unique suites, 714 tests, all PASS

(Deduplicated across run logs; `a20-outlets-terminals` ran in two batches, counted once.)

| Area | Suites | Tests |
|---|---|---|
| Migration chain from empty (195 migrations) | `migration-chain` | 20 |
| A088 session semantics / expiry→sign-in→reconcile | 2 | 11 |
| Baseline credential + agent auth HTTP | `v1-agent-credentials-01`, `a21-agent-app`, `a7-agent-authentication-http` | 50 |
| Agent money paths | `a15` + `a16` | 122 |
| | `a13-agent-cash-in` / `a14-agent-cash-out` | 38 / 36 |
| Agent lifecycle, funding, outlets, notification upgrade/registry | 6 | 81 |
| Consolidation migration upgrade | `arena5-consolidation-migration-upgrade` | 4 |
| Arena 22 push HTTP / audiences / self-registration / STAFF_WEB guard | 4 | 67 |
| Arena 22 push notifications / retry scope / reassignment / customer-client e2e | 4 | 80 |
| Arena 22 workforce push (send, dispatch, dispatch-authorization, governed, concurrency) | 5 | 55 |
| Customer credentials, PIN security, privacy retention, customer app, customer notification | 6 | 104 |
| Migration upgrades: stage8, stage10, banking-reconciliation, 0804-owner-authority, identity-renumber | 5 | 46 |

Per-batch counts are in the run logs; batches were kept small (≤ 2–6 suites, `--max-old-space-size`
2560–3072) because of the sandbox memory limit. The full repository suite was **not** run in one pass.
Earlier interim notes quoted "30 suites / 576 tests" — that was the first pass only (before the
customer-auth and later migration-upgrade suites were added); the deduplicated total is **41 / 714**.

### Isolated-PG suites (15 total; `scripts/run-isolated-kyc-tests.js`, disposable socket cluster)

| Suite | Result |
|---|---|
| `kyc-tier-policy` (6), `kyc-foundation` (23), `kyc-provider-governance` (12), `kyc-registration-api` (24), `kyc-registration-session` (12), `kyc-tier-limit-enforcement` (22), `batch2-legacy-registration` (8), `batch2c-session-remediation` (10), `customer-tier-default-approval` (6), `governed-ledger-reversal` (5), `nigeria-mobile-money-tier-defaults` (2), `tier-default-assignment-transition` (3) | **PASS — 12 suites / 133 tests** |
| `kyc-tier-transition` | 11 passed, **1 failed** — `assertCurrentApprovedKyc` called on the prototype with `identityEligibility` undefined. **Pre-existing in baseline `a7fb62dc`** — the same suite, unmodified, fails identically there (`src/agent` and this test are byte-identical to baseline). Not a candidate regression. |
| `batch2c-eligibility` | **Not completed — OOM-killed three times** (node RSS ≈ 1.7–1.9 GB, 3.9 GB sandbox; `dmesg` confirms OOM). Unmodified by the candidate. Environmental. |
| `nigeria-mobile-money-admin-workflow` | Setup passes on `e0a21b97` after the ledger-tail fix. The 3 browser tests fail at `page.goto`/`page.reload` `networkidle` 30 s timeout. **Environmental**: a standalone Vite + Playwright probe loads `networkidle` in 6.4 s; the same single test on baseline `a7fb62dc` was OOM-killed. `dmesg` confirms OOM kills. |

## 6. Remaining failures, untested cases and blockers

1. **Candidate code failures: none observed.** The one test assertion failure (`kyc-tier-transition`) is
   pre-existing in the baseline and untouched by the candidate.
2. **Two isolated suites not fully executed** (`batch2c-eligibility` OOM; `nigeria-mobile-money-admin-workflow`
   browser leg). Both are unmodified candidate tests and were characterized as environmental, not
   behavioural. Neither exercised push or the new routes.
3. **Full repository suite not run in one pass** (OOM in this sandbox). Coverage is the 16 unit suites,
   41 integration suites and 12 isolated suites above.
4. **Not exercised here:** real FCM (push provider defaults to `none`), device behaviour, any device
   acceptance ID, any external provider. All 32 native Android checks remain **NOT PERFORMED**.
5. **A push-disabled APK built from `handoff/agent3-test-apk`** cannot exercise `PD-` checks; the
   candidate enables the server side of push but the test APK is intentionally push-disabled.
6. **Build environment is absent here** (no JDK 17 / Android SDK 35 / Gradle; Google/Gradle/Maven hosts
   unreachable). The APK build is handed to the build operator, not performed here — see
   `CANDIDATE-HANDOFF.md` §6 and `TEST-BUILD-READINESS.md`.

## 7. What this does NOT claim

- The candidate is **not** declared a complete acceptance candidate beyond the contracts and checks above.
- **No merge, no activation, no deployment, no push, no provider activation, no message sent, no APK
  distribution** was performed.
- No shared branch (`arena/843c38d0-monienaija`, `arena/b27181af-monienaija`, `handoff/agent3-test-apk`)
  was modified by this candidate.
