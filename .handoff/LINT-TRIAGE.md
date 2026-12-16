# Agent App lint triage (`6c05e691` → this round)

**Scope:** `npm run lint:agent-mobile` (`eslint "apps/agent-mobile/src/**/*.{ts,tsx}"`), the
repository's established configuration. Not the backend config, and not `lint:agent-mobile:tests`.

**Lint does not pass.** 9 findings remain. They are listed below and none of them are in scope for
this round's correctness/security work.

| | Errors |
|---|---|
| At `6c05e691` (start of round) | **92** |
| After A086/A088 + shared-helper work | 90 |
| After triage and fixes below | **9** |

## Fixed this round

| File | Before | What it was | Why it mattered |
|---|---|---|---|
| `services/api-client.ts` | 12 → 0 | Response body read as `any` and spread into `ApiError` | **Security-adjacent.** `ApiError.message` is what the 401 classifier matches to decide a session expired. An unvalidated body could steer that. Now `unknown`, narrowed by `asErrorEnvelope` (string-only `message`/`code`/`validationErrors`). |
| `screens/authenticated/HomeScreen.tsx` | 35 → 0 | `useNavigation<any>()` | Every destination is in `RootStackParamList`. A removed route is now a compile error instead of a silent no-op at runtime. |
| `screens/authenticated/BankWithdrawalScreen.tsx` | 8 → 0 | Three empty `catch {}` on financial state; `any` response; inline `import()` types; write-only `amountMinor` | The empty catches are the item-3 defect in miniature: a failed *clear* was reported as a clean discard, a failed *read* was reported as "no previous attempt", and a failed cleanup after a **successful** withdrawal was silently swallowed. Each now has explicit, non-sensitive user feedback. |
| `screens/authenticated/QuotedSendMoneyScreen.tsx` | 6 → 0 | Floating IIFE promise; `any` navigation | A throw before the first `await` escaped the effect as an unhandled rejection. |
| `components/Input.tsx` | 4 → 0 | `any` on forwarded focus/blur handlers | Widened every caller's handler signature. Now derived from `TextInputProps`. |
| `screens/authenticated/cash-to-cash/CashToCashRecipientScreen.tsx` | 4 → 0 | `any` error deciding the unregistered-recipient branch | A malformed error shape could steer a beneficiary branch. Now narrowed. |
| `screens/authenticated/cash-to-cash/CashToCashConfirmScreen.tsx` | 2 → 0 | Discard-by-destructure; `async` with no `await` | See note below on preserving the strip intent. |
| `services/agent-api.ts` | 1 → 0 | Discard-by-destructure of a forbidden field | Same pattern. |
| 4 screens | 4 → 0 | Unused `View` imports | Dead imports only. |
| `navigation/types.ts` | 2 → 0 | `namespace` + empty interface | Required shape for React Navigation's global augmentation; scoped disable with the reason, not a blanket one. |
| `services/secure-storage.ts` | 3 → 0 | `async` with no `await` | Deliberate: signature parity with `expo-secure-store` on the web fallback. Scoped per-method disable. |

Two rules of thumb applied: where a value was genuinely stripped for safety (`transferCode` out of
the success payload, `transferId` out of the locator claim request), the binding is now **named and
explicitly dropped** rather than destructured-to-nothing, so the intent survives review. Hand-narrowing
those payloads was rejected — it would silently lose fields whenever the result shape grows.

## Remaining: 9, all outside this round's scope

| File | Count | Rule | Assessment |
|---|---|---|---|
| `components/BrandLoader.tsx` | 5 | `no-require-imports` ×2, `no-unsafe-assignment` ×3 | `require()` of `.gif`/`.png` assets. React Native's bundler requires this form; converting to `import` changes asset handling. Unrelated to this round. |
| `components/BrandWordmark.tsx` | 3 | same pattern | As above (SVG/image asset). |
| `config/index.ts` | 1 | `no-unsafe-argument` | `process.env` typing at the Expo boundary. Needs a dedicated `env.d.ts`, which is a build-config change, not a runtime fix. |

None are correctness or security defects in a request path. None are silenced with a blanket disable;
each remaining file is either a bundler constraint or a typed-env gap that deserves its own change.

## Not claimed

- Lint does **not** pass. 9 errors remain.
- `lint:agent-mobile:tests` is still noisy and is pre-existing test-suite debt, not a signal about
  `src`. Measured at this commit: **576 problems (575 errors, 1 warning)** in
  `apps/agent-mobile/__tests__` alone. Adding the fixture harness to the same lint scope brings the
  combined figure to **585 problems (584 errors, 1 warning)**, i.e. the fixture contributes **9**
  — it is in the count deliberately rather than exempted, so a real defect there cannot hide.
