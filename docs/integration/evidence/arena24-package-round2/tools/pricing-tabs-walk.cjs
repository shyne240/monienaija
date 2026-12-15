// Read-only walk of Pricing tabs on the 5185 stack. No writes expected.
const { chromium } = require('/home/user/monienaija/node_modules/playwright-core');
async function login(b, email, pw) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  const writes = [];
  p.on('response', r => {
    const m = r.request().method();
    const u = r.url().replace(/^https?:\/\/[^/]+/, '');
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(m) && !u.includes('local-admin-sessions')) writes.push(m + ' ' + u.slice(0, 100) + ' -> ' + r.status());
  });
  await p.goto('http://localhost:5185/', { waitUntil: 'networkidle' });
  await p.fill('#admin-login-email', email);
  await p.fill('#admin-login-password', pw);
  await p.click('button[type="submit"]');
  await p.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });
  return { p, writes };
}
(async () => {
  const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'], env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib' } });
  const s = await login(b, 'super-admin@monienaija.local', process.env.MN_SUPER_ADMIN_PASSWORD);
  const p = s.p;
  const pr = p.getByRole('button', { name: /Products & pricing/ }).first();
  if (await pr.count()) await pr.click().catch(() => {});
  await p.waitForTimeout(400);
  for (const name of ['Fee rules', 'Commission rules', 'Reward rules', 'Products']) {
    const l = p.getByRole('link', { name }).first();
    const btn = p.getByRole('button', { name }).first();
    if (await l.count()) await l.click();
    else if (await btn.count()) await btn.click();
    else { console.log('NO ' + name); continue; }
    await p.waitForTimeout(1500);
    const main = await p.locator('main, [role=main]').first().innerText().catch(() => '');
    console.log('=== ' + name + ' ===\n' + main.slice(0, 1200));
    await p.screenshot({ path: '/tmp/p15/' + name.replace(/\W+/g, '-') + '.png' });
  }
  console.log('WRITES ' + JSON.stringify(s.writes));
  await b.close();
})().catch(e => { console.error('ERR ' + e.message.slice(0, 400)); process.exit(1); });
