// P20/P21 read-back: open Commissions or Rewards, read the rows, open the first details drawer. Read-only.
const { chromium } = require('/home/user/monienaija/node_modules/playwright-core');
const TAB = process.env.TAB || 'Commissions';
const SHOT = process.env.SHOT || ('/tmp/p17/' + TAB + '.png');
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
  await p.locator('button').filter({ hasText: new RegExp('^' + TAB + '$') }).first().click({ timeout: 10000 });
  await p.waitForTimeout(1800);
  const body = await p.evaluate(() => document.body.innerText);
  const a = body.indexOf('total records') >= 0 ? body.indexOf('total records') - 20 : body.indexOf('Catalogue filters');
  console.log('=== ' + TAB + ' rows ===\n' + body.slice(Math.max(0, a), Math.max(0, a) + 900));
  const details = p.locator('button:has-text("View details")').first();
  if (await details.count()) {
    await details.click();
    await p.waitForTimeout(1200);
    const d = await p.evaluate(() => document.body.innerText);
    const k = d.indexOf('RECORD DETAILS');
    console.log('--- drawer ---\n' + d.slice(Math.max(0, k), Math.max(0, k) + 1400));
    await p.screenshot({ path: SHOT });
  } else console.log('NO ROWS');
  console.log('WRITES ' + JSON.stringify(writes));
  await b.close();
})().catch(e => { console.error('ERR ' + e.message.slice(0, 400)); process.exit(1); });
