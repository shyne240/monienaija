# ARENA 22 — Corrected handoff: native binding contract, client ownership, capability table

**Branch** `arena/b27181af-monienaija` · **base** `aa6e706` · no push, merge, deployment, activation
or APK distribution. No capability granted. Groups and bulk remain disabled.

This handoff replaces the previous one. It contains three corrections to my own earlier report, two
defects found while writing it, and one open decision that belongs to you.

---

## 0. What changed in this revision

| #   | Finding                                                                                                                                                                                                                                            | State                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 1   | No **authenticated reset** existed. A client that lost a secret it once held could only log out.                                                                                                                                                   | **Fixed** — `resetBinding`                              |
| 2   | The **customer** DTO had no `bindingSecret` at all, so customers could never hand over.                                                                                                                                                            | **Fixed**                                               |
| 3   | My client instruction "retry; the server re-issues" was **wrong** for a row that already has a verifier.                                                                                                                                           | **Corrected**                                           |
| 4   | `ProductionReadinessService` still expected head `…1301`; a freshly migrated database would refuse to boot.                                                                                                                                        | **Fixed** — a real regression I introduced in round 3/4 |
| 5   | The migration-chain inventory test still pinned 186 identities; the chain now has 195.                                                                                                                                                             | **Fixed**                                               |
| 6   | Staff-browser ownership: I now **propose Arena 22**, with a concrete protocol, pending your approval.                                                                                                                                              | **Proposal**                                            |
| 7   | **Real product bug**: the notification events list returned **HTTP 500** to an operator, because `workforce.push_message` is PUSH-only while the registry projected SMS/EMAIL/PUSH for every editable event and threw on the missing rows.         | **Fixed**                                               |
| 8   | Eight suites pin the migration inventory/head by literal; seven new push migrations broke them — the same class of defect as item 4.                                                                                                               | **Fixed**                                               |
| 9   | `NOTIFICATION_PUSH_LINK_KEY` was added to the env schema but never documented in `.env.example` or the environment inventory.                                                                                                                      | **Fixed**                                               |
| 10  | That same key **rejected its own documented empty value**: `optional()` still fails `''` against `min(32)`, so a copied `.env.example` booted nothing. It now uses the empty-as-unset preprocessor every other optional string in the schema uses. | **Fixed**                                               |

Items 4, 7, 8 and 10 are the ones worth dwelling on.

Item 4: adding seven migrations without advancing the readiness marker means every deployment would
have failed its schema check. **Item 8 is the same defect in eight more suites** that pinned the chain
by literal count. Both were caught by suites outside my own, which is exactly what this handoff should
surface rather than hide.

Item 10 is the same class again, and the most embarrassing: I documented a variable as blank in
`.env.example` while its schema rejected a blank value, so anyone who copied the example got a boot
failure rather than the documented "no link is attached" behaviour. A committed example file is an
executable contract; treating it as documentation is the mistake.

Item 7 is a genuine product defect no ARENA 22 test covered: an operator opening the notification
events screen got a 500, because the registry treated "ordinary, editable event" as "has SMS, EMAIL and
PUSH rows", and `workforce.push_message` legitimately has only a PUSH row. It now declares its channel
set explicitly. That is a behaviour change on an existing screen, so it is called out here rather than
buried; `notification-registry` now passes 10/10.

---

## 1. The native binding contract, precisely

A 256-bit random **bearer secret**. The server stores only `sha256(secret)` and compares digests in
constant time. **No signature, no challenge, no attestation.** It is not non-exportable and this
document will not call it that.

### 1.1 Four recovery situations, three request shapes

The server cannot tell the four apart, so it acts only on whether the row currently holds a verifier.

