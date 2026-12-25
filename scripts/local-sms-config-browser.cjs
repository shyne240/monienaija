'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
  const secrets = JSON.parse(fs.readFileSync(path.join(state, 'local-secrets.json'), 'utf8'));
  const out = 'C:/dev/monienaija-review-evidence/robase-local-setup';
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const failures = [];
    page.on('pageerror', (e) => failures.push(e.name));
    await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
    await page.locator('#admin-login-email').waitFor();
    await page.screenshot({ path: path.join(out, '01-sign-in.png') });
    await page.locator('#admin-login-email').fill('setup@monienaija.local');
    await page.locator('#admin-login-password').fill(secrets.operatorPassword);
    await page.getByRole('button', { name: /^Sign in/i }).click();
    await page.getByTestId('desktop-nav').waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Open Administration navigation' }).click();
    await page.getByTestId('nav-notifications').click();
    await page.getByTestId('notification-management-screen').waitFor();
    const providers = page.getByTestId('notif-tab-providerConfig');
    if (!(await providers.isVisible())) {
      console.log('Notification tabs:', await page.getByRole('tab').allTextContents());
      await page.getByRole('tab', { name: 'Providers', exact: true }).click();
    }
    await providers.click();
    await page.getByRole('heading', { name: 'Provider configuration', exact: true }).waitFor();
    await page.getByText('SMS Provider Configuration (Robase)', { exact: true }).waitFor();
    await page.screenshot({
      path: path.join(out, '02-robase-provider-configuration.png'),
      fullPage: true,
    });
    const facts = await page.evaluate(async () => {
      const token = localStorage.getItem('admin_workforce_token');
      const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
      const overview = await fetch('/api/v1/internal/notifications/provider-config', { headers });
      const value = await overview.json();
      const denied = await fetch('/api/v1/customers/me/transfers', {
        method: 'POST',
        headers,
        body: '{}',
      });
      // Real API refusal path, with a synthetic number and NO OTP issuance.
      const started = await fetch('/api/v1/customers/registration-sessions/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+2348000000002' }),
      });
      const registration = await started.json();
      const invalid = await fetch('/api/v1/customers/registration-sessions/otp/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${registration.token}`,
        },
        body: JSON.stringify({ sessionId: registration.id, code: '000000' }),
      });
      return {
        registrationStartStatus: started.status,
        unissuedOtpVerifyStatus: invalid.status,
        providerOverviewStatus: overview.status,
        encryptionConfigured: value.encryption?.available === true,
        deniedFinancialWriteStatus: denied.status,
      };
    });
    assert.equal(facts.providerOverviewStatus, 200);
    assert.equal(facts.encryptionConfigured, true);
    assert.equal(facts.deniedFinancialWriteStatus, 403);
    assert.equal(facts.registrationStartStatus, 200);
    assert.equal(facts.unissuedOtpVerifyStatus, 401);
    assert.equal(failures.length, 0);
    // Actual rendered OTP UI; intercept only challenge endpoints. NO live sends.
    let otpCalls = 0;
    await page.route('**/api/v1/customers/registration-sessions/**', async (route) => {
      otpCalls++;
      const endpoint = new URL(route.request().url()).pathname;
      const response = endpoint.endsWith('/start')
        ? { id: 'synthetic-session', token: 'synthetic-token' }
        : endpoint.endsWith('/otp/verify')
          ? { authorization: 'synthetic-authorization' }
          : { status: 'OTP_REQUEST_ACCEPTED' };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(response),
      });
    });
    const otpPanel = page.getByRole('region', { name: 'Registration OTP check — Robase sender' });
    await otpPanel.getByLabel('Your authorized test phone (+234…)').fill('+2348000000000');
    await otpPanel.getByRole('checkbox').check();
    await otpPanel.getByRole('button', { name: 'Send registration OTP' }).click();
    await otpPanel.getByLabel('Six-digit code from your phone').fill('123456');
    await otpPanel.getByRole('button', { name: 'Verify OTP', exact: true }).click();
    await otpPanel.getByText(/Phone OTP verified successfully/).waitFor();
    assert.equal(otpCalls, 3);
    await otpPanel.evaluate((el) => {
      const label = document.createElement('p');
      label.textContent = 'SYNTHETIC BROWSER CHECK — mocked OTP responses; no live delivery.';
      el.prepend(label);
    });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await otpPanel.scrollIntoViewIfNeeded();
      assert.equal(await otpPanel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
      await otpPanel.screenshot({ path: path.join(out, `03-otp-check-synthetic-${width}.png`) });
    }
    const checker = await browser.newPage();
    await checker.goto('http://127.0.0.1:5173');
    await checker.locator('#admin-login-email').fill('approval@monienaija.local');
    await checker.locator('#admin-login-password').fill(secrets.checkerPassword);
    await checker.getByRole('button', { name: /^Sign in/i }).click();
    await checker.getByTestId('desktop-nav').waitFor();
    const checkerFacts = await checker.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('admin_workforce_principal') || '{}');
      return {
        separateCheckerRole: p.roles?.includes('FINANCE_CONTROLLER') === true,
        canConfigureProviders: p.scopes?.includes('notification.provider.configure') === true,
      };
    });
    assert.equal(checkerFacts.separateCheckerRole, true);
    assert.equal(checkerFacts.canConfigureProviders, true);
    fs.writeFileSync(
      path.join(out, 'results.json'),
      JSON.stringify(
        {
          ...facts,
          ...checkerFacts,
          normalLoginAndNavigation: 'PASS',
          pageErrors: failures.length,
          liveSmsSent: 0,
          otpUiSyntheticCalls: otpCalls,
          otpUiWidths: [1440, 390],
          screenshots: ['01-sign-in.png', '02-robase-provider-configuration.png'],
        },
        null,
        2,
      ),
    );
    console.log(JSON.stringify(facts));
    console.log('Normal login and Robase navigation PASS. No SMS sent.');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
