# ARENA 22 — Source Handoff

**Round 9 · sanitized handoff summary and verification evidence**
Date: 2026-12-11 · Branch: `arena/b27181af-monienaija` · Status: handoff complete, integration not started

This document is the sanitized summary. The source itself travels as a Git bundle, not through
Drive and not through this document. Ownership, status, and the exact identity of the delivered
commits are recorded below.

---

## 1. Delivered identity

| Item                                 | Value                                                      |
| ------------------------------------ | ---------------------------------------------------------- |
| Base commit (prerequisite)           | `aa6e706907fa42614e6367f40f8ed5daaa89dcfd`                 |
| Source head (round 8 implementation) | `4d9874bd2154b7812b7230875817d215ac5d5c49`                 |
| Source head tree                     | `d6988822cd3e514a1cd8b046039e0eb212f5ffc6`                 |
| Package head and tree                | `MANIFEST.txt` beside the bundle (authoritative)           |
| Commits: implementation              | `5fbb3e7e`, `55d2c8f0`, `4d9874bd`                         |
| Commits: documentation               | the handoff record and its alignment; no source change     |
| Branch                               | `arena/b27181af-monienaija`                                |
| Working tree at handoff              | clean, 0 changes                                           |
| Repository history                   | full, 1,642 commits at the round 8 head, no shallow marker |
| Changed files base→source head       | 118 (68 added, 50 modified)                                |

The commits, in order:

1. `5fbb3e7e` — restore the rounds 6–7 push notification surface after a branch reset.
2. `55d2c8f0` — fail-closed STAFF_WEB registration guard, plus its 11-test regression suite.
3. `4d9874bd` — round 8 report: guard results, per-client table, published references.
4. Documentation commits — this handoff record and its alignment. They change no source, test, or
   migration; the diff from `4d9874bd` to the package head touches only the handoff document.

No push, merge, or deploy was performed. The branch exists only in the authoring workspace.

---

## 2. Transport

**Artifact:** `arena22-base-to-head.bundle` — incremental Git bundle.
**Size, SHA-256 and package head:** recorded in `MANIFEST.txt` and `SHA256SUMS.txt` beside the
artifact. Those files are written after the bundle is built and are authoritative; quoting the
values inside this tracked document would go stale on the next documentation commit.
**Location:** `audit-artifacts/arena22-preservation/handoff/` in the authoring workspace
(git-ignored, therefore never committed and never in Drive).
**Restore instructions:** `RESTORE.md`, same directory. **Checksum file:** `SHA256SUMS.txt`.

The bundle carries the three commits **and their ancestry**, and it declares the base commit as a
required prerequisite. A bundle covering the whole repository history is 321 MB and cannot be
transported, so the incremental form is the one that was chosen and verified.

### Transport blocker — reported as required

The bundle is a file in the authoring workspace. **There is no mechanism by which this workspace
can hand a file to another chat session.** Arena 20 and Arena 3 each run in their own isolated
sandbox; a workspace path in this session is not addressable from theirs, and Drive is explicitly
barred from carrying source. So the bundle is produced and verified, but its delivery to those
sessions is **not achieved by this workspace**.

Two routes remain, and one of them needs authorization this workspace does not hold:

- **Route A — push authorization (not granted).** Push `arena/b27181af-monienaija` to the shared
  remote so the other sessions can fetch it. The exact ref that would need push authorization is:
  `refs/heads/arena/b27181af-monienaija` at the package head from `MANIFEST.txt`, pushed to
  `origin`, i.e. `git push origin arena/b27181af-monienaija`. This was **not** done: pushing was
  explicitly out of scope for this round.
- **Route B — artifact upload by the operator.** Download
  `audit-artifacts/arena22-preservation/handoff/arena22-base-to-head.bundle` from this workspace
  through the Arena file interface and upload it to a location the other sessions can reach,
  verifying it against the SHA-256 above.

Until one of those happens, Arena 20's integration work is blocked for a transport reason, not a
code reason.