| #   | Situation                                | Server state              | Request                        | Answer                                     |
| --- | ---------------------------------------- | ------------------------- | ------------------------------ | ------------------------------------------ |
| 1   | Initial registration response lost       | row, **no verifier**      | plain retry                    | **new secret issued**                      |
| 2   | SecureStore write failed after a 201     | row, **verifier present** | plain retry                    | `null` — nothing issued, nothing disclosed |
| 2′  | …client knows it lost the secret         | row, **verifier present** | **`resetBinding: true`**       | **new secret**, previous one dead          |
| 3   | Handover ok server-side, new secret lost | row, **verifier present** | **`resetBinding: true`**       | **new secret** for the current owner       |
| 4   | The reset response itself was lost       | row, **verifier present** | **`resetBinding: true`** again | **new secret** — repeatable, never wedged  |

**The corrected client instruction:**

> Retry to recover a row with **no** verifier. If the response carries `bindingSecretIssued: null`
> **and** you hold no secret, send the same request once with `resetBinding: true`. Never loop, never
> overwrite a stored secret with `null`, and never treat `null` as "the server has none".

`null` is deliberately ambiguous between "you already hold one" and "one exists that you do not
hold". Only the client knows which, and only an explicit request resolves it.

### 1.2 The reset cannot be turned into an eviction

| Attempt                                                         | Result                                                                      |
| --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Same owner, own row, `resetBinding: true`                       | Rebind; rotation timestamp recorded                                         |
| **Different** principal, `resetBinding: true`, no secret        | `409 PUSH_INSTALLATION_BINDING_UNPROVEN`; victim's digest byte-identical    |
| **Different** principal, `resetBinding: true`, **wrong** secret | `409 PUSH_INSTALLATION_BINDING_INVALID`; victim's row live and still theirs |
| Same stranger, twice                                            | Same refusals; no state change                                              |
| Any other owner's row                                           | Still requires that row's binding secret, `resetBinding` or not             |

The cross-owner branch runs **before** the same-owner reset block, so a stranger's reset request
never reaches it. The rebind **replaces** the digest rather than adding a second one, so the old
secret dies immediately.

### 1.3 Where the old wording was wrong

Previous: _"If the Keystore write fails, treat the registration as failed and retry — the server
re-issues on the same-owner retry (no verifier present)."_ That is false when the server wrote the
verifier before the client's storage failed — the normal case. The retry returns `null` and the
client would wait forever. Corrected in `ARENA22-INSTALLATION-BINDING-SECRET.md` §4.1 and §7.1/§7.2,
and pinned by test `13h`, which asserts the `null` explicitly rather than the convenient behaviour.

---

## 2. Both native client owners — separate integration status

### Arena 20 — Customer Android (`apps/customer-mobile`)

**Status: NOT implemented. The existing client predates the protocol.**

Evidence: `src/services/push-notifications.ts` posts
`{installationId, token, appVersion, deviceModel, locale}` and stores only
`push_installation_id_v1`, `push_registered_customer_id_v1`, `push_registered_token_suffix_v1`,
`push_last_outcome_v1`, `push_pending_revocation_v1`. Nothing reads, stores or presents
`bindingSecretIssued`, and there is no reset path. **Do not treat the shipped customer app as
implementing this.**

Tasks: persist `bindingSecretIssued` under a new durable key **before** treating registration as
successful; never log it; present it on account switch; on `null` + no stored secret send
`resetBinding: true` once; write-then-delete on rotation.

### Arena 3 — Agent Android (`apps/agent-mobile`)

**Status: NOT implemented, and further from ready than the customer app.** `apps/agent-mobile` has
**no `expo-notifications` dependency**, no push service module, no installation identity, and no
secret storage. It cannot obtain an FCM token today.

Tasks: add `expo-notifications` (blocking prerequisite), mint and persist an installation id, register
at `POST /api/v1/agents/me/push-tokens`, apply the same five storage rules as Arena 20, and revoke on
logout. Coordinate with Arena 22 before editing anything this contract describes.

**Both owners get the identical contract and identical reason codes.** Only the route and the storage
class differ.

---

## 3. The 15-row capability table — verbatim

