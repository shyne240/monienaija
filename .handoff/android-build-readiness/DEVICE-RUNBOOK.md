# Arena 3 — Prioritized physical-device runbook (Agent Mobile), corrected


> **UPDATE 2026-12-14 — TRANSPORT COMPLETED.** The backend reconciliation candidate is no longer local-only.
> It was pushed for review to `refs/heads/handoff/agent3-backend-reconcile` at
> `e0a21b9732171c96c53fa4d3b92b90c544aa01a1` (refs/heads/reconcile/agent-backend-arena22-push-scoped;
> normal push, no force). It is **not merged**, not deployed, no provider activated, no capability
> granted. See `AGENT-ANDROID-BACKEND-RECONCILIATION-TRANSPORT-CONFIRMATION` (Drive doc id
> `10HvvO3tpj2K8zMfWZFrDmlQ6j9puo-Bg8H95-72mRYg`). The Muse APK task is stopped and was not restarted;
> see `AGENT-ANDROID-ARENA-BUILD-ROUTE-FINDING` (Drive doc id `16DgJ30zQF2mfuSHMwF-2XK6v4OQjs7ntsB6qS886YCs`).
> Statements below describing the candidate as "not pushed"/"local only" are a pre-transport snapshot.

Sanitized. No secrets, tokens, credentials, source, signing material or APKs. Reuses the existing
acceptance checklist IDs (`DS-`, `NM-`, `A088-`, `GN-`, `PD-`) — defines no new checks, marks
nothing passed.

**Revisions.** Client code HEAD `e31a32ba7f64219e24a57ba79f75c5b99e2790cd`; baseline backend
`a7fb62dc44e6c300a620195dd9207b65972c4128`; Arena 22 push-integrated backend
`1d8669d7f2de35cc86a38624f3f5ac6e2e1ad971`. **Authorized transport candidate (pushed):**
`refs/heads/handoff/agent3-test-apk` @ `9e3b6b8844039561b51b32d47763f78e43d05b52` on `origin`.
**Local reconciliation candidate (NOT pushed):** `reconcile/agent-backend-arena22-push-scoped` @
`e0a21b9732171c96c53fa4d3b92b90c544aa01a1`.

**Acceptance status:** all 32 native checks are **NOT PERFORMED (0 passed)**. Every row is satisfied
only by an observation on a **physical Android handset** (an emulator is refused by the client's own
policy). A still screenshot cannot satisfy `NM-1` or `NM-2`.

**Which backend you are testing matters — pick one and record it.** See §0.

---

## 0. Preflight — choose the backend first

| Step | Do this | Pass if |
|---|---|---|
| 0.1 Backend | Choose **baseline non-push** (`a7fb62dc`, 185 migrations) for `A088`/`A086`/PIN checks, **or** **Arena 22 push-integrated** (`1d8669d7`, 195 migrations) for `PD-` checks. Record which. | The chosen revision + migration head is recorded with the run |
| 0.2 Build | Build the **push-disabled** APK for the `testing` profile pointed at the chosen backend's real **HTTPS** URL (replace the `.example.invalid` placeholder). Record commit, profile, `versionCode`. | The `testing` endpoint, not production, is the API base |
| 0.3 Device | A physical handset on **Android 13+** (API 33+). Record model, Android version, build fingerprint. | Device identity recorded |
| 0.4 Credentials | Use **test** credentials only; never production records. | Device authenticates against the test backend |
| 0.5 Clean state | Uninstall first; start with no stored session. | App opens on Sign In |

> **Backend choice caveats.** Both backends serve the `A088` recovery endpoints. Only the **baseline**
> serves the `A086` identity preflight and the 6-digit/4-digit PIN contract. Only the **push-integrated**
> backend serves `POST /agents/me/push-tokens`. On the push-integrated backend the `A086` preflight
> 404s and the client shows the honest `UNABLE_TO_DETERMINE` notice (no block, no false
> "ineligible"). Do not run `A086` device checks against the push-integrated backend and call a
> failure a defect.

