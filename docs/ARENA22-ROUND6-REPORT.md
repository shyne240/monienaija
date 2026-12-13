# ARENA 22 — Round 6 report: tests, gaps, process, and the one decision I need

**Scope unchanged.** Shared FCM transport, ordinary Agent Android push, staff browser push, individual
custom messages and governed templates. **Groups and bulk disabled.** Capability grants
**unapproved**. No push, merge, deployment, activation, or APK distribution was performed.

**Head:** `c42b6ac` on `arena/b27181af-monienaija` (base `aa6e706`). Nothing pushed.

---

## 1. Verification ledger (this round, re-run from a clean dependency install)

The sandbox was recycled between rounds: `node_modules`, `.env`, and the PostgreSQL data directory
were gone. Everything below was re-established and re-run, not carried over as a claim.

| Check                                                     | Result                                                      |
| --------------------------------------------------------- | ----------------------------------------------------------- |
| `tsc --noEmit`                                            | **clean**                                                   |
| Targeted integration set (38 suites)                      | **543 / 543 pass**, exit 0                                  |
| `arena22-push-reassignment-matrix`                        | **23 / 23** — includes all six recovery/lost-response cases |
| `arena22-push-registration-http`                          | **23 / 23** — both native surfaces over real HTTP           |
| `arena22-workforce-push-dispatch{,-authorization}`        | **pass**                                                    |
| `environment-inventory`                                   | **8 / 8** (one new, negative-controlled)                    |
| `migration-inventory` + `production-readiness`            | **30 / 30**                                                 |
| Unit suite (`--maxWorkers=2`)                             | **3881 / 3882**; 3 suites unusable in-sandbox (see §7)      |
| `prettier --check` on all ARENA 22 docs + touched sources | **clean**                                                   |

The full 249-suite sequential run remains **impossible in this sandbox** (Node heap OOM at ~3.9 GB,
exit 134). That is a resource limit, not a result; see §7 for exactly what that means.

---

## 2. The new defect found this round — and it was mine

| #   | Defect                                                                                                                                                                                                                                             | State     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| 1   | `NOTIFICATION_PUSH_LINK_KEY` existed in the schema but was documented in neither `.env.example` nor the environment inventory.                                                                                                                     | **Fixed** |
| 2   | The same key **rejected the blank value I then documented for it**. `z.string().optional()` still fails `''` against `.min(32)`, so anyone who copied `.env.example` got a boot failure instead of the documented "no link is attached" behaviour. | **Fixed** |

Item 2 is worth dwelling on, because it is the same mistake as item 1 one level deeper. I treated a
committed example file as documentation. It is an executable contract: it is the thing people copy,
and a value that is documented must be a value that boots. The fix uses the empty-as-unset
`preprocess` shape that every other optional string in `src/config/environment.ts` already uses —
the odd one out was the one I had just added.

It is pinned by a new test that asserts blank → accepted, 31 chars → rejected, 32 chars → accepted.
I confirmed the test **fails against the old schema** before keeping it, so it is a real control and
not a test that would pass no matter what.

Full ARENA 22 defect list (10 rows) and per-item narrative: `docs/ARENA22-HANDOFF-REPORT.md`.

---

## 3. The recovery contract, stated as it actually is

The client instruction **"retry; the server re-issues" was wrong** and has been removed. It is true
only for a row that has no verifier. For a row that has one, a retry returns
`bindingSecretIssued: null` — it must, because disclosing a held secret would be a leak and silently
rotating on retry would let any client reset a peer's binding.

| Client situation                        | Correct action                                                                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| (a) initial registration response lost  | retry **without** `resetBinding`; if `null`, go to (c)                                    |
| (b) SecureStore write failed            | same as (a); never hold the secret in JS memory "for now" through a failed keystore write |
| (c) handover succeeded, new secret lost | `resetBinding: true` — replaces your own verifier, old one dies                           |
| (d) reset response lost                 | repeat `resetBinding: true`; each call rotates, never strands                             |

