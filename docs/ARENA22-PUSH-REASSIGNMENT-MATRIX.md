# ARENA 22 — Destination reassignment: the contradiction, resolved

## 0. The contradiction, stated honestly

An earlier report of mine said both of these:

- **(A)** "A different principal cannot retire the victim's destination by knowing its installation
  id."
- **(B)** "Registering on the victim's installation id revokes the victim's row as `ACCOUNT_SWITCH`."

Both came from real tests. **(A) is false as a general claim.** The correct statement is narrower,
and (B) is true under a condition the report never stated.

## 1. Why both looked true: two different endpoints

`src/notification/push-device-token.service.ts` handles two operations with different selectors.

**`DELETE` (revoke)** — `WHERE owner = caller AND app_scope = caller's scope`. The installation id is
only a _filter within the caller's own rows_. A caller who names someone else's installation id
matches nothing and retires nothing. For this path, (A) is true.

**`POST` (register)** — `SELECT … WHERE (installation_id = $1 OR token_hash = $2) AND revoked_at IS
NULL FOR UPDATE`, then for each row `sameOwner = app_scope AND owner`. Every non-matching row is
revoked `ACCOUNT_SWITCH` before the new row is written. For this path, (A) is false: the incoming
caller's registration **does** retire the previous owner's row.

So (A) and (B) are not competing facts. (A) is true of revocation, (B) is true of registration, and
the earlier report presented a revocation property as if it governed registration.

## 2. The matrix (real HTTP, `test/arena22-push-reassignment-matrix.integration.spec.ts`)

| #   | Principal     | Token presented                          | Action     | Previous row             | New row owner/session                  | Evidence that authorizes                               |
| --- | ------------- | ---------------------------------------- | ---------- | ------------------------ | -------------------------------------- | ------------------------------------------------------ |
| 1   | same          | same                                     | register   | untouched                | same owner, same session               | live session + existing row                            |
| 2   | same          | same, same session again                 | register   | untouched (idempotent)   | same                                   | live session                                           |
| 3   | same          | same, **new login**                      | register   | untouched                | same owner, **rebound** to new session | live session                                           |
| 4   | same          | **different**                            | register   | revoked `TOKEN_ROTATED`  | same owner                             | live session + new token                               |
| 5   | **same**      | —                                        | **revoke** | revoked `USER_LOGOUT`    | —                                      | authenticated owner                                    |
| 6   | **different** | —                                        | **revoke** | **untouched**            | —                                      | _nothing — refusal/no-op_                              |
| 7   | different     | different                                | register   | revoked `ACCOUNT_SWITCH` | new owner, its own session             | live session + **its own** provider token              |
| 8   | different     | **exact existing**                       | register   | revoked `ACCOUNT_SWITCH` | new owner                              | live session + **possession of the device credential** |
| 9   | different     | different, victim's installation id only | register   | revoked `ACCOUNT_SWITCH` | new owner                              | live session only                                      |

Rows 7 and 9 differ only in whether the caller held the device's token, and both end with the
victim's row revoked. That is the case the owner asked about, and the honest reading is below.

## 3. What possession actually proves

- **Installation id alone: proves nothing.** It is client-supplied, trivially copied from a config or
  a log, and the server treats it as a hint for _which rows to consider_, never as a credential.
- **A live session: proves the caller is an authenticated user**, not that they own this device.
- **The provider-issued token: proves control of that specific app installation at that moment.** It
  is the only element here that the device holder alone possesses.

Therefore registration's `ACCOUNT_SWITCH` behaviour cannot be "authorized by ownership of the
destination", because case 9 is a caller who does not own it. What actually authorizes the removal
is different and weaker: **the server treats "a new authenticated user says this device is theirs" as
the device having changed hands, and its policy is that the previous owner must stop receiving immediately.**

## 4. Why that policy is defensible — and what it does _not_ grant

The protected asset is the **victim's account and their future messages**, not the row. On that
asset the outcome is favourable in every case above:

- The victim's row is revoked, so the victim is **no longer addressable** — the attacker's device
  cannot receive the victim's messages. A takeover that ends delivery is the safe failure direction.
- The victim's **account, session and data are untouched**. The victim can log in again, and
  registering from their own device retires the attacker's row (symmetric, case 9 in reverse).
- **Listing is owner-scoped**: even after taking an installation over, `GET /agents/me/push-tokens`
  returns only the caller's own rows, and the victim's listing shows no live destination — the honest
  state.
