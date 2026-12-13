# ARENA 22 — Staff browser binding: protocol decision

**Owner: Arena 22.** Approved by the owner. This document records the **single selected protocol**,
the reasoning, and the conditions that keep browser registration disabled until the server side
matches it.

**Selected: WebAuthn (Web Authentication Level 2) as the sole installation-binding mechanism for the
staff browser. WebCrypto is NOT a fallback and will not be implemented as one.**

---

## 1. The decision

| Question                 | Answer                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| Protocol                 | **WebAuthn** — `navigator.credentials.create()` / `.get()` with a server-issued challenge |
| Authenticator attachment | Platform authenticator **preferred**, cross-platform (roaming) **allowed**                |
| User verification        | `preferred`, and a passkey that returns `userVerification: true` is recorded as such      |
| WebCrypto fallback       | **NO. Explicitly refused.** See §4.                                                       |
| Client-side secret       | **None exists.** Nothing secret is ever transmitted or stored by the origin.              |
| Server-stored credential | `credentialId` + COSE public key only. No shared secret, no bearer hash.                  |
| Registration state today | **Disabled**, pending the server implementation in §6.                                    |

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

`userVerification: 'preferred'` is deliberate: requiring it outright would exclude security keys
without a PIN, and staff consoles are commonly used with a roaming key. The assertion's actual `uv`
flag is **recorded** so an operator can see which rows are user-verified; it is not silently upgraded.

---

## 6. What must exist before registration is enabled

Browser registration is **disabled now** and stays disabled until all of the following are true and
tested:

1. **Challenge issue endpoint** — CSPRNG challenge, stored with `(principal, installationId,
challengeId, expiresAt ≤ 120 s)`, single-use.
2. **Verification in the write transaction** — `type === 'webauthn.create'`, challenge matches,
   exact `origin`, `rpIdHash` matches, challenge consumed atomically with the row write.
3. **Handover signature path** — signature must verify against the credential **currently bound to
   the installation**, not the incoming principal's new one.
4. **Single-verifier constraint honoured** — browser rows write `installation_binding_webauthn` and
   NULL `installation_binding_hash`.
5. **Tests** covering: first bind; replay of a redeemed challenge (`409`); expired challenge
   (`409`); wrong-origin assertion (`409`); handover by a credential that is not the bound one
   (`409`, victim untouched); concurrent handover (exactly one winner); logout unbounding the
   credential; and the `WEBAUTHN_UNAVAILABLE` client path leaving the browser unregistered.
6. **Server and client agree on the reason vocabulary** — the same
   `PUSH_INSTALLATION_BINDING_UNPROVEN` / `_INVALID` codes the native path uses.

Until then the staff browser route remains what it is today: functional for an ordinary
bearer-style registration, with **no browser client shipped and no UI affordance**. See §8 for why
that is a real gap rather than a neutral state.

---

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

## 8. The current gap, stated plainly

The server's staff push route **is reachable over HTTP today** and accepts a bearer-style
registration, because `StaffPushTokenController` speaks the native DTO. There is **no browser client
and no UI**, so nothing in production can call it — but "nobody has built the caller yet" is not the
same as "disabled", and the instruction was the latter.

Two honest options, and I am not choosing between them unilaterally:

- **(i) Enforce at the server.** Make the STAFF_WEB registration path refuse any request that does
  not carry a WebAuthn assertion, so the route cannot be used before the protocol exists. This is the
  stricter reading and matches "keep browser registration disabled".
- **(ii) Keep it as-is.** Rely on the absence of a client. Weaker, and a future or forgotten caller
  would silently get the bearer path.

I recommend **(i)**, and it is a small, additive guard. It is not implemented in this round because
it changes the server contract that the staff tests currently pin, and I would rather change it
deliberately with its tests in the same commit than slip it in. **This is called out as an
unexecuted item, not a completed one.**

---

## 9. Coordination and non-redesign commitments

- **Admin redesign work is preserved.** No screen is redesigned. The service-worker registration,
  permission prompt and logout hook are additive wiring.
- **`Layout.tsx` (1,444 lines) is the coordination point** for the logout hook and any nav affordance.
  It is shared with the independent redesign work, so the plan is: a single import + a single call
  site in `auth-store.logout()`, not an in-place edit of the layout's structure.
- `apps/admin-web/src/store/auth-store.ts` is the correct home for the binding lifecycle, because
  `logout()` is already the one place that retires session state. Touching `Layout.tsx` at all should
  be avoidable.
