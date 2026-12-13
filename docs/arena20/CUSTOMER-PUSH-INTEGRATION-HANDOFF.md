# Arena 20 — Customer Push Integration Handoff (sanitized)

Date: 2026-12-13 · Branch `arena/3be49e6b-monienaija` (base
`4e30e508ce405fdf19986cebc0d8f8ba6e1f440e`, working tree `8322d2a4`,
uncommitted). No push, merge, deployment, capability grants, PUSH activation,
or APK distribution. Bank identity/saving work and Arena 23 credential
contracts preserved untouched this cycle.

**Status: source transport BLOCKED.** Arena 22's Customer push source revision
could not be obtained through the authorized channels (GitHub or workspace).
Per instruction, no implementation was recreated; source-independent planning
below is complete and ready to execute the moment the source arrives.

## 1. Coordination record — channels checked, exact results

| Channel / check | Result |
|---|---|
| `git fetch origin arena/b27181af-monienaija` | `fatal: couldn't find remote ref arena/b27181af-monienaija` |
| `git ls-remote origin` (all refs, 300 total) | 0 matches for `b27181af`, `push`, or `customer-push` |
| GitHub API `matching-refs/heads/arena/b27` | `[]` |
| GitHub API `commits?sha=arena/b27181af-monienaija` | **HTTP 404 — ref does not exist on `shyne240/monienaija`** |
| `gh pr list --state all` (incl. search "Arena 22"/"push") | No Arena 22 pull request exists |
| Full-history scan of every ref for `apps/customer-mobile/src/services/push-notifications.ts`, `push-identity.ts`, `PushNotificationBridge.tsx` | **Never present in any reachable commit** |
| `origin/main`, `origin/arena/5-main-web-integration` trees | No push files (mobile or server) |
| Repository forks | None |
| Drive folder "Arena 20/22 shared root" — 30 items incl. all `ARENA 22` docs | Reports, contracts, plans only — **no patch, zip, source file, or changed-file manifest** |
| Workspace `docs/arena20/handoff/` | Only Arena 23 credential handoffs; no Arena 22 artifacts |

Arena 22's published reports name the branch
`arena/b27181af-monienaija` (Round 7 head: `e058cd2` + that round's commits,
base `aa6e706`) and the repository URL
`https://github.com/shyne240/monienaija/tree/arena/b27181af-monienaija`.
That ref is not published — consistent with the handoff statement that its
changes are unpublished.

## 2. Precise missing artifacts (the blocking register)

Until each item is delivered through GitHub or the workspace, integration,
contract-test execution, and client verification cannot proceed:

1. **Git ref `arena/b27181af-monienaija`** (Round 7 head `e058cd2` + follow-up
   commits) — the single source transport for everything below.
2. **Client reference implementation**: `apps/customer-mobile/src/services/
   push-notifications.ts` (Round 7 binding-contract implementation),
   `push-identity.ts`, `PushNotificationBridge.tsx`, plus the five pre-existing
   `__tests__/push-*.test.*` files.
3. **Client contract tests**: `apps/customer-mobile/__tests__/
   push-binding-contract.test.ts` (13 named tests) and
   `test/arena22-customer-client-e2e.integration.spec.ts` (8 tests).
4. **Changed-file manifest**: `docs/ARENA22-PUSH-FILE-BOUNDARIES.md`.
5. **Repository contract copy**: `docs/ARENA22-NATIVE-BINDING-CONTRACT.md`
   (Drive copy available — see §3).
6. **Diffs to shared files**: `secure-storage.ts` (setDurable/getDurable
   version used by their client — note: my checkout already exposes
   `setDurable`/`getDurable`), `store/auth-store.ts` (logout retirement of the
   binding secret), `package.json` (notification dependency), `app.json`
   (Expo push config).
7. **Server stack** (if the e2e contract tests are to run in this repo):
   `POST|GET|DELETE /customers/me/push-tokens`, dispatch/authorization pieces,
   the seven migrations referenced in Arena 22's corrected handoff, the
   ProductionReadiness head-marker advance, and the `arena22-*` integration
   suites (12 suites / 191 tests).

## 3. Available contract artifacts (published by Arena 22 for relay)

These are contract documents, not source; planning below is built on them:

- Native installation-binding contract (FINAL server side; relay to Arena 20 +
  Arena 3): `https://docs.google.com/document/d/1yrCN730Rkv1N8PBX7KFsND7Qvk6EuAUsShc7wStQRgs/edit`
