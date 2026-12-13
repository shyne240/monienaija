# ARENA 20 — Customer Push Integration Results (Contract Acceptance vs Physical-Device Delivery)

Status: **local integration complete on the authorized workspace branch; contract acceptance evidenced; physical-device delivery NOT verified.**
Nothing was pushed, merged, activated, deployed, or distributed. No capability was granted.

---

## 1. Package identity and what was applied

| Item | Value |
|---|---|
| Source branch | `arena/b27181af-monienaija` (Arena 22) |
| Required package HEAD | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` |
| Verified fetched HEAD | `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971` — exact match |
| Package base | `aa6e7069` |
| Package delta | 6 commits, 119 files (`aa6e7069..1d8669d7`) — this delta ONLY |
| My branch | `arena/3be49e6b-monienaija` |
| Pre-push baseline commit | `55b1ac19` (implementation + Arena 23 credential scope preserved as it stood) |
| Push integration commit | `888f6079` (124 files, +24,494 / −250 vs baseline) |
| Push history | never pushed; no PR; no merge; no deploy |

**Scope discipline:** the merge-base diff against the package (154 files) contains unrelated
mainline traffic (Arena 21 PR #111 and other `4e30e508..aa6e7069` work) and was **not**
applied. Only the Arena 22 push delta was reconciled, file-by-file, on top of the existing
branch state. The branch was never replaced wholesale.

**Base-drift dependencies** their push code requires that are not inside the delta were
brought at exact published revisions (verified blob ids): migration `1301`
(`99a80b2c…`), `notification-defaults-v3` (`fa6a3e90…`), staff customer notification
service (`c817cd85…`), test pg-harness (`43b65dd1…`). The notification inbox
controller/service were already present with identical blobs (`6d9aff56…`, `beb49d9b…`).

**Credential scope (Arena 23, off-limits):** `customer-app.controller.ts`,
`api-client.ts`, `auth-store.ts` and `auth-store.test.ts` carry Arena 22 push hunks
alongside Arena 23's work. Verified: the baseline→integration diff for all four is
**additions only (+47 lines, zero deletions)** — Arena 23's content is byte-identical,
push hunks appended. Arena 23's own 16-file manifest verifies 12/16 hashes unchanged;
the 4 divergences are exactly the push-hunk files above. Behavioral proof:
credential-compat suite 6/6 green (in the 39/39 preservation run).

---

## 2. Migration identity reconciliation (before application)

| Check | Result |
|---|---|
| Total identities after integration | **197** |
| Duplicate timestamps | **none** |
| Chain head | `1785753602006-InstallationBindingSecret` (Arena 22's published head) |
| Arena 22 push migrations added | `1001, 1002, 2000–2006` (9) — zero collisions with existing `1000/1400/1401` |
| Arena 21 base migration | `1301` brought at verified revision (required by their notification code) |
| This branch's migrations | `1400, 1401` retained in place (never downgraded, never renumbered) |
| `1302` / `1303` | **not present** — `1302` lives on another branch; `1303` was unavailable in my inspected refs and Arena 23 reports it as unpublished work. Full combined-lineage acceptance (1301→1302→1303→1400→1401) remains **open**. |
| Production-readiness check | dynamic inventory + pinned head `2006` — `v1-release-01-production-readiness-migration-sync` PASS |
| Historical migrations | none modified; additive only |

Catalogue/inventory expectations that pin counts or tail positions were reconciled to the
197-identity chain (migration-0804, migration-inventory, arena5, banking-reconciliation,
stage8, stage10, migration-chain, migration-identity-renumber): counts 195→197 (194→196
where the test removes one identity), tail/positional assertions extended for `1400/1401`
between `2000` and `1301`.

---

## 3. Test evidence — CONTRACT ACCEPTANCE (run in MY checkout, MY installed environments)

### 3.1 Client contract tests (Customer Mobile environment, root of this workspace)

| Suite | Result |
|---|---|
| `push-binding-contract.test.ts` (the 13 client contract tests) | **13/13 PASS** |

Covers: contract fields only (no owner/scope), stable UUID v4 installation id, durable
secret persistence, ALREADY_REGISTERED repeat, failure cases (a)–(d), handover
authorization, both INSTALLATION_BOUND_ELSEWHERE branches, sign-out retirement vs
offline secret retention.

### 3.2 Applicable real-server e2e (Fastify + PostgreSQL, disposable `mn_it_*` databases)

Run `r45618e159738` — **13/13 arena22 suites, 202/202 tests, 0 failures:**

- `arena22-customer-client-e2e` (customer login/registration/logout revocation/notification navigation)
- `arena22-push-registration-http`, `arena22-push-self-registration`, `arena22-push-registration-retry-scope`
- `arena22-push-reassignment-matrix`, `arena22-push-notifications`, `arena22-push-audiences`
- `arena22-workforce-push-{dispatch,dispatch-authorization,send,concurrency,governed}` — the shipped configuration still **refuses every caller** (no capability grants; refusal verified under fully governed setup)
- `arena22-staff-web-guard`

### 3.3 Affected backend regressions (disposable PostgreSQL)

Targeted set = migration + notification + h04-h06 suites (23 files).

- **Run 1** `r96626f91ab89`: **18 passed / 5 failed** — all five failures were
  catalogue/positional expectations unaware of this branch's `1400/1401`
  (MIGRATION_CATALOGUE ×6, ASSERTION ×3 across the five files).
- Reconciliation: inserted the pair into expected identity lists, exclusion lists, and
  shifted `at(-N)` tail positions by +2; counts extended where subsets are pinned.
- **Run 2** `r433ef5ce3563`: **4 passed / 2 failed** (remaining ordering/filter lists).
- **Run 3** `rdd15a4b5f49f`: **2/2 passed.**
- **Final state: all 23 files green.** (Failed bulk run and isolated re-runs reported
  separately, per standing rule.)

Plus affected unit tests: `migration-inventory`, `environment-inventory`,
`customer-app.login`, `h04-h06-event-map` → **4/4 suites, 60/60 tests PASS**.

### 3.4 Customer Mobile regression suite

- First full run: **39/41 suites pass** (398/405) — two failures diagnosed:
  1. `push-logout.test.ts` (Arena 22's new suite) mocked only the non-durable storage
     verbs; this tree's auth store clears session keys through the durable API
     (credential-scope contract). Fix: mock aliases `getDurable/setDurable/removeDurable`
     onto the same spies (test-side only).
  2. `auth-store.test.ts` latch test settled the revoke call synchronously; Arena 22's
     logout now awaits push-retirement before the revoke call. Fix: drain the microtask
     queue before settling (test-side only; the push-before-session-clear order is their
     documented contract and was kept).
- Clean re-run: **41/41 suites, 405/405 tests PASS.**

### 3.5 Preservation checks

| Check | Result |
|---|---|
| Bank identity + saving + credential-compat (isolated disposable PG) | **39/39 PASS** |
| Guard screens (six-digit passcode, four-digit PIN, startup GIF, credential screens) vs baseline | **byte-identical (no diff)** |
| Pending-operation recovery services vs baseline | **byte-identical** |
| Arena 23 credential manifest | 12/16 hashes OK; 4 divergences = push-hunk files only, **zero deletions** (see §1) |
| Static | backend `tsc`=0, mobile `tsc`=0, prettier clean, eslint clean on all changed files (2 pre-existing warnings in `api-client`; 9 pre-existing errors in untouched bank-withdrawal files, unchanged vs baseline) |
| Migration run on disposable DB | pending→applied, head `2006`, readiness sync PASS |

---

## 4. PHYSICAL-DEVICE DELIVERY — NOT VERIFIED (reported separately, as required)

- No handset, no APK, no Expo build, no FCM console, no real push receipt.
- `NOTIFICATION_PUSH_PROVIDER` defaults to `none` (fail-closed); `console` is a
  non-production simulation only and is rejected in production; `managed` requires a
  governed encrypted service account. **No provider was activated.**
- Contract acceptance in §3 must not be read as device delivery.

---

## 5. Boundaries kept and remaining gaps

- No push, no merge, no deploy, no APK distribution, no capability grants, no PUSH activation.
- Approved screens, six-digit passcode, four-digit transaction PIN, startup GIF,
  credential contracts, bank identity/saving, pending-operation recovery — all preserved.
- Migration 1303 integration stays **open** (unavailable in inspected refs; Arena 23
  reports it as unpublished work). Combined-lineage acceptance (1301→1302→1303→1400→1401)
  stays **open**.
- Not executed this cycle (unchanged, no recorded result): `v1-customer-credentials-01`,
  `batch2c-session-remediation`. Capture harness not re-run (no specific reason).
- Source, patches, and full diffs remain in the authorized workspace/GitHub only —
  this document is the sanitized publishable summary.
