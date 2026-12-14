/**
 * Arena 20 — Customer Mobile conditional build wrapper (additive; app.json stays authoritative).
 *
 * Two EXPLICIT modes — never a silent downgrade from push-enabled to push-disabled:
 *
 *  1. EXPO_PUSH_TEST_DISABLED=1 — the explicit push-disabled TEST config. Only in this mode
 *     may the android.googleServicesFile reference be omitted when the file is absent, so an
 *     unrelated test APK can compile without Firebase inputs. When the file IS present the
 *     reference is kept unchanged.
 *
 *  2. Default (push-enabled — the production posture): the Firebase input declared by app.json
 *     (./google-services.json) must exist. A missing file FAILS CLEARLY at config resolution
 *     with remediation instructions; the config is never silently rewritten to push-disabled.
 *
 * Production safeguards kept: app.json is byte-for-byte intact; every other resolved value is
 * unchanged; API base URL resolution stays fail-closed in src/config (no fallback host).
 */
const fs = require('fs');
const path = require('path');

const PUSH_DISABLED = process.env.EXPO_PUSH_TEST_DISABLED === '1';

module.exports = ({ config }) => {
  const declared = config.android && config.android.googleServicesFile;
  const resolved = path.resolve(__dirname, declared || 'google-services.json');

  if (PUSH_DISABLED) {
    // Explicit push-disabled test mode: omit only an ABSENT Firebase input; keep it if present.
    if (declared && !fs.existsSync(resolved) && config.android) {
      delete config.android.googleServicesFile;
    }
    return config;
  }

  // Push-enabled (default): require the declared Firebase input — fail clearly, never downgrade.
  if (!declared) {
    throw new Error(
      'PUSH-ENABLED build: app.json does not declare android.googleServicesFile. ' +
        'Provide the Firebase Android app registration (google-services.json), or set ' +
        'EXPO_PUSH_TEST_DISABLED=1 to request the explicit push-disabled test config. ' +
        'Refusing to silently downgrade push-enabled to push-disabled.',
    );
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `PUSH-ENABLED build: required Firebase config missing — ${declared} does not exist ` +
        `(resolved: ${resolved}). Place the Firebase Android app registration file there, ` +
        'or set EXPO_PUSH_TEST_DISABLED=1 to request the explicit push-disabled test config. ' +
        'Refusing to silently downgrade push-enabled to push-disabled.',
    );
  }
  return config;
};