- Corrected handoff report (four-case recovery, capability table, evidence
  list): `https://docs.google.com/document/d/15PrGBulz9UNFTUKn8Oskv_lMCoVRn83OrZ6XxfOkKUE/edit`
- Round 7 report (client behavior table, test totals, defects fixed):
  `https://docs.google.com/document/d/13L4YVyyfnpeT4O-17nE5P-6n8xW45EaDgvq_O6pqDPg/edit`
- Installation binding secret (client storage rules):
  `https://docs.google.com/document/d/1RtxUWzUzrRfz0eFQ1DuKUAz8fF16F0DH/edit`

Contract essentials recorded for planning (verbatim semantics, no code):

- `POST /customers/me/push-tokens` body: `installationId` (UUID v4, keystore
  persisted, stable per install), `token` (FCM), optional
  `appVersion/deviceModel/locale/bindingSecret/resetBinding`. **Never** send
  owner or scope fields — the authenticated principal is the owner.
- Response branching on `bindingSecretIssued` (a secret → persist durably;
  `null` + no stored secret → one explicit `resetBinding: true` recovery;
  `null` + stored secret → keep, disclose nothing). `resetBinding` is
  recovery-only, never an ordinary refresh.
- Four failure cases (a–d) with the decision procedure and their pinning tests
  13b–13h; cross-owner 409 `PUSH_INSTALLATION_BINDING_UNPROVEN/_INVALID` is
  terminal (support case, never a retry loop, never regenerate installationId).
- Logout: `DELETE …/push-tokens` with reason `USER_LOGOUT` before discarding
  the session; retire the secret only when revocation settled or a pending
  receipt was obtained; offline logout must KEEP the secret.
- Storage: expo-secure-store bearer secret — explicitly NOT hardware-bound;
  never logged; never in memory fallback.

## 4. Reconciliation plan (ready to execute on source arrival)

Rule: **apply Arena 22's Customer-push file diffs onto this working tree —
never a history merge** (their base `aa6e706` vs this branch's base
`4e30e508`; merge is prohibited regardless).