Nothing in this table is granted. `functionCode: null` refuses every send route; groups/bulk are
disabled; no activation has occurred.

| #   | Capability                          | Role                    | Allowed?                                                                                                        | Institution scope                                                                                                 | Platform-wide? |
| --- | ----------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | `notification.agent_send`           | `OPERATIONS`            | **Allowed (proposed)**                                                                                          | Sender assigned to the recipient's affiliated institution; recipient affiliation `ACTIVE`, institution `APPROVED` | **No**         |
| 2   | `notification.agent_send`           | `FINANCE_PREPARER`      | **Allowed (proposed)**                                                                                          | same                                                                                                              | **No**         |
| 3   | `notification.agent_send`           | `AGENT_NETWORK_MANAGER` | **Allowed (proposed)**                                                                                          | same                                                                                                              | **No**         |
| 4   | `notification.agent_send`           | `FINANCE_CONTROLLER`    | **Denied**                                                                                                      | —                                                                                                                 | No             |
| 5   | `notification.agent_send`           | `FINANCE_AUDITOR`       | **Denied** (read-only principal)                                                                                | —                                                                                                                 | No             |
| 6   | `notification.agent_send`           | `SUPER_ADMIN`           | **Denied by default** — no implicit grant; must be granted explicitly through the catalogue like any other role | —                                                                                                                 | **No**         |
| 7   | `notification.staff_send`           | `FINANCE_CONTROLLER`    | **Allowed (proposed)**                                                                                          | Sender and recipient both `ACTIVE` in the SAME persisted institution; intersection, never existence               | **No**         |
| 8   | `notification.staff_send`           | `FINANCE_AUDITOR`       | **Denied** (read-only principal; a read-only role may not author messages)                                      | —                                                                                                                 | No             |
| 9   | `notification.staff_send`           | `OPERATIONS`            | **Allowed (proposed)**                                                                                          | same as row 7                                                                                                     | **No**         |
| 10  | `notification.staff_send`           | `FINANCE_PREPARER`      | **Denied**                                                                                                      | —                                                                                                                 | No             |
| 11  | `notification.staff_send`           | `SUPER_ADMIN`           | **Denied by default** — same reasoning as row 6                                                                 | —                                                                                                                 | **No**         |
| 12  | `notification.staff_send`           | `AGENT_NETWORK_MANAGER` | **Denied**                                                                                                      | —                                                                                                                 | No             |
| 13  | **Platform-wide messaging**         | _any role_              | **Denied** — `platformSendScope: null`; `institution.attribution.view` is explicitly not a send grant           | n/a                                                                                                               | **Denied**     |
| 14  | Groups / bulk                       | _any role_              | **Denied** — out of scope, not implemented                                                                      | n/a                                                                                                               | **Denied**     |
| 15  | Automatic system/transaction events | _system_                | **Unchanged** — not governed by this table and NOT subject to the Option B sender check                         | existing rules                                                                                                    | existing       |

Denied by construction: an implicit or inherited `SUPER_ADMIN` grant, any platform-wide exception,
and any read-capability-to-send widening. Granting anything requires four coordinated edits
(`SEND_CAPABILITIES`, the module factory, the catalogue seed, and the route policy `requiredFunctions`)
— none made.

---

## 4. Staff browser — proposing Arena 22 as owner

**Proposal only. No browser protocol code exists and none will be written until approved.** Full
document: `docs/ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md`.

### Recommendation: **WebAuthn**, not WebCrypto

| Option                                     | Verdict                                                                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| WebAuthn (`credentials.create`/`get`)      | **Recommended.** Origin-bound, hardware-backable, key never enters JavaScript.                                         |
| WebCrypto non-extractable ECDSA key in IDB | **Fallback.** Key cannot be exported, but injected script can still use it as a signing oracle.                        |
| Bearer secret in IndexedDB/`localStorage`  | **Rejected.** Script-readable, profile-wipeable, no origin binding — a straight port of the native scheme, and unsafe. |
| No browser rebind                          | **Acceptable fallback** and a decision, not a default.                                                                 |

