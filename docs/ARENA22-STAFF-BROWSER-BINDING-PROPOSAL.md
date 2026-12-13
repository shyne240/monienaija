# ARENA 22 — Staff browser push binding: proposal and implementation plan

**Status: PROPOSAL. Nothing here is implemented, and nothing will be until the owner approves it.**

**Proposed owner: Arena 22** (this workstream). Ownership covers the bounded Admin Web push slice
only — device registration, binding, and a notification-arrival handler. It does **not** cover the
Admin Web shell, navigation, routing conventions or design system, which belong to the Admin Web
owner and must be coordinated before any file under
`apps/admin-web/src/screens/authenticated/Layout.tsx`, `App.tsx` or `src/services/api-client.ts` is
touched (see §7).

## 1. Why this needs its own decision

A native app can hold a secret in a platform keystore. **A browser cannot.** FCM's web registration
token is a bearer string that any script in the origin can read, and there is no profile-level
hardware binding the browser will expose to page JavaScript. So the native contract — "issue a
256-bit bearer secret, store it in the Keystore, present it on handover" — **cannot be transplanted
verbatim**. Copying it would produce a scheme that is documented as protected and is not.

This proposal therefore answers one question: **what is the strongest binding a browser can
actually provide, and what does it cost?**

## 2. Recommendation: WebAuthn (as the authority of record), WebCrypto as fallback

| Option                                                    | Verdict                                                                                                                                   |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **WebAuthn / `navigator.credentials.create()` + `get()`** | **RECOMMENDED.** Origin-bound, hardware-backable, phishing-resistant, and the private key **never enters JavaScript.**                    |
| WebCrypto non-extractable ECDSA key pair in IndexedDB     | **FALLBACK only.** Better than a raw bearer secret (the key cannot be exfiltrated) but the signature oracle is script-accessible.         |
| Bearer secret in IndexedDB / `localStorage`               | **REJECTED.** Script-readable, profile-wipeable, no origin binding. This is the option to avoid, and it is what a straight port would be. |
| Nothing (browser never rebinds; logout is the only route) | **ACCEPTABLE FALLBACK** if either above is rejected — but it degrades the feature, so it must be a decision, not a default.               |

### Why WebAuthn over WebCrypto

1. **The private key is not reachable from JavaScript at all**, so XSS cannot exfiltrate it. A
   WebCrypto non-extractable key also cannot be exported — but it _can_ be used: injected script can
   ask it to sign an attacker-chosen challenge. WebAuthn signatures are bound to
   `clientDataJSON`, which carries the **origin** and a server-issued **challenge**, so a signature
   harvested on one origin or for one challenge is useless elsewhere.
2. **The authenticator asserts user presence** (and optionally user verification), which is a real
   property the server can require for a rebind.
3. **It survives the profile**: a platform or roaming authenticator is not wiped by clearing site
   data — which matters because the browser's own storage is precisely what cannot be trusted.

Cost: it requires server-side challenge issuance, storage of a public key / credential id, and
signature verification — **none of which exist today**. `installation_binding_webauthn` is a
reserved column with no reader (see `ARENA22-INSTALLATION-BINDING-SECRET.md` §2). The fallback
(WebCrypto) removes the authenticator requirement but keeps the challenge/signature work; it is not
much cheaper and it is meaningfully weaker, which is why it is the fallback and not the default.

**Open decision for the owner:** whether an authenticator prompt is acceptable UX for a
browser-based admin console at registration time. If it is not, the answer should be the WebCrypto
fallback or "no browser rebind", **not** a downgrade to a bearer secret.

## 3. Protocol (WebAuthn variant)

Three endpoints, none of which exist yet. They are additive; existing rows are unaffected.

### 3.1 Registration (first bind, or bind to a NEW installation)