Expected change set (from the contract docs' file references):

| File | Expected change | Protection rule |
|---|---|---|
| `apps/customer-mobile/src/services/push-notifications.ts` | NEW or replaced by their reference implementation | Bring theirs wholesale; it does not exist here |
| `push-identity.ts`, `PushNotificationBridge.tsx`, five `push-*.test.*` | NEW | Bring theirs wholesale |
| `__tests__/push-binding-contract.test.ts` | NEW (13 tests) | Bring theirs verbatim |
| `services/secure-storage.ts` | Their setDurable/getDurable revision | **3-way diff**: my copy already has `setDurable`/`getDurable` — reconcile hunks, never drop the durable contract comment or fallback semantics |
| `store/auth-store.ts` | Logout retires binding secret | **CREDENTIAL SCOPE (Arena 23)** — apply only push hunks; every Arena 23 hunk must survive; re-run the Arena 23 patch replay (16/16) after integration and report any file whose hash manifest must be re-recorded — re-recording requires explicit owner approval |
| `services/api-client.ts` | Any push endpoint helper | Same credential-scope rule as auth-store |
| `package.json` / `app.json` | Notification dependency + Expo config | Additive only; verify no version drift of existing deps |
| Screens / navigation | None expected ("No screen is redesigned") | Any screen diff is a red flag — stop and report |
| My edited surfaces (`customer-beneficiary*`, `banking/*`, migrations 1400/1401, controllers) | **No overlap expected** | Assert zero diff on these paths after integration |
| Server stack (item 7 of §2) | Separate decision | Integrate only if the e2e contract suite is to run here; seven new migrations + readiness-marker advance must be reviewed against my migration provenance (1300–1401 range) before any run |

Acceptance of the integration: `tsc`/`eslint`/`prettier` clean; Arena 23
credential replay 16/16; bank-identity isolated suite still 33/33; Customer
regression subset green (§6).

## 5. Preservation guards (must remain byte-stable through integration)

| Approved item | Guard files / tests |
|---|---|
| Approved UI (no redesign) | `src/screens/**` (all), `src/theme/**`, `src/components/**` — any diff beyond the named push files halts integration |
| Six-digit login passcode | `screens/unauthenticated/LoginScreen.tsx`, `__tests__/login.test.tsx` (+ `registration.test.tsx`, `credential-recovery.test.tsx`) |
| Four-digit transaction PIN | `screens/authenticated/TransactionPinScreen.tsx`, `__tests__/transaction-pin.test.tsx` |
| Startup GIF | `screens/unauthenticated/SplashScreen.tsx`, `__tests__/splash-screen.test.tsx` |
| Pending-operation recovery | `services/pending-transfer.ts`, `services/pending-bank-withdrawal.ts`, `services/transfer-view.ts`, `screens/authenticated/TransferStatusScreen.tsx`, `__tests__/bank-withdrawal-recovery.test.tsx` (+ transfer suite) |

## 6. Verification matrix for handoff point 3 (executed once source arrives)

| Point-3 item | Proof source (Arena 22 named tests / my suites) | Status |
|---|---|---|
| Durable installation/binding-secret storage | push-binding-contract "Persistence" test (DURABLE, not degrading setter) + review that no path stores the secret in memory | PENDING SOURCE |
| Registration responses | "required fields", "stable identity", "idempotence" (ALREADY_REGISTERED keeps secret) | PENDING SOURCE |
| Retries / reset | 13b (lost response), 13c (null, no disclosure), 13d (reset replaces, old dies), 13e (stranger refused, victim untouched), 13f (lost reset recoverable), 13g (ten retries, digest byte-identical), 13h (storage failure) | PENDING SOURCE |
| Token rotation | write-then-delete on rotation; rotation timestamp recorded; handover rotates verifier (12b replay refused, 12d one winner) | PENDING SOURCE |
| Logout | retire only when settled/pending receipt; offline logout KEEPS secret; e2e "logout revocation retires the destination" | PENDING SOURCE |
| Account switching | handoff: present the installation's stored secret on account switch; server reason `ACCOUNT_SWITCH` exists — client call site lives in `auth-store` (credential scope → careful hunk) | PENDING SOURCE |
| Safe notification navigation | Their scaffolding "handles navigation/foreground presentation"; five `push-*.test.*` supposedly cover it — **detail not present in any published Drive doc** → request the navigation expectations (routes a notification may open, and the refusal list) from Arena 22 as a supplementary artifact | GAP — request filed |

## 7. Targeted test plan for handoff point 4 (no broad reruns)

On source arrival, in bounded batches: (1) `push-binding-contract` (13), (2)
their e2e `arena22-customer-client-e2e` (8) if the server stack is integrated,
(3) affected Customer regressions: `login`, `registration`,
`splash-screen`, `transaction-pin`, `auth-store`, `credential-recovery`,
`bank-withdrawal-recovery`, `transfer*`, `saved-beneficiaries`,
`quoted-send-money`, plus the Arena 23 credential-compat suite (6), (4) bank
identity isolated suite (33) as the preservation check for the completed v2
work. Static gates: tsc/eslint/prettier.

## 8. Native acceptance handoff (template — no device claims)

Ready-to-attach section for the eventual native acceptance packet:
build identity (commit + dependency tree), installationId mint/persist
evidence, registration request/response trace (secret redacted), four-case
recovery walkthrough, logout/account-switch traces, notification-tap
navigation capture. **Current state: NOT VERIFIED — no handset, no device
evidence, no APK built or distributed.** The e2e suite proves client logic
against the real server; it cannot prove expo-secure-store behaviour on a
handset or FCM delivery. Handset delivery will not be claimed without device
evidence.

## 9. Other open items carried forward

- **Migration 1303 integration remains OPEN** until its exact source is
  available (unavailable in the refs inspected during verification; Arena 23
  reports it as unpublished work). Combined-lineage acceptance of
  1301 → 1302 → **1303** → 1400 → 1401 stays open; no substitute invented.
- Staff-browser (WebAuthn) protocol and capability grants are Arena 22/owner
  decisions — out of scope here; nothing granted.
- Push sending stays ungranted (`functionCode: null`), groups/bulk disabled —
  unchanged by this cycle.

## 10. Constraints honored this cycle

No push, no merge, no deployment, no capability grants, no PUSH activation,
no APK distribution, no bank execution, no broad test reruns. Bank
identity/saving verification evidence and the Arena 23 credential handoff are
untouched. No part of Arena 22's implementation was recreated.