`clientDataJSON` carries the **origin** and the server **challenge**, so a signature harvested on
another origin or for another challenge is useless.

- **Registration:** server issues a CSPRNG challenge bound to `(principal, installation, challengeId)`
  with a ≤120 s expiry and single use; client returns attestation; server verifies `type`, `challenge`,
  exact `origin`, `rpIdHash`, and stores the credential id + COSE public key. The row's
  `installation_binding_hash` stays NULL — the existing `chk_push_binding_single_verifier` constraint
  enforces that a row never carries two kinds of verifier.
- **Handover:** the challenge is issued to the **incoming** principal, but must be signed by the
  credential **currently bound to the row**. Old row revoked, verifier cleared, new row written in
  one transaction — the same single-live-verifier rule the native path already enforces.
- **Replay protection:** single-use challenge consumed in-transaction; ≥128-bit challenge; bound to
  one principal and one installation; expiry checked server-side; `FOR UPDATE` plus the partial unique
  index means exactly one concurrent handover wins. No lock is held across any network call.
- **Logout:** `DELETE …/push-tokens` already exists and is owner-scoped, and requires **no signature**
  — a browser with a broken authenticator can always retire its own row.
- **Recovery:** there is no secret to lose in transit, because nothing secret is sent. A lost
  registration response is recovered by repeating with a fresh challenge. A lost authenticator cannot
  be re-derived — sign out, then register a new credential. No server-side "recovery code" should
  exist for it.

### Coordination before any edit

`apps/admin-web` has **no service worker and no Web Push subscription code**. The shared shell files
must be coordinated with the Admin Web owner first: `Layout.tsx` (1,444 lines, owns navigation),
`App.tsx` (72 lines, owns composition), `services/api-client.ts` (owns auth headers), and
`vite.config.ts` / `index.html` (service-worker serving). Nothing there will be touched unilaterally.

### Decisions requested

1. Approve or reject **Arena 22** as owner of this bounded slice.
2. Choose the protocol: WebAuthn (recommended), WebCrypto fallback, or no browser rebind.
3. Confirm an authenticator prompt at registration is acceptable UX.
4. Name the Admin Web coordination point for the four shell files.

Until all four are answered, staff-browser binding is **blocked**, not pending.

---

## 5. The residual dispatch race, described accurately

- The authorization re-check runs **immediately before** the provider call.
- **No database lock is held across provider I/O.** Holding one would be worse: it would stall every
  registration and send on a shared row for the duration of an FCM round trip, to buy a guarantee an
  external system can never actually give.
- Therefore the guarantee is: **no submission occurs after a negative check.** It is **not**: "nothing
  reaches the recipient."
- A revocation, capability removal or session expiry that lands **after** the provider accepted the
  message is **not recalled**. FCM offers no recall primitive and the message may already be on the
  device.
- The window is one provider call wide and is pinned by a test that removes authority after the check
  and asserts the message still goes out — a negative control, so nobody later "fixes" it into an
  overclaim.

---

## 6. Evidence — plaintext URLs

Local repository paths (documents are in the repo; clone and open, or read via git):

```
docs/ARENA22-INSTALLATION-BINDING-SECRET.md
docs/ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md
docs/ARENA22-CAPABILITY-APPROVAL-TABLE.md
docs/ARENA22-DISPATCH-AUTHORIZATION-CONTRACT.md
docs/ARENA22-PUSH-REASSIGNMENT-MATRIX.md
docs/ARENA22-PUSH-FILE-BOUNDARIES.md
docs/ARENA22-HANDOFF-REPORT.md      (this document)
```

Published binding-contract document (Google Drive, anyone-with-link **reader**):

```
https://docs.google.com/document/d/1RtxUWzUzrRfz0eFQ1DuKUAz8fF16F0DH/edit?usp=drivesdk&ouid=114066745065509413703&rtpof=true&sd=true
```

