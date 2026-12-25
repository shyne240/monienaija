'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { chromium } = require('playwright');
const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
const fixture = JSON.parse(
  fs.readFileSync(path.join(state, 'registration-browser-fixture.json'), 'utf8'),
);
const output = 'C:/dev/monienaija-review-evidence/phone-test/full-registration-acceptance';
(async () => {
  fs.mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
  let page;
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      ignoreHTTPSErrors: true,
    });
    page = await context.newPage();
    const errors = [],
      reads = [];
    page.on('pageerror', (error) => errors.push(error.name));
    page.on('response', (response) => {
      if (response.request().method() === 'POST')
        console.log('Browser API:', new URL(response.url()).pathname, response.status());
      if (/\/customers\/me(?:\/dashboard)?$/.test(new URL(response.url()).pathname))
        reads.push({ path: new URL(response.url()).pathname, status: response.status() });
    });
    // Only the OTP exchange is substituted. Completion, authentication and all
    // customer reads hit the actual PC API/database, with production services.
    await page.route('**/api/v1/customers/registration-sessions/*', async (route) => {
      const endpoint = new URL(route.request().url()).pathname.split('/').pop();
      let body;
      if (endpoint === 'start') body = fixture.session;
      else if (endpoint === 'status')
        body = { status: 'PENDING', expiresAt: new Date(Date.now() + 600000).toISOString() };
      else if (endpoint === 'otp') body = { status: 'OTP_REQUEST_ACCEPTED' };
      if (!body) return route.continue();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });
    await page.route('**/api/v1/customers/registration-sessions/otp/verify', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ authorization: fixture.authorization }),
      }),
    );
    await page.goto('https://192-168-0-125.sslip.io:8443', { waitUntil: 'networkidle' });
    assert.equal(await page.getByTestId('phone-read-only-banner').count(), 0);
    assert.doesNotMatch(
      await page.locator('body').innerText(),
      /Test account preview|Isolated test registration/,
    );
    await page.screenshot({ path: path.join(output, '00-clean-welcome-390.png') });
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await page.getByLabel('Phone number', { exact: true }).fill(fixture.phone);
    await page.getByRole('button', { name: 'Send Verification Code', exact: true }).click();
    await page.getByLabel('Verification Code', { exact: true }).fill(fixture.code);
    await page.getByRole('button', { name: 'Verify phone', exact: true }).click();
    await page.getByLabel('First name', { exact: true }).fill('Synthetic');
    await page.getByLabel('Last name', { exact: true }).fill('Browser');
    await page.getByLabel('Date of birth, year month day', { exact: true }).fill('1991-01-01');
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    assert.doesNotMatch(
      await page.locator('body').innerText(),
      /test credentials|test passcode|simulated|isolated/i,
    );
    await page.screenshot({ path: path.join(output, '00-clean-credentials-390.png') });
    await page.getByTestId('test-passcode').fill('384729');
    await page.getByTestId('test-passcode-confirm').fill('384729');
    await page.getByTestId('test-pin').fill('6825');
    await page.getByTestId('test-pin-confirm').fill('6825');
    await page.getByRole('button', { name: 'Save and continue', exact: true }).click();
    await page.getByRole('tab', { name: 'Profile', exact: true }).waitFor({ timeout: 30000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(output, '01-registered-home-390.png') });
    assert.ok(reads.some((r) => r.path.endsWith('/dashboard') && r.status === 200));
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: 'Profile', exact: true }).waitFor({ timeout: 30000 });
    await page.getByRole('tab', { name: 'Profile', exact: true }).click();
    await page.getByRole('button', { name: 'Log Out of Session', exact: true }).click();
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('Phone number or Customer ID', { exact: true }).fill(fixture.phone);
    await page.getByLabel('6-digit login passcode', { exact: true }).fill('384729');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByRole('tab', { name: 'Profile', exact: true }).waitFor({ timeout: 30000 });
    await page.screenshot({ path: path.join(output, '02-reopened-home-390.png') });
    assert.equal(errors.length, 0);
    fs.writeFileSync(
      path.join(output, 'results.json'),
      JSON.stringify(
        {
          normalRegistrationToHome: 'PASS',
          reloadPersistence: 'PASS',
          logoutAndPhonePasscodeRelogin: 'PASS',
          actualBackendReads: reads,
          pageErrors: errors.length,
          otpDelivery: 'MOCKED; no live SMS; live Robase delivery verified separately by user',
          width: 390,
        },
        null,
        2,
      ),
    );
    console.log(
      'PASS: actual app normal navigation -> registration -> passcode -> Home -> reload -> logout -> phone/passcode sign-in -> Home. Real backend; OTP delivery mocked; zero live sends.',
    );
  } catch (error) {
    if (page) {
      await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
      console.log(
        (await page.locator('body').innerText()).replace(/\d{4,}/g, '[redacted]').slice(-1800),
      );
    }
    throw error;
  } finally {
    fs.writeFileSync(path.join(state, 'otp-authorized-phones.json'), fixture.originalAllowlist);
    await browser.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