---

## 3. Ownership and status — corrected

| Owner / surface                                | Status                                             | Basis                                                                         |
| ---------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| Customer native binding — implementation       | **Implemented and tested, in Arena 22's checkout** | 13 contract tests + 8 real-login integration tests, both green here           |
| Customer native binding — Arena 20 integration | **BLOCKED pending accessible source**              | Source exists and is verified; transport to Arena 20 is the blocker (§2)      |
| Agent native binding                           | **Not started**                                    | Server surface accepts `AGENT_ANDROID`; no agent client work has begun        |
| Staff WebAuthn                                 | **Not implemented; registration remains closed**   | STAFF_WEB registration returns 503; the WebAuthn mechanism does not exist yet |
| Physical-device delivery                       | **Unverified**                                     | No device or provider credential has been used; all runs are harness-level    |

The correction that matters most: the customer implementation is **tested in this checkout**, not
integrated into Arena 20's application, and the reason it is not integrated is that the source has
not been transported — nothing about the code is known to be wrong.

---

## 4. What is actually implemented

### 4.1 Customer native binding

Server surface `/customers/me/push-tokens`, resolved through the existing route-policy registry
(`customers/me` → CUSTOMER SELF). No new authorization concept was introduced, and a token row is
a delivery destination, never authority.

| Method   | Path                                                 | Purpose                                                                        |
| -------- | ---------------------------------------------------- | ------------------------------------------------------------------------------ |
| `POST`   | `/customers/me/push-tokens`                          | register / refresh / rotate this installation's token                          |
| `GET`    | `/customers/me/push-tokens`                          | list the caller's own live registrations, masked                               |
| `DELETE` | `/customers/me/push-tokens`                          | revoke by installation id (`USER_LOGOUT`, `ACCOUNT_SWITCH`, `SESSION_EXPIRED`) |
| `POST`   | `/customers/me/push-tokens/pending-revocation`       | issue a receipt before an offline logout                                       |
| `POST`   | `/customers/me/push-tokens/pending-revocation/claim` | redeem the receipt after reconnecting                                          |

**Request contract** (`RegisterPushTokenDto`). Deliberately no owner, no scope, no customer id:
the owner is the authenticated principal.

| Field            | Rule                                                               |
| ---------------- | ------------------------------------------------------------------ |
| `installationId` | required, UUID v4, client-minted, keystore-persisted               |
| `token`          | required, 20–4096 chars, `^[A-Za-z0-9_:.-]+$`, never echoed back   |
| `appVersion`     | optional, 1–64 chars                                               |
| `deviceModel`    | optional, 1–120 chars                                              |
| `locale`         | optional, `^[a-z]{2}(-[A-Z]{2})?$`                                 |
| `bindingSecret`  | optional, 32–256 chars, `^[A-Za-z0-9_-]+$`; proof of handover only |
| `resetBinding`   | optional boolean; explicit same-owner recovery only                |

`DELETE` takes `{ installationId, reason? }`. The session id is taken from the validated
principal, never from the body.

**Response contract.** `bindingSecretIssued` is returned exactly once — on creation, on a
successful handover, and on an explicit `resetBinding`. `null` means "a verifier exists and this
request did not replace it; keep the one you have". It never appears in reads, logs, or
notification payloads.

**Refusal codes.**

| Code                                 | Status | Meaning                                                                               |
| ------------------------------------ | ------ | ------------------------------------------------------------------------------------- |
| `PUSH_INSTALLATION_BINDING_UNPROVEN` | 409    | cross-owner handover attempted without a valid installation secret; nobody is evicted |
| `STAFF_WEB_BINDING_NOT_AVAILABLE`    | 503    | any STAFF_WEB registration, while WebAuthn binding is unimplemented                   |

