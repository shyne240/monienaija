const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CONFIG_DIR = path.resolve(__dirname, '..');
const CHILD_SCRIPT = `
  const config = require('./app.config.js')({ config: require('./app.json').expo });
  process.stdout.write(JSON.stringify({ android: config.android }));
`;

function evaluateConfig(values) {
  const env = { ...process.env };
  for (const key of [
    'EAS_BUILD_PROFILE',
    'EXPO_PUBLIC_API_URL',
    'EXPO_PUBLIC_API_BASE_URL',
    'GOOGLE_SERVICES_JSON',
    'EXPO_PUSH_TEST_DISABLED',
    'EXPO_PUBLIC_PUSH_DISABLED',
    'EXPO_PUBLIC_PHONE_READ_ONLY',
  ])
    delete env[key];
  Object.assign(env, values);
  return spawnSync(process.execPath, ['-e', CHILD_SCRIPT], {
    cwd: CONFIG_DIR,
    env,
    encoding: 'utf8',
  });
}

describe('Expo dynamic build configuration', () => {
  test('staging fails closed until an approved API origin and protected Firebase file are injected', () => {
    const result = evaluateConfig({
      EAS_BUILD_PROFILE: 'staging',
      EXPO_PUBLIC_API_URL: 'https://REPLACE_WITH_APPROVED_STAGING_API_HOST',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/approved.*HTTPS API origin/i);
  });

  test('staging rejects a missing protected Firebase file even with an approved origin', () => {
    const result = evaluateConfig({
      EAS_BUILD_PROFILE: 'staging',
      EXPO_PUBLIC_API_URL: 'https://staging-api.monienaija.co.uk',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/protected GOOGLE_SERVICES_JSON file variable/i);
  });

  test('staging rejects an overriding API base URL', () => {
    const result = evaluateConfig({
      EAS_BUILD_PROFILE: 'staging',
      EXPO_PUBLIC_API_URL: 'https://staging-api.monienaija.co.uk',
      EXPO_PUBLIC_API_BASE_URL: 'https://unexpected.invalid',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/must not set EXPO_PUBLIC_API_BASE_URL/);
  });
  test('staging rejects push-disabled build flags', () => {
    const result = evaluateConfig({ EAS_BUILD_PROFILE: 'staging', EXPO_PUSH_TEST_DISABLED: '1' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/push-disabled flags/);
  });

  test('staging maps the injected file path without reading or printing its contents', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'customer-staging-config-'));
    const firebaseFile = path.join(dir, 'firebase-client.json');
    fs.writeFileSync(firebaseFile, '{}');
    try {
      const result = evaluateConfig({
        EAS_BUILD_PROFILE: 'staging',
        EXPO_PUBLIC_API_URL: 'https://staging-api.monienaija.co.uk',
        GOOGLE_SERVICES_JSON: firebaseFile,
      });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout).android.googleServicesFile).toBe(firebaseFile);
      expect(JSON.parse(result.stdout).android.package).toBe('ng.monienaija.customer');
      expect(result.stdout).not.toContain('{}');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('preview keeps push disabled and does not require a Firebase client file', () => {
    const result = evaluateConfig({
      EAS_BUILD_PROFILE: 'preview',
      EXPO_PUSH_TEST_DISABLED: '1',
      EXPO_PUBLIC_PUSH_DISABLED: '1',
      EXPO_PUBLIC_PHONE_READ_ONLY: '1',
      EXPO_PUBLIC_API_URL: 'https://preview-api.monienaija.co.uk',
    });
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).android.googleServicesFile).toBeUndefined();
  });
});