- `src` is unchanged at **9 errors**: 5 in `BrandLoader.tsx`, 3 in `BrandWordmark.tsx`, 1 in
  `config/index.ts`. Verified at this commit; the fixture harness does not appear in that list.
- Backend `npm run lint:src` remains OOM-killed on this machine (pre-existing, not a regression).
- No CI run backs any of this. These are local results only.

---

## Test-lint findings, classified by rule (round 14)

Scope: `apps/agent-mobile/__tests__/**`. Measured at this commit: **554 findings**, down from 576
before this round's cleanups. **`src` is at 0** and is not part of this table.

"Baseline" means the finding exists in a file this round did not author. "New" means it was
introduced by work in this round. Nothing here is silenced; where a finding was *removed* it was
because the underlying code changed.

| Rule | Count | Baseline / New | Correctness risk | Action taken |
|---|---:|---|---|---|
| `no-unsafe-member-access` | 273 | baseline | **Low.** Almost all are `expect(mock.fn.mock.calls[0][0].field)`-style assertions on untyped jest mocks. The rule fires because `jest.Mock` is untyped, not because an assertion is wrong. | None — would need typed mock factories across 31 files, which is mass refactoring and out of scope. |
| `no-unsafe-assignment` | 78 | baseline | Low, same cause as above. | None. |
| `no-explicit-any` | 54 | baseline | **Low, occasionally real.** Some are `as any` on navigation route params; a few could hide a genuinely wrong param. | None this round. |
| `no-unsafe-call` | 42 | baseline | Low; same untyped-mock cause. | None. |
| `require-await` | 34 | baseline | **Watched, not dismissed.** An `async` callback that never awaits can make a test pass before promises settle. Six of these sit inside `act(async () => …)`. **All six are followed by `await waitFor(...)`**, so settlement is still asserted; `act(async …)` also flushes the microtask queue even with no inner await. Verified individually, not assumed. | None. |
| `no-unsafe-return` | 28 | baseline | Low; same cause. | None. |
| `no-unnecessary-type-assertion` | 23 | baseline | None (cosmetic). | None. |
| `no-require-imports` | 11 | baseline | Low; CommonJS `require` in tests. | Reduced by 1 (see below). |
| `no-unsafe-argument` | 6 | baseline | Low. | None. |
| `consistent-type-imports` | 5 | baseline | None (style). | None. |
| `no-unused-vars` | **0** | was 18 | **This is the one class that can hide a real defect** — an unused assertion helper often means an assertion was dropped. | **All 18 removed** (see below). |
| unused eslint-disable directive | **0** | was 1 | Same class: a stale directive suppresses a rule that reports nothing. | **Removed** (see below). |

### The two classes that were actually fixed

**Unused variables (18 → 0).** Each was checked for intent before deletion, because an unused
assertion helper usually means someone deleted the assertion and left the import:

- **One was a real dead assertion.** `agent-api.test.ts` declared
  `const FRESH = 'The request did not reach MonieNaija'` in the network-copy suite and never used it.
  The copy it describes does not exist — the `not-sent` branch actually says "No network connection.
  Check your connection and retry." That branch **is** covered by two other tests, so no behaviour was
  untested; the constant was a leftover from an earlier wording. Removed, not "used to satisfy the
  rule".
- The rest were unused imports (`ApiClient`, `ApiError`, `NetworkError`, `describeApiError`,
  `describeTransactionPinError`, three `format` helpers, `act`) and two unused destructured helpers
  (`getByText`, `getAllByText`). Removed.
- Three were deliberate `_`-prefixed strips (`_stripped`, `_sp`, `_tn`) used to omit a field. Rather
  than change the shared lint config to add `varsIgnorePattern`, they are marked `void _x;`, which
  states the intent in the file itself and keeps the config untouched.

**Stale eslint-disable (1 → 0).** `agent-tab-bar.test.tsx` carried
`// eslint-disable-next-line @typescript-eslint/no-var-requires` above a `require()`. Removing the
directive alone made it fail `no-require-imports` — i.e. **the stale directive had been hiding a real
violation of a different rule**. Converting to a static `import` fixed both, and it exposed a latent
type error: with `require` the sections array was `any`, so `AccountSection[]` was never checked.
Typing it surfaced that the icon strings needed `AccountSection['icon']`. That is a small but genuine
correctness gain, found only because the blanket suppression was removed.

### Not claimed

- Test lint **does not pass**: 554 findings remain, all baseline, all in the untyped-mock and explicit
  `any` families.
- No blanket suppression was added, and `eslint.config.mjs` was **not** modified this round.
- `src` is at **0** and backend `lint:src` remains OOM-killed (pre-existing).