**Lifecycle semantics.** One live row per installation (partial unique index), so token rotation
updates the row in place instead of leaving a stale deliverable token behind. Cross-owner
reassignment requires the installation secret, is completed inside one transaction, and clears the
previous verifier in that same transaction — which is what makes a handover secret single-use. The
FCM token is never accepted as proof of handover. Revocation is a timestamp plus a required reason,
never a delete, so the record of who was addressable survives. The raw token is never logged,
projected, or returned; reads expose a mask.

**Client-side lifecycle** (`apps/customer-mobile/src/services/push-notifications.ts`): register on
sign-in, refresh on token change, reset on a lost secret, revoke on logout and on account switch,
and a pending-revocation receipt for the offline-logout case so the app never retains an access
token purely for cleanup. Storage is split so that only the binding secret lives in durable
storage.

### 4.2 Tests for the customer contract

| Suite                           | Path                                                           | Count | Result                                            |
| ------------------------------- | -------------------------------------------------------------- | ----- | ------------------------------------------------- |
| Binding contract (client)       | `apps/customer-mobile/__tests__/push-binding-contract.test.ts` | 13    | 13/13 green in authoring checkout                 |
| Real-login integration (server) | `test/arena22-customer-client-e2e.integration.spec.ts`         | 8     | 8/8 green, and 8/8 again in the restored checkout |

The 13 contract tests cover: exact contract fields with no owner or scope; a stable client-minted
UUID v4 installation id; the secret persisted in durable storage; unchanged repeat registration
reported as `ALREADY_REGISTERED` with the secret kept; four failure paths (lost initial response,
secure-store write failure, handover succeeded but new secret lost, lost reset response); the
stored secret presented on a later registration; `INSTALLATION_BOUND_ELSEWHERE` on both an
unproven and a rejected-secret 409, with no retry and no reset; and secret retirement on sign-out
in both the settled and the nothing-settled case.

The 8 integration tests exercise the same contract against real HTTP and a real database, including
that a client-supplied scope or owner field is rejected, and that a revoked destination's secret
stops being usable.

### 4.3 Safe notification navigation

Navigation is derived from a **closed allowlist**, never from the payload. Targets are
`TRANSACTIONS`, `TRANSACTION_DETAIL`, `SUPPORT`, `KYC_STATUS`, `INBOX`. Anything else, or a missing
target, lands on the notification inbox — never on an arbitrary route.

| Condition                                        | Decision                                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| not signed in                                    | drop, `UNAUTHENTICATED`; inbox reachable the normal way after login                                 |
| registration link does not match the current one | drop, `STALE_REGISTRATION` (a leftover from an earlier account cannot push a route)                 |
| unknown or missing target                        | navigate to inbox, `UNKNOWN_TARGET`                                                                 |
| bounded reference only                           | `TRANSACTION_DETAIL` gets a reference matching `^[A-Za-z0-9._:-]{1,64}$`, as a route parameter only |

Only a user interaction opens the app; a background delivery never navigates. The destination
screen re-reads the authoritative record from the API after authentication and authorization, so
nothing in a payload can establish that a payment succeeded or authorize a transaction.

Tests: `apps/customer-mobile/__tests__/push-navigation.test.tsx` and the account-switch, logout,
offline-reconnect and notification suites alongside it.

### 4.4 Server dependencies, migrations, and file boundaries

**New migrations — 9, all inside the ARENA 22 range.** Migration head at delivery is
`InstallationBindingSecret1785753602006`, and the repository holds 195 migration identities.

| Identifier      | Name                               |
| --------------- | ---------------------------------- |
| `1785753601001` | CreatePushDeviceTokens             |
| `1785753601002` | PushNotificationProviderChannel    |
| `1785753602000` | BindPushTokenToInstallationSession |
| `1785753602001` | AuthenticationSessionLineage       |
| `1785753602002` | PushPendingRevocations             |
| `1785753602003` | ExpandPushAppScopesAndAudiences    |
| `1785753602004` | WorkforcePushSendPreviews          |
| `1785753602005` | WorkforcePushMessageEvent          |
| `1785753602006` | InstallationBindingSecret          |