> **Update 2026-12-14:** a local-only reconciliation candidate (branch
> `reconcile/agent-backend-arena22-push-scoped` @ `e0a21b97`; merge of the baseline Agent contracts
> with Arena 22 push, 185 → 195 migrations, server scope only) passed `tsc`, 16 unit suites and 41
> unique integration suites / 714 tests. It is **not pushed and not merged into any shared branch**; until a backend owner
> reviews it, choose between the two existing revisions as above.

---

## 1. Priority A — Startup & motion (run first; needs no session)

| Order | ID | Do this | Pass criterion | Evidence |
|---|---|---|---|---|
| A1 | `NM-1` | Cold start; record the first 3 s. | Native splash (`#FFFFFF`) → Sign In with no white flash, no layout jump; brand mark holds position. | Screen recording |
| A2 | `NM-2` | Let the startup brand loader run ≥5 s. | GIF animates through frames (not one static frame). | Video ≥5 s |
| A3 | `NM-3` | Real cold start with no stored session. | Lands on Sign In with no authenticated flash. | Recording |
| A4 | (support) | Confirm startup testIDs `startup-screen`, `startup-loader`, `startup-status`. | "Opening MonieNaija Agent" renders. | Screenshot |

---

## 2. Priority B — Native durable storage (`DS-1`…`DS-5`)

`getDurable` **throws** where there is no durable store and does **not** fall back to volatile memory.
`DS-5` is the important one: verify the refusal, not only the happy path. Do not weaken a safeguard.

| Order | ID | Do this | Pass criterion | Evidence |
|---|---|---|---|---|
| B1 | `DS-1` | Open the claim/recovery form. | Form mounts; no "storage is unavailable". | Screenshot |
| B2 | `DS-5` | Force a keystore failure and retry a write. | App **refuses** rather than pretending it saved. | Screenshot of the refusal |
| B3 | `DS-2` | Kill mid-flow; relaunch. | Record still present with the **same** idempotency key. | Two screenshots + restart |
| B4 | `DS-4` | Complete an operation, then relaunch. | No stale recovery record. | Screenshot |
| B5 | `DS-3` | Power-cycle the device. | Same record after reboot. | Screenshot |

---

## 3. Priority C — Authentication, recovery & PIN

### 3.1 A088 session-expiry recovery (works on **either** backend)

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| C1 | `A088-1` | Start a money call, then revoke the session server-side mid-flow. | Call blocked; Agent lands on Sign In with the expiry reason shown. |
| C2 | `A088-2` | Sign back in. | Pending operation still there with its **original** idempotency key. |
| C3 | `A088-3` | Follow the recovery landing. | Allowlisted reconciliation for that operation type; no route param carries amount or recipient. |
| C4 | `A088-5` | Wait on reconciliation without tapping. | **Read-only** — no money call until the Agent explicitly acts. |
| C5 | `A088-6` | Reconcile a **settled** operation. | Shows the **existing** result — not a new one, not a retry. |
| C6 | `A088-7` | Reconcile an **unknown** outcome. | Pending/unknown status only; no second operation. |
| C7 | `A088-8` | Continue through PIN/MFA/recipient resolution. | Still enforced; nothing bypassed. |
| C8 | `A088-9` | After reauthentication, inspect network. | Expired bearer token not retained or replayed. |
| C9 | `A088-10` | From Sign In, take the offered return. | In-place return to reconciliation; no dead end, no manual re-entry. |
| C10 | `A088-4` | Sign in as a **second Agent** on the same device. | Sees/resumes/clears **nothing** of the first Agent's recovery. |
| C11 | `A088-11` | Enter a **wrong transaction PIN** twice. | Not treated as expiry: session **not** purged, no recovery offered. |

### 3.2 PIN (baseline backend for the 6-digit / 4-digit contract)

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| C12 | `GN-4` | Enter the six-digit passcode. | Numeric keyboard; six digits accepted; four-digit PIN stays separate. |
| C13 | `GN-6` | Two wrong **transaction PINs**. | Session **not** purged; Agent remains on screen. |

