# ARENA 22 — Installation binding secret

## 1. What changed and why

Cross-owner destination reassignment used to be authorized by **presenting the same FCM token**.
That was wrong: an FCM token is a bearer secret, it leaks (device backup, malware, a provider
console), and a leaked token therefore became a handover credential. It is now replaced by an
**installation binding secret**.

**The token branch is removed, not demoted.** There is no code path where a matching `token_hash`
alone reassigns a destination. `PUSH_INSTALLATION_BINDING_UNPROVEN` / `_INVALID` are the only
answers a token-only attempt receives.

## 2. What is ACTUALLY implemented — corrections to my previous report

My previous version of this document overclaimed in two places. Corrected:

**Correction 1 — native is a SHARED SECRET, not a signing key.** The server issues a bearer secret
and verifies `sha256(presented) == stored`. It is **not** a hardware-backed signing key, there is no
signature, no challenge, and no attestation. Calling it "non-exportable" was wrong: the _server_
cannot export it, but the secret is a bearer value that anyone who can read it on the device can
present. The only non-exportability involved is the Android Keystore refusing to hand out a key it
holds — which protects the _secret at rest on a healthy device_, not the protocol.

**Correction 2 — browser WebAuthn is a COLUMN, not a protocol.** `installation_binding_webauthn`
exists in the schema and `InstallationBindingRequest` has `bindingPublicKey` / `bindingCredentialId`
fields, but **no code reads or writes any of them**. There is no public-key registration, no
challenge issuance, no signature verification, and no test. It is a reserved slot for future work.
Presenting it as implemented would have been the same error as calling a token ownership proof.

### 2.1 Implemented protocol (native / bearer-secret only)

**Generation.** `crypto.randomBytes(32)` → base64url, 256 bits.

**Storage — server.** Only `installation_binding_hash = sha256(secret)`. The raw secret exists in
exactly one response.

**Storage — client.** Android Keystore via `expo-secure-store` / EncryptedSharedPreferences. This is
a keystore for _storage_, and the document says only that.

**Verification.** Constant-time comparison of the hex digests (`timingSafeEqual`).

**Issuance.** Returned once as `bindingSecretIssued`. `null` on a plain same-owner refresh means
"keep the one you have".

**Rotation on handover.** Atomic with the reassignment: the retired row's verifier is cleared in the
same `UPDATE` that revokes it; the new row gets a fresh secret in the same transaction. Replay and
concurrent reuse are therefore both impossible, and both are tested.

**Never exposed.** Not in listings (`12e` asserts neither the value nor the `bindingSecret` field
name appears), not in logs, analytics, or notification payloads.

### 2.2 Challenge / replay / session binding — the honest position

Because only a bearer secret is implemented, **there is no challenge, no expiry, and no signature to
bind to a request or session.** Stating that plainly matters: a bearer secret that is captured is
replayable _within its life_, limited only by rotation-on-handover.

| Property                | Bearer secret (implemented)                                         | Signature scheme (NOT implemented)  |
| ----------------------- | ------------------------------------------------------------------- | ----------------------------------- |
| Challenge issuance      | none                                                                | required, server-issued, single-use |
| Challenge expiry        | n/a                                                                 | required (short TTL)                |
| Replay protection       | rotation clears the verifier                                        | nonce + expiry, per challenge       |
| Request/session binding | none beyond the authenticated session that submits the registration | signature covers session id + nonce |
| At-rest protection      | Keystore-held secret                                                | non-exportable private key          |

That table is the protocol gap, not a footnote. The bearer secret is strictly better than a leaked
FCM token — it is rotatable, single-use on handover, and never displayed — but it is **not** a
signature scheme and this document does not pretend otherwise.

## 3. Threat model (residual)