The migration chain is contractual: `test/migration-inventory.spec.ts` asserts order, that no
published identifier is renumbered or duplicated, and that the chain ends at the expected identity.
It passes at head.

**Changed-file boundaries (118 files base→head).**

| Area                      | Files | What changes                                                                                                                                                     |
| ------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/notification/**`     | 28    | push device-token service, three token controllers, FCM and console providers, payload builder, DTOs, defaults v4, dispatcher/worker/registry/encryption changes |
| `src/migrations/**`       | 9     | the nine migrations above                                                                                                                                        |
| other `src/**`            | 8     | app module wiring, route-policy registry, environment config, customer-app controller/module, session entity + service, production readiness                     |
| `test/**`                 | 31    | push, customer, staff, workforce and migration suites                                                                                                            |
| `apps/customer-mobile/**` | 21    | push services, navigation, screens, bridge, hooks, store, 6 new test files                                                                                       |
| `docs/**`                 | 19    | round reports, protocol decision, native contract, handoff documents                                                                                             |
| repo root                 | 2     | `.env.example`, `.gitignore`                                                                                                                                     |

Dependency additions are confined to the notification module and the customer-mobile workspace;
the FCM provider is the only new outbound provider dependency, and it is inactive.

### 4.5 STAFF_WEB guard and its regression tests

`assertRegistrationScopeOpen(scope)` runs as the **first statement** of `registerForOwner()`, which
is the single funnel every registration path reaches — the customer controller, the agent
controller, the staff controller, and any future caller. It throws
`503 STAFF_WEB_BINDING_NOT_AVAILABLE` for scope `STAFF_WEB` and returns immediately for
`CUSTOMER_ANDROID` and `AGENT_ANDROID`.

The guard lives in the service, not the controller, on purpose: a controller-only check leaves the
service reachable, which is how guards quietly stop guarding.

Scope is deliberately narrow. Only the _browser destination_ is refused. Revocation and listing
are untouched, so a browser can always clean up after itself while registration is closed.

| Path                                      | Expected                                         |
| ----------------------------------------- | ------------------------------------------------ |
| staff POST, valid payload                 | 503 + code, **0 rows written**                   |
| staff POST with `bindingSecret`           | 503 + code                                       |
| staff POST with `resetBinding`            | 503 + code                                       |
| staff POST, malformed payload             | 503 + code (the guard is not input-dependent)    |
| staff POST, read-only workforce principal | refused at two independent layers (`403`/`503`)  |
| service-layer direct call                 | 503 + code — no caller can bypass the controller |
| staff POST, every other input valid       | 503 + code                                       |
| customer native POST                      | 201, still working                               |
| agent native POST                         | 201, still working                               |
| staff DELETE                              | 200, cleanup still possible                      |
| staff GET                                 | 200, listing still possible                      |

Suite: `test/arena22-staff-web-guard.integration.spec.ts` — **11/11**, real HTTP against real
PostgreSQL. A negative control confirmed the suite can fail: with the guard removed,
**5 failed / 6 passed**, then restored to 11/11.

Because the guard rejects the browser path, four staff fixtures in the audiences suite and three in
the self-registration suite were converted to **direct `push_device_tokens` inserts** rather than
deleted. The properties those tests assert — scope, lifecycle, eviction, masking — are independent
of how the row was created, so coverage was preserved rather than trimmed.

### 4.6 Verification totals

| Measurement                                                                                 | Result                           |
| ------------------------------------------------------------------------------------------- | -------------------------------- |
| ARENA 22 battery (17 suites)                                                                | **300 / 300 passed, 0 failures** |
| batch A (`push`/`customer`/`staff`, 8 suites)                                               | 147 passed, exit 0               |
| batch B (workforce/push-notifications/push-audiences/push-self/push-reassignment, 9 suites) | 153 passed, exit 0               |
| guard suite                                                                                 | 11 / 11                          |
| guard negative control                                                                      | 5 failed / 6 passed              |
| guard + customer e2e spot re-run                                                            | 19 / 19                          |
| restored checkout: guard suite                                                              | 11 / 11                          |
| restored checkout: customer e2e                                                             | 8 / 8                            |
| `npx tsc --noEmit`                                                                          | clean                            |
| `test/migration-inventory.spec.ts`                                                          | passes at head                   |

The battery is run as two batches. One process over the whole battery exhausts memory at about six
suites (exit 134) with zero assertion failures; the split is a harness constraint, not a code
problem.

---

## 5. Restore verification

Performed in a **separate checkout** that was proven to hold only the base commit and not to
contain the delivered commits:

| Check                                                      | Result                                               |
| ---------------------------------------------------------- | ---------------------------------------------------- |
| receiver before restore: package and source heads present? | both absent — correct baseline                       |
| `git bundle verify`                                        | okay; 2 refs at the package head; requires `aa6e706` |
| fetch from bundle + checkout                               | clean                                                |
| restored `HEAD`                                            | equals `package_head` in `MANIFEST.txt` — exact      |
| restored `HEAD^{tree}`                                     | equals `package_tree` — identical to source          |
| recorded source head `4d9874bd^{tree}`                     | `d6988822…` — unchanged by the handoff commit        |
| commits with ancestry                                      | all, base commit through package head                |
| working tree                                               | 0 changes                                            |
| files restored                                             | 5,964                                                |
| `tsc --noEmit` in restored checkout                        | exit 0                                               |
| guard suite in restored checkout                           | 11 / 11                                              |
| customer e2e in restored checkout                          | 8 / 8                                                |
| both suites in one restored run                            | 19 / 19, 2 suites passed                             |

Full procedure and commands: `RESTORE.md` beside the bundle.

---

## 6. Standing boundaries

Unchanged and still in force. Capabilities remain **ungranted**; groups and bulk are **disabled**;
**PUSH is inactive** — no provider credential has been loaded and no message has been sent to any
device. Nothing was pushed, merged, or deployed. No other owner's work was interrupted or modified.
No screens were redesigned. No distribution occurred.

---

## 7. Unexecuted checks

Recorded as unexecuted, not as passing:

1. **Customer mobile suites in the restored checkout.** `apps/customer-mobile` needs its own
   dependency tree (`jest-expo` preset); a fresh restore fails runner validation before loading any
   test. The 13 contract tests are green in the authoring checkout. Re-run requires
   `cd apps/customer-mobile && npm ci`.
2. **Unit total.** The last full unit measurement (3,919 tests across 335 suites) was taken in round
   7 and was **not re-run** in round 8 or 9. The 300-test ARENA 22 battery is the current
   integration measurement; the unit figure is quoted as a prior measurement only.
3. **Physical-device delivery.** Not attempted. Every result here is harness-level: real HTTP and
   real PostgreSQL, but no handset and no FCM credential.
4. **Arena 20 integration suite.** Not run — it cannot run until the source is transportable to
   that session (§2).
5. **Agent native registration end to end.** The server path returns 201 for `AGENT_ANDROID`, and
   that is the extent of what is tested. No agent client exists.
6. **Staff WebAuthn.** Not implemented, so nothing about it is tested beyond the registration
   refusal that keeps it closed.

---

## 8. Where the detail lives

| Document                                                      | Content                                                                                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `docs/ARENA22-ROUND8-REPORT.md`                               | guard rationale, the 11-path table, fixture-preservation table, WebAuthn lifting conditions, per-client table, unexecuted checks |
| `docs/ARENA22-STAFF-BROWSER-PROTOCOL-DECISION.md`             | user-verification REQUIRED; pre-enable conditions; the guard as the enforced state                                               |
| `audit-artifacts/arena22-preservation/handoff/RESTORE.md`     | restore procedure, commands, measured expectations                                                                               |
| `audit-artifacts/arena22-preservation/handoff/SHA256SUMS.txt` | bundle checksum                                                                                                                  |

Source, bundles, patches, and builds are **not** in Drive. Drive carries this summary and the
verification evidence only.
