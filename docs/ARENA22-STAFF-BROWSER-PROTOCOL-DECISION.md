# ARENA 22 — Staff browser binding: protocol decision

**Owner: Arena 22.** Approved by the owner. This document records the **single selected protocol**,
the reasoning, and the conditions that keep browser registration disabled until the server side
matches it.

**Selected: WebAuthn (Web Authentication Level 2) as the sole installation-binding mechanism for the
staff browser. WebCrypto is NOT a fallback and will not be implemented as one.**

---

## 1. The decision

| Question                 | Answer                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Protocol                 | **WebAuthn** — `navigator.credentials.create()` / `.get()` with a server-issued challenge                                        |
| Authenticator attachment | Platform authenticator **preferred**, cross-platform (roaming) **allowed**                                                       |
| User verification        | **REQUIRED** — `userVerification: 'required'` on every bind and every handover; an assertion whose `uv` flag is false is refused |
| WebCrypto fallback       | **NO. Explicitly refused.** See §4.                                                                                              |
| Client-side secret       | **None exists.** Nothing secret is ever transmitted or stored by the origin.                                                     |
| Server-stored credential | `credentialId` + COSE public key only. No shared secret, no bearer hash.                                                         |
| Registration state today | **Disabled**, pending the server implementation in §6.                                                                           |

The browser row therefore stores `installation_binding_webauthn` and sets
`installation_binding_hash` to **NULL**. The existing `chk_push_binding_single_verifier` constraint
already forbids a row from holding both, which is what keeps the two mechanisms from quietly
coexisting.

---

## 2. Threat model

What this binding is defending, and against whom. The adversary is assumed to control a script
running in the Admin Web origin (XSS), or to have captured a signed assertion in transit.

| #   | Threat                                                   | Consequence without binding                                              | Defence                                                                                                                                                                                                                                                      |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | XSS steals the binding credential and rebinds the device | Attacker receives another principal's notifications on their own browser | **Nothing exfiltratable exists.** A WebAuthn private key never enters JavaScript. An injected script can request a signature, but only over a challenge the server bound to `(principal, installation)` — it cannot rebind an installation to a third party. |
| 2   | Captured assertion replayed                              | Attacker rebinds or forges a handover                                    | Challenge is CSPRNG, ≥128 bits, single-use, consumed **in the same transaction** that writes the row.                                                                                                                                                        |
| 3   | Handover to a different principal                        | Attacker takes over a colleague's notification destination               | The signature must come from the credential **currently bound to that installation**. A fresh credential proves nothing about an existing installation.                                                                                                      |
| 4   | Cross-origin / RP-ID confusion                           | A lookalike origin binds a credential for the real RP                    | `origin` matched against an **exact** allowlist; `rpIdHash` matched against the configured RP ID. No wildcard, no suffix match.                                                                                                                              |
| 5   | Stolen FCM/Web-Push endpoint token                       | Attacker sends their own pushes, or reads the endpoint                   | Endpoint token is **not** ownership proof — same rule the native path already enforces. Binding is separate from the endpoint.                                                                                                                               |
| 6   | Revoked staff member still receiving                     | Ex-employee keeps reading operational notifications                      | The workforce session is re-validated server-side on **every send**; revocation takes effect without browser cooperation.                                                                                                                                    |
| 7   | Shared/kiosk browser, principal switches                 | Next user inherits the previous user's destination                       | Logout revokes (owner-scoped), and the credential is unbound. A new principal must register its own.                                                                                                                                                         |

**Explicitly out of scope:** a compromised _endpoint_ (the browser itself, with an attacker who can
drive it interactively as the user). Nothing in this protocol can distinguish that from the user.

---

## 3. Installation binding is NOT staff authentication

These are two independent mechanisms with different lifetimes. Conflating them is the mistake that
turns "signed in" into "permanently receives".

|                         | Staff authentication                                              | Installation binding                                                |
| ----------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| **Question answered**   | "Who is this, right now?"                                         | "Is this the same installation that was bound before?"              |
| **Mechanism**           | Workforce session (OIDC/OIDC assertion → `a2_workforce_sessions`) | WebAuthn credential + server-issued challenge                       |
| **Lifetime**            | Minutes to hours; expires, revocable                              | Until logout or handover; survives session renewal                  |
| **Failure mode**        | 401 — sign in again                                               | 409 — the installation belongs to someone else, or proof is invalid |
| **Who can revoke**      | The identity provider, an administrator                           | The owner (logout), or a successful authenticated handover          |
| **What it does NOT do** | It does not entitle the device to receive push                    | It does not authenticate the staff member                           |

A valid workforce session **plus** no binding is a first registration. A valid session **plus** a
binding owned by another principal is a `409`, and the session's validity does not override it. That
ordering is deliberate: authentication must never be treated as authorization to seize a
notification destination.

---

