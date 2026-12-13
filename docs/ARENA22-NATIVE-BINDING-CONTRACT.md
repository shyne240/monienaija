# ARENA 22 — Native installation-binding contract (Arena 20 and Arena 3)

**Status: contract FINAL on the server side; no native client implements it yet.**

This is the document to hand to **Arena 20 (Customer Android)** and **Arena 3 (Agent Android)**. It
describes the server behaviour that exists and is tested today, and what each client must build to
use it. Nothing here authorizes activation: push sending stays ungranted and disabled.

---

## 1. Integration status, recorded separately

Per-owner status is not a formality — the two apps are in genuinely different places, and the
Customer app's push scaffolding must not be mistaken for protocol support.

| Owner                    | App                    | Surface                                       | Binding protocol implemented?          | What actually exists today                                                                                                                                                                                                                                                  |
| ------------------------ | ---------------------- | --------------------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Arena 20 — Customer**  | `apps/customer-mobile` | `POST /customers/me/push-tokens`              | **No**                                 | Push _registration_ scaffolding only: `services/push-notifications.ts`, `services/push-identity.ts`, `PushNotificationBridge.tsx`, and five `__tests__/push-*.test.*` files. **No `bindingSecret`, no `resetBinding`, no `installationId` minted at first run.**            |
| **Arena 3 — Agent**      | `apps/agent-mobile`    | `POST /agents/me/push-tokens`                 | **No**                                 | **No push code at all.** No `expo-notifications`, no `expo-device`, no FCM token acquisition, no `services/push-*`. It does have `services/secure-storage.ts` (a working `expo-secure-store` wrapper with an in-memory fallback), which is the right substrate to build on. |
| Arena 22 — Staff browser | `apps/admin-web`       | `POST /internal/notifications/me/push-tokens` | **No** — proposal only, **unapproved** | No service worker. See `ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md`; no browser implementation until the protocol choice is approved.                                                                                                                                        |

**Do not assume the Customer client is nearly done.** Its push files register a token and handle
navigation/foreground presentation. None of them mints, stores, presents, or rotates a binding
secret, and none of them sends `installationId`. If it were pointed at the new server today, every
registration would be refused — the server requires `installationId` on all three surfaces.

---

## 2. The three operations

All three are authenticated as **the principal itself**. There is deliberately no owner field in any
request body: the owner of a destination is the authenticated caller, full stop. A body that names
another principal is rejected (`400`), not silently ignored.

| Operation   | Method + path                               | Body                                                                                                                       | Success |
| ----------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------- |
| Register    | `POST /{agents,customers}/me/push-tokens`   | `installationId`, `token`, optional `appVersion`/`deviceModel`/`locale`, optional `bindingSecret`, optional `resetBinding` | `201`   |
| List (mine) | `GET  /{agents,customers}/me/push-tokens`   | —                                                                                                                          | `200`   |
| Revoke      | `DELETE /{agents,customers}/me/push-tokens` | `installationId`, optional `reason`                                                                                        | `200`   |

Staff browser uses `POST|GET|DELETE /internal/notifications/me/push-tokens` with the same shapes.

Constraints the client must meet, or the request is refused before any state changes:

- `installationId` — **UUID v4**, client-minted once, persisted in the platform keystore
  (`expo-secure-store`). Never regenerated on token refresh, only on genuine reinstall.
- `token` — 20–4096 chars, `[A-Za-z0-9_:.-]+`. This is an FCM registration token, not the binding
  secret.
- `bindingSecret` — 32–256 chars, `[A-Za-z0-9_-]+`. Generated **by the server**, never by the client.
- `reason` — one of `USER_LOGOUT`, `ACCOUNT_SWITCH`, `SESSION_EXPIRED`. Provider- and
  admin-derived reasons cannot be claimed by an app.

---

## 3. What the server does, by state

The response field `bindingSecretIssued` is the whole recovery contract in one value. Clients should
branch on it rather than on the HTTP status.