A reset can only reach the caller's **own** live row. Presenting nothing for an installation owned by
a different principal is a `409` and leaves that row live and bound — a client must not work around
that by regenerating `installationId` or logging the other user out.

All of this is documented for the app owners in **`docs/ARENA22-NATIVE-BINDING-CONTRACT.md`** with
the exact server states and the test that pins each case.

---

## 4. Native client handoffs — recorded separately, as asked

I did **not** assume the existing Customer client implements the new protocol. It does not.

| Owner                    | Surface                                       | Status                        | Evidence                                                                                                                                                                                                                                                                          |
| ------------------------ | --------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Arena 20 — Customer**  | `POST /customers/me/push-tokens`              | **Not implemented**           | Push _registration_ scaffolding only (`push-notifications.ts`, `push-identity.ts`, `PushNotificationBridge.tsx`, 5 `push-*.test.*`). **No `bindingSecret`, no `resetBinding`, and it does not send `installationId`** — as-is, every registration would be refused by the server. |
| **Arena 3 — Agent**      | `POST /agents/me/push-tokens`                 | **Not implemented**           | **No push code at all**: no `expo-notifications`, no token acquisition, no permission flow. It does have `services/secure-storage.ts`, a usable `expo-secure-store` wrapper — with an in-memory fallback that must **not** be allowed to hold the binding secret.                 |
| Arena 22 — Staff browser | `POST /internal/notifications/me/push-tokens` | **Proposal only, unapproved** | No service worker in `apps/admin-web`. Nothing implemented, by instruction.                                                                                                                                                                                                       |

The two handoffs are `docs/ARENA22-NATIVE-BINDING-CONTRACT.md` §7 — a per-owner build list, not a
shared one, because Agent Android needs the whole push substrate and Customer Android needs the
protocol retrofitted onto scaffolding that predates it.

---

## 5. Staff browser — proposal, not a claim

**I propose Arena 22 as owner of the bounded Admin Web push slice.** This is a proposal; it is not
agreed and nothing has been built. Before any edit I would coordinate the overlapping shell files
first — `Layout.tsx` is ~1,444 lines and any service-worker registration, push permission prompt, or
logout hook touches it.

**Recommendation: WebAuthn as the authority of record, WebCrypto non-extractable ECDSA as fallback
only.** WebAuthn is origin-bound, phishing-resistant, and the private key never enters JavaScript.
A WebCrypto key also cannot be exported — but it _can be used_: injected script can ask it to sign an
attacker-chosen challenge, so it is a weaker story, not an equal one. It exists to cover browsers or
deployments where an authenticator cannot be required at registration time.

Registration, handover, replay protection, logout and recovery are specified in
**`docs/ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md`** §3. **No browser protocol implementation until
this is approved.**

Browser storage will never be described as a keystore in anything I write.

---

## 6. The residual dispatch race, described accurately

There are **no database locks held across provider I/O**, and **nothing recalls a submitted message**.

What Option B actually does: immediately before submission, for **individually authored workforce
custom messages only**, the dispatcher re-checks that the sender still holds an ACTIVE,
non-read-only assignment, still holds the exact capability code the message was sent under, and is
still ACTIVE in the **persisted** institution. If any dependency is missing — including a missing
capability code, which must never fall back to "any active role will do" — the check **refuses**.

Automatic system and transaction events are structurally exempt: they never carry a workforce
authorization context, so this path is not reachable for them.

The honest limitation: this narrows the window between authorization and submission; it does not
close it. A revocation that lands after the check but before the provider accepts the message will
still be delivered. The check is also not a recall mechanism — once FCM has the message, no amount
of re-checking takes it back.

---

## 7. Gaps and what the numbers do not prove

- **The full suite did not run.** 249 integration suites in one process exhausts the heap. I ran a
  38-suite targeted set covering everything this round touches, at 543/543. That is strong evidence
  about the touched surface and **no evidence at all about the other ~211 suites**. Do not read it as
  a green full run.