```
POST /api/v1/internal/notifications/me/push-installations/challenge
  body   { installationId }
  201    { challengeId, challenge, rpId, userVerification, expiresAt }

POST /api/v1/internal/notifications/me/push-tokens
  body   { installationId, token, challengeId, credentialId, clientDataJSON,
           attestationObject, appVersion?, deviceModel?, locale? }
  201    { id, installationId, tokenMask, binding: 'WEBAUTHN', registeredAt }
```

Server obligations:

- Generate the challenge from a CSPRNG, **store it with the claiming principal id, the installation
  id and an expiry (≤120 s)**, single-use. A challenge is bound to `(principal, installation,
challengeId)` and can be redeemed exactly once, by that principal, for that installation.
- Verify: `type === 'webauthn.create'`, `challenge` matches the stored one, `origin` matches the
  configured Admin Web origin exactly (no wildcard, no suffix match), `rpIdHash` matches the
  configured RP ID.
- Persist `credentialId` + the COSE public key in `installation_binding_webauthn`; do **not** store
  any secret. The `chk_push_binding_single_verifier` constraint already forbids a row holding both a
  bearer hash and a WebAuthn verifier — the browser row must set `installation_binding_hash` to NULL.
- Consume the challenge **inside the same transaction** that writes the row.

### 3.2 Handover (installation already bound to a DIFFERENT principal)

The cross-owner branch is unchanged in shape but the evidence is a signature, not a digest compare:

```
POST .../push-installations/challenge   { installationId }
POST .../push-tokens                    { installationId, token, challengeId, credentialId,
                                          clientDataJSON, authenticatorData, signature }
```

- The challenge is bound to the **incoming** principal, but the credential that must sign is the one
  **currently bound to the row** — that is what proves control of the installation being taken over.
- On success: the old row is revoked `ACCOUNT_SWITCH`, its `installation_binding_webauthn` cleared,
  and the new row written **in one transaction** — the same single-live-verifier rule the native path
  already enforces (native tests 12, 12b, 12d).
- On failure: `409 PUSH_INSTALLATION_BINDING_UNPROVEN` / `_INVALID`, nothing evicted. Identical
  reason codes to native, so operators see one vocabulary.

### 3.3 Replay protection

| Threat                                  | Defence                                                                                      |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| Replaying a captured assertion          | Challenge is single-use and consumed in-transaction; a repeat finds it redeemed → 409        |
| Replaying after handover                | The old credential is unbound and its row revoked; its signatures bind nothing               |
| Signing an attacker-chosen challenge    | Challenge is server-issued, ≥128 bits, and bound to `(principal, installation, challengeId)` |
| Cross-origin reuse                      | `origin` is checked against an exact allowlist; `clientDataJSON` carries it                  |
| Cross-installation reuse                | Challenge records the installation id; redeeming it for another installation fails           |
| Clock/expiry abuse                      | `expiresAt` checked server-side; expired challenge → 409, not silently refreshed             |
| Concurrent handover of one installation | `FOR UPDATE` on the row plus the partial unique index: exactly one winner                    |

No database lock is held across any network call; challenge issue and redemption are separate short
transactions.

### 3.4 Logout

`DELETE /internal/notifications/me/push-tokens {installationId}` — **already exists** and is
owner-scoped. On the browser it additionally calls
`credential = await navigator.credentials.get()`-free path: no signature is needed to log out, so a
browser with a broken authenticator can always clean up its own row. Logout must never require the
credential it is trying to retire.

The workforce session is also checked independently on every send, so an expired or revoked session
stops resolution without the browser cooperating at all.

### 3.5 Recovery

| Situation                                    | Path                                                                                                                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration response lost, row has verifier | Repeat registration with a **new challenge** and the same credential — this is the reset, not a bypass                                                                                                                                                  |
| Authenticator lost / device replaced         | No valid credential exists. **Sign out** (owner-scoped revoke) then register a new credential on the new device. This is the honest answer: an authenticator that is gone cannot be re-derived, and no server-side "recovery code" should exist for it. |
| `resetResponse` lost                         | Repeating the registration with a fresh challenge issues nothing new (the credential is in the browser); the row is simply re-touched. No secret exists to lose.                                                                                        |
| Browser profile wiped                        | The authenticator credential may survive (platform authenticator) or may not (this-device-only). If not, treat as "authenticator lost".                                                                                                                 |

