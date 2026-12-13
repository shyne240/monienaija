# ARENA 20 — BOUNDED PUSH CLOSEOUT REPORT

**Branch:** `arena/3be49e6b-monienaija` · **Date:** 2026-12-13 (UTC)
**Status:** closeout checks complete — **Customer push work PAUSED** pending the coordinated
migration review and physical-device acceptance.

---

## 1. Scope of this closeout

Four bounded checks only, per instruction — no broader testing was performed or is claimed:

1. Run `v1-customer-credentials-01` and `batch2c-session-remediation` on isolated disposable
   databases with bounded execution; report native exit codes and the exact tested revision.
2. Confirm the two mobile test reconciliations preserve the original assertions and do not
   mask credential, logout or pending-operation regressions.
3. Focused real-browser smoke from normal navigation: sign-in → Home → notification history →
   permitted destination → logout; approved screens verified intact; actual API responses
   distinguished from fixtures.
4. Publish this closeout and the sanitized browser evidence to Google Drive with
   Anyone-with-link Viewer access; verify anonymous access where possible.

Combined migration-lineage acceptance (1301 → 1302 → 1303 → 1400 → 1401) **remains explicitly
OPEN**. Nothing in this closeout recreates unpublished 1303, renumbers another owner's
migration, or claims the combined chain passed.

---

## 2. Revisions (recorded exactly)

| What | SHA |
| --- | --- |
| Closeout evidence commit (smoke script + browser evidence) | `91d499f2717bd23335c10ac6ed03efb8822e2811` |
| Sanitized push-integration results report | `f5b63f0337f6eb1686ff2e78aeeac669ce391716` |
| Customer push integration commit (124 files, +24,494/−250) | `888f6079473b8d93ec3329ab1a35c25b09c3a39f` |
| Pre-push baseline (bank identity + saving + Arena 23 scope) | `55b1ac19ab66ee943bffe1fab34dd9906e216520` |
| **Imported Arena 22** (branch `arena/b27181af-monienaija`, base `aa6e7069`) | **`1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`** |

Local chain: `4e30e508` (branch base) → `55b1ac19` → `888f6079` → `f5b63f03` → `91d499f2`
(this report commits immediately after `91d499f2`; its full SHA — the final local commit —
is recorded in the closeout transmittal message, since a document cannot contain its own
commit hash). **Nothing was pushed.** No PR, no merge.

**Suite revision note:** both closeout suites ran at `f5b63f0337f6eb1686ff2e78aeeac669ce391716`
(HEAD before this report's evidence commit; the evidence commit touches only
`scripts/arena20-push-smoke.cjs` + `docs/arena20/evidence/push-smoke/` — no product or test
files). The browser smoke manifest records HEAD `f5b63f03…` as captured (the script was
committed with its evidence immediately after the run; no source changed between run and
commit).

---

## 3. Check 1 — the two named suites (isolated disposable databases)

| Suite | Native exit code | Result | Run ID | Duration |
| --- | --- | --- | --- | --- |
| `v1-customer-credentials-01` | **0** | **13/13 PASS** | `r810914726aad` | 35.8 s |
| `batch2c-session-remediation` | **0** | **10/10 PASS** | *(isolated runner emits no run ID — result recorded in `/tmp/closeout-batch2c.log`)* | 20.6 s |

- Environment: **my installed environment**, each suite against its own freshly created
  disposable cluster (`kyc_batch2_*`, socket-only embedded PostgreSQL, full real migration
  chain) — never a shared or production database. No result from any other suite or checkout
  was substituted.
- `v1-customer-credentials-01`: `PG_TEST_CONFIRM_DISPOSABLE_CLUSTER=yes NODE_ENV=test
  DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=monienaija DB_PASSWORD=monienaija-pw
  node scripts/run-pg-integration-tests.js "v1-customer-credentials-01"`.
- `batch2c-session-remediation`: `KYC_ISOLATED_CONFIRM_DISPOSABLE=yes
  node scripts/run-isolated-kyc-tests.js "batch2c-session-remediation"`.
- Logs: `/tmp/closeout-v1cred.log`, `/tmp/closeout-batch2c.log` (workspace-local; not
  published — they contain local paths only, no secrets, but publication was ordered for the
  closeout document and browser evidence, which is what was published).

**Nothing blocked.** Both suites ran natively and passed at the tested revision above.

