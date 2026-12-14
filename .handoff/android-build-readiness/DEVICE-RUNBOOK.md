# Arena 3 — Prioritized physical-device runbook (Agent Mobile)

Sanitized. No secrets, tokens, credentials, source, signing material or APKs. This runbook **reuses**
the existing acceptance checklist IDs (`DS-`, `NM-`, `A088-`, `GN-`, `PD-`) — it defines no new
checks and marks nothing passed.

**Revisions.** Client code HEAD `e31a32ba7f64219e24a57ba79f75c5b99e2790cd`; preserved lineage
`a7fb62dc44e6c300a620195dd9207b65972c4128`; server tested `1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`.

**Acceptance status:** all 32 native checks are **NOT PERFORMED (0 passed)**. Every row below is only
satisfied by an observation on a **physical Android handset**. An emulator is refused by the client's
own policy — a result on an emulator proves nothing. A still screenshot cannot satisfy `NM-1` or
`NM-2`; they need a recording.

---

## 0. Preflight — do these before any check

| Step | Do this | Pass if |
|---|---|---|
| 0.1 Device | A physical handset on **Android 13+** (API 33+), since `POST_NOTIFICATIONS` is a runtime permission. Record model, Android version, build fingerprint. | Device identity recorded with the run |
| 0.2 Build under test | Install the APK built for the `testing` profile, pointed at the **isolated test backend**. Record the exact commit, profile name, `versionCode`, and that the build is the push-disabled variant (unless Firebase is provisioned, §6). | The `testing` endpoint, not production, is the API base |
| 0.3 Environment | Confirm the device can reach the isolated test backend (same network or reachable HTTPS origin). Confirm the session/credentials used are **test** credentials, not production records. | The device authenticates against the test backend |
| 0.4 Baseline state | Start from a **clean install** (uninstall first) with no stored session. | App opens on Sign In (this is also part of `NM-3`) |

> **Note on the test backend:** the in-repo local launcher binds `127.0.0.1` and cannot be reached
> from a handset; the `testing` profile currently carries the placeholder URL. Both are inputs in
> `MISSING-INPUTS-AND-DEPENDENCY-CHECKLIST.md` buckets 1–2. Checks below that require sign-in are
> blocked until the reachable test URL is supplied; `NM-*` can be run against any reachable endpoint.

---

## 1. Priority A — Startup & motion (run first, cheapest, and gates trust)

These need no session and no Firebase.

| Order | ID | Do this | Pass criterion | Evidence |
|---|---|---|---|---|
| A1 | `NM-1` | Cold start; record the **first 3 s**. | Native splash → Sign In with **no white flash and no layout jump**; the brand mark holds position. Native splash bg is `#FFFFFF`, matching the in-app startup bg. | **Screen recording** (not a still) |
| A2 | `NM-2` | Let the startup brand loader run ≥5 s. | The **GIF animates** through frames (not one static frame). | **Video** ≥5 s showing distinct frames |
| A3 | `NM-3` | Real cold start with no stored session. | Lands on **Sign In** with no authenticated flash. | Recording |
| A4 | (support) | Confirm the startup testIDs exist on-device: `startup-screen`, `startup-loader`, `startup-status`. | Startup screen renders "Opening MonieNaija Agent". | Screenshot |

---

## 2. Priority B — Native durable storage (`DS-1`…`DS-5`)

`getDurable` **throws** where there is no durable store and deliberately does **not** fall back to
volatile memory. `DS-5` is the important one: verify the refusal, not only the happy path. Do not
weaken any storage safeguard to obtain a capture.

| Order | ID | Do this | Pass criterion | Evidence |
|---|---|---|---|---|
| B1 | `DS-1` | Open the claim/recovery form on device. | Form **mounts**; no "storage is unavailable" refusal. | Screenshot |
| B2 | `DS-5` | Force a keystore failure (e.g. a device state that makes secure storage fail) and retry a write. | The app **refuses** rather than pretending it saved. | Screenshot of the refusal |
| B3 | `DS-2` | Kill the app mid-flow; relaunch. | Recovery record still present with the **same** idempotency key. | Two screenshots + restart |
| B4 | `DS-4` | Complete an operation, then relaunch. | No stale recovery record on next launch (`removeDurable` cleared it). | Screenshot |
| B5 | `DS-3` | Power-cycle the device. | Same record after reboot. | Screenshot |

---

## 3. Priority C — Authentication, recovery & PIN

