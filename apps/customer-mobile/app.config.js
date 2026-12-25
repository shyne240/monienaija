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
 * API base URL resolution stays fail-closed in src/config. Preview builds additionally
 * reject missing/obvious placeholder hosts; syntax validation is NOT reachability or
 * evidence that an endpoint is isolated, providers-disabled or safe for financial writes.
 */
const fs = require('fs');
const net = require('net');
const path = require('path');

function validateStagingEnvironment(config) {
  if (process.env.EAS_BUILD_PROFILE !== 'staging') return false;
  if ((process.env.EXPO_PUBLIC_API_BASE_URL || '').trim()) {
    throw new Error('EAS staging must not set EXPO_PUBLIC_API_BASE_URL; use EXPO_PUBLIC_API_URL.');
  }
  if (
    process.env.EXPO_PUSH_TEST_DISABLED === '1' ||
    process.env.EXPO_PUBLIC_PUSH_DISABLED === '1'
  ) {
    throw new Error('EAS staging push configuration conflicts with push-disabled flags.');
  }

  const raw = (process.env.EXPO_PUBLIC_API_URL || '').trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('EAS staging requires an approved isolated HTTPS API origin.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '') ||
    !host.includes('.') ||
    net.isIP(host) ||
    /(^|\.)(localhost|invalid|example|test)$/.test(host) ||
    /(^|\.)example\.(com|net|org)$/.test(host)
  ) {
    throw new Error('EAS staging requires an approved non-placeholder HTTPS API origin.');
  }

  const file = (process.env.GOOGLE_SERVICES_JSON || '').trim();
  if (!file || !fs.existsSync(path.resolve(file)) || !fs.statSync(path.resolve(file)).isFile()) {
    throw new Error('EAS staging requires the protected GOOGLE_SERVICES_JSON file variable.');
  }
  config.android = { ...(config.android || {}), googleServicesFile: file };
  return true;
}

function validatePreviewEnvironment() {
  if (process.env.EAS_BUILD_PROFILE !== 'preview') return;
  if (
    process.env.EXPO_PUSH_TEST_DISABLED !== '1' ||
    process.env.EXPO_PUBLIC_PUSH_DISABLED !== '1' ||
    process.env.EXPO_PUBLIC_PHONE_READ_ONLY !== '1'
  ) {
    throw new Error('EAS preview requires push-disabled and read-only runtime configuration.');
  }
  // This variable takes precedence over EXPO_PUBLIC_API_URL in src/config.
  if ((process.env.EXPO_PUBLIC_API_BASE_URL || '').trim()) {
    throw new Error('EAS preview must not set EXPO_PUBLIC_API_BASE_URL; use EXPO_PUBLIC_API_URL.');
  }
  const raw = (process.env.EXPO_PUBLIC_API_URL || '').trim();
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('EAS preview requires a verified isolated HTTPS API origin.');
  }
  const host = url.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '') ||
    !host.includes('.') ||
    net.isIP(host) ||
    /(^|\.)(localhost|invalid|example|test)$/.test(host) ||
    /(^|\.)example\.(com|net|org)$/.test(host)
  ) {
    throw new Error(
      'EAS preview requires a non-placeholder HTTPS DNS origin, without credentials or path.',
    );
  }
}

module.exports = ({ config }) => {
  if (
    (process.env.EXPO_PUBLIC_PHONE_REGISTRATION_TEST === '1' ||
      process.env.EXPO_PUBLIC_PHONE_JOURNEYS_TEST === '1') &&
    (process.env.EAS_BUILD_PROFILE !== 'preview' ||
      process.env.EXPO_PUBLIC_API_URL !== 'https://192-168-0-125.sslip.io:8443')
  ) {
    throw new Error(
      'Test registration and transfers are restricted to the isolated PC preview origin.',
    );
  }
  if (process.env.EAS_BUILD_PROFILE === 'preview') {
    config.plugins = [
      ...(config.plugins || []),
      ['expo-build-properties', { android: { kotlinVersion: '1.9.25' } }],
      [
        './plugins/with-local-test-tls.cjs',
        { hostname: '192-168-0-125.sslip.io', certificate: './test-certs/MonieNaija-Test-CA.crt' },
      ],
    ];
  }
  if (validateStagingEnvironment(config)) return config;
  validatePreviewEnvironment();
  const PUSH_DISABLED = process.env.EXPO_PUSH_TEST_DISABLED === '1';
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
