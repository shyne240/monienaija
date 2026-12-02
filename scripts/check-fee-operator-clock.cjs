#!/usr/bin/env node
/** Native datetime-local precision / host-zone probe. No app, session, database or network. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { chromium } = require('playwright');

async function main() {
  const source = fs.readFileSync(
    path.join(__dirname, '../apps/admin-web/src/utils/fee-operator-time.ts'),
    'utf8',
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64');
  const browser = await chromium.launch({ executablePath: process.env.FEE_CHROMIUM_PATH });
  try {
    for (const timezoneId of ['Africa/Lagos', 'UTC']) {
      const ctx = await browser.newContext({ timezoneId, offline: true });
      const page = await ctx.newPage();
      const result = await page.evaluate(async (url) => {
        const { feeWallTimeToInstant, instantToFeeWallTime } = await import(url);
        const field = document.createElement('input');
        field.type = 'datetime-local';
        field.step = '0.001';
        field.required = true;
        field.value = '2026-12-15T12:00';
        const lagosNoon = feeWallTimeToInstant(field.value, 'Africa/Lagos');
        const utcNoon = feeWallTimeToInstant(field.value, 'UTC');
        const saved = '2026-12-31T23:04:05.007Z';
        const readings = ['Africa/Lagos', 'UTC', 'Africa/Lagos'].map((zone) => {
          field.value = instantToFeeWallTime(saved, zone);
          return {
            zone,
            wall: field.value,
            valid: field.validity.valid,
            roundTrip: feeWallTimeToInstant(field.value, zone),
          };
        });
        return {
          host: Intl.DateTimeFormat().resolvedOptions().timeZone,
          lagosNoon,
          utcNoonInLagos: instantToFeeWallTime(utcNoon, 'Africa/Lagos'),
          readings,
        };
      }, moduleUrl);
      assert.equal(result.host, timezoneId);
      assert.equal(result.lagosNoon, '2026-12-15T11:00:00.000Z');
      assert.equal(result.utcNoonInLagos, '2026-12-15T13:00');
      assert.deepEqual(
        result.readings.map(({ wall }) => wall),
        ['2027-01-01T00:04:05.007', '2026-12-31T23:04:05.007', '2027-01-01T00:04:05.007'],
      );
      for (const reading of result.readings) {
        assert.equal(reading.valid, true);
        assert.equal(reading.roundTrip, '2026-12-31T23:04:05.007Z');
      }
      console.log(JSON.stringify({ chromium: browser.version(), ...result }));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