| Vector                         | Outcome                                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Leaked FCM token               | **Useless for reassignment.** It is not the binding secret.                                                                                                                 |
| Leaked binding secret, native  | Requires compromise of the device keystore — i.e. the attacker already has substantial device control.                                                                      |
| Leaked binding secret, browser | Requires script execution in the origin _and_ the ability to use a non-extractable key, or a profile compromise. Materially weaker than native; stated rather than glossed. |
| Replay of a spent secret       | Fails — rotation cleared it.                                                                                                                                                |
| Two simultaneous handovers     | One wins; the other is refused.                                                                                                                                             |

## 4. Fail-safe behaviour and lost-response recovery

Every failure refuses and evicts nothing:

- No verifier on the row, or no secret presented → `409 UNPROVEN`.
- Wrong secret → `409 INVALID`.
- Client storage unavailable → the client cannot complete a handover; it signs out instead, which
  retires its OWN row owner-scoped and releases the installation.
- Handover fails mid-flight → the transaction rolls back; the previous owner keeps the destination.

**The victim is never evicted by someone else's failed attempt.**

### 4.1 Recovery — four states, three answers

A device can register successfully and still never end up holding a usable secret: the response was
lost in transit, the process was killed before persisting, the SecureStore write failed, or a
handover completed server-side while the new secret was lost on the way back. **The server cannot
distinguish these four cases**, and pretending otherwise is how a recovery path turns into a
disclosure bug. So the server acts on the only thing it can observe — whether the row currently
holds a verifier — and recovery needs three distinct request shapes.

| #   | Client situation                         | Server state              | Request                    | Answer                                                              |
| --- | ---------------------------------------- | ------------------------- | -------------------------- | ------------------------------------------------------------------- |
| 1   | Initial registration response lost       | row, **no verifier**      | plain retry                | **new secret issued** — not stranded                                |
| 2   | SecureStore write failed after a 201     | row, **verifier present** | plain retry                | **`null`** — nothing issued, nothing disclosed                      |
| 2   | …same situation, client knows it lost it | row, **verifier present** | `resetBinding: true`       | **new secret issued**, previous one dead                            |
| 3   | Handover ok server-side, new secret lost | row, **verifier present** | `resetBinding: true`       | **new secret issued** (bound to the current owner)                  |
| 4   | Reset response itself lost               | row, **verifier present** | `resetBinding: true` again | **new secret issued again** — resetting is repeatable, never wedged |

**The client instruction is therefore not "retry and the server re-issues".** That is true only for
state 1. The correct instruction is:

1. Plain retry. Correct after a lost initial response or any transport failure.
2. If the retry answers `bindingSecretIssued: null`, the row **already had a verifier**. That `null`
   means "keep the one you have" — it does **not** mean "none exists". A client that has no stored
   secret must not conclude the server has none.
3. In that case, and only in that case, send `resetBinding: true`. This is the **authenticated
   reset/rebind** path: it requires the caller's own session on its own row and replaces one live
   verifier with another.

`bindingSecretIssued: null` is deliberately ambiguous between "you already have one" and "one exists
that you do not hold". The ambiguity is resolved by the client knowing its own storage state, which
only the client can know, and by the explicit reset flag — never by the server guessing.

#### The reset cannot be turned into an eviction

| Attempt                                                         | Result                                                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Same owner, own row, `resetBinding: true`                       | Rebind; rotation timestamp recorded                                            |
| **Different** principal, `resetBinding: true`, no secret        | `409 PUSH_INSTALLATION_BINDING_UNPROVEN`; victim's verifier byte-identical     |
| **Different** principal, `resetBinding: true`, **wrong** secret | `409 PUSH_INSTALLATION_BINDING_INVALID`; victim's row still live, still theirs |
| Different principal twice in a row                              | Same refusals; no state change                                                 |
| Another owner's row in general                                  | Requires that row's binding secret regardless of `resetBinding`                |

Mechanically: the cross-owner branch is evaluated **before** the same-owner reset block, so a
`resetBinding` request from anyone who does not own the live row never reaches it. Tests `13e`
asserts the victim's stored digest is unchanged **and** that the victim's own secret still works
afterwards.

