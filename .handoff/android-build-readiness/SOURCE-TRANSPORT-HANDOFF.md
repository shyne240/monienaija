# Arena 3 — Bounded source-transport handoff for the Agent App build

Sanitized transport plan. **Executed:** the authorized push of `refs/heads/handoff/agent3-test-apk`
@ `9e3b6b8844039561b51b32d47763f78e43d05b52` is on `origin` (one new ref, exact SHA, no force; see
`TRANSPORT-AND-RECONCILIATION-EXECUTION.md`). Nothing else was pushed. Only this sanitized summary
goes to Drive. No secrets, signing material or APKs.

## 1. Why the branch diff is NOT one Agent-only handoff

The branch diff contains **shared backend and documentation** work, so "all 78 commits" is not an
Agent-API transport unit. Assessed against the already-pushed upstream tip
`origin/arena/843c38d0-monienaija` = **`354a0459aac4c64b528fc98950901ad392dbed95`** (the branch stood
65 commits ahead of it when this inventory was measured at `19c5bdb6`; later documentation-only
commits sit above that and change no app, source, test or config file), and against the base `c1274bca`
(78 commits ahead of base).

### Area inventory (measured at `19c5bdb6`, 65 commits since the pushed tip)

| Area | Files changed | Notes |
|---|---:|---|
| `apps/agent-mobile/**` | 107 | 61 `src`, 30 `__tests__`, 5 `scripts`, 3 `fixture`, `App.tsx`, `app.json`, `eas.json`, `package.json`, `package-lock.json`, `tsconfig.json`, `A088-RECOVERY.md`, 1 asset |
| `.handoff/**` | 115 | Evidence, checklists, handoffs; Drive candidates |
| `src/**` + `test/**` + root build | 21 | **shared/backend** — see §2 |
| `docs/**` | 0 | — |

### The app is self-contained (no backend dependency at build time)

- `apps/agent-mobile` has its own `package.json` **and** `package-lock.json`; the root has **no
  `workspaces`**. No `file:`/workspace references.
- All app imports resolve inside `apps/agent-mobile`. No relative path escapes the app directory.
- `tsconfig.json` extends `expo/tsconfig.base` only.

So the Agent App can be compiled **from `apps/agent-mobile/**` alone**; the shared backend files are
not compile inputs. They are still in the diff and must be kept out of an Agent-only transport.

### How the two kinds of change can be separated

Every commit can be split by path: `apps/agent-mobile/**` is Agent-only; `src/**`, `test/**`, root
`package.json`, `eslint.config.mjs` are shared/backend. The backend changes that arrived with this
branch are not required to *build* the app, but they **are** required to *run* the baseline backend
that supports `A086`/credentials (see Readiness §2). They belong to a separate, backend-reviewed
ref — not to the Agent build handoff.

## 2. Shared / backend changes in the diff (keep out of the Agent transport)

| File | Change | Needed to build the APK? |
|---|---|---|
| `src/agent-authentication/agent-authentication.controller.ts` | DTO/policy wiring for the credential-format rules | no |
| `src/agent-authentication/credential-format.ts` **(new)** | Authoritative six-digit passcode / four-digit PIN contract + legacy acceptance | no |
| `src/agent-authentication/dto/{agent-login,change-transaction-pin,rotate-initial-credential,set-transaction-pin,verify-transaction-pin}.dto.ts` | DTO decorators for the format contract | no |
| `src/agent/agent-app.controller.ts` | A086 `GET /agents/me/transfer-recipient/identity-eligibility` preflight | no |
| `src/agent/identity-eligibility.service.ts` **(new)** | A086 tri-state identity-eligibility predicate (advisory preflight + settlement) | no |
| `src/agent/agent-cash-to-cash-claim.service.ts` | Refactors the claim-path predicate onto `IdentityEligibilityService` | no |
| `src/agent/agent.module.ts` | Registers `IdentityEligibilityService` | no |
| `test/a088-session-expiry-recovery.integration.spec.ts` **(new)** | A088 HTTP integration tests | no |
| `test/a088-session-semantics.integration.spec.ts` **(new)** | A088 session-semantics tests | no |
| `test/agent-credential-format.spec.ts` **(new)** | Passcode/PIN format tests | no |
| `test/agent-identity-eligibility.spec.ts` **(new)** | A086 predicate tests | no |
| `test/agent-identity-eligibility-preflight.spec.ts` **(new)** | A086 preflight tests | no |
| `test/agent-cash-to-cash-precondition-codes.spec.ts` | A086 precondition-code assertions | no |
| `test/v1-agent-credentials-01.integration.spec.ts` | Credential integration test adjustments | no |
| `src/agent/agent-cash-to-cash-claim-transaction.spec.ts` | Claim-transaction spec alignment | no |
| `package.json` (root) | Adds `lint:agent-mobile`, `lint:agent-mobile:tests` scripts | no |
| `eslint.config.mjs` (root) | Adds Agent Mobile lint config block | no |

These **21** shared/backend files are the **only** non-Agent, non-handoff changes in the 65-commit delta (the DTO row above groups five files).

