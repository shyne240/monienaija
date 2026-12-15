// P15 readback: reopen Fee rules, filter WALLET_TRANSFER, read the applied version. Read-only.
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
  await p.waitForTimeout(1500);
  await p.getByLabel('Product code').first().fill('WALLET_TRANSFER');
  await p.locator('button:has-text("Apply filters")').first().click({ timeout: 8000 }).catch(async (e) => { await p.screenshot({ path: '/tmp/p15/apply-miss.png' }); console.log('MISS ' + e.message.slice(0,120)); });
  await p.waitForTimeout(2000);
  const body = await p.evaluate(() => document.body.innerText);
  const i = body.indexOf('Fees');
  console.log(body.slice(body.indexOf('Catalogue filters'), body.indexOf('Catalogue filters') + 2200));
  await p.screenshot({ path: '/tmp/p15/fees-wallet-1440.png', fullPage: false });
  console.log('WRITES ' + JSON.stringify(writes));
  await b.close();
})().catch(e => { console.error('ERR ' + e.message.slice(0, 400)); process.exit(1); });