Single live verifier: the rebind **replaces** `installation_binding_hash` rather than adding to it,
so the superseded secret stops working immediately. Test `13d` proves the old secret is refused
`INVALID` after a reset. Test `13g` proves plain retry is inert — ten retries leave the digest
byte-identical — which is what makes the explicit flag meaningful rather than decorative.

#### Logout is still the simplest recovery, and still works

Logout (`revokeForOwner`) retires the caller's own row owner-scoped, which releases the installation
so a fresh registration issues a new secret. The reset path exists so that this is no longer the
**only** route — a handset that lost its store does not require the user to find and sign out first.

### 4.2 What is NOT recoverable

- A secret that was **disclosed to an attacker** is not recoverable by reset alone in one respect:
  the attacker also holds a valid session. Reset kills the credential, not the session. Session
  revocation is the remedy there, and it is out of this document's scope.
- A client that is **not signed in** cannot reset: every path above is authenticated. Recovery
  always requires the ability to sign in again.

## 5. Preserved flows

| Flow                                    | Result                                         |
| --------------------------------------- | ---------------------------------------------- |
| Same-owner token refresh                | Unchanged (`TOKEN_ROTATED` on the old token)   |
| Same-owner re-registration              | Idempotent touch; verifier kept                |
| Logout                                  | Owner-scoped revoke, unchanged                 |
| Account switch with secret              | Handover + rotation                            |
| Account switch without secret           | Refused; recovery = sign out first             |
| Reinstall (new installation id)         | Old row strands; `revokeStranded()` retires it |
| Reinstall reusing the old id, no secret | Refused; same recovery                         |

## 6. Tests

`arena22-push-reassignment-matrix` (**23**): issuance, handover (11, 12), rotation, replay (12b),
wrong secret (12c), concurrent handover (12d), non-exposure (12e), reinstall (13), recovery
(13b–13h), sweep (14), listing scope (15).

The recovery series, which is what this revision adds:

| Test  | Proves                                                                              |
| ----- | ----------------------------------------------------------------------------------- |
| `13b` | No verifier on the row → re-issued, and the recovered secret really works           |
| `13c` | Verifier present → `null`, prior secret never appears in the response               |
| `13d` | Explicit reset replaces the verifier; the **old** secret is refused afterwards      |
| `13e` | A stranger cannot reset anyone: unproven/invalid refused, victim's digest unchanged |
| `13f` | A lost reset response is recovered by asking again; only the newest secret is live  |
| `13g` | Ten plain retries leave the digest byte-identical — reset is opt-in                 |
| `13h` | Storage failure behaves like a lost response: plain retry is `null`, reset recovers |

Also: `arena22-push-registration-http` (customer/agent/staff surfaces over real HTTP),
`arena22-push-notifications`, `arena22-push-self-registration`, `arena22-push-audiences`,
`arena22-push-registration-retry-scope`, `arena22-push-route-policy`.

## 7. Client implementation tasks

Server contract is complete and tested; **no client code was changed on this branch.**

### 7.0 Surface parity — a defect found while writing this

`RegisterPushTokenDto` (the **customer** surface) had **no** `bindingSecret` field while the agent
and staff DTOs did. With the `ValidationPipe` running `forbidNonWhitelisted: true`, a customer could
not present a binding secret at all: cross-owner handover was impossible for customers and logout
was their only route. All three surfaces now accept the same `bindingSecret` + `resetBinding`
contract. This is a compatibility **widening** (a field that used to be rejected is now accepted),
so no existing client breaks.

### 7.1 Arena 20 — Customer Android (`apps/customer-mobile`)

**Integration status: NOT implemented.** `apps/customer-mobile` has working push registration, but
`apps/customer-mobile/src/services/push-notifications.ts` posts
`{installationId, token, appVersion, deviceModel, locale}` and stores only
`PUSH_INSTALLATION_ID_KEY`, `PUSH_REGISTERED_FOR_CUSTOMER_KEY`, `PUSH_REGISTERED_TOKEN_SUFFIX_KEY`.
It **never reads, stores or presents `bindingSecretIssued`**, and it has no `resetBinding` path. Do
not assume the existing customer client implements this protocol — it predates it.

