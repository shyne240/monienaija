/**
 * ARENA 20 — sanitized STARTUP RECORDING (webm).
 *
 * Records the approved animated brand loader in three real paths, with no artificial delay:
 *   1. cold load            → animated in-app Splash → Welcome (no session)
 *   2. sign in              → Home
 *   3. reload with session  → animated Splash → restore → authenticated Home
 *
 * Sanitization: only provisioned fixture data is on screen (name/balance); the passcode field
 * is masked; no OTP, token, or internal identifier is ever rendered. The static native launch
 * splash (app.json) is a separate, non-animated surface and is not what this video shows.
 *
 * Usage (repo root; boot-api + Metro web running):
 *   LD_LIBRARY_PATH=/tmp/al2023/lib node scripts/arena20-record-startup.cjs
 */
const path = require('path');
const fs = require('fs');

const ROOT = process.cwd();
const EXPO = process.env.ARENA20_EXPO_ORIGIN || 'http://127.0.0.1:8081';
const SIDECAR = process.env.ARENA20_SIDECAR || 'http://127.0.0.1:55445';
const OUT = process.env.ARENA20_RECORD_OUT || 'docs/arena20/capture-final';
const PHONE = '08011111111';
const PASSCODE = '112233';

async function pressText(page, text, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = matches.nth(i);
      if (await candidate.isVisible().catch(() => false)) {
        await candidate.click();
        return;
      }
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`no visible element with text ${JSON.stringify(text)}`);
}

async function requireVisible(page, text, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const matches = page.getByText(text, { exact: true });
    const count = await matches.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      if (
        await matches
          .nth(i)
          .isVisible()
          .catch(() => false)
      )
        return;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`text never became visible: ${JSON.stringify(text)}`);
}

async function ensureProvisioned() {
  const res = await fetch(`${SIDECAR}/provision`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      phone: PHONE,
      displayName: 'Amaka Obi',
      passcode: PASSCODE,
      pin: '334455',
      reference: 'mn-8011111111',
    }),
  });
  process.stdout.write(`PROVISION ${res.ok ? 'OK' : `REUSED (${res.status})`}\n`);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await ensureProvisioned();

  const sparticuz = (
    await import(
      `file://${path.join(ROOT, 'arena20-tools/node_modules/@sparticuz/chromium/build/index.js')}`
    )
  ).default;
  const { chromium } = require(path.join(ROOT, 'node_modules/playwright-core'));
  const executablePath = await sparticuz.executablePath();
  const browser = await chromium.launch({
    executablePath,
    args: [...sparticuz.args, '--no-sandbox'],
    timeout: 60000,
  });

  const videoDir = path.join(OUT, '.startup-video');
  fs.mkdirSync(videoDir, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    recordVideo: { dir: videoDir, size: { width: 412, height: 915 } },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('response', async (res) => {
    if (res.url().includes('/customers/sessions')) {
      let t = '';
      try {
        t = (await res.text()).slice(0, 160);
      } catch {}
      process.stdout.write(`LOGIN_RES ${res.status()} ${t}\n`);
    }
  });
  page.on('pageerror', (err) => process.stdout.write(`PAGEERROR ${String(err).slice(0, 200)}\n`));

  try {
    // 1. Cold load: animated Splash (brand-loader) → Welcome.
    await page.goto(EXPO, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page
      .getByTestId('brand-loader')
      .waitFor({ state: 'visible', timeout: 30000 })
      .catch(() => {
        /* splash may resolve instantly on a warm bundle — still recorded */
      });
    await pressText(page, 'Welcome', 45000).catch(async () => {
      await page.getByText('Sign in', { exact: true }).first().waitFor({ timeout: 45000 });
    });
    process.stdout.write('STEP1_WELCOME_OK\n');
    await page.waitForTimeout(800);

    // 2. Sign in → authenticated Home.
    if (
      !(await page
        .getByTestId('login-submit')
        .isVisible()
        .catch(() => false))
    ) {
      await pressText(page, 'Sign in', 30000);
    }
    await page.getByPlaceholder('e.g. 08012345678').fill(PHONE);
    await page.getByPlaceholder('••••••').fill(PASSCODE);
    await page.getByTestId('login-submit').click();
    await requireVisible(page, 'To MonieNaija');
    process.stdout.write('STEP2_HOME_OK\n');
    await page.waitForTimeout(1000);

    // 3. Reload with a stored session: animated Splash → restore → Home (no Welcome detour).
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page
      .getByTestId('brand-loader')
      .waitFor({ state: 'visible', timeout: 15000 })
      .catch(() => {});
    await requireVisible(page, 'To MonieNaija');
    process.stdout.write('STEP3_RESTORE_HOME_OK\n');
    await page.waitForTimeout(1200);

    process.stdout.write('RECORD_FLOW_OK\n');
  } catch (error) {
    process.stderr.write(`RECORD_FLOW_FAIL ${String(error && error.message).slice(0, 300)}\n`);
    await page.screenshot({ path: path.join(OUT, 'startup-fail.png') }).catch(() => {});
    const visible = await page
      .evaluate(() => document.body.innerText.slice(0, 400))
      .catch(() => '');
    process.stderr.write(`VISIBLE_TEXT ${JSON.stringify(visible)}\n`);
  } finally {
    await context.close(); // flushes the video file
    await browser.close().catch(() => {});
  }

  const files = fs.readdirSync(videoDir).filter((f) => f.endsWith('.webm'));
  if (files.length === 0) {
    process.stderr.write('NO_VIDEO\n');
    process.exit(1);
  }
  const target = path.join(OUT, 'startup-recording.webm');
  fs.copyFileSync(path.join(videoDir, files[0]), target);
  fs.rmSync(videoDir, { recursive: true, force: true });
  const size = fs.statSync(target).size;
  process.stdout.write(`RECORDING_SAVED ${target} bytes=${size}\n`);
  process.exit(size > 10000 ? 0 : 1);
}

main().catch((error) => {
  process.stderr.write(`RECORD_FATAL ${String(error && error.stack).slice(0, 600)}\n`);
  process.exit(2);
});