### 3.1 Authentication and session-expiry recovery (`A088-*`)

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| C1 | `A088-1` | Start a money call, then **revoke the session server-side** mid-flow. | Call blocked; Agent lands on **Sign In** with the expiry reason shown on Login. |
| C2 | `A088-2` | Sign back in after C1. | Pending operation is still there with its **original** idempotency key. |
| C3 | `A088-3` | Follow the recovery landing after C2. | Lands on the allowlisted reconciliation for that operation type, reached with **no route param** carrying amount or recipient. |
| C4 | `A088-5` | On the reconciliation screen, wait without tapping. | **Read-only** — no money call is issued until the Agent explicitly acts. |
| C5 | `A088-6` | Reconcile an operation that **settled**. | Shows the **existing** result — not a new one, not a retry. |
| C6 | `A088-7` | Reconcile an operation whose outcome is **unknown**. | Shows pending/unknown status only; no second operation is created. |
| C7 | `A088-8` | Continue the recovering path through PIN/MFA/recipient resolution. | Still enforced; nothing is bypassed because a session expired once. |
| C8 | `A088-9` | After reauthentication, inspect network. | The expired bearer token is **not** retained or replayed. |
| C9 | `A088-10` | From Sign In, take the offered return. | In-place return to reconciliation, no dead end, no manual re-entry of the flow. |
| C10 | `A088-4` | Sign in as a **second Agent** on the same device. | Sees / resumes / clears **nothing** of the first Agent's recovery. |
| C11 | `A088-11` | Enter a **wrong transaction PIN** twice. | Rejection is not treated as expiry: session **not** purged, no recovery offered. |

### 3.2 PIN

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| C12 | `GN-4` | Enter the six-digit passcode. | Numeric keyboard; six digits accepted; the four-digit PIN stays separate. |
| C13 | `GN-6` | Two wrong **transaction PINs**. | Session is **not** purged; Agent remains on screen. (`GN-6` and `A088-11` are the same hazard from two directions — run both.) |

---

## 4. Priority D — General native surface (`GN-1`, `GN-2`, `GN-3`, `GN-5`)

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| D1 | `GN-2` | Inspect screens on a device with a notch and a gesture bar. | No content under system bars; tab bar clears the gesture area. |
| D2 | `GN-1` | Focus claim and PIN fields. | Focused field stays visible; submit is never covered by the keyboard. |
| D3 | `GN-3` | "Share receipt (text)". | OS share sheet opens with the receipt text. |
| D4 | `GN-5` | Log out, then use Back button/gesture. | Back never returns to an authenticated screen after logout. |

---

## 5. Priority E — Logout and account switching

Covered by existing IDs; grouped here because it is a security seam.

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| E1 | `A088-4` | Agent A logs out; Agent B signs in on the same handset. | A's recovery/pending state is not visible or resumable by B. |
| E2 | `GN-5` | After logout, press Back. | Cannot re-enter an authenticated screen. |
| E3 | `PD-5` (push) | Account switch, then a tap for the **previous** Agent's notification. | Opens nothing on the new Agent's session. *(Requires push configured — §6.)* |

---

## 6. Priority F — Push lifecycle (`PD-1`…`PD-7`)

**Blocked until push-delivery prerequisites are supplied** — Firebase project bound to
`ng.monienaija.agent`, `google-services.json`, server-side FCM credentials, and Arena 22's
device-token table + `POST /api/v1/agents/me/push-tokens` (none exist in this repository's `src/`).
A push-disabled APK can run every check in §1–§5; it simply cannot perform §6. Do not mark any `PD-`
check performed on a push-disabled build.

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| F1 | `PD-1` | Install on Android 13+, sign in, reach the first authenticated screen. | `POST_NOTIFICATIONS` prompt appears **once, after sign-in** — never at cold start, never in a loop. Denial blocks nothing. |
| F2 | `PD-2` | With Firebase configured, sign in. | `getDevicePushTokenAsync` returns a token; exactly **one** live `push_device_tokens` row for this Agent with non-null `session_id` and `installation_binding_hash`. |
| F3 | `PD-3` | Foreground as the registered Agent; trigger a notification. | One banner, one tray entry, no duplicate handler. Suppressed when signed in as a **different** Agent. |
| F4 | `PD-4` | Background the app; tap a notification. | Routes to the named destination; a money-movement destination opens **nothing**; no pre-populated recipient/amount. |
| F5 | `PD-5` | Force-stop, then tap a notification. | Launches, restores session, **then** routes — tap not dropped. No session → Sign In. After an account switch, the previous Agent's tap opens nothing. |
| F6 | `PD-6` | Rotate the FCM token (reinstall or restore from backup). | Server's live row carries the rotated token; old token not addressable. *(Simulated callbacks are not native rotation.)* |
| F7 | `PD-7` | Restart, then reinstall. | Binding survives restart; reinstall retires the old row and produces exactly one new live row. Never two live rows for one installation. |

---

## Recording, per check

For every check record: device model, Android version, app build (commit + `versionCode` + profile),
timestamp, expected vs observed, and the evidence artefact. A check is **PASS** only with a device
capture or a device log; anything else stays **NOT PERFORMED**.

## Coverage summary (unchanged this round)

| Group | IDs | Count | Status |
|---|---|---|---|
| Native durable storage | `DS-1`…`DS-5` | 5 | NOT PERFORMED |
| Push / device | `PD-1`…`PD-7` | 7 | NOT PERFORMED |
| Startup & motion | `NM-1`…`NM-3` | 3 | NOT PERFORMED |
| General native | `GN-1`…`GN-6` | 6 | NOT PERFORMED |
| A088 end-to-end | `A088-1`…`A088-11` | 11 | NOT PERFORMED |
| **Total** | | **32** | **0 passed** |
