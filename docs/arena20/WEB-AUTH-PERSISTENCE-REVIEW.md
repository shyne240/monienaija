# ARENA 20 — Web localStorage authentication persistence review

**Date:** 2026-12-12 · **Scope:** the `SecureStorage` durable-API switch applied this round to
the three auth session keys, reviewed against the existing security policy.
**Standing constraint honored: durable storage is not native secure storage, and this review
does not broaden its use beyond the three keys named below.**

## 1. What changed (and what did not)

`apps/customer-mobile/src/services/secure-storage.ts` gained a **durable** API alongside the
existing one, and `auth-store.ts` + `api-client.ts` were switched to it for session keys only:

| Key | Before (web) | After (web) | Native (iOS/Android) |
| --- | ------------ | ----------- | -------------------- |
| `auth_session_token` | memory `Map` (lost on reload/restart) | **`localStorage`** (survives) | **unchanged** — same `expo-secure-store` keychain/keystore call |
| `auth_customer_id` | memory `Map` | **`localStorage`** | unchanged |
| `auth_session_data` (JSON: `accessToken`, `sessionId`, `expiresAt`, `customerId`, `audience`) | memory `Map` | **`localStorage`** | unchanged |

`durableStore()` resolves to `SecureStore` on `ios`/`android` (no behavior change) and to
`localStorage` only on web. Metro web runs on `https://` (HSTS), so transport exposure of the
stored values in use is not a plain-HTTP concern.

## 2. Existing policy this was reviewed against

- **`docs/V1/V1-MOBILE-REAL-WORLD-VALIDATION-01.md`** — governing persistence policy:
  recovery/session state must be read from storage, not in-memory only (process-death §7);
  native backing (iOS Keychain / Android Keystore-backed store) is **unproven on real hardware
  and flagged REQUIRES-PHYSICAL-DEVICE (§10)**; "PROVEN (test)" means logic-only against the
  mocked shim; the secure-storage shim's silent fallback behavior is pre-existing and documented.
- **`docs/V1/V1-MOBILE-IDEMPOTENCY-RECOVERY-AUDIT-01.md`** — durable persistence of pending
  idempotency/recovery keys is the established treatment in this codebase (customer flows; agent
  flows explicitly not yet).
- **`docs/A2-TRUST-BOUNDARY-THREAT-MODEL.md`** — HTTP error bodies/logs pass the bounded
  redaction boundary (relevant below: nothing auth-related is logged by these paths).

## 3. Credentials persisted — exact inventory

**Persisted (3 keys, all session-scoped, no first-factor secrets):**
1. `auth_session_token` — the **bearer access token** (opaque, server-issued, TTL
   `DEFAULT_SESSION_TTL_SECONDS = 3600`).
2. `auth_customer_id` — customer UUID.
3. `auth_session_data` — `{ accessToken, sessionId, expiresAt, customerId, audience }`.

**NOT persisted (verified this round):**
- No password/first factor anywhere in the store (login keeps the password only for the one
  `POST /customers/sessions` call — see `authenticate`), and no passcode/PIN at rest (PINs are
  never written; rotation `onSuccess` explicitly clears `pin`).
- No onboarding/registration access token: `register` now removes `onboarding_access_token`
  via the same durable-aware removal.
- No refresh token exists in this session contract (server: TTL 60s–86400s, default 1h —
  `authentication-session.service.ts` lines 30–32).
- Transfer recovery record: **already durable before this round** (pre-existing, both lineages)
  — it stores transfer quote/recipient/amount only, never a credential.

## 4. Expiry and logout cleanup

| Path | Behavior (verified by tests) |
| ---- | ---------------------------- |
| Restore with expired `expiresAt` / wrong `audience` / mismatched `customerId` | session purged (all 3 keys), unauthenticated, never throws — `auth-store.test.ts` audience-mismatch purge test; expired-ttl case added this round |
| Server rejects the token (`ApiClient` on `onCustomerSessionExpired` → `clearSession()`) | all 3 keys removed — `clear-session` test |
| Logout action | `POST /customers/sessions/logout` then removes all 3 keys — logout tests |
| Corrupt stored JSON / storage read failure | fails safe: not authenticated, `isLoading` cleared, no hang (regression tests added this round) |
| Login success | old `onboarding_access_token` cleared; session written once |
| Rotation required | no session written (by design) |

Client TTL is enforced again at every restore; the server independently rejects expired tokens,
so a token kept past `expiresAt` in storage is unusable (worst case: dead bytes at rest until
the next restore clears them).

## 5. Browser exposure (the actual delta of this change)

- **Native app (the production target):** unchanged. Session keys were already written through
  `expo-secure-store` (Keychain/Keystore); this round does not touch that path, and the
  physical-device validation gap remains exactly as §10 of the validation doc records it.
- **Web (Metro dev/preview):** session keys are now readable by any script running on the same
  origin (`localStorage` is origin-scoped, not `HttpOnly`) — i.e. an XSS on that origin could
  exfiltrate the access token until it expires (≤1 h). Before this change the web build simply
  **lost the session on every reload**, which was a functionality defect (the crash chain that
  motivated this work), not a security control: it offered no meaningful protection either
  beyond "no durable secret on the page".
- **Mitigations in place:** HSTS origin; short TTL (1 h) with server-side enforcement; opaque
  bearer token (no user data inside); logout/expiry purge; no first-factor secrets stored;
  bounded redaction on all error/log sinks; the token is only attached to API calls via
  `api-client` (never rendered).
- **Explicitly not done (no silent broadening):**
  - Registration/onboarding keys (`onboarding_access_token`) remain on the **non-durable**
    (memory-on-web) API — deliberate: they are short-lived within one registration flow and
    were not part of this round's requirement.
  - No other keys were migrated; the durable API is used by this app only for the 3 auth keys
    plus the pre-existing transfer recovery record.
  - No change to the agent-app secure storage; the agent-side durable gap stays as recorded in
    the idempotency audit.

## 6. Residual risks / open items

1. **Production web serving** (if the customer app is ever shipped as a hosted web app rather
   than native) would need a designed session channel — `HttpOnly`+`Secure` cookies or
   short-lived tokens with rotation — reviewed under the threat model. This change makes the
   *dev/preview* web build functional; it is not an approval for web production sessions.
2. The physical-device proof of the native path (Keychain/Keystore survival across process
   death/reboot) remains REQUIRES-PHYSICAL-DEVICE per the validation doc — unchanged.
3. Corrupt-token handling leaves stale bytes until the next restore (fail-safe, not fail-clean);
   a cleanup-on-parse-failure was considered unnecessary this round and is listed as a nicety,
   not a defect.

## 7. Verdict

The durable switch is **within the existing policy envelope**: same three session keys, native
path untouched, expiry/logout cleanup complete and test-covered, no first-factor secrets
persisted, no new keys broadened beyond the recovery-state precedent already documented in the
audits. Browser (web) exposure is an origin-scoped localStorage trade-off accepted for the
preview environment and explicitly flagged above for any future production web decision.
