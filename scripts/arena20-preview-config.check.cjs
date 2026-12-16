#!/usr/bin/env node
'use strict';

// Offline configuration-only checks. Never contacts Expo, an API, or a provider.
const assert = require('node:assert/strict');
const configure = require('../apps/customer-mobile/app.config.js');
const app = require('../apps/customer-mobile/app.json').expo;
const eas = require('../apps/customer-mobile/eas.json');
const names = [
  'EAS_BUILD_PROFILE',
  'EXPO_PUSH_TEST_DISABLED',
  'EXPO_PUBLIC_PUSH_DISABLED',
  'EXPO_PUBLIC_PHONE_READ_ONLY',
  'EXPO_PUBLIC_API_URL',
  'EXPO_PUBLIC_API_BASE_URL',
];
const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));

function set(values) {
  for (const name of names) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
}
function resolve(values) {
  set(values);
  return configure({ config: JSON.parse(JSON.stringify(app)) });
}
const base = {
  EAS_BUILD_PROFILE: 'preview',
  EXPO_PUSH_TEST_DISABLED: '1',
  EXPO_PUBLIC_PUSH_DISABLED: '1',
  EXPO_PUBLIC_PHONE_READ_ONLY: '1',
};
try {
  assert.equal(app.owner, 'monienaija');
  assert.equal(app.slug, 'moneynaija-customer');
  assert.equal(app.extra.eas.projectId, 'e7046129-4112-45a8-b828-b35597669927');
  assert.equal(eas.build.preview.android.buildType, 'apk');
  assert.equal(eas.build.preview.distribution, 'internal');
  assert.equal(eas.build.preview.environment, 'preview');
  assert.equal(eas.build.preview.env.EXPO_PUSH_TEST_DISABLED, '1');
  assert.equal(eas.build.preview.env.EXPO_PUBLIC_PUSH_DISABLED, '1');
  assert.equal(eas.build.preview.env.EXPO_PUBLIC_PHONE_READ_ONLY, '1');
  assert.equal(eas.build.preview.env.EXPO_PUBLIC_API_URL, undefined);
  for (const url of [
    '',
    'http://preview-check.example.ng',
    'https://localhost',
    'https://127.0.0.1',
    'https://[::1]',
    'https://REPLACE_WITH_STAGING_API_URL.example.invalid',
    'https://example.com',
    'https://user:password@preview-check.example.ng',
    'https://preview-check.example.ng/api/v1',
    'https://preview-check.example.ng?key=x',
  ]) {
    assert.throws(() => resolve({ ...base, EXPO_PUBLIC_API_URL: url }));
  }
  const valid = { ...base, EXPO_PUBLIC_API_URL: 'https://preview-check.example.ng' };
  assert.throws(() => resolve({ ...valid, EXPO_PUSH_TEST_DISABLED: '0' }));
  assert.throws(() => resolve({ ...valid, EXPO_PUBLIC_PUSH_DISABLED: '0' }));
  assert.throws(() => resolve({ ...valid, EXPO_PUBLIC_PHONE_READ_ONLY: '0' }));
  assert.throws(() => resolve({ ...valid, EXPO_PUBLIC_API_BASE_URL: 'https://elsewhere.example.ng' }));
  const resolved = resolve(valid);
  assert.equal(resolved.extra.eas.projectId, app.extra.eas.projectId);
  assert.equal(resolved.android.googleServicesFile, undefined);
  assert.throws(() => resolve({}), /PUSH-ENABLED/);
  console.log('PASS: existing project identity, preview profile, fail-closed URL checks and push modes');
  console.log('Syntax tests use invented hostnames only; no reachability or endpoint safety is established.');
} finally {
  for (const name of names) {
    if (previous[name] === undefined) delete process.env[name];
    else process.env[name] = previous[name];
  }
}