---

## 4. Priority D — General native surface (`GN-1`, `GN-2`, `GN-3`, `GN-5`)

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| D1 | `GN-2` | Notch + gesture bar device. | No content under system bars; tab bar clears the gesture area. |
| D2 | `GN-1` | Focus claim and PIN fields. | Focused field stays visible; submit is never covered. |
| D3 | `GN-3` | "Share receipt (text)". | OS share sheet opens with the receipt text. |
| D4 | `GN-5` | Log out, then Back. | Back never returns to an authenticated screen after logout. |

---

## 5. Priority E — Logout and account switching

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| E1 | `A088-4` | Agent A logs out; Agent B signs in. | A's recovery/pending state is not visible or resumable by B. |
| E2 | `GN-5` | After logout, press Back. | Cannot re-enter an authenticated screen. |
| E3 | `PD-5` *(push)* | Account switch, then tap for the previous Agent's notification. | Opens nothing on the new session. *(Needs push configured — §6.)* |

---

## 6. Priority F — Push lifecycle (`PD-1`…`PD-7`) — blocked for a push-disabled build

Blocked until the push-delivery inputs are supplied: Firebase project + `google-services.json`,
server-side FCM credentials, and the **Arena 22 push-integrated backend** (`1d8669d7`, 195
migrations). A push-disabled APK runs §1–§5; it cannot perform §6. Do not mark any `PD-` check
performed on a push-disabled build.

**Honest push behaviour on a push-disabled APK:** `getDevicePushTokenAsync` rejects, `register()`
returns `TOKEN_UNAVAILABLE`, nothing is written, no refresh listener starts, no push request is sent.
**Caveat:** `register()` checks/requests `POST_NOTIFICATIONS` **before** token acquisition, so the
first post-sign-in may show the Android 13+ permission prompt **once** (never in a loop). Record it —
it is not a `PD-1` pass.

| Order | ID | Do this | Pass criterion |
|---|---|---|---|
| F1 | `PD-1` | Android 13+, sign in, reach first authenticated screen. | Prompt appears **once, after sign-in** — never at cold start, never in a loop. Denial blocks nothing. |
| F2 | `PD-2` | With Firebase configured, sign in. | `getDevicePushTokenAsync` returns a token; exactly one live `push_device_tokens` row with non-null `session_id` and `installation_binding_hash`. |
| F3 | `PD-3` | Foreground as the registered Agent; trigger a notification. | One banner, one tray entry. Suppressed for a **different** Agent. |
| F4 | `PD-4` | Background; tap a notification. | Routes to the named destination; a money-movement destination opens **nothing**; no pre-populated recipient/amount. |
| F5 | `PD-5` | Force-stop, then tap a notification. | Launches, restores, **then** routes; no session → Sign In; after account switch the previous Agent's tap opens nothing. |
| F6 | `PD-6` | Rotate the FCM token (reinstall/restore). | Server's live row carries the rotated token; old token not addressable. |
| F7 | `PD-7` | Restart, then reinstall. | Binding survives restart; reinstall retires the old row, one new live row. Never two live rows. |

---

## Recording

Per check: device model, Android version, app build (commit + `versionCode` + profile), **which
backend revision + migration head**, timestamp, expected vs observed, evidence artefact. PASS only
with a device capture or device log; otherwise **NOT PERFORMED**.

## Coverage summary (unchanged this round)

| Group | IDs | Count | Status |
|---|---|---|---|
| Native durable storage | `DS-1`…`DS-5` | 5 | NOT PERFORMED |
| Push / device | `PD-1`…`PD-7` | 7 | NOT PERFORMED |
| Startup & motion | `NM-1`…`NM-3` | 3 | NOT PERFORMED |
| General native | `GN-1`…`GN-6` | 6 | NOT PERFORMED |
| A088 end-to-end | `A088-1`…`A088-11` | 11 | NOT PERFORMED |
| **Total** | | **32** | **0 passed** |