## 4. Why WebCrypto is refused as a fallback, and what "no silent fallback" means

A WebCrypto **non-extractable** ECDSA key in IndexedDB is genuinely better than a raw bearer string:
the key cannot be exported. It is still **not equivalent**, and it is not a fallback I will ship:

1. **A signing oracle is not the same as user presence.** An injected script in the origin can ask a
   non-extractable key to sign an arbitrary challenge without the user doing anything. A WebAuthn
   assertion is produced by an authenticator, optionally gated by biometric/PIN _user verification_,
   and is bound to an origin and an RP ID that the signing code cannot forge. Describing WebCrypto
   signing as "equivalent user verification" would be false — it is a capability held by the page,
   not evidence that a person was present.
2. **Origin binding is weaker.** A WebCrypto key is scoped by storage partition, not by an
   RP-ID/origin pair checked by the authenticator. A same-site or compromised-sibling compromise is
   materially easier.
3. **Two mechanisms means one is always untested.** The native path already shows how much care a
   bearer secret needs (rotation, replay, single-verifier constraints). Adding a second, weaker
   browser mechanism doubles the state space and guarantees one path gets less scrutiny.

**"No silent fallback" is a runtime property, not a documentation promise.** The implementation must:

- Feature-detect `window.PublicKeyCredential` and `PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()`.
- If WebAuthn is unavailable, report a distinct, non-retryable outcome (e.g.
  `WEBAUTHN_UNAVAILABLE`) and **leave the browser unregistered**.
- Never construct a WebCrypto key, never store a bearer secret, and never send a
  `bindingSecret` from the browser as a "compatibility" path. A browser row with
  `installation_binding_hash` set is a defect, not a fallback.
- Surface the unavailability to the operator as "this browser cannot enable notifications", not as a
  silent degradation.

---

## 5. Browser support

| Browser                      | Platform authenticator (passkey) | Roaming (security key) | Support stance                                    |
| ---------------------------- | -------------------------------- | ---------------------- | ------------------------------------------------- |
| Chrome / Edge (desktop)      | Yes (Windows Hello, Touch ID)    | Yes                    | **Supported**                                     |
| Safari (macOS 13+)           | Yes (Touch ID)                   | Yes                    | **Supported**                                     |
| Firefox (desktop)            | Yes, OS-dependent                | Yes                    | **Supported**                                     |
| Chrome (Android)             | Yes                              | Yes (USB-C/NFC)        | **Supported**                                     |
| Safari (iOS 16+)             | Yes                              | Yes                    | **Supported**                                     |
| Older browsers / no WebAuthn | —                                | —                      | **Refused**, `WEBAUTHN_UNAVAILABLE`, unregistered |

`userVerification: 'required'`, amended on the owner's instruction. An earlier draft used
`'preferred'` to accommodate security keys without a PIN; that accommodation is withdrawn, because it
allowed a possession-only assertion to bind a destination. User verification is now mandatory on
**both** binding and handover, and the server refuses any assertion whose `uv` flag is false — the
client-side request flag is a hint, not the control.

Consequence, stated plainly: a roaming authenticator without a PIN cannot bind a staff browser
destination. That is the intended trade. Staff consoles should use a platform authenticator (Touch ID
/ Windows Hello) or a PIN-protected key.

---

## 6. What must exist before registration is enabled

Browser registration is **disabled now** — enforced in the server, not merely by the absence of a
client (see §8). It stays disabled until every one of the following is implemented **and tested**:

### 6.1 User verification is mandatory

- `userVerification: 'required'` is passed on both `create()` and `get()`.
- The server **refuses** any assertion whose authenticator data reports `uv = false`. The client flag
  is a request, not a control; the flag in the signed authenticator data is what is checked.
- Applies equally to **binding and handover**. A possession-only assertion can do neither.

### 6.2 Challenges are server-validated, single-use, expiring, and bound

Every challenge must be issued by the server and persisted with all four bindings before it can be
redeemed:

| Binding         | Why it is required                                                                      |
| --------------- | --------------------------------------------------------------------------------------- |
| **Principal**   | A challenge issued to principal A must not be redeemable by principal B                 |
| **Operation**   | A `create`-challenge must not be usable for a `get` (handover), or vice versa           |
| **Destination** | Bound to the `installationId`; redeeming it for another installation must fail          |
| **Expiry**      | Short TTL (≤ 120 s), checked server-side; expired means `409`, never silently refreshed |

Additional properties: CSPRNG ≥ 128 bits; **single use**, consumed inside the same transaction that
writes the row so a replay finds it already redeemed; and a failed verification must **not** burn the
challenge in a way that lets an attacker grief a legitimate holder out of registering.

### 6.3 Origin and RP ID are verified

- `clientDataJSON.origin` is matched against an **exact** allowlist entry. No wildcard, no suffix
  match, no "starts with".
