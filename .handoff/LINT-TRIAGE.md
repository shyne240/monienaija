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