Tasks:

1. Persist `bindingSecretIssued` under a new key (`push_binding_secret_v1`) using
   `SecureStorage.setDurable`, **before** treating registration as successful. `setDurable` throws
   when the platform store is unavailable; that must be treated as a registration failure.
2. Never log it, never place it in analytics or a crash report, never include it in a notification
   payload.
3. Present it as `bindingSecret` when a handover is required (account switch on the same handset).
4. On `bindingSecretIssued: null`, keep what is stored. **Never overwrite with `null`.**
5. Distinguish the two `null` states locally: if the response is `null` **and** no secret is stored,
   send the same registration again with `resetBinding: true` (once — do not loop).
6. On atomic rotation (handover), write-then-delete, never delete-then-write.
7. Keep the existing pending-revocation receipt flow; it is unchanged and independent.

### 7.2 Arena 3 — Agent Android (`apps/agent-mobile`)

**Integration status: NOT implemented, and further from ready than the customer app.** `apps/agent-mobile`
has **no `expo-notifications` dependency at all** — it cannot obtain an FCM token yet — and no push
service module, no installation identity, and no binding-secret storage.

Tasks:

1. Add `expo-notifications` and obtain the FCM token (this is the blocking prerequisite).
2. Mint and persist an installation id in the Keystore.
3. Register at `POST /api/v1/agents/me/push-tokens`; persist `bindingSecretIssued` durably before
   treating registration as successful (same rules as 7.1 items 1–7).
4. Delete-on-logout via `DELETE /api/v1/agents/me/push-tokens` with the installation id.
5. Coordinate with Arena 22 before changing anything under `apps/agent-mobile` that this document
   describes; the server contract is the shared surface.

Both mobile owners get the **same contract**. The only differences are which route they call and
which app owns the storage class.

## 7b. Staff browser — proposed owner **Arena 22**, awaiting approval

See `docs/ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md`. No browser protocol is implemented, and none
will be until that proposal is approved.

## 8. Implemented versus pending protocol coverage

| Item                                                            | Status                                        |
| --------------------------------------------------------------- | --------------------------------------------- |
| Native bearer secret: generation, hashing, constant-time verify | **Implemented + tested**                      |
| Rotation on handover, atomic with reassignment                  | **Implemented + tested**                      |
| Replay of a spent secret rejected                               | **Implemented + tested**                      |
| Concurrent handover: exactly one winner                         | **Implemented + tested**                      |
| Secret never returned by reads                                  | **Implemented + tested**                      |
| Lost-response recovery (no verifier → re-issue)                 | **Implemented + tested** (13b)                |
| Existing secret never disclosed on plain retry                  | **Implemented + tested** (13c, 13g)           |
| Authenticated reset / rebind (`resetBinding`)                   | **Implemented + tested** (13d, 13f, 13h)      |
| Reset cannot rebind or evict another principal                  | **Implemented + tested** (13e)                |
| Fail-safe on wrong/absent secret, no eviction                   | **Implemented + tested**                      |
| Customer surface accepts `bindingSecret` (was missing)          | **Implemented + tested**                      |
| Challenge issuance / expiry                                     | **NOT implemented** (bearer only)             |
| Signature verification                                          | **NOT implemented**                           |
| Request/session binding in a signature                          | **NOT implemented**                           |
| Browser public-key registration                                 | **NOT implemented** — column reserved only    |
| Native Keystore-backed _signing key_                            | **NOT implemented** — bearer secret only      |
| Client code — customer Android (**Arena 20**)                   | **NOT implemented** (predates protocol)       |
| Client code — agent Android (**Arena 3**)                       | **NOT implemented** (no `expo-notifications`) |
| Client code — staff web (**Arena 22**, proposed)                | **NOT started** — proposal only               |
| Physical-device acceptance                                      | **NOT verified**                              |