- **3 unit suites are unusable in this sandbox**, not failing: two were killed by the OS under memory
  pressure (SIGKILL, exit null) and pass in isolation (`pg-run-namespace`, `module-di-wiring`, 36/36
  together). The third, `test/consolidated-matrix.spec.ts`, requires commit `dd1b631` which does not
  exist in this shallow clone — a cloning artifact, not a defect, and it should not be "fixed".
- **Neither native client is implemented**, so the contract is proven against HTTP and the database,
  never against a real device. Server-side tests cannot prove an app persists a secret correctly.
- **`.env` is required and git-ignored.** `node scripts/prepare-pg-test-env.js --create-if-missing`
  regenerates it from committed sources; without it a family of suites fails closed on workforce
  configuration. I hit exactly that after the sandbox reset.
- **No capability is granted**, so every send path refuses everyone by design. A passing dispatch
  test proves the refusal and the authorization logic, not delivery to a real device.

---

## 8. Process notes — what I got wrong and changed

1. **I trusted my own earlier claims.** After the sandbox reset I re-derived every result in §1 from
   a fresh install rather than repeating last round's numbers. Two of last round's "green" claims did
   not survive contact with a clean environment.
2. **I documented without executing.** Item 2 in §2 is the direct consequence. The rule I am applying
   now: anything I put in a committed example or template gets run, not just written.
3. **I nearly accepted an environmental failure as a regression.** The first `rf` run showed 10
   failures that were entirely my own run ID (`rf1`, too short for the harness's namespace rule).
   Reading the error before theorising about the code is what separated the two.
4. **I kept the negative control.** The new environment test was run against the reverted code to
   prove it fails there. A test that has never failed is not yet evidence.

---

## 9. Next action

**One decision blocks the browser work:** approve or reject the staff-browser proposal, and confirm
whether Arena 22 owns that slice. Everything on the native side is a handoff, not a request: Arena 20
and Arena 3 can start against `docs/ARENA22-NATIVE-BINDING-CONTRACT.md` whenever they are ready.

If approved, my first action is not code — it is a file-coordination pass on `Layout.tsx` and the
Admin Web shell, since the service-worker registration, permission prompt, and logout hook all land
there.

---

## 10. Copyable URLs

Repository (this branch):

```
https://github.com/shyne240/monienaija/tree/arena/b27181af-monienaija
```

This round-6 report (anyone with the link):

```
https://docs.google.com/document/d/1dGb-q28f3s4ec4P98XkODUFw0Aodf8uDq8_0CGh4rB8/edit?usp=drivesdk
```

Handoff report, corrected this round (10 rows, supersedes the earlier link):

```
https://docs.google.com/document/d/15PrGBulz9UNFTUKn8Oskv_lMCoVRn83OrZ6XxfOkKUE/edit?usp=drivesdk
```

Native installation-binding contract for Arena 20 and Arena 3:

```
https://docs.google.com/document/d/1mzWMQ1HbAL0D7RSngjPuXLnh8hCMHtQXhvba_O1SDM0/edit?usp=drivesdk
```

Handoff report, **superseded** copy from before this round's two fixes (kept only so an earlier link
does not silently point at stale content):

```
https://docs.google.com/document/d/16Hor10PVp-dBQaUiBylzJE7f3Ba05V6YHkQ0MoM0Ba4/edit?usp=drivesdk
```

Staff-browser binding proposal:

```
https://docs.google.com/document/d/1DHfvNRRF9MXQqJaSbr8CZVJVCZ_MNYH9T4T3D_x2kpM/edit?usp=drivesdk
```