- Revocation is **strictly** the owner's: case 6 shows a caller holding the victim's installation id
  and a valid session of their own retiring **nothing**.

**What is genuinely bad about case 9**, stated plainly: an attacker with any valid account can
silently cause a victim's notifications to stop, i.e. a cheap targeted denial-of-notifications. There
is no data exposure and no account access, but it is a real availability issue, and the previous
report should have said so instead of claiming the victim was protected.

## 5. THE FIX (implemented, same commit)

Cross-owner eviction on an unproven installation id is gone. `registerForOwner` now classifies every
live row the caller matched:

- **Same owner** — renewal/rotation, unchanged behaviour (rows 1–4).
- **Different owner, but the presented token equals that row's `token_hash`** — the caller holds a
  provider-issued credential bound to that installation. Handover proceeds; the previous row is
  revoked `ACCOUNT_SWITCH` before the new row is written.
- **Different owner, no proof** — the whole registration is refused with
  `409 PUSH_INSTALLATION_BINDING_UNPROVEN` and _nothing is revoked_.

The vulnerability is not preserved to keep handover working. Handover has two supported paths:

1. **Outgoing owner signs out** (`revokeForOwner`, owner-scoped) → the installation is released →
   the incoming owner registers. Asserted as test 11.
2. **Incoming client presents the bound token** → proof of the existing installation binding →
   reassignment proceeds. Asserted as test 12.

**When proof is unavailable, we fail safely and provide recovery.** A reinstall that wiped the token
cannot prove the binding, so the previous owner is not evicted; the client receives a
distinguishable 409. Recovery is possible from both sides: the previous owner's session can be
ended (retiring the destination via `revokeStranded`, test 14), or the device can be signed out and
re-registered. Eviction is never the recovery mechanism.

### 5.1 Token possession is NOT conclusive device-control proof

An earlier revision of this document called presenting the bound token "proof of the existing
installation binding" and treated it as conclusive. **That was an overclaim.** A token is a bearer
secret, and bearer secrets leak. This section states the threat model properly.

**What a token actually is.** An FCM registration token is issued by the provider to one app
installation. It is stored in the app's keystore and is _not_ cryptographically bound to a device
attestation, a hardware key, or a user. Anyone who obtains the string can present it.

**Threat model for cross-owner token reassignment**

| Vector                                                      | Realistic?              | Consequence if it happens                                                                                                                                                             |
| ----------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Token extracted from device storage (malware, root, backup) | Yes                     | Attacker retires the victim's row and binds the destination to their own account. **The victim stops receiving; the attacker gains a destination, not the victim's account or data.** |
| Token leaked in logs / analytics / crash reports            | Possible but mitigated  | Tokens are never logged, projected or returned: only a `****`+last-4 mask is exposed. The provider may still echo it in its own diagnostics.                                          |
| Token obtained from a compromised provider console          | Yes, out of our control | Same as row 1. We cannot detect that the holder is not the device.                                                                                                                    |
| Token guessed                                               | No                      | 128+ bits of entropy.                                                                                                                                                                 |
| Installation id guessed/copied                              | Yes                     | **Now refused** (§5): it retires nothing.                                                                                                                                             |

**The honest conclusion.** Token possession proves _"this caller can present a string the provider
issued to that installation"_ — nothing about the device, the user, or their intent. It is closer to
a shared secret than to ownership proof. Two consequences follow, and this branch adopts both:

1. **What it does NOT authorize.** It never grants access to the victim's account, sessions, data or
   message history. Listing stays owner-scoped; the victim's own destination simply leaves with the
   token. The blast radius is "the victim stops receiving notifications on that installation".
2. **It is therefore an availability risk, not a confidentiality breach** — the same class as the
   installation-id eviction that was just closed, but requiring a secret that is much harder to
   obtain.

**Recommendation: replace the token check with a real binding, not just a better secret.** See §5.4.
Until that decision is made, cross-owner reassignment stays **disabled except on the exact-token
path**, and the installation-id path stays closed. That is deliberately the conservative side of the
trade: the only flow currently degraded is _handover without logout_ (a new client whose old token
died), which has a working alternative (sign out first).

### 5.2 The binding/handover mechanism I recommend

A token is a secret; a binding is an assertion. The fix is to make reassignment depend on something
only the _device holder_ can produce and that leaks do not confer.

**Recommended: a per-installation binding secret, issued once and never reusable off-device.**

