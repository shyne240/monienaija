# Arena 3 — Authorized transport execution + backend reconciliation candidate (sanitized)


> **UPDATE 2026-12-14 — TRANSPORT COMPLETED.** The backend reconciliation candidate is no longer local-only.
> It was pushed for review to `refs/heads/handoff/agent3-backend-reconcile` at
> `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (refs/heads/reconcile/agent-backend-arena22-push-scoped;
> normal push, no force). It is **not merged**, not deployed, no provider activated, no capability
> granted. See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` (Drive doc id
> `10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg`). The Muse APK task is stopped and was not restarted;
> see `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` (Drive doc id `16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs`).
> Statements below describing the candidate as "not pushed"/"local only" are a pre-transport snapshot.

Date: 2026-12-14. Sanitized: no secrets, tokens, signing material, keystore contents, APKs or source
code. Everything below is factual state; nothing is claimed that was not run.

Status line: **the authorized transport push is done, exactly at the authorized SHA. The backend
reconciliation candidate exists locally only — not pushed, not merged. No APK was built. All 32
native checks remain NOT PERFORMED.**

## 1. Pre-push checks (run immediately before the push)

| Check | Command | Result |
|---|---|---|
| **Latest-fix** | candidate app tree vs workspace HEAD app tree, and newest app-touching commit | `9e3b6b88:apps/agent-mobile` = `b8fa75f44099ba8e4fccf8c49233087b3f0cbcfe` = `HEAD:apps/agent-mobile` = `128e050f:apps/agent-mobile` (**identical**). The authorizing "latest fix" `e31a32ba` (`fix(a088): stop a failed recovery claim from consuming the offer`) is an ancestor of the candidate. Zero app-touching commits sit above the candidate tree on this branch. |
| **Manifest** | `git diff --name-status 354a0459 9e3b6b88` | 107 files, **43 A / 64 M**, 0 deletions, 0 renames; **every path under `apps/agent-mobile/`** (0 outside). 12 top-level groups (entry, config, package, `src` 61, `__tests__` 30, `fixture` 3, `scripts` 5, `assets` 1, notes 1). |
| **Secret scan** | added lines of `354a0459..9e3b6b88` for private keys, AWS/GitHub/Slack/Google API key shapes, `sk-…`, and `password/secret/token=…` assignments; plus a full-tree scan of the candidate app for key/credential file types | **No production secret in the delta.** Only three kinds of hit, all pre-existing test/harness data carried by the candidate: fixture values already labelled "not a credential", a push-test dummy token (`push-binding.test.ts`), and local-only test-stack constants in the two live harness scripts (`scripts/handover-concurrency-live.js`, `scripts/push-token-refresh-live.js`: local test DB credentials and the local test passcode — the same values already documented in the repository under `docs/`). No `.env`, no `*.jks/keystore/p12/pem/key`, no `google-services.json`, no `android/`/`ios/` directory, no APK/AAB anywhere in the candidate tree. |
| **Remote divergence** | `git ls-remote origin` before push | Remote tip of `arena/843c38d0-monienaija` = `354a0459aac4c64b528fc98950901ad392dbed95` = candidate parent → **no divergence; fast-forward, no force needed.** `handoff/agent3-test-apk` absent from remote (0 refs). Remote ref list unchanged since the start of the round. |

## 2. The authorized push

```
git push origin refs/heads/handoff/agent3-test-apk:refs/heads/handoff/agent3-test-apk
* [new branch]  handoff/agent3-test-apk -> handoff/agent3-test-apk   (exit 0, no force)
```

Post-push verification (`git ls-remote origin` diffed against the pre-push list):

- Exactly **one** line added: `9e3b6b8844039561b51b32d47763f78e43d05b52  refs/heads/handoff/agent3-test-apk`.
- SHA matches the authorized candidate **exactly**; no other ref was created, moved, or deleted.
- No `arena/*` branch, PR, merge, deployment, activation, or distribution was touched.

The authorized transport SHA was **not** changed.

## 3. Backend reconciliation candidate (local branch only; NOT pushed, NOT merged)