This handoff report, also published to Drive (anyone-with-link **reader**):

```
https://docs.google.com/document/d/16Hor10PVp-dBQaUiBylzJE7f3Ba05V6YHkQ0MoM0Ba4/edit?usp=drivesdk
```

Staff-browser binding proposal (Google Drive, anyone-with-link **reader**):

```
https://docs.google.com/document/d/1DHfvNRRF9MXQqJaSbr8CZVJVCZ_MNYH9T4T3D_x2kpM/edit?usp=drivesdk
```

Repository:

```
https://github.com/shyne240/monienaija/tree/arena/b27181af-monienaija
```

Nothing above grants access to a running system: nothing is deployed, and no route can send.

---

## 7. Tests

| Suite                                           | Tests  | Covers                                                                                   |
| ----------------------------------------------- | ------ | ---------------------------------------------------------------------------------------- |
| `arena22-push-reassignment-matrix`              | **23** | eviction closed, handover, rotation, replay, concurrency, **recovery + reset (13b–13h)** |
| `arena22-push-registration-http`                | 23     | customer/agent/staff registration over real HTTP                                         |
| `arena22-workforce-push-send`                   | 21     | preview/confirm authorization                                                            |
| `arena22-push-notifications`                    | 42     | FCM payload, scope distinction, token replay refused                                     |
| `arena22-workforce-push-dispatch-authorization` | 20     | recipient gates + capability-exact Option B + residual race                              |
| `arena22-push-audiences`                        | 18     | audience isolation, ownership                                                            |
| `arena22-push-self-registration`                | 15     | scope substitution + binding-secret reassignment                                         |
| `arena22-push-registration-retry-scope`         | 7      | retry narrowed to the two live-destination constraints                                   |
| `arena22-workforce-push-dispatch`               | 5      | worker integration, Option B flipped                                                     |
| `arena22-workforce-push-concurrency`            | 5      | `FOR SHARE` + negative control                                                           |
| `arena22-workforce-push-governed`               | 4      | governed path, no trigger shortcuts                                                      |
| `arena22-push-route-policy`                     | 6      | staff route cannot fall through to the internal catch-all                                |
| `notification-migration-upgrade-01`             | 2      | migration compatibility                                                                  |
| `arena21-customer-notification`                 | 4      | customer path unaffected                                                                 |

New tests for the recovery contract:

| Test  | Proves                                                                             |
| ----- | ---------------------------------------------------------------------------------- |
| `13b` | No verifier → re-issued, and the recovered secret really works                     |
| `13c` | Verifier present → `null`, prior secret never in the response                      |
| `13d` | Explicit reset replaces the verifier; the **old** secret is refused afterwards     |
| `13e` | A stranger cannot reset anyone; victim's digest byte-identical, victim still works |
| `13f` | Lost reset response recovered by asking again; only the newest secret is live      |
| `13g` | Ten plain retries leave the digest byte-identical — reset is opt-in                |
| `13h` | Storage failure: plain retry is `null`, reset recovers                             |

Repository-wide: the full integration chain was run end to end after the migration-inventory fix
(counts below are from that run).

---

## 8. Remaining gaps

1. **No client implements the protocol** — neither Arena 20 nor Arena 3. Server side only.
2. **Staff-browser protocol undecided** and no owner confirmed; proposal above.
3. **Physical-device acceptance NOT VERIFIED.** No APK built or distributed.
4. **Browser binding, if approved, will still be weaker than native** — it protects reassignment, not
   delivery, and a stolen push subscription still delivers until revoked.
5. **No capability granted, nothing activated, no push/merge/deploy.**

## 9. Next action

1. You approve or reject the four staff-browser decisions in §4.
2. Hand §2 to Arena 20 and Arena 3 as the shared contract.
3. Owner review of this handoff, then decide whether to grant any capability — which is a separate
   four-file change that has not been made.
