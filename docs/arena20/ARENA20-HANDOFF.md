# ARENA 20 — Sanitized Handoff (Customer Mobile: bank/Dojah implementation + acceptance)

Date: 2026-12-14 · Branch `arena/3be49e6b-monienaija` · Status of this document: sanitized
handoff — no source, patches, secrets, signing material, repo archives, or APKs.

## Completion wording (authoritative)

**Implementation and non-provider acceptance complete within the reported scope.**
**Actual Monnify/Dojah sandbox acceptance OPEN.**
**Production/native acceptance OPEN.**

Nothing beyond those three lines is claimed: `UNAVAILABLE` provider responses are honest
refusals, not sandbox success; mocked-provider unit tests are not real-provider evidence.

## 1. Current state

| Item | State |
|---|---|
| Local HEAD | branch tip of `arena/3be49e6b-monienaija` at authorization time. Cycle commits: `b3dbc47bae8f173985bc7672d5473bae16e0dad7` (fix + evidence + docs, parent `74b1b34e284d7046d0ef89436ecaa6fbc7f33fc6`) → `55815fc39b822582a40d908d40fe151814b5800f` (regression test) → checklist/handoff docs commit (this document; its SHA is never embedded here — a document must not carry its own commit's SHA) |
| Remote | `74b1b34e284d7046d0ef89436ecaa6fbc7f33fc6` (verified; local is strictly ahead — fast-forward) |
| **Proposed transport (awaiting authorization — NOT pushed)** | `refs/heads/arena/3be49e6b-monienaija` @ the full tip SHA returned in the authorization request (the branch tip after the cycle commits above) |
| Older published candidate | `arena/20-customer-build-candidate` @ `a6b77cefc5494a943a341bdaad14fca58daf519a` — preserved unchanged, **predates bank/Dojah work** |
| Updated candidate (local only) | `arena/20-customer-build-candidate-r2` @ `6a09f3ee23cda6a3e5ee1a06a4693017797a74e1` — see §3 |

## 2. What b3dbc47b contains (manifest separation)

Full SHA `b3dbc47bae8f173985bc7672d5473bae16e0dad7`, parent
`74b1b34e284d7046d0ef89436ecaa6fbc7f33fc6`, 18 files:

- **Product fix (1):** `apps/customer-mobile/src/screens/authenticated/QuotedSendMoneyScreen.tsx`
  — identifier-reset effect now discards only stale lookup errors
  (`hadLookup = lookupKey.current !== null` guard) so status-lifecycle messages (expired quote,
  insufficient funds, unknown outcome) survive until acted on.
- **Probes/fixtures (2):** `scripts/arena20-probe-sandbox-acceptance.cjs` (new),
  `scripts/arena20-boot-api.cjs` (labeled disposable-DB fixture seed route).
- **Evidence (13):** `docs/arena20/evidence/sandbox-acceptance/` — 12 PNGs + `manifest.json`
  (12 + 1 = 13; the sub-counts are 1 + 2 + 13 + 2 = 18, matching Git's actual list for
  `b3dbc47b` — reconciled2026-12-14, documentation-only correction).
- **Docs (2):** `SANDBOX-ACCEPTANCE-REPORT.md`, `SANDBOX-ACTIVATION-PLAN.md`.

Follow-up commit `55815fc3…` adds only the regression test
(`apps/customer-mobile/__tests__/quoted-send-money.test.tsx`).

**Temporary DBG instrumentation:** confirmed absent from all shipped application code
(`apps/customer-mobile/src`, `apps/agent-mobile/src` — no matches). The only remaining `DBG`
reference is the probe's console-capture listener, which is test tooling, not product code.

**Regression coverage for the disappearing expiry message:** pre-existing test
("expired recovery only clears when durable removal succeeds") plus a new test
("a reopened status message survives partial re-entry and is never wiped by the identifier
reset"). The new test was verified meaningful: it **fails when the guard is removed** (revert
check) and passes with it. Suite: 41/41 suites, **420/420 tests**; `tsc` 0; eslint 0 errors.

## 3. Updated Customer build candidate (local, not pushed)

- **Ref:** `arena/20-customer-build-candidate-r2` · **SHA:** `6a09f3ee23cda6a3e5ee1a06a4693017797a74e1`
  · tree `7c08fbb7dc6b30ed14f592535ec55f9c7b8d01f7` · parent `a6b77cef…` (old candidate).
- **Constructed as:** old-candidate base (baseline minus alternative Agent implementation) + the
  customer delta `64997662..55815fc3` limited to customer code, customer docs, acceptance
  evidence, harness scripts, and the `test/postgres-acceptance.spec.ts` pin fix (16→17).
- **Exclusions verified:** zero `apps/agent-mobile` differences vs the old candidate; zero
  backend `src/` changes; zero `src/migrations/` changes; migration-workstream records
  (`ARENA20-COMBINED-MIGRATION-EXPERIMENT-EVIDENCE.md`, `ARENA20-COMPATIBILITY-DISPOSITION.md`)
  excluded; migration experiments themselves live outside the repository and were not imported.
- **Equivalence:** all `apps/customer-mobile` blobs identical to the customer code at
  `55815fc39b822582a40d908d40fe151814b5800f` (later commits are docs-only), so the recorded
  gates apply to the candidate tree.
- **Dependencies recorded:** client — expo `~52.0.7`, react `18.3.1`, react-native `0.76.2`,
  jest `^29.2.1` (`apps/customer-mobile/package.json`); backend — `package.json` blob
  `df7581a6…`, `package-lock.json` blob `55644671…`, 197 migrations, head
  `1785753602006-InstallationBindingSecret.ts` (unchanged this cycle).
- **Checks:** customer suite 41/41 (420/420), customer `tsc` 0, eslint 0 errors; backend gates
  not re-run this task (last recorded green: 332/332 and 3758/3758). **No APK compiled or
  distributed under this task.**
- The old candidate `arena/20-customer-build-candidate` @ `a6b77cef…` was not modified, not
  re-pointed, and remains labeled as predating the bank/Dojah work.

## 4. Deliverables published (Drive, Anyone-with-link Viewer, anonymous-verified)

- Sandbox Acceptance Report — `1MtNATnmO9wgBNPx28cdC_Bq355HSFeat`
- Sandbox Activation Plan (proposal) — `1_yv6I634SttrvEq4qs8PrN1dwWxAs5TW`
- Sandbox Execution Checklist — published with this handoff (full URLs are returned in the
  delivery message per the standing label/code-block rules, not embedded here)
- This handoff — same publication
- Earlier: completion register rev2 `19KhCyMTwMG2JDARS2x-JryHjpIM-wzHm`; provider status
  `1ztmDaTff3ivhGgL2wxb-nQ0qKbuBMue1`.

## 5. Open items and next actions

1. **Transport:** authorization decision for `refs/heads/arena/3be49e6b-monienaija` at the full
   tip SHA returned in the authorization request (cycle commits listed in §1; not pushed; will be
   a fast-forward from `74b1b34e284d7046d0ef89436ecaa6fbc7f33fc6`). No push without explicit
   authorization.
2. **Sandbox acceptance (OPEN):** execute `SANDBOX-EXECUTION-CHECKLIST.md` sections A–D with
   owner inputs; `UNAVAILABLE`-era tests are not repeated without a new reason.
3. **Production/native acceptance (OPEN):** not authorized — no deployment, activation, grants,
   real money, real identity, or APK distribution.
4. Partials unchanged: **O11** blocked on the checklist inputs; **N11** decided, no action.

## 6. Boundaries

No push executed under this task; no flag enabled; no governed row inserted; no permission
granted; no secret value requested or recorded in chat or Drive; no merge, deployment, grants,
real-money movement, real identity records, or APK; alternative Agent work and migration
experiments kept out of the candidate; prior evidence never deleted or rewritten.