| Item | Value |
|---|---|
| Local branch | `reconcile/agent-backend-arena22-push-scoped` (worktree `/tmp/reconcile-scoped`) |
| **Merge commit** | **`e134c3eec151d6edd42f86d874f0832d3f9d31ef`** — a true merge commit: parents `a7fb62dc44e6c300a620195dd9207b65972c4128` (baseline Agent contracts) and `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` (Arena 22 push). Merge was automatic (0 conflicts); no code was written by hand. |
| **Candidate HEAD** | **`e0a21b9732171c96c53fa4d3b92b90c544aa01a1`** (tree `6a01167151bacfbd9b0f6e736ace809028d22acf`) — `e134c3ee` + one test-only commit (`test/nigeria-mobile-money-admin-workflow.isolated-pg.test.ts` only: 195-row ledger, last 20 identities). No `src/`, migration or config file differs from `e134c3ee`. |
| Proposed transport ref (NOT pushed) | `refs/heads/handoff/agent3-backend-reconcile` @ `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` |
| Remote state | **Not on any remote.** No force, no push. |
| Scope applied after the merge | Server-only: kept Arena 22's `src/**` and `test/**`, plus the three direct server companions (`.env.example` for the two push environment keys, `.gitignore` for Firebase credential file patterns, `docs/integration/ENVIRONMENT-CONFIGURATION-INVENTORY.md` which the environment-inventory test reads). **Reverted back to baseline**: all of `apps/admin-web/**`, all of `apps/customer-mobile/**` (no Admin Web or Customer implementation), and every other `docs/**` path. |
| Net diff vs baseline `a7fb62dc` | **44 A / 48 M** (92 files: 89 under `src/`+`test/` + 3 companions), all `src/`, `test/`, or the 3 named companions; no deleted or renamed file |
| Migrations | **185 → 195** (10 added: `…1001`, `…1002`, `…1301` customer-notification, `…2000`–`…2006`). Baseline set is a strict prefix; **zero renames**; two added migrations sort before the baseline head `…1300` and eight after it. |

### Contracts verified in the merged tree

| Required Agent contract (from baseline `a7fb62dc`) | Present in the candidate? |
|---|---|
| 6-digit passcode / 4-digit PIN format (`src/agent-authentication/credential-format.ts` + 5 DTOs + auth controller) | **Yes — untouched baseline** (`newPasscode` still the rotate field, `newPassword` still rejected) |
| A086 advisory identity-eligibility preflight (`GET /agents/me/transfer-recipient/identity-eligibility`) | **Yes — untouched baseline** |
| Machine-readable `CUSTOMER_IDENTITY_NOT_APPROVED` refusals | **Yes — untouched baseline** |
| A088 recovery endpoints + both A088 HTTP test suites | **Yes — untouched baseline** |
| Arena 22 push: `POST/GET/DELETE /agents/me/push-tokens`, push controller/services, 10 migrations, route policy, env schema, workforce push, notification defaults v3/v4 | **Yes — from the merged side** |
| Client paths served by the merged server | **41 of 41** agent-app paths the candidate client calls resolve against merged controllers (derived route table, 826 decorator-derived routes, 0 unmatched) |

### Checks actually run on `e134c3ee` (batch logs, 13:16–14:14 UTC)

> These batch logs predate the test-only commit `e0a21b97` (14:27 UTC), which changes only
> `test/nigeria-mobile-money-admin-workflow.isolated-pg.test.ts`. Re-run after the commit on
> `e0a21b97`: 10 unit suites / 107 tests PASS (14:45), 6 customer-auth suites / 52 tests PASS
> (14:46), and all 15 isolated-PG suites (see `BACKEND-RECONCILIATION-CANDIDATE-REVIEW.md`).

| Check | Result |
|---|---|
| `tsc --noEmit` (whole repo, `src/**` + `test/**`) | **exit 0** (re-run on `e0a21b97`) |
| Unit suites (16 unique / 159 tests): credential-format, identity-eligibility ×2, precondition codes, push route-policy, FCM provider, migration inventory, environment inventory, arena21 route policy, claim-transaction, 6 customer-auth/login suites | **PASS** — batches 10/107, 6/52, 7/57 |

