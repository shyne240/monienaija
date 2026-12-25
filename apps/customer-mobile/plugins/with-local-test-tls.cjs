const fs = require('node:fs');
const path = require('node:path');

module.exports = function withLocalTestTls(config, options = {}) {
  if (
    process.env.EAS_BUILD_PROFILE !== 'preview' ||
    process.env.EXPO_PUBLIC_PHONE_READ_ONLY !== '1'
  ) {
    throw new Error('Local test certificate is restricted to the read-only preview profile');
  }
  const host = new URL(process.env.EXPO_PUBLIC_API_URL).hostname;
  if (host !== options.hostname)
    throw new Error('Test certificate hostname must match preview API');
  const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');
  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application[0];
    app.$['android:networkSecurityConfig'] = '@xml/monienaija_test_network';
    app.$['android:usesCleartextTraffic'] = 'false';
    return mod;
  });
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const res = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res');
      fs.mkdirSync(path.join(res, 'raw'), { recursive: true });
      fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
      fs.copyFileSync(
        path.resolve(mod.modRequest.projectRoot, options.certificate),
        path.join(res, 'raw/monienaija_test_ca.crt'),
      );
      fs.writeFileSync(
        path.join(res, 'xml/monienaija_test_network.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system" /></trust-anchors></base-config>
  <domain-config cleartextTrafficPermitted="false">
    <domain includeSubdomains="false">${options.hostname}</domain>
    <trust-anchors><certificates src="@raw/monienaija_test_ca" /></trust-anchors>
  </domain-config>
</network-security-config>
`,
      );
      return mod;
    },
  ]);
};