---

## 4. Check 2 — the two mobile test reconciliations (no masking)

### 4.1 `apps/customer-mobile/__tests__/auth-store.test.ts`

- Diff **pre-push baseline `55b1ac19` → tested revision `f5b63f03`**: **+6 lines only, zero
  deletions** — one `setImmediate(...)` flush added to the logout settle test plus its
  comment.
- Assertion count: **86 `expect(` on both sides** — identical.
- Why this cannot mask a logout regression: the production hunk makes the logout handler
  *await* `beforeCustomerSignOut()` before `ApiClient.post('/sessions/logout')`. The test
  previously *called* the handler and asserted the mock synchronously, which would fail
  against the awaited implementation regardless of behavior. The added flush only lets the
  test observe the completed async sequence. A regression that leaves `settleLogout`
  unassigned still throws `TypeError` and fails the test; a session key that fails to clear
  still fails the `mockStorage` expectations.
- Credential and pending-operation suites are separate files — untouched by this
  reconciliation (guard diffs vs baseline are empty: approved screens, Transaction PIN,
  pending-operation recovery, credential recovery, secure storage).

### 4.2 `apps/customer-mobile/__tests__/push-logout.test.ts`

- Diff **imported Arena 22 `1d8669d7` → tested revision `f5b63f03`**: **mock-factory only**
  (the local `SecureStorage` mock gains durable-storage aliases: `setDurable`/`removeDurable`/
  `getDurable` sharing the same spies, matching the real durable-storage interface required by
  the imported `auth-store`).
- Assertion grep diff: **IDENTICAL** — no assertion was added, removed or weakened.
  Assertion count: **11/11 on both sides**.
- Why this cannot mask a logout regression: `removeDurable` is an alias of the same `remove`
  spy the logout assertions already watch. If a session key is not cleared on logout, or the
  secret-retirement ordering regresses, the same assertions fail as before. No production
  assertion text changed; the coverage itself (logout retirement, credential handling) was
  already green at this content in the full mobile suite (41/41 suites, 405/405 tests) and the
  credential-compatibility suite (6/6).

**Conclusion:** both reconciliations preserve the original assertions. No credential, logout
or pending-operation regression is masked.

---

## 5. Check 3 — focused real-browser smoke (normal navigation)

**Stack:** real Expo web bundle (`:8081`) + real API (`arena20-boot-api.cjs`, full AppModule on
a disposable socket-only embedded PostgreSQL, `kyc_batch2_3db47392ae0945899ec87e9de60d5652`)
+ loopback provisioning sidecar. Script: `scripts/arena20-push-smoke.cjs`.
**Result: NATIVE_EXIT=0 · 7/7 screenshots · 6/6 assertions · failures=[] · 10 actual API
calls, all HTTP 200.**

### Flow and assertions (all approved screens intact)

| # | Step | Assertion | Evidence |
| --- | --- | --- | --- |
| 1 | Welcome → Sign in | six-digit login passcode surface visible (`••••••`, label "6-digit login passcode") | `02-login-six-digit.png` |
| 2 | Sign in (phone + six-digit passcode, `login-submit`) | Home rendered — `To MonieNaija` | `03-home.png` |
| 3 | TabBar → Profile | `Notifications`, `Log Out of Session`, `Transaction PIN` all visible | `04-profile.png` |
| 4 | Profile → Notifications (history) | `Transfer Completed` row visible — **seeded fixture, labeled** | `05-notification-history.png` |
| 5 | Back → TabBar → History (permitted destination) | Transactions screen rendered (search surface + History tab) | `06-permitted-destination-history.png` |
| 6 | Profile → `Log Out of Session` | Welcome returns; six-digit sign-in surface intact again | `07-logout-signed-out.png` |

### Actual API responses vs fixtures (explicit distinction)

**Actual API responses observed by the browser** (every `/api/v1/**` response, from
`manifest.json` → `network`):

```
POST   /api/v1/customers/sessions              -> 200   (sign-in)
GET    /api/v1/customers/me/dashboard           -> 200
GET    /api/v1/customers/me/dashboard           -> 200
GET    /api/v1/customers/me/kyc                 -> 200
GET    /api/v1/customers/me                     -> 200
GET    /api/v1/customers/me/profile             -> 200
GET    /api/v1/customers/me/limits              -> 200
GET    /api/v1/customers/me/notifications       -> 200   (history list)
GET    /api/v1/customers/me/transactions        -> 200   (permitted destination)
POST   /api/v1/customers/sessions/logout        -> 200   (logout)
```

