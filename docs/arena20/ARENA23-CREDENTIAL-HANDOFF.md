# Arena 23 — Credential handoff (passcode contract, rotation, recovery, sessions)

**Status: handoff document only — nothing here is approved, pushed, merged or deployed.**
Source stays in this authorized workspace / GitHub; **no source file is published to Drive**
(the Drive folder holds evidence screenshots and review documents only).

Scope: the login-credential / transaction-PIN contract, first-login temporary rotation,
credential recovery, and the session semantics those entail. Adjacent dirty work (N39/N40
design, O24 saved beneficiaries, transaction-history filters, KYC synthetic fixtures) is
explicitly out of scope — see §10.

---

## 1. Full source identity

| Item | Value |
| --- | --- |
| Repository (origin) | `https://github.com/shyne240/monienaija.git` |
| Session branch | `arena/3be49e6b-monienaija` (**not pushed** — push requires owner authorization) |
| Base commit (branch point of `arena/5-main-web-integration`) | `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` |
| HEAD commit of this checkout | `8322d2a4ad410d1dce20f103bdd7ef3d9d149bf6` |
| Working tree | dirty — 74 paths total; the credential-scoped subset is §2 |
| Transport artifacts (workspace, not Drive) | `docs/arena20/handoff/arena23-credential-base-to-worktree.patch` (sha256 `e272a67a70b2a311e555eaaa74c083ef34ab6b37414568080d860ef15f123ed3`) |
| … second patch | `docs/arena20/handoff/arena23-credential-uncommitted-only.patch` (sha256 `3d468c45e2a740b503ef48f3648bc0a4c681984ec54e6f93efd98ef544b3bbef`) |
| … per-file hash manifest (identity of the intended source) | `docs/arena20/handoff/arena23-credential-files.sha256` (sha256 `59b49ad849112f717d797b510c62a5b195d34c4137b6f7e980fe86e50d46eec5`; 16 files) |

The credential work is split: some hunks are **committed** on the branch (base → HEAD),
the rest are **uncommitted working-tree** changes (HEAD → worktree). The two patches carry
both parts (§11 explains which patch to use from which starting commit).

**Transport warning (corrected):** a remote checkout that contains only this branch's HEAD
**cannot** reproduce the uncommitted work — HEAD does not contain it, and this handoff
authorizes neither committing nor pushing. Until the work is committed *and* pushed (each
requires separate owner authorization), the patches plus the per-file manifest are the only
faithful transport. Even after a future push, the pushed tree must be verified against the
manifest before it is trusted.

## 2. Exact changed paths (credential scope)

`committed`/`uncommitted` = changed lines vs base/HEAD respectively.

| # | Path | committed | uncommitted | Role |
| --- | --- | --- | --- | --- |
| 1 | `src/customer-app/dto/rotate-initial-customer-credential.dto.ts` | 0 | 9 | DTO: first-login rotation (six-digit new passcode) |
| 2 | `src/customer-app/customer-app.controller.ts` | 26 | 19 | `POST /customers/credentials/rotate` (CD-12 revoke+mint), `POST /customers/me/password` (six-digit), PIN set/change (exact-4) — **also carries non-credential hunks, see §10** |
| 3 | `src/customer-recovery/customer-credential-recovery.service.ts` | 0 | 4 | Recovery `complete`: passcode `^\d{6}$`, PIN `^\d{4}$` |
| 4 | `src/customer-registration/mobile-onboarding-auth.controller.ts` | 0 | 8 | Registration `SetupDto`: PIN issuance tightened to four digits |
| 5 | `src/kyc-verification/kyc-customer-session-validator.ts` | 13 | 0 | KYC-audience session validator: synthetic test accounts allowed only for the onboarding status read; per-op re-checks unchanged |
| 6 | `apps/customer-mobile/src/screens/unauthenticated/CredentialRotationScreen.tsx` | 55 | 36 | Real rotation contract UI (`POST /customers/credentials/rotate`), honest refusal copy |
| 7 | `apps/customer-mobile/src/screens/unauthenticated/CredentialRecoveryScreen.tsx` | 25 | 95 | Recovery flow incl. dedicated `EXPIRED` step (N35) |
| 8 | `apps/customer-mobile/src/services/credential-recovery.ts` | 0 | 26 | `isRecoveryChallengeExpired`, purpose-aware `isValidNewSecret` |
| 9 | `apps/customer-mobile/src/services/api-client.ts` | 0 | 18 | Session purge uses durable storage; `ApiError.responseError` keeps server `error` |
| 10 | `apps/customer-mobile/src/store/auth-store.ts` | 0 | 84 | `rotationRequired` handling, `sessionEnded` (N39), `isHydrating` hydration gate |
| 11 | `apps/customer-mobile/__tests__/credential-recovery.test.tsx` | 0 | 133 | Recovery/EXPIRED tests |
| 12 | `apps/customer-mobile/__tests__/auth-store.test.ts` | 0 | 240 | Rotation/session/hydration tests |
| 13 | `test/v1-customer-credentials-01.integration.spec.ts` | 0 | 16 | First-credential lifecycle (real PG); fixtures now six-digit |
| 14 | `test/batch2c-session-remediation.isolated-pg.test.ts` | 0 | 8 | CD-12/CD-13 rotation/session remediation; six-digit fixtures |
| 15 | `scripts/arena20-probe-recovery.cjs` | 96 | 2 | Recovery probe helper (auxiliary) |
| 16 | `test/arena20-credential-compat.isolated-pg.test.ts` | — (new, untracked) | +393 lines | Legacy backward-compatibility regressions (6 cases) |

