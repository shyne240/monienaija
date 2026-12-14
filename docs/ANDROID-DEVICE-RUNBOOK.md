# Physical-device runbook — prioritized native acceptance (Agent Mobile + Customer Mobile)

- **Companion to:** `ANDROID-BUILD-READINESS.md` · **Branch:** `arena/3be49e6b-monienaija` · Local only.
- **Reuses existing checklists — nothing reinvented:** Agent-side IDs are from
  `AGENT-CONSOLIDATED-ACCEPTANCE-CHECKLIST` (DS-/PD-/NM-/GN-/A088-, all currently **OPEN,
  0 passed**); Customer-side items are the Arena 20 native acceptance rows in
  `docs/arena20/PRODUCTION-ACCEPTANCE-GAP-REPORT.md`. Approved screens are not redesigned.
- **Install:** build per the readiness doc §3 (`assembleDebug`, no signing custody), then
  `adb install -r app-debug.apk`. Set `EXPO_PUBLIC_API_URL` to the reachable test backend at
  build time (device is neither emulator nor localhost).

**Recording rule (from the checklist, unchanged):** for every check record device model,
Android version, app build/SHA, timestamp, expected vs observed, and a screenshot (or screen
recording where motion is required). **A check without a screenshot is not device evidence.**
Run against the disposable test backend only; no production records; no fabricated provider or
KYC results.

## P0 — Native storage (everything below records into it)

| ID | App | Check | Pass criterion |
| --- | --- | --- | --- |
| DS-1 | Agent | `getDurable` available on device | Claim/recovery form mounts; no "storage is unavailable" |
| DS-2 | Agent | Recovery record persists across restart | Kill app mid-flow, relaunch → record present with the **same idempotency key** (two screenshots) |
| DS-3 | Agent | Survives device reboot | Same record after a power cycle |
| DS-4 | Agent | `removeDurable` clears it | After a completed operation, no stale record on next launch |
| DS-5 | Agent | **No silent volatile fallback** | Force a keystore failure → app **refuses**; it does not pretend it saved (screenshot of the refusal). *No safeguard may be weakened to obtain this capture.* |
| CS-1 | Customer | Secure-store round-trip on device | Session/credential persistence works with the real `expo-secure-store` (web refusal is by design and does not count) |

## P1 — Startup / motion (native-only by definition)

| ID | App | Check | Pass criterion |
| --- | --- | --- | --- |
| NM-1 | Agent | Splash → sign-in transition (A001) | No white flash, no layout jump, brand mark holds position — **screen recording of first 3 s** |
| NM-3 | Agent | Cold start with no stored session | Lands on Sign In with no authenticated flash |
| NM-2 | Customer | Loading GIF animates | `monienaija-loading-logo.gif` renders through frames (not one static frame) — recording required |
| CS-2 | Customer | Splash handoff | Splash → Welcome/Sign In handoff without a dead end; brand colour `#0A3D25` intact |

## P2 — Authentication & recovery

| ID | App | Check | Pass criterion |
| --- | --- | --- | --- |
| A088-1…11 | Agent | End-to-end expiry → sign-in → same-Agent reconciliation | Per checklist rows: expiry blocks the money call and states the reason; record + original key survive the sign-in trip; allowlisted landing (no route params carrying amount/recipient); different Agent sees/resumes/clears nothing; read-only reconciliation, **no auto-submit**; completed shows the **existing** result; unknown shows status only; PIN/MFA/recipient checks still enforced; expired bearer not retained; in-place return; wrong PIN ≠ expiry |
| CS-3 | Customer | Sign-in / registration / credential recovery | Journey states as captured in the Arena 20 handoff (validation, refusal, recovery verify/set-password) against the real test backend |
| CS-4 | Customer | Session persistence across restart | Stored session restores without re-entry; expired session returns to Sign In |

## P3 — PIN / passcode

| ID | App | Check | Pass criterion |
| --- | --- | --- | --- |
| GN-4 | Agent | Six-digit passcode entry | Numeric keyboard; six digits accepted; **four-digit transaction PIN stays separate** |
| GN-6 | Agent | Wrong-PIN 401 ≠ expiry | Two wrong transaction PINs → session **not** purged, Agent remains on screen |
| CS-5 | Customer | Transaction PIN + rotation | Create/rotate PIN on device; wrong-PIN refusal is a refusal, not a session purge |

## P4 — Transaction recovery (pending operations)

| ID | App | Check | Pass criterion |
| --- | --- | --- | --- |
| A088-2/6/7 (device) | Agent | Pending-operation recovery after expiry | Record survives, reconciliation shows existing result or honest pending; cancel gate only unlocks the editable step after the server confirms nothing executed; **never a second operation** |
| CS-6 | Customer | Transfer pending / recovery states | Pending → status → receipt flow on device (handoff screenshots 41–43 pattern), no duplicate submission |

## P5 — Logout & account switching

| ID | App | Check | Pass criterion |
| --- | --- | --- | --- |
| A088-4 (device) | Agent | Different Agent on same device | Nothing shown, nothing resumable, nothing cleared for the previous Agent's operation |
| GN-5 | Agent | Back button / gesture | Back never returns to an authenticated screen after logout |
| CS-7 | Customer | Logout preserves data, clears session | Pending records preserved (logout-preserves-records semantics); re-login as another account shows only that account's data |

## P6 — Push lifecycle (Customer only; requires the P1–P3 push inputs from the readiness doc)

> Runs only on a **push-enabled** build (`google-services.json` present → wrapper re-enables it)
> with governed server FCM credentials. A push-disabled APK cannot perform these and must not be
> reported as covering them. Agent-app push is **not testable from this checkout** (no push
> client here — Arena 3's branch owns it).

| ID | Check | Pass criterion |
| --- | --- | --- |
| PD-1 | Android 13+ runtime permission | `POST_NOTIFICATIONS` prompt appears once, after sign-in — never at cold start, never in a loop; denial blocks nothing |
| PD-2 | Real FCM token acquisition | Token matches `^[A-Za-z0-9_:.-]{20,4096}$`; exactly one live `push_device_tokens` row with non-null `session_id` + `installation_binding_hash` |
| PD-3 | Foreground delivery renders once | One banner, one tray entry; suppressed when signed in as a different Agent |
| PD-4 | Backgrounded tap opens intended destination | Named destination opens; money-movement destinations open nothing; no pre-populated recipient/amount |
| PD-5 | Cold-start tap waits for session restore | Launch → restore → route; no session → Sign In; after account switch the previous Agent's tap opens nothing |
| PD-6 | Token rotation updates the binding | Server's live row carries the rotated token; old token not addressable (code closed at `717dcc26` on the Arena 3 branch; device rotation still unobserved) |
| PD-7 | Restart and reinstall | Binding survives restart; reinstall retires the old row → exactly one new live row, never two |

## Suggested execution order

1. **P0** (storage) → 2. **P1** (startup) → 3. **P2** (auth/recovery) → 4. **P3** (PIN) →
5. **P4** (transaction recovery) → 6. **P5** (logout/switch) — all achievable with a
**push-disabled** APK and the reachable test backend. → 7. **P6** only after Firebase
registration + governed FCM credentials exist.

Status after this runbook's publication: **0 device checks performed** (no device, no APK yet —
toolchain inputs listed in the readiness doc). Nothing in this runbook has been marked passed.