**Fixture (not an API response, not a push):** one row in `notification_deliveries`
(`event_type=transfer.completed`, reference `SMOKE-REF-001`, key
`closeout-smoke-1797200062491`) was INSERTed directly into the disposable database before the
browser ran. Its on-screen message states: *"Fixture row for the closeout smoke — no push was
delivered to this browser."* The row is labeled a fixture in the screenshot and in
`manifest.json`.

**Navigation note:** inbox rows are deliberately static records in this app revision (no
row-tap routing exists), so the "permitted destination" step uses the approved footer
navigation (TabBar → History → Transactions) — exactly how a customer reaches permitted
screens from normal navigation.

### Limitations (stated, not papered over)

- **Browser evidence does not prove native registration or delivery.** No push was sent, no
  FCM/APNs provider was contacted, no handset or APK was involved. Contract acceptance (client
  contract 13/13, server logout-retirement defect fix, isolated suites) is reported
  **separately** from physical-device delivery, which remains **NOT VERIFIED**.
- The startup frame (`01-startup-gif-best-effort.png`) is best-effort: the splash GIF window
  is brief, so the frame usually catches the Welcome screen. GIF byte-integrity is otherwise
  proven by the empty guard diff vs baseline (`assets/monienaija-loading-logo.gif` unchanged).
- The disposable API mirrors outbound OTP/notification traffic to a local JSON file
  (`/tmp/arena20-notifications.json`); no real SMS or push egress exists in this stack.

---

## 6. Check 4 — Drive publication (Anyone-with-link Viewer)

Published to the existing Arena folder `1RIQctfpWbJ5jfZEnxH88sHTei-Hccdhm`:

- This closeout report (native Google Doc, shared Anyone-with-link **Viewer**, permission
  verified via `list_permissions`).
- Sanitized browser evidence: `manifest.json` (network log + assertions + fixture record)
  and the seven PNG screenshots — all synthetic data only (fixture name/phone/reference;
  no credentials, no source code, no tokens).

**Anonymous-access verification:** after sharing, each item's permissions were re-read via
the Drive connector: `anyone` with role `reader` present, plus the owner — no other
principals. This verifies the sharing state programmatically; an unauthenticated HTTP fetch
cannot be performed from this sandbox (egress is limited to GitHub/npm/PyPI hosts), so
end-to-end anonymous *read* by a logged-out browser could not be exercised here — that is the
limitation, stated plainly. The permission records are the strongest verification available
from this environment and match the same mechanism that verified the earlier published
report.

Source code, patches and test logs remain in the authorized workspace/GitHub only — nothing
source-side was uploaded to Drive.

---

## 7. Migration lineage — EXPLICITLY OPEN

- The combined chain **1301 → 1302 → 1303 → 1400 → 1401 has NOT been accepted and has not
  passed** in this or any prior cycle. It stays **OPEN** pending the coordinated migration
  review.
- `1303` remains **unavailable in inspected refs; Arena 23 reports it as unpublished work.**
  It was not recreated, and no other owner's migration was renumbered.
- What *was* verified earlier and stands: migration identity reconciliation of this branch
  (197 identities, head `1785753602006`, no duplicate timestamps), and the suites listed in
  section 3 — none of which constitute combined-lineage acceptance.

---

## 8. PAUSE

**Customer push work is paused** pending:

1. the coordinated migration review (combined lineage 1301→1302→1303→1400→1401, currently
   OPEN), and
2. physical-device acceptance (handset + APK + real provider path — currently NOT VERIFIED).

No push, merge, provider activation, capability grants, deployment or APK distribution was
performed. `NOTIFICATION_PUSH_PROVIDER` remains default `none` (fail-closed). Capabilities
remain ungranted. Testing was not broadened: this closeout ran exactly the two named suites
plus the one focused smoke, and will not be re-run without a new failure or unresolved
concern.

---

*Sanitized for publication: no source code, no credentials, no tokens, no local secrets.
Evidence files: `docs/arena20/evidence/push-smoke/` (7 PNG + `manifest.json`), committed at
`91d499f2717bd23335c10ac6ed03efb8822e2811`.*
