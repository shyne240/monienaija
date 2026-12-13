# Arena 3 — seven outstanding physical-device checks

**Status: none performed. Zero physical-device push evidence exists.**
**Code defect from the previous round (check 6) is closed; device acceptance of it is not.**

Every check below is blocked by the same three missing prerequisites, and it is worth being blunt
about them because they are not test failures — they are absent infrastructure:

1. A Firebase project bound to the Android package `ng.monienaija.agent`.
2. A `google-services.json` in the build (verified: zero in the repository).
3. A physical Android handset. An emulator is **refused** by the client, deliberately: a delivery
   failure on an emulator would prove nothing either way.

APK distribution is prohibited on this branch, so check 1 below cannot even begin until that changes.

---

## The checks

### 1. Android 13+ runtime permission
Install on a device running Android 13 or later, sign in, and reach the first authenticated screen.

- **Expect:** the `POST_NOTIFICATIONS` system prompt appears once.
- **Grant:** the prompt does not reappear on the next launch.
- **Deny:** no prompt loop. The app remains usable, and the denial is reported as `PERMISSION_DENIED`
  rather than retried on every store update.
- **Fail if:** the prompt appears at cold start before sign-in, or repeats every launch, or a denial
  blocks any part of the app.

### 2. Real FCM token acquisition
With Firebase configured, sign in on the physical device.

- **Expect:** `getDevicePushTokenAsync` returns a token whose shape matches
  `^[A-Za-z0-9_:.-]{20,4096}$`, and one `201` registration is accepted by the server.
- **Verify server-side:** exactly one live `push_device_tokens` row for this Agent, with a non-null
  `session_id` and `installation_binding_hash`.
- **Fail if:** registration returns `TOKEN_UNAVAILABLE`, or the app reports success with no server row.

### 3. Foreground delivery renders once
Keep the app in the foreground as the registered Agent and trigger a notification.

- **Expect:** one banner, one entry in the tray, no duplicate from a second handler.
- **Expect:** the notification is suppressed entirely when the app is signed in as a **different**
  Agent than the one the installation was registered for.
- **Fail if:** the same alert renders twice, or a banner appears while signed out.

### 4. Backgrounded tap opens the intended destination
Background the app (home, not killed), then tap a notification.

- **Expect:** the app resumes directly on the destination named by the payload.
- **Expect:** a tap naming any money-movement destination opens nothing — it is not in the allowlist.
- **Fail if:** a tap reaches a cash-in, cash-out or cash-to-cash screen, or arrives with
  pre-populated recipient/amount parameters.

### 5. Cold-start tap waits for session restore
Force-stop the app, then tap a notification.

- **Expect:** the app launches, restores the session, **then** routes. The tap is not dropped.
- **Expect:** with no valid session, the tap lands on Sign In rather than a stale authenticated screen.
- **Expect:** after an account switch on the same handset, a tap for the previous Agent opens nothing.
- **Fail if:** the tap is silently lost, or routes against a half-restored store (>5s wait is capped).

### 6. Token rotation updates the binding
Force FCM to rotate the token — reinstall the app, or restore it from a device backup.

- **Expect:** the server's live row for this installation carries the new token, and the old token is
  no longer addressable.
- **Code path: CLOSED** in `717dcc26`. The listener is now started when a session becomes eligible
  and torn down on logout, account switch and unmount. It was driven with a **simulated** FCM
  callback through the real client against the real server (see the closeout §3 Tier B): the server
  ended up holding the rotated token, and a rotation arriving after logout registered nothing.
- **Still NOT PERFORMED on a device.** A simulated callback is not a native rotation. What remains
  unverified is that FCM actually emits a rotation on this handset and that the app re-registers as
  a result. That distinction is the whole reason this line is still open.

### 7. Restart and reinstall
- **Restart the device:** the binding survives; relaunching does not create a second live row for the
  installation.
- **Reinstall the app:** the old row is retired server-side (not left orphaned), and a fresh
  registration produces exactly one new live row.
- **Fail if:** two live rows exist for one installation, or an uninstalled device remains addressable.

---

## Recording results

For each check record: device model, Android version, app build, timestamp, expected vs observed, and
a screenshot of the tray and the resulting screen. A check without a screenshot of the **device** is
not device evidence — the automated suite already covers the decision procedure, so repeating that
proves nothing new.

Seven checks, zero performed. Until they are, the only defensible statement about Agent push is:
**the client is wired and has been driven against the real server, but no notification has ever been
delivered to any device.**