- `authenticatorData.rpIdHash === SHA-256(configured RP ID)`.
- A mismatch is a refusal, never a warning.

### 6.4 No WebCrypto and no bearer-secret fallback

- No WebCrypto key is ever created for this purpose.
- No `bindingSecret` is ever accepted from a browser, and no browser row may carry
  `installation_binding_hash`.
- If WebAuthn is unavailable, the outcome is `WEBAUTHN_UNAVAILABLE` and the browser stays
  **unregistered**. Degrading to a weaker mechanism is not permitted.

### 6.5 Handover specifics

- The signature must verify against the credential **currently bound to the installation**, not the
  incoming principal's new credential. A fresh credential proves nothing about an existing binding.
- On success: old row revoked, its verifier cleared, new row written — in one transaction.
- On failure: `409`, nothing evicted, victim left live.

### 6.6 Tests required before the guard is lifted

First bind; replay of a redeemed challenge (`409`); expired challenge (`409`); challenge redeemed by a
different principal (`409`); challenge of the wrong operation (`409`); challenge for a different
installation (`409`); wrong-origin assertion (`409`); wrong RP ID (`409`); `uv = false` assertion
(`409`); handover by a credential that is not the bound one (`409`, victim untouched); concurrent
handover (exactly one winner); logout unbinding the credential; and `WEBAUTHN_UNAVAILABLE` leaving the
browser unregistered.

**Lifting the guard requires all of the above green.** The guard is removed in the same commit that
proves the replacement, never before it.

## 7. Registration, logout, account switching, recovery, replay

The full protocol detail (endpoints, obligations, replay table) is in
`docs/ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md` §3, which this decision adopts as-is. Summary of
the five required flows:

- **Registration.** `POST .../push-installations/challenge` → `POST .../push-tokens` with the
  attestation. Row written with the WebAuthn verifier and no bearer hash.
- **Logout.** `DELETE .../push-tokens { installationId }` — owner-scoped, **requires no signature**,
  and now also clears the row's verifier (this round made that uniform across all retirement paths).
  A browser with a broken authenticator can always clean up its own row.
- **Account switching.** The outgoing principal logs out (revoking its row), then the incoming
  principal registers a new credential. A handover without a logout requires a signature from the
  credential currently bound to the installation.
- **Lost-key recovery.** An authenticator that is gone cannot be re-derived, and **no server-side
  recovery code will exist for it.** The honest path is: sign out, then register a new credential.
  This is materially simpler than the native path because nothing secret is ever in transit.
- **Replay protection.** Single-use challenge consumed in-transaction; the old credential unbound on
  handover; exact origin and RP-ID checks; expiry enforced server-side. No lock is held across any
  network call.

---

## 8. The gap this round closed — enforced, not assumed

The server's staff push route was **reachable over HTTP** and spoke the native bearer DTO. Round 7
recorded that honestly as a gap: "no browser client ships yet" is not the same as "disabled", and a
future, forgotten or third-party caller would have received a working bearer-bound `STAFF_WEB`
destination — the weaker mechanism this decision rejects.

**That is now closed in the server.** `PushDeviceTokenService.registerForOwner` refuses any
`STAFF_WEB` registration with:

```
503  STAFF_WEB_BINDING_NOT_AVAILABLE
```

The check lives in the service, not the controller, because `registerForOwner` is the single funnel
every registration path reaches — a controller-only guard would leave the service callable by any
future job, helper or endpoint. It fires **before** input validation, locking and any write, so the
refusal does not depend on whether the payload happened to parse.

Scope is deliberately narrow:

| Behaviour                | State after the guard                                 |
| ------------------------ | ----------------------------------------------------- |
| Staff browser REGISTER   | **Refused, 503**, nothing written                     |
| Staff browser LIST       | Allowed (returns its own destinations)                |
| Staff browser REVOKE     | **Allowed** — a closed surface must still be exitable |
| Customer native register | Unchanged, 201                                        |
| Agent native register    | Unchanged, 201                                        |

Covered by 11 real-HTTP tests in `test/arena22-staff-web-guard.integration.spec.ts`, including the two
bypass attempts that matter most: a request carrying a `bindingSecret`, and a request carrying
`resetBinding`. Both are refused. Negative control: removing the guard fails 5 of the 11.

## 9. Coordination and non-redesign commitments

- **Admin redesign work is preserved.** No screen is redesigned. The service-worker registration,
  permission prompt and logout hook are additive wiring.
- **`Layout.tsx` (1,444 lines) is the coordination point** for the logout hook and any nav affordance.
  It is shared with the independent redesign work, so the plan is: a single import + a single call
  site in `auth-store.logout()`, not an in-place edit of the layout's structure.
- `apps/admin-web/src/store/auth-store.ts` is the correct home for the binding lifecycle, because
  `logout()` is already the one place that retires session state. Touching `Layout.tsx` at all should
  be avoidable.