| Batch (run on `e134c3ee`, real PostgreSQL 18.4, disposable cluster, own database per suite) | Suites | Tests | Result |
|---|---|---|---|
| Migration chain from empty (all 195 migrations, chain order by numeric prefix) | `migration-chain` | 20 | **PASS** |
| A088 session semantics (expiry vs revocation) | `a088-session-semantics` | 4 | **PASS** |
| A088 expiry → sign-in → reconcile HTTP chain | `a088-session-expiry-recovery` | 7 | **PASS** |
| Baseline credential rotation HTTP (6-digit passcode) | `v1-agent-credentials-01` + `a21-agent-app` + `a7-agent-authentication-http` | 50 | **PASS** |
| Agent money paths | `a15-agent-cash-to-cash` + `a16-agent-cash-to-cash-claim` | 122 | **PASS** |
| | `a13-agent-cash-in` | 38 | **PASS** |
| | `a14-agent-cash-out` | 36 | **PASS** |
| Agent lifecycle / funding / notification migration upgrade | `a19`, `a20`, `a8`, `h04-h06`, `notification-migration-upgrade-01`, `notification-registry` | 81 | **PASS** |
| Migration upgrade (consolidation) | `arena5-consolidation-migration-upgrade` (+ `a20` re-run) | 4 (batch 27 incl. a20) | **PASS** |
| Arena 22 push HTTP / self-registration / audiences / STAFF_WEB guard | 4 suites | 67 | **PASS** |
| Arena 22 push notifications / retry scope / reassignment matrix / customer-client e2e | 4 suites | 80 | **PASS** |
| Arena 22 workforce push (send, dispatch, dispatch-authorization, governed, concurrency) | 5 suites | 55 | **PASS** |
| Customer credentials / PIN security / privacy retention / customer app / customer notification | `v1-customer-credentials-01` 13, `privacy-retention` + `v1-customer-05-transaction-pin-security` 43, `a23-customer-app` 25, `a24-customer-transaction-pin-hardening` 19, `arena21-customer-notification` 4 | 104 | **PASS** |
| Migration upgrades: stage8, stage10, banking-reconciliation, 0804-owner-authority, identity-renumber | 5 suites | 17 + 13 + 4 + 6 + 6 = 46 | **PASS** |

**Deduplicated totals across all batch logs: 41 unique integration suites, 714 tests, all passing.**
(The earlier "30 suites / 576 tests" was the first pass, before the customer-auth and later
migration-upgrade suites were added.) Per-batch run as separate processes to stay inside this
sandbox's memory; the batch logs are the machine record. Full detail and remaining gaps:
`BACKEND-RECONCILIATION-CANDIDATE-REVIEW.md`.

**Environment note (recorded, not hidden):** one combined batch was killed by the sandbox OOM
killer (`exit 137`); its suites (`a13`, `a14`, `a15`+`a16`) were each re-run alone with
`--max-old-space-size=3072` and passed — 38, 36 and 122 tests. That is a memory limit of this
2-vCPU / 4 GB sandbox, not a test failure. Two stale migration-template databases left by killed
batches were dropped; no test databases remain.

**What this does NOT establish:** the full repository suite was not run in one pass (it is known to
OOM here); only the listed suites. No device, FCM or provider was activated. No assertion is made
that the candidate is a "complete acceptance candidate" beyond the contracts listed — it is a
local reconciliation candidate that passed the checks above.

## 4. Nothing else changed

- No Admin Web or Customer implementation was taken into the reconciliation candidate.
- No merge into any shared branch, no deployment, no activation, no distribution.
- The main branch `arena/843c38d0-monienaija` HEAD is a local documentation tip (`0982238b`); only
  documentation commits above the pushed tip `354a0459`. The only new remote ref in this round is
  `handoff/agent3-test-apk` @ `9e3b6b88`; the candidate ref is not on any remote.
- **All 32 native Android checks remain NOT PERFORMED (0 passed).**
