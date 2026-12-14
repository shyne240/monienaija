/**
 * Arena 20 — conditional Android build wrapper (additive; app.json stays authoritative).
 *
 * Established configuration (app.json) declares android.googleServicesFile so Firebase/push
 * builds copy ./google-services.json at prebuild. That file is intentionally absent until the
 * Firebase app registration exists, and prebuild fails hard on its absence (ENOENT), which
 * would block a push-disabled test APK from exercising every unrelated native behaviour.
 *
 * This wrapper keeps app.json byte-for-byte intact and only omits the googleServicesFile
 * reference when the file does not exist. When google-services.json is present (production or
 * push-enabled builds), the resolved config is identical to app.json alone.
 */
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const googleServices = path.join(__dirname, 'google-services.json');
  if (!fs.existsSync(googleServices) && config.android) {
    delete config.android.googleServicesFile;
  }
  return config;
};