| Server state on `POST`                                                               | `bindingSecretIssued` | Meaning for the client                                                                         |
| ------------------------------------------------------------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------- |
| New row (no prior binding for this installation)                                     | **a secret**          | Persist it now. This is your only copy.                                                        |
| Same owner, same installation, **verifier present**, no `resetBinding`               | **`null`**            | Nothing to persist. The old secret remains valid. **Retry is safe and discloses nothing.**     |
| Same owner, same installation, **verifier present**, `resetBinding: true`            | **a secret**          | Old verifier is **replaced**; it stops working immediately.                                    |
| Same owner, same installation, **no verifier** (never issued, or previously cleared) | **a secret**          | A retry after a lost response recovers. Persist it.                                            |
| Different principal, valid `bindingSecret` presented                                 | **a secret**          | Handover succeeded and the secret **rotated**. Persist the new one; the presented one is dead. |
| Different principal, no or wrong `bindingSecret`                                     | — (`409`)             | Refused. **The victim's row is untouched.**                                                    |

Two invariants a client can rely on:

1. **A same-owner retry with a verifier present never rotates and never discloses.** Asking twice
   cannot strand you, and cannot reset a peer.
2. **`resetBinding` only ever affects the caller's own live row.** It cannot rebind or evict another
   principal's installation, because the cross-owner branch refuses those callers before the reset
   code is reachable.

---

## 4. Required client behaviour: the four failure cases

The instruction "retry; the server re-issues" is **wrong on its own** and has been removed wherever it
appeared. Retry recovers only a verifier-less row. A row that already holds a verifier needs an
explicit reset. The table below is the complete decision procedure and must be implemented as such.

### (a) The initial registration response was lost

You do not know whether the server created a row, and if it did, you do not have the secret.

1. Retry `POST` **without** `resetBinding`.
2. If the server had no verifier (the response never reached you before a row was created, or the row
   exists with no verifier), you get `bindingSecretIssued` — persist it. Done.
3. If the server **did** persist a secret you never saw (the response was lost in flight _after_ the
   write), the retry returns `bindingSecretIssued: null`. Your stored secret is absent, so you are
   now in case (c). **Do not loop on step 1** — it will return `null` forever.

### (b) The SecureStore write failed

The server has a verifier; the client has nothing.

1. Treat this exactly like (a) step 3: retry once without `resetBinding` to confirm the server state.
2. If `bindingSecretIssued` is `null`, the server holds a secret this device never stored — perform
   the explicit reset in (c).

Never log the secret, and never write it anywhere except the keystore. If the keystore write throws,
the correct behaviour is to **proceed to reset**, not to keep the value in JS memory and hope.

### (c) Handover succeeded server-side but the new secret was lost

1. `POST` with **`resetBinding: true`**.
2. You are the authenticated owner of that row (handover already made it yours), so the reset applies
   to your own row: the unrecoverable verifier is replaced and a new `bindingSecretIssued` is
   returned.
3. Persist it. The lost secret is dead and cannot be replayed by anyone who captured it.

### (d) The reset response was lost

Same as (a): reset is **idempotent per call** in the sense that repeating it is safe. Calling
`resetBinding: true` again rotates again and returns a fresh secret. The cost is another rotation
(the previous, also-unseen secret dies), not a stranded installation. Retry **with** `resetBinding`
until a secret is durably persisted.

**Do not use `resetBinding` on ordinary refreshes.** It rotates the verifier and invalidates the
secret you currently hold. It is a recovery operation, not a retry flag.

### Recovery must never reset or evict another principal

The client never needs to prove anything beyond its own authenticated session to reset _its own_
binding. It has no ability to reach anyone else's row: presenting no `bindingSecret` for an
installation owned by a different principal returns `409` and leaves that row live and bound. A
client must not attempt to work around a `409` by logging the user out of the other account, by
regenerating `installationId` to "start clean" while the old row is still live, or by any other
route. **A `409` means "this installation belongs to someone else; that person must log out, or
hand it over with their secret."** Surface it as a support case, not as a client-side retry loop.

---

## 5. Storage rules per platform

| Platform         | Where the binding secret lives                       | What may be claimed                                                                                                                        |
| ---------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Customer Android | `expo-secure-store` (Keychain/Keystore-backed)       | Server-issued bearer secret in platform secure storage. **Not** a hardware-bound key.                                                      |
| Agent Android    | `expo-secure-store` via `services/secure-storage.ts` | Same. Note the existing in-memory fallback: it must **not** be used for the binding secret unless it is treated as a lost secret (case b). |
| Staff browser    | **Not decided** (WebAuthn recommended)               | Browser storage must **never** be called a keystore. See the staff proposal.                                                               |

