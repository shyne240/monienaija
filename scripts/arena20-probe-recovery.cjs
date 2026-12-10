#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Arena 20 probe: logout → login → "Forgot your login passcode?" → dump what renders.
 */
const path = require('node:path');
const { createRequire } = require('node:module');
const repoRequire = createRequire(path.join('/home/user/monienaija/', 'package.json'));
const { chromium } = repoRequire('playwright-core');

const BASE_URL = process.env.ARENA20_BASE_URL || 'http://127.0.0.1:8081';
const { PHONE, PASSCODE } = {
  PHONE: '08011111111',
  PASSCODE: '112233',
};

(async () => {
  const sparticuz = require('/home/user/monienaija/arena20-tools/node_modules/@sparticuz/chromium/build/index.js');
  const executablePath = await sparticuz.default.executablePath();
  const browser = await chromium.launch({
    executablePath,
    args: sparticuz.default.args,
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200));
  });

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(5000);

  // Login with the provisioned account (already signed in? logout first via API — fresh context so not signed in).
  const signIn = page.getByText('Sign in', { exact: true }).first();
  if (await signIn.isVisible().catch(() => false)) {
    await signIn.click();
    await page.waitForTimeout(1200);
  }
  await page.getByPlaceholder('e.g. 08012345678').waitFor({ timeout: 30000 });
  await page.getByPlaceholder('e.g. 08012345678').fill(PHONE);
  await page.getByPlaceholder('••••••••').fill(PASSCODE);
  await page.getByTestId('login-submit').click();
  await page.getByLabel('Open settings').waitFor({ timeout: 45000 });
  console.log('HOME OK');

  // Settings → Log Out of Session
  await page.getByLabel('Open settings').click();
  await page.getByText('Log Out of Session', { exact: true }).waitFor({ timeout: 30000 });
  await page.getByText('Log Out of Session', { exact: true }).click();
  await page.getByText('Create account', { exact: true }).waitFor({ timeout: 30000 });
  console.log('LOGGED OUT');

  await page.getByText('Sign in', { exact: true }).first().click();
  await page.getByPlaceholder('e.g. 08012345678').waitFor({ timeout: 30000 });
  await page.screenshot({ path: '/tmp/probe-login.png', fullPage: true });
  console.log('LOGIN SCREEN SHOT');

  const forgot = page.getByText('Forgot your login passcode?', { exact: true }).first();
  console.log('forgot visible:', await forgot.isVisible().catch(() => false));
  await forgot.click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: '/tmp/probe-recovery.png', fullPage: true });
  console.log('RECOVERY SHOT');
  console.log(
    'send recovery visible:',
    await page
      .getByText('Send recovery code', { exact: true })
      .isVisible()
      .catch(() => false),
  );
  console.log(
    'phone placeholder visible:',
    await page
      .getByPlaceholder('e.g. 08012345678')
      .first()
      .isVisible()
      .catch(() => false),
  );
  const titles = await page
    .locator('h1,h2,[role="heading"]')
    .allTextContents()
    .catch(() => []);
  console.log('headings:', JSON.stringify(titles.slice(0, 10)));
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 600));
  console.log('BODY:', JSON.stringify(bodyText));

  await browser.close();
})().catch((error) => {
  console.error('PROBE_FAIL', error.message);
  process.exitCode = 1;
});
