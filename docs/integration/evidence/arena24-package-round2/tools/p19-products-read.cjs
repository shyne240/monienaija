// P17–P21 read walk: Commissions, Rewards, Products tabs, plus one details drawer each. Read-only.
const { chromium } = require('/home/user/monienaija/node_modules/playwright-core');
(async () => {
  const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'], env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib' } });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  const writes = [];
  p.on('response', r => {
    const m = r.request().method();
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(m) && !r.url().includes('local-admin-sessions')) writes.push(m + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 90) + ' -> ' + r.status());
  });
  await p.goto('http://localhost:5185/', { waitUntil: 'networkidle' });
  await p.fill('#admin-login-email', 'super-admin@monienaija.local');
  await p.fill('#admin-login-password', process.env.MN_SUPER_ADMIN_PASSWORD);
  await p.click('button[type="submit"]');
  await p.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });
  await p.getByRole('button', { name: /Products & pricing/ }).first().click().catch(() => {});
  await p.getByRole('button', { name: 'Fee rules' }).first().click().catch(async () => p.getByRole('link', { name: 'Fee rules' }).first().click());
  await p.waitForTimeout(1200);
  for (const tab of ['Products']) {
    await p.getByRole("button", { name: tab, exact: true }).first().click({ timeout: 8000 }).catch(() => console.log('NOTAB ' + tab));
    await p.waitForTimeout(1500);
    const body = await p.evaluate(() => document.body.innerText);
    const start = body.indexOf('Catalogue filters');
    console.log('=== ' + tab + ' ===\n' + body.slice(Math.max(0, start), Math.max(0, start) + 1400));
    await p.screenshot({ path: '/tmp/p15/tab-' + tab + '-1440.png' });
    const details = p.locator('button:has-text("View details")').first();
    if (await details.count()) {
      await details.click().catch(() => {});
      await p.waitForTimeout(1200);
      const d = await p.evaluate(() => document.body.innerText);
      const k = d.indexOf('Details');
      console.log('--- details (' + tab + ') ---\n' + d.slice(Math.max(0, k), Math.max(0, k) + 900));
      await p.screenshot({ path: '/tmp/p15/details-' + tab + '-1440.png' });
      await p.keyboard.press('Escape');
      await p.waitForTimeout(600);
    } else console.log('NO DETAILS BUTTON ' + tab);
  }
  console.log('WRITES ' + JSON.stringify(writes));
  await b.close();
})().catch(e => { console.error('ERR ' + e.message.slice(0, 400)); process.exit(1); });