Installation binding secret (design note; older than this round's contract):

```
https://docs.google.com/document/d/1RtxUWzUzrRfz0eFQ1DuKUAz8fF16F0DH/edit?usp=drivesdk&rtpof=true&sd=true
```

In-repo documents, if you would rather read them where they are versioned with the code:

```
docs/ARENA22-NATIVE-BINDING-CONTRACT.md
docs/ARENA22-STAFF-BROWSER-BINDING-PROPOSAL.md
docs/ARENA22-CAPABILITY-APPROVAL-TABLE.md
docs/ARENA22-HANDOFF-REPORT.md
docs/ARENA22-DISPATCH-AUTHORIZATION-CONTRACT.md
docs/ARENA22-PUSH-REASSIGNMENT-MATRIX.md
docs/ARENA22-INSTALLATION-BINDING-SECRET.md
```

---

## 11. The 15-row capability table, in full

Nothing here is granted. `functionCode: null` refuses every request regardless of role, and an HTTP
test proves that against the running application.

| #   | Capability                          | Role                    | Allowed?                                                                                              | Institution scope                                                                                                 | Platform-wide? |
| --- | ----------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------- |
| 1   | `notification.agent_send`           | `OPERATIONS`            | **Allowed (proposed)**                                                                                | Sender assigned to the recipient's affiliated institution; recipient affiliation `ACTIVE`, institution `APPROVED` | **No**         |
| 2   | `notification.agent_send`           | `FINANCE_PREPARER`      | **Allowed (proposed)**                                                                                | same                                                                                                              | **No**         |
| 3   | `notification.agent_send`           | `AGENT_NETWORK_MANAGER` | **Allowed (proposed)**                                                                                | same                                                                                                              | **No**         |
| 4   | `notification.agent_send`           | `FINANCE_CONTROLLER`    | **Denied**                                                                                            | —                                                                                                                 | No             |
| 5   | `notification.agent_send`           | `FINANCE_AUDITOR`       | **Denied** (read-only principal)                                                                      | —                                                                                                                 | No             |
| 6   | `notification.agent_send`           | `SUPER_ADMIN`           | **Denied by default** — no implicit grant; needs an explicit catalogue grant like any other role      | —                                                                                                                 | **No**         |
| 7   | `notification.staff_send`           | `FINANCE_CONTROLLER`    | **Allowed (proposed)**                                                                                | Sender and recipient both `ACTIVE` in the SAME persisted institution; intersection, never existence               | **No**         |
| 8   | `notification.staff_send`           | `FINANCE_AUDITOR`       | **Denied** (read-only; may not author messages)                                                       | —                                                                                                                 | No             |
| 9   | `notification.staff_send`           | `OPERATIONS`            | **Allowed (proposed)**                                                                                | same as row 7                                                                                                     | **No**         |
| 10  | `notification.staff_send`           | `FINANCE_PREPARER`      | **Denied**                                                                                            | —                                                                                                                 | No             |
| 11  | `notification.staff_send`           | `SUPER_ADMIN`           | **Denied by default** — same reasoning as row 6                                                       | —                                                                                                                 | **No**         |
| 12  | `notification.staff_send`           | `AGENT_NETWORK_MANAGER` | **Denied**                                                                                            | —                                                                                                                 | No             |
| 13  | **Platform-wide messaging**         | _any role_              | **Denied** — `platformSendScope: null`; `institution.attribution.view` is explicitly not a send grant | n/a                                                                                                               | **Denied**     |
| 14  | Groups / bulk                       | _any role_              | **Denied** — out of scope, not implemented                                                            | n/a                                                                                                               | **Denied**     |
| 15  | Automatic system/transaction events | _system_                | **Unchanged** — not governed by this table and NOT subject to the Option B sender check               | existing rules                                                                                                    | existing       |

There is no implicit or inherited `SUPER_ADMIN` grant, no platform-wide exception, and no
read-capability-to-send widening anywhere in it. Rows 6 and 11 deny `SUPER_ADMIN` by default because
"administrator therefore messenger" is exactly the assumption that turns an admin flag into a
broadcast capability. Read-only principals are denied in both capabilities regardless of role, and
dispatch re-checks it (`SENDER_READ_ONLY`).

Source of record: `docs/ARENA22-CAPABILITY-APPROVAL-TABLE.md` §3 lists the four places a grant would
have to be changed — none of them done.