A returned binding secret is a **bearer credential**. It is not non-exportable, it is not
hardware-attested, and possession of it is sufficient to take over the installation. Say that plainly
in any client documentation rather than implying keystore-grade protection.

---

## 6. Where the "retry; server reissues" instruction was wrong, and what it says now

The original client guidance told apps to simply retry and that the server would reissue. That was
true only for a row with **no** verifier. For a row with one, retry returns `null` by design — the
server must not disclose a secret it already holds, and must not silently rotate on an ordinary
retry, or any client could reset a peer's binding by retrying. The guidance is now the four-case
procedure in §4, and each case is pinned by a test:

| Case                          | Test                                                                                                                  | Assertion                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| (a) lost initial response     | `13b. RECOVERY: a lost issuance response is re-issued on same-owner retry, without stranding`                         | a verifier-less row is recovered by retry |
| (b) SecureStore write failure | `13h. a STORAGE FAILURE on the client is indistinguishable from a lost response — retry recovers a verifier-less row` | client-side loss is recoverable           |
| (c) handover secret lost      | `13d. AUTHENTICATED RESET: a same-owner rebind replaces the verifier, and the old secret dies`                        | reset replaces, old secret dies           |
| (d) reset response lost       | `13f. a lost RESET response is recoverable by asking again — reset is idempotent per call`                            | repeating reset is safe                   |
| no silent disclosure          | `13c. an EXISTING secret is never disclosed by a same-owner retry`                                                    | retry returns `null`                      |
| no silent rotation            | `13g. ordinary retry with a verifier present never rotates it, so no client can silently reset a peer`                | retry preserves verifier                  |
| cannot touch a peer           | `13e. reset CANNOT touch another principal: a stranger is still refused, victim bound and live`                       | victim untouched                          |
| replay after handover         | `12b. REPLAY: the spent binding secret cannot be reused after handover`                                               | rotation is real                          |
| concurrent handover           | `12d. concurrent handovers with the same secret: exactly one wins`                                                    | exactly one winner                        |

All of the above are in `test/arena22-push-reassignment-matrix.integration.spec.ts` (**23/23 passing**,
real HTTP against real PostgreSQL). The over-the-wire contract on both native surfaces is
`test/arena22-push-registration-http.integration.spec.ts` (**23/23 passing**).

---

## 7. What each owner must build

### Arena 20 — Customer Android

1. Mint `installationId` (UUID v4) on first run into `expo-secure-store`; never rotate it except on a
   genuine reinstall.
2. Extend `services/push-notifications.ts` registration to send `installationId` — it currently does
   not, so registration fails as-is.
3. Persist `bindingSecretIssued` when present; key name is the client's choice, value is
   server-issued and opaque.
4. Implement the §4 four-case procedure. The reset path is **new**; there is no reset or
   `bindingSecret` concept in the app today.
5. On logout, call `DELETE` with `reason: 'USER_LOGOUT'` **before** discarding the session. The
   offline path already exists on the server as a pending-revocation receipt; it is not implemented
   client-side.
6. Do not treat the existing five `push-*.test.*` files as coverage for any of this — they cover
   registration and presentation, not binding.

### Arena 3 — Agent Android

1. Everything above, plus the push substrate itself: the app has **no** notification dependency, no
   token acquisition, no permission flow. That is new work, not a modification.
2. Reuse `services/secure-storage.ts`, but do **not** let its in-memory fallback silently hold the
   binding secret. If the platform store is unavailable, that is case (b): recover by reset, and say
   so in the UI rather than pretending the secret is stored.
3. The Agent surface is `agents/me/push-tokens` — identical shapes, identical semantics. Do not
   invent an agent-specific variant.

### Both

Report integration status back per-app. "Implemented on the server" and "implemented in the client"
are different facts and the combined report must keep them separate. Neither client may claim the
binding protocol is in place until the four-case procedure is running against a real device.

---

## 8. What is not part of this contract

- **Sending.** No client work here enables it. Push sending stays ungranted (`functionCode: null`),
  groups and bulk stay disabled, and no capability is granted by this document.
- **Recall.** A message already submitted to FCM cannot be recalled. This contract governs
  destination binding only.
- **The staff browser.** Separate proposal, separate decision, **not approved**.