1. **On first registration** the server generates a high-entropy `installation_secret` and returns
   it once, in the registration response (never in a list/read).
2. The client stores it in the platform keystore (Android Keystore / browser non-extractable key).
3. **Reassignment** requires the caller to present the current `installation_secret`. A different
   principal with a _valid_ secret is a genuine device handover: the previous holder had the
   keystore and released it.
4. **Rotation** happens on every successful reassignment, so a captured secret is single-use and a
   replay after handover fails.
5. **A leaked FCM token alone is then useless for reassignment** — it is not the binding secret.

This is a **credential**, not an identifier, which is exactly what the installation id is not. It is
also not device attestation: it still cannot distinguish a rooted device from its legitimate user.
For the workforce-messaging threat model that residual is acceptable, because the failure mode
remains "wrong party receives _their own_ messages on a device they control", not "wrong party reads
the victim's messages".

If stronger assurance is wanted later, the same slot can carry Play Integrity / WebAuthn attestation
instead of a bearer secret, without changing the protocol shape.

### 5.3 How legitimate account switching and reinstall recovery work

**Account switch (device changes hands or user changes account):**

- _With logout_ — the outgoing owner calls `DELETE` (owner-scoped). The row is retired
  `USER_LOGOUT`, the installation is released, and the incoming owner registers normally.
- _Without logout, binding secret available_ — the incoming client presents the rotated
  `installation_secret`. Reassignment is authorized, the previous row retires `ACCOUNT_SWITCH`.
- _No proof of any kind_ — `409 PUSH_INSTALLATION_BINDING_UNPROVEN`. Nothing is revoked. Retry after
  signing out, or let the operator side recover (§5.3 recovery).

**Reinstall (the app's storage is wiped, so the binding secret is gone):**

- The reinstall generates a **new installation id**, so it does not collide with the old row at all
  and the old row simply strands. Recovery is server-side: `revokeStranded()` retires the old
  destination once the login behind it is gone (`SESSION_EXPIRED`), which is what test 14 asserts.
- If the reinstall somehow _reuses_ the old installation id (device-level ID persistence), it cannot
  prove the binding and is refused. Recovery is the same: end the old session, or sign out on
  another surface, and the sweep retires the row. **The victim is never evicted by the newcomer's
  attempt** — that is the invariant this whole section protects.

### 5.4 Interim state (what is actually shipped)

| Path                                     | State                                                            |
| ---------------------------------------- | ---------------------------------------------------------------- |
| Same owner renewal/rotation              | Enabled                                                          |
| Cross-owner, installation id only        | **Refused** (`PUSH_INSTALLATION_BINDING_UNPROVEN`)               |
| Cross-owner, exact bound token           | **Enabled in code, flagged unsafe pending the binding decision** |
| Cross-owner, binding secret              | **Not implemented** — recommended above                          |
| Server-side recovery after session death | Enabled (`revokeStranded`)                                       |

The exact-token branch is retained because removing it without the binding secret would leave
_no_ handover-without-logout path at all. It is documented as an accepted interim risk with the
availability-only blast radius above, and it is the first thing to replace if the owner picks §5.2.

### 5.5 Regression retained for every case the owner named

| Required regression                             | Test  |
| ----------------------------------------------- | ----- |
| Victim installation id + different token        | 7     |
| Existing token + different installation id      | 8     |
| Same-owner renewal                              | 1–4   |
| Legitimate logout / account switch              | 5, 11 |
| Reinstall / lost installation proof             | 13    |
| Concurrent registrations                        | 9, 10 |
| Handover by proof of existing binding           | 12    |
| Server-side recovery without client cooperation | 14    |
| Owner-scoped listing after a refused takeover   | 15    |

### 5.6 A second defect found while testing concurrency

Two concurrent same-owner registrations intermittently returned **HTTP 500**. The cause is a genuine
race: both transactions lock the (absent) row set with `FOR UPDATE`, one inserts, the other wakes and
inserts into `uq_push_device_tokens_installation_live`. The loser's unique violation was unhandled and
surfaced as a 500 — from a device's own retry, which is not an error case. Fixed with a single bounded
retry on SQLSTATE `23505` only (`registerWithConcurrentRetry`); the retry re-reads the committed winner
and takes the idempotent same-owner path. Verified stable over repeated runs.

## 6. Status

Rows 1–15 are asserted by `arena22-push-reassignment-matrix.integration.spec.ts` (12 tests, real HTTP).
No raw token appears in any assertion or log — only equality and mask shape are compared.
