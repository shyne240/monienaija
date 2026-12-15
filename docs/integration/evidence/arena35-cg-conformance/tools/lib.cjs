// Arena35 — shared browser driver for Customer/Agent (C/G) frame captures and journeys.
// Runs against the disposable local stack: Admin Web (vite, 5185) → local dev API (3100) →
// embedded PostgreSQL (5432, synthetic data only). Credentials come from environment
// variables only; no literal fixture passwords are kept in this file.
'use strict';
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = process.env.MN_BASE_URL || 'http://127.0.0.1:5185';

function cred(role) {
  const pw = process.env[`MN_${role}_PASSWORD`];
  if (!pw) throw new Error(`set MN_${role}_PASSWORD in the environment`);
  const email = process.env[`MN_${role}_EMAIL`] || `${role.toLowerCase().replace(/_/g, '-')}@monienaija.local`;
  return { email, password: pw };
}

async function launchOptions() {
  // Sandbox fallback: Playwright's own browser CDN is unreachable here, so a Chromium
  // binary shipped via npm (@sparticuz/chromium, extracted to /tmp/chromium with its
  // library bundle at /tmp/al2023/lib) is used when present. Regular environments with
  // `npx playwright install` browsers just fall through to the default launch.
  const execPath = '/tmp/chromium';
  const libDir = '/tmp/al2023/lib';
  if (fs.existsSync(execPath)) {
    process.env.LD_LIBRARY_PATH = `${libDir}:${process.env.LD_LIBRARY_PATH || ''}`;
    let args = ['--no-sandbox', '--disable-dev-shm-usage', '--headless=new'];
    try {
      args = require('/tmp/arena35-tools/node_modules/@sparticuz/chromium').default.args;
    } catch (_) {}
    return { executablePath: execPath, args, headless: true };
  }
  return {};
}

async function open({ viewport } = {}) {
  const browser = await chromium.launch(await launchOptions());
  const context = await browser.newContext({
    viewport: viewport || { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') page.__consoleErrors = (page.__consoleErrors || []).concat(m.text());
  });
  // Journey scripts intentionally confirm the product's window.confirm gates.
  page.on('dialog', (d) => void d.accept().catch(() => {}));
  return { browser, context, page };
}

async function logout(page) {
  const trigger = page.locator('button[aria-label="Account menu"]');
  if (!(await trigger.isVisible().catch(() => false))) return;
  await trigger.click();
  await page.waitForTimeout(200);
  const out = page.locator('#one-account-menu button', { hasText: /sign out|log out/i }).first();
  if (await out.isVisible().catch(() => false)) {
    await out.click();
    await page.waitForSelector('#admin-login-email', { timeout: 20000 });
    await page.waitForTimeout(300);
  }
}

async function login(page, role) {
  const { email, password } = cred(role);
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  const formVisible = await page.locator('#admin-login-email').isVisible().catch(() => false);
  if (!formVisible) await logout(page);
  await page.waitForSelector('#admin-login-email', { timeout: 30000 });
  await page.fill('#admin-login-email', email);
  await page.fill('#admin-login-password', password);
  await page.click('button[type="submit"]');
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 30000 });
  await page.waitForTimeout(500);
}

async function navLeaf(page, label) {
  const leaf = page.locator('[data-testid="desktop-nav"] button.mn-nav__item', { hasText: new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&')}\\s*$`) });
  const visible = async () => {
    const n = await leaf.count();
    for (let i = 0; i < n; i++) {
      if (await leaf.nth(i).isVisible().catch(() => false)) return leaf.nth(i);
    }
    return null;
  };
  let target = await visible();
  if (target) { await target.click(); return; }
  // Expand collapsed nav groups, then retry.
  const toggles = page.locator('[data-testid="desktop-nav"] .mn-nav__group-toggle[aria-expanded="false"]');
  const n = await toggles.count();
  for (let i = 0; i < n; i++) {
    await toggles.nth(i).click().catch(() => {});
    await page.waitForTimeout(120);
    target = await visible();
    if (target) { await target.click(); return; }
  }
  throw new Error(`nav leaf not found: ${label}`);
}

async function shot(page, path) {
  fs.mkdirSync(require('path').dirname(path), { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path, animations: 'disabled' });
}

async function openCustomer360(page, index = 0) {
  await navLeaf(page, 'Customers');
  await page.waitForSelector('text=Open Customer 360°', { timeout: 20000 });
  const btns = page.locator('button:has-text("Open Customer 360°")');
  await btns.nth(index).click();
  await page.waitForSelector('[role="tablist"][aria-label="Customer 360 sections"]', { timeout: 20000 });
  await page.waitForTimeout(600);
}

async function open360Tab(page, name) {
  await page.click(`[role="tab"]:has-text("${name}")`);
  await page.waitForTimeout(600);
}

async function openAgentRecord(page, agentText) {
  await navLeaf(page, 'Agents & network');
  await page.waitForSelector('text=Agent directory', { timeout: 20000 });
  await page.waitForTimeout(800);
  const openBtn = page.locator('button:has-text("Open Agent")');
  if (agentText) {
    const row = page.locator('tr', { hasText: agentText }).first();
    await row.locator('button:has-text("Open Agent")').first().click();
  } else {
    await openBtn.first().click();
  }
  await page.waitForSelector('[aria-label="Agent record sections"]', { timeout: 20000 });
  await page.waitForTimeout(700);
}

module.exports = { BASE, cred, open, login, navLeaf, shot, openCustomer360, open360Tab, openAgentRecord };
