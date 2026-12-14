# Physical-device runbook — Customer Mobile ONLY (Arena 20)

> **Scope correction (this revision):** every row applies to **Customer Mobile
> (`apps/customer-mobile`, `ng.monienaija.customer`)** only. The Agent App is owned by Arena 3
> on `arena/843c38d0-monienaija`; agent-app rows from earlier combined revisions are removed.
> Reuses existing checklists — nothing reinvented; no new acceptance criteria.

## 0. Preconditions (build inputs ≠ runtime inputs ≠ push inputs)

- **APK exists** — produced per `docs/ANDROID-BUILD-READINESS.md` §2 (`./gradlew assembleRelease`
  self-contained, or `assembleDebug` + Metro). Compiling needs **no handset**.
- **Backend reachable from the handset** (R2): backend started (`node scripts/arena20-boot-api.cjs`
  at revision `ec68ce1f…`, 197 migrations) on a host/port the handset can reach; the APK built
  with that `EXPO_PUBLIC_API_URL` inlined. `example.invalid` is a placeholder, never a device URL.
- **Push (R3) is optional and separate**: a push-disabled test APK (`EXPO_PUSH_TEST_DISABLED=1`)
  skips all push rows; Firebase rows apply only to a push-enabled build with real registration.
- **Nothing below may be captured by weakening a safeguard** (existing rule).

## 1. Device storage (Customer — getDurable)

| ID | Check | Evidence |
|---|---|---|
| DS-C1 | `getDurable` available on device | Customer claim/recovery form mounts; no “storage is unavailable” |
| DS-C2 | Recovery record persists across restart | Kill app mid-flow, relaunch → record present with the **same idempotency key** (two screenshots) |
| DS-C3 | Survives device reboot | Same record after a power cycle |
| DS-C4 | `removeDurable` clears it | After a completed operation, no stale record on next launch |
| DS-C5 | **No silent volatile fallback** | Force a keystore failure → app **refuses**; it does not pretend it saved (screenshot of the refusal) |

## 2. Native rendering (Customer)

| ID | Check | Evidence |
|---|---|---|
| NM-C1 | Splash → sign-in transition (A001) | No white flash, no layout jump, brand mark holds position — screen recording of first 3 s |
| NM-C2 | Cold start with no stored session | Lands on Sign In with no authenticated flash |
| NM-C3 | Cold start WITH a stored valid session | Resumes into the authenticated shell without a sign-in flash |

## 3. Authentication & session (Customer, A001/A008)

| ID | Check | Evidence |
|---|---|---|
| A001-1…5 | Sign-in happy path, wrong password, lockout counter, session persistence, sign-out | Per existing A001 checklist wording |
| A008-1…4 | Registration + credential rotation flows on device | Per existing A008 checklist wording; rotation never leaves the old credential usable |

## 4. Customer transaction PIN / MFA (GN rows, Customer side only)

| ID | Check | Evidence |
|---|---|---|
| GN-1…3, GN-5 | Six-digit customer PIN set/confirm/entry; wrong-PIN response | Numeric keyboard; mismatch rejected; wrong PIN ≠ session purge |
| GN-6-C | Wrong customer PIN 401 ≠ expiry | Two wrong PINs → session **not** purged, customer remains on screen |

## 5. Push rows (only for a push-enabled build; otherwise mark N/A with the mode used)

| ID | Check | Evidence |
|---|---|---|
| P-C1 | Permission prompt (Android 13+) appears once | POST_NOTIFICATIONS prompt; decline still leaves app usable |
| P-C2 | Token registration reaches the backend | Backend log shows the installation token binding |
| P-C3 | Push-disabled test APK sends nothing | With `EXPO_PUSH_TEST_DISABLED=1`: no token registration attempted, no crash |

## 6. Recording rules (unchanged)

- Screenshots/screen recordings named per existing convention; **no secrets, tokens, PINs, or
  production personal data** in any capture.
- Every row states the APK mode used (`assembleRelease` self-contained vs `assembleDebug`+Metro)
  and the backend revision `ec68ce1f…`.
- Rows are evidence for the Customer candidate only; agent-app acceptance stays with Arena 3.