This is **materially simpler than native** in one respect: there is no secret that can be lost in
transit, because nothing secret is ever sent. The recoverable object is the credential, and it lives
with the user, not with the origin.

## 4. What changes in the code (not started)

| File                                         | Change                                                                                                                                                                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New migration                                | Browser challenge table: `(challenge_id, principal_id, installation_id, challenge_hash, expires_at, redeemed_at)`; `installation_binding_webauthn` becomes the credential-id + public-key store |
| `push-device-token.service.ts`               | Branch on verifier kind; a WEBAUTHN row cannot be satisfied by a presented bearer secret and vice versa                                                                                         |
| New `push-installation-challenge.service.ts` | Issue/consume challenge, expiry, single use                                                                                                                                                     |
| `staff-push-token.controller.ts`             | Accept the assertion fields; reject partial assertions                                                                                                                                          |
| `dto/push-token.dto.ts`                      | New DTO; existing native DTOs unchanged                                                                                                                                                         |
| Route policy registry                        | Add the challenge route under the same workforce-session branch as the staff push route                                                                                                         |
| `apps/admin-web`                             | Registration client, arrival handler, settings surface — see §7                                                                                                                                 |

Explicitly **not** in scope: groups/bulk, capability grants, activation, any change to the native
contract.

## 5. What I will NOT claim

- No "keystore" wording for anything in a browser.
- No claim that a WebAuthn-bound browser row makes the FCM token unforgeable — a stolen web push
  subscription can still be used to deliver to that browser until it is revoked. The binding
  protects **reassignment**, not delivery.
- No claim of protection against a compromised browser profile that can drive the authenticator
  while the user's session is live. That is session compromise, and it is out of scope here.
- No claim that this is tested — it is not written yet.

## 6. Test plan (to be written with the code)

1. Registration happy path: challenge → attestation → row with a WEBAUTHN verifier, no bearer hash.
2. Challenge expiry → 409, nothing written.
3. Challenge replay → 409, single-use proven.
4. Challenge bound to the wrong principal → 409.
5. Challenge bound to a different installation id → 409.
6. Origin mismatch (`clientDataJSON.origin`) → 409.
7. Handover with the bound credential → allowed, old row revoked, verifier cleared.
8. Handover with a DIFFERENT credential → 409, victim's row byte-identical.
9. Handover presented as a bearer secret (native attempt on a browser row) → 409.
10. Concurrent handover → exactly one winner.
11. Logout without a credential → succeeds, owner-scoped.
12. Session revoked → destination stops resolving without any browser participation.

## 7. Coordination before any edit

The Admin Web shell files are shared. Before touching them:

- `apps/admin-web/src/screens/authenticated/Layout.tsx` (1,444 lines) — owns navigation and chrome;
  a push settings surface needs a route, not an ad-hoc panel.
- `apps/admin-web/src/App.tsx` (72 lines) — owns shell composition.
- `apps/admin-web/src/services/api-client.ts` — owns auth header handling; the push client must reuse
  it rather than inventing a second token path.
- `apps/admin-web/vite.config.ts` / `index.html` — a service worker needs a served path; today there
  is **no service worker and no Web Push subscription code anywhere in `apps/admin-web`**.

**Nothing under `apps/admin-web` will be edited until the Admin Web owner confirms this plan and
agrees the surface (a settings screen, a banner, or both).**

## 8. Decision requested

1. Approve or reject **Arena 22 as owner** of this bounded slice.
2. Choose the protocol: **WebAuthn (recommended)**, WebCrypto fallback, or no browser rebind.
3. Confirm that an authenticator prompt at registration is acceptable UX.
4. Confirm the coordination point with the Admin Web owner for the shell files in §7.

Until all four are answered, staff-browser binding remains **blocked**, not pending.