## 3. DTO contracts

1. **`RotateInitialCustomerCredentialDto`** (`src/customer-app/dto/rotate-initial-customer-credential.dto.ts`)
   — used by unauthenticated `POST /customers/credentials/rotate`:
   - `customerId: string` — `@IsUUID()`
   - `currentPassword: string` — `@IsString @MinLength(1) @MaxLength(1024)` — **permissive on purpose**: proves possession of the workforce-issued temporary secret, any format
   - `newPassword: string` — `@IsString @Matches(/^\d{6}$/) @MaxLength(128)` — **exactly six numeric digits**
   - Doc comment (contract): "the replacement login credential is exactly six numeric digits. The temporary current credential stays permissive (any format) so existing users are never stranded before rotation." Password fields are never logged (platform redacts).
2. **Change-password (inline contract in `customer-app.controller.ts`, `POST /customers/me/password`)**
   - `currentPassword` required, ≤1024; verified through `executionService.authenticate` (PBKDF2, lockout budget, audit, timing-safe comparison)
   - `newPassword` ≤128 and **server-authoritative** `if (!/^\d{6}$/.test(newPassword)) → 400 "newPassword must be exactly 6 numeric digits"` (replaces the old `length < 8` rule — the check is not client-only)
   - `newPassword !== currentPassword` required
3. **Recovery complete (`customer-credential-recovery.service.ts`)** — routes under the recovery controller: `GET policy`, `POST challenges`, `POST challenges/verify`, `POST complete`
   - `purpose = LOGIN_PASSCODE` → `newSecret` must match `PASSCODE_PATTERN = /^\d{6}$/` else 400 `"newSecret must be a six-digit login passcode"`
   - `purpose = TRANSACTION_PIN` → `PIN_PATTERN = /^\d{4}$/` else 400 `"newSecret must be a four-digit transaction PIN"` (**changed this round** from six to four)
   - `newSecret === confirmation` required; recovery token shape `[A-Za-z0-9_-]{43}`
4. **Registration setup (`mobile-onboarding-auth.controller.ts` `SetupDto`)**
   - `passcode` / `passcodeConfirmation`: `@Matches(/^\d{6}$/)` (unchanged — login passcode stays six)
   - `pin` / `pinConfirmation`: `@Matches(/^\d{4}$/)` (**tightened this round** from `^\d{6}$`); comment records that verification of *existing* PINs keeps the legacy 4–12 acceptance on the customer-app surface
5. **Transaction PIN surfaces (`customer-app.controller.ts`)**
   - `POST customers/me/transaction-pin` (first-time creation only): `^\d{4}$` (was `^\d{4,12}$`); refuses overwrite — "Use customers/me/transaction-pin/change"
   - `POST customers/me/transaction-pin/change`: `currentPin` stays `^\d{4,12}$` (**legacy acceptance preserved**), `newPin` `^\d{4}$` (was 4–12), `newPin !== currentPin`
   - `POST customers/me/transaction-pin/verify`: unchanged

## 4. Six-digit NEW passcode validation (server-authoritative)

Every surface that **issues or changes** a login passcode validates `^\d{6}$` on the server:

| Surface | Enforcement |
| --- | --- |
| First-login rotation | DTO `@Matches(/^\d{6}$/)` (ValidationPipe → 400) |
| Authenticated password change | controller regex before any hashing (400, not client-only) |
| Recovery `complete` (`LOGIN_PASSCODE`) | `PASSCODE_PATTERN` (400) |
| Registration setup passcode | `SetupDto @Matches(/^\d{6}$/)` |
| Client mirrors (not authoritative) | `isValidNewSecret(value, 'LOGIN_PASSCODE')` in `services/credential-recovery.ts`; `CredentialRotationScreen` |

A non-six-digit **new** passcode is rejected authoritatively on every path (regression
cases 3 and 5 of the compat suite), including `'short'` and same-as-current values.

## 5. Legacy / current-secret acceptance

- **Initial rotation `currentPassword`**: any format — staff-issued temporaries may be
  non-numeric or longer than six; it only proves possession (DTO comment; compat case 2).
- **`POST customers/me/password` current credential**: any pre-existing secret keeps
  authenticating through `executionService.authenticate`; only the *new* value must be six
  digits (compat case 6: "current-credential proof stays compatible while the changed
  credential follows the new contract").
- **Legacy login credentials** (non-numeric, longer-than-six) still authenticate unchanged
  (compat case 1) — verification/hash path not modified.
- **Transaction PINs**: existing `currentPin` accepts 4–12 digits so pre-transition PINs can
  prove knowledge and be replaced; legacy six-digit PINs still authorize and can be changed
  to four digits (compat case 4).
- **Rejection of trivial changes** stays: `new == current` → 400 on rotation, password
  change and PIN change.

## 6. Temporary rotation (first login)

1. Workforce issues a temporary credential; `POST /customers/sessions` (login) returns
   **rotation-required without a session** → auth-store sets `rotationRequired` +
   `rotationCustomerId` → `CredentialRotationScreen` (no mock/sandbox auth fallback; the
   app never mints its own tokens).
2. `POST /customers/credentials/rotate` (unauthenticated surface, CUSTOMER_LOGIN registry
   audience, no principal): controller comment records **CD-12: rotate the initial
   credential → revoke any pre-existing sessions → issue the first session**; response
   carries `accessToken`.
3. Effects asserted by `v1-customer-credentials-01` J/K/L: rotation clears
   `rotation_required`, mints the first session, **the old credential dies** (credential
   rotation invalidates sessions bound to the previous password version), and the new
   six-digit credential then logs in.
4. **Reissue**: a newly delivered temporary credential kills the prior one — rotating with
   the old plaintext → 401; with the new SMS secret → 200 (suite case "A new SMS delivered
   the NEW temporary credential; the prior one is dead").
5. **Lockout accounting on the rotation surface**: wrong `currentPassword` consumes the
   failed-attempt budget (5 attempts then locked); an unavailable/already-rotated
   credential → 401 even with the correct temporary secret; a normal post-rotation
   credential hitting the rotate surface → 403 (no second password-management path).
6. Mobile action: `auth-store.rotateTemporaryCredential(currentPassword, newPassword)` →
   real endpoint → session accepted into the store.

## 7. Recovery semantics

- Steps: `PHONE → OTP → SECRET → (EXPIRED | DONE)`. The backend answers an expired
  challenge/token with the **same generic 401 `INVALID_OR_EXPIRED` body as a wrong code**;
  the client therefore enters `EXPIRED` only when the server-issued lifetime
  (`expiresInSeconds`, recorded at issuance) has fully elapsed against the local clock —
  `isRecoveryChallengeExpired(issuedAtMs, expiresInSeconds)` **reads the clock only and
  never extends, shortens or fabricates any server-side expiry** (N35).
- Generic pre-login refusal / anti-enumeration is **settled** (owner decision): login
  refusals stay generic 401; no restriction disclosure is introduced and none will be
  re-requested. The design-specific restriction variant is recorded as unavailable under
  current policy.
- Purpose-bound new secrets: `LOGIN_PASSCODE` six digits, `TRANSACTION_PIN` four digits,
  confirmation must match (§3.3).
- `scripts/arena20-probe-recovery.cjs` is the auxiliary probe for this flow.

## 8. Session semantics

- **Rotation**: revokes pre-existing sessions and mints the first session (CD-12/CD-13,
  controller + `batch2c-session-remediation`).
- **Version binding**: sessions are bound to the credential's `password_version` — the
  KYC-audience validator SQL requires `a.password_version = s.onboarding_password_version`,
  `NOT a.rotation_required`, `NOT a.account_locked`, active credential, unexpired session,
  matching audience. Credential rotation/password change therefore invalidates sessions
  minted under the old version.
- **Surfaces**: `GET customers/me/sessions` (id, audience, status, issued/expires/last_seen/
  revoked), `POST customers/sessions/logout`.
- **KYC session validator (committed)**: synthetic test accounts are no longer rejected at
  validator level; only the onboarding-audience status snapshot read serves them in test
  environments, and every operation still re-checks eligibility itself (`identityContext`
  continues to refuse synthetic customers for availability/consent/verify).
- **Mobile lifecycle**: 401 → `purgeExpiredCustomerSession` (removes the durable auth keys;
  deliberately preserves `pending_wallet_transfer_intent:<customerId>` so an ambiguous
  transfer intent survives re-authentication) → auth-store `sessionEnded: true` → signed
  out to Welcome (N39). `ApiError.responseError` keeps the original server `error` field
  alongside the generic `code`. `isHydrating` gates the splash screen so hydration never
  flashes a false authenticated state (N40). The `LoginScreen` UI file itself is **not** in
  the patches (it mixes N40 design work) — session semantics live in `auth-store`/`api-client`.

## 9. Tests

| Suite | How to run | Recorded status in this session |
| --- | --- | --- |
| `apps/customer-mobile/__tests__/credential-recovery.test.tsx`, `auth-store.test.ts`, `login.test.tsx` | mobile jest (`apps/customer-mobile`) | **PASS** in the final mobile run: 35/35 suites, 332/332 tests |
| `test/v1-customer-credentials-01.integration.spec.ts` | `npm run test:pg` (`jest.integration.config.js`, real PG) | **No retained execution log this session**; not re-run during closeout (owner: no repeated tests without reason) — recipient baseline |
| `test/batch2c-session-remediation.isolated-pg.test.ts` | `KYC_ISOLATED_CONFIRM_DISPOSABLE=yes npm run test:pg:isolated-kyc` (disposable socket cluster, `maxWorkers: 1`) | same — recipient baseline |
| `test/arena20-credential-compat.isolated-pg.test.ts` (**new**) | same isolated runner | same — **never executed in this session**; must be run as part of baseline. Fail-closed: `assertIsolatedKycCluster()` refuses to run outside the disposable cluster |

Compat suite cases (6): (1) legacy non-numeric/longer-than-six login credentials still
authenticate; (2) staff-issued temporary still works as rotation proof and rotates to six
digits; (3) new passcodes rejected authoritatively for non-six-digit formats; (4) legacy
six-digit transaction PINs still authorize and can be changed to four digits; (5) new
transaction PINs reject non-four-digit values at issuance; (6) current-credential proof
stays compatible while the changed credential follows the new contract.

Backend unit assessment stays separately reported (STATE-PROGRESS §6): run #6 **NOT clean**
(7 failed / 325 passed / 332 suites; 9 failed / 3749 passed / 3758 tests) plus 7 isolated
reruns **all PASS** (309 tests) → effective 332/332 suites, 3758/3758 tests — the two are
never merged into a single clean run. The credential suites above are **not** unit-config
suites (the unit config ignores `*.integration.spec.ts`), so run #6 does not cover them.

## 10. Out of scope — do not take these from this checkout

The remaining ~58 dirty paths are other in-flight work, not part of this handoff:
N39/N40 design (`LoginScreen.tsx`, `SplashScreen.tsx`, `ConnectionUnavailableState.tsx`),
N07 `RegistrationScreen.tsx`, N18 `QuotedSendMoneyScreen.tsx`, O24
`SavedBeneficiariesScreen.tsx`/`TransferChooserScreen.tsx`/`BankWithdrawalScreen.tsx`,
transaction-history filters (`customer-transaction-history.service.ts` + history screens),
`kyc-synthetic-credentials.*` (KYC provider identity fixtures — not login credentials),
`customer-beneficiary-me-controller.ts`, KYC screens, and the docs/manifests under
`docs/arena20/`. Note also that `customer-app.controller.ts` (path 2) contains
non-credential hunks in the same file (history query params, transfer-detail projection);
they ride along in the patch and are labeled here so review stays precise.

## 11. How another authorized checkout obtains the exact changes (corrected recipe)

### 11.1 What each carrier can and cannot prove

- **The branch/HEAD alone cannot reproduce this handoff.** The uncommitted working-tree delta
  (14 of the 16 §2 paths carry uncommitted lines; §2's `committed`/`uncommitted` columns are
  authoritative) exists only in this checkout's working tree. A remote branch containing only
  HEAD is missing it entirely. Committing and pushing are **not** authorized by this handoff;
  if either is authorized later, the pushed tree must then be verified against the manifest
  (§11.2 step 3) before it is trusted — HEAD by itself is never the proof.
- **An empty `git diff` is not proof.** A diff compared against *this* checkout only shows
  local consistency with the current tree; it does not prove the content matches the
  *intended source*. The proof is the **per-file sha256 manifest**
  (`arena23-credential-files.sha256`), which pins all 16 files of the intended source to
  recorded hashes, plus the patch checksums, plus the isolated replay evidence in §11.3.
- **New/untracked files are included.** `test/arena20-credential-compat.isolated-pg.test.ts`
  is untracked in this checkout; both patches carry it as a new-file diff, so an applying
  checkout receives it.
- **Mixed files are never overwritten wholesale.** `customer-app.controller.ts`,
  `auth-store.ts`, `api-client.ts`, `LoginScreen`-adjacent files etc. contain hunks outside
  this handoff's scope; only the patch hunks (context-merged) may land. Whole-file copies,
  `git checkout -- <path>` from this tree, and any "just take my file" transfer are
  forbidden — they would drag unrelated in-flight work along.

### 11.2 The recipe

```bash
# 1. verify carrier integrity (must equal §1)
sha256sum docs/arena20/handoff/arena23-credential-base-to-worktree.patch \
          docs/arena20/handoff/arena23-credential-uncommitted-only.patch \
          docs/arena20/handoff/arena23-credential-files.sha256

# 2a. isolated replay from base 4e30e508 (full credential delta, incl. the new compat test):
git worktree add --detach /tmp/replay 4e30e508
cd /tmp/replay
git apply --check ../monienaija/docs/arena20/handoff/arena23-credential-base-to-worktree.patch
git apply       ../monienaija/docs/arena20/handoff/arena23-credential-base-to-worktree.patch

# 2b. OR from HEAD 8322d2a4 (only the still-uncommitted delta + the new compat test):
#     same two commands with arena23-credential-uncommitted-only.patch

# 3. PROOF: every file must match the intended-source manifest
grep -v '^#' /path/to/arena23-credential-files.sha256 | sha256sum -c -
# expected: 16 lines, all "OK" (any FAIL or MISSING = the transfer is wrong; stop)
```

`sha256sum -c` against the manifest is the acceptance test. (A subsequent
`git diff -- <paths>` against this checkout may be used as a convenience cross-check only —
it is explicitly **not** the proof, for the reasons in §11.1.)

### 11.3 Isolated replay — evidence recorded in this session

Performed2026-12-13 in detached `git worktree`s created from the stated commits (then
removed; no repository state was modified):

| Replay | Starting commit | Patch | Result |
| --- | --- | --- | --- |
| R1 | base `4e30e508ce405fdf19986cebc0d8f8ba6e1f440e` | `arena23-credential-base-to-worktree.patch` | `git apply --check` OK, apply OK, **16/16 files match the manifest** |
| R2 | HEAD `8322d2a4ad410d1dce20f103bdd7ef3d9d149bf6` | `arena23-credential-uncommitted-only.patch` | `git apply --check` OK, apply OK, **16/16 files match the manifest** |

Both carriers were thereby proven sufficient from their respective starting commits. After
applying, run the §9 suites as the baseline before any further change.

Why this is not a blind replacement: each patch carries per-hunk context for **only the §2
paths**, so hunks land by context merge (`--3way` is available as a fallback) instead of
overwriting whole files; files outside §2 are untouched by construction. Do **not** copy
files manually from this checkout, do not take anything from Drive (no source is published
there), and do not `git checkout --` over a diverged tree.

---

*Companion documents: `docs/arena20/FIXTURE-DEVIATION-RECORD.md` (round classification and
preservation failure), `docs/arena20/STATE-PROGRESS.md` (implementation assessment),
`docs/arena20/BANK-IDENTITY-SAVING-PROPOSAL.md` (PROPOSAL ONLY — unapproved).*