## 3. Proposed bounded transport — exact ref, SHA and file boundary

Two options; **Option B is the candidate created locally this round and now submitted for push
authorization**, because it can be created without rewriting history and without touching the shared
backend branch. See `CANDIDATE-HANDOFF.md` for the full manifest and checks.

### Option A — the already-pushed transport ref (remote, exists today)

| | |
|---|---|
| Remote ref | `refs/remotes/origin/arena/843c38d0-monienaija` |
| **Full commit SHA** | **`354a0459aac4c64b528fc98950901ad392dbed95`** |
| Contents | The Agent App at that point **without** this session's 65 commits (no `eas.json testing` profile, no A088 recovery, no push binding, no `A086` client). |
| Verdict | **Insufficient** — predates the work this handoff is for. It is safe and buildable, but does not include the A088/push client. |

### Option B — CANDIDATE (pushed at the authorized SHA)

| | |
|---|---|
| Remote ref (pushed, exact SHA) | `refs/heads/handoff/agent3-test-apk` on `origin` |
| **Candidate commit (full SHA)** | **`9e3b6b8844039561b51b32d47763f78e43d05b52`** |
| Parent base | `354a0459aac4c64b528fc98950901ad392dbed95` (pushed tip of `origin/arena/843c38d0-monienaija`) |
| File boundary (allowlist — **only** these paths) | `apps/agent-mobile/**` — 107 files (`43 A`, `64 M`) |
| Explicitly **excluded** | `src/**`, `test/**`, root `package.json`, `package-lock.json`, `eslint.config.mjs`, `docs/**`, `.handoff/**`, `.review/**`, `google_drive/**`, any `.jks/.keystore/.p12/.pem/.key/.env`, any APK/AAB |
| App tree fingerprint | `git rev-parse handoff/agent3-test-apk:apps/agent-mobile` = **`b8fa75f44099ba8e4fccf8c49233087b3f0cbcfe`** — 163 files, 0 `android/`/`ios/`, 0 keystore/env/APK/google-services files |
| Candidate checks | `npm ci` (1106 packages), `tsc` exit 0, 44 suites / 591 tests passed — run in an isolated worktree with no root `node_modules` |
| Why bounded | the app is self-contained (§1); the shared backend is not a compile input; only the app source and its own config/lockfile/fixtures/assets travel |

**Submitted for push authorization**, exact ref and commit:

```
ref:  refs/heads/handoff/agent3-test-apk
sha:  9e3b6b8844039561b51b32d47763f78e43d05b52
parent: 354a0459aac4c64b528fc98950901ad392dbed95
tree boundary: apps/agent-mobile/** only
app tree: b8fa75f44099ba8e4fccf8c49233087b3f0cbcfe
```

The candidate is on `origin` at this exact SHA (one new ref; nothing else pushed). Full manifest,
dependency inspection, Android build inspection and backend compatibility: `CANDIDATE-HANDOFF.md`;
execution record: `TRANSPORT-AND-RECONCILIATION-EXECUTION.md`.

### If a GitHub ref from the existing branch must be used instead

Point the authorized build environment at `refs/remotes/origin/arena/843c38d0-monienaija`
(`354a0459aac4c64b528fc98950901ad392dbed95`) for a **push-disabled, A088-absent** build; that is the
only ref currently on the remote. To include the current app work, push the Option B candidate (`9e3b6b88`) after authorization.

## 4. File-boundary manifest (for push authorization)

Included in the proposed transport (`apps/agent-mobile/**` allowlist):

| Group | Paths |
|---|---|
| App entry | `App.tsx` |
| Expo config | `app.json`, `eas.json` (with `testing` profile), `babel.config.js`, `metro.config.js`, `tsconfig.json`, `jest.config.js`, `jest.setup.js` |
| Package | `package.json`, `package-lock.json` |
| Source | `src/**` (61 changed files in the delta; 163 tracked files total in the app) |
| Tests | `__tests__/**` (30 changed) |
| Fixtures | `fixture/**` (3 changed) |
| Scripts | `scripts/**` (5 changed) |
| Assets | `assets/**` (logo, icons, splash, brand GIF/wordmark) |
| App notes | `A088-RECOVERY.md` |

Excluded from the transport and from Drive: all shared backend (`src/`, `test/`), root build config,
documentation, signing material, and any APK/build artifact.

## 5. Authorization checklist (what is being asked for)

- [x] Local ref `refs/heads/handoff/agent3-test-apk` and its commit (`9e3b6b8844039561b51b32d47763f78e43d05b52`,
      parent `354a0459`, `apps/agent-mobile/**` boundary) were **created locally on authorization**.
- [x] **Pushed only that ref** to `origin` at the exact authorized SHA (`9e3b6b88`); no other ref changed.
- [ ] Approve building a **push-disabled, debug-signed** APK (no Firebase, no external EAS upload).
- [ ] Confirm the real handset-reachable HTTPS test API URL to embed (replaces the placeholder).

After this push: **no build, no upload, no distribution**; the build inputs in this checklist stay
open.
