// P12 browser run on the 5185 admin-web stack (API 3100, DB 5433). Read-only except login.
const { chromium } = require('/home/user/monienaija/node_modules/playwright-core');
const SEEDED = '4461abe3-ae8c-401d-a70f-549e91a4fa5c';
const EMPTY = '9b807e34-bead-4f23-b029-1c75a8085429';
async function login(b, email, pw) {
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const p = await ctx.newPage();
  const writes = [], reads = [];
  p.on('response', r => {
    const m = r.request().method(), u = r.url().replace(/^https?:\/\/[^/]+/, '');
    if (['POST','PATCH','PUT','DELETE'].includes(m) && !u.includes('/login') && !u.includes('local-admin-sessions')) writes.push(m + ' ' + u + ' -> ' + r.status());
    if (u.includes('limit-usages') || u.includes('limit-reservations')) reads.push(r.status() + ' ' + u.slice(0, 120));
  });
  await p.goto('http://localhost:5185/', { waitUntil: 'networkidle' });
  await p.fill('#admin-login-email', email);
  await p.fill('#admin-login-password', pw);
  await p.click('button[type="submit"]');
  await p.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });
  return { p, ctx, writes, reads };
}
async function gotoAgent(p, id) {
  const pr = p.getByRole('button', { name: /Products & pricing/ }).first();
  if (await pr.count()) await pr.click().catch(() => {});
  await p.waitForTimeout(300);
  await p.getByRole('link', { name: /Limit assignments/ }).first().click().catch(async () => p.getByRole('button', { name: /Limit assignments/ }).first().click());
  await p.waitForTimeout(1200);
  await p.getByLabel('Agent ID').fill(id);
  await p.getByRole('button', { name: 'Select Agent' }).click();
  await p.waitForTimeout(1500);
}
(async () => {
  const b = await chromium.launch({ executablePath: '/tmp/chromium', args: ['--no-sandbox'], env: { ...process.env, LD_LIBRARY_PATH: '/tmp/al2023/lib' } });
  const out = {};
  let s = await login(b, 'super-admin@monienaija.local', process.env.MN_SUPER_ADMIN_PASSWORD);
  const p = s.p;
  await gotoAgent(p, SEEDED);
  out.A_inspect_button = await p.getByRole('button', { name: 'Inspect usage & reservations' }).count();
  out.A_panel_before_open = await p.getByTestId('agent-usage-panel').count();
  await p.getByRole('button', { name: 'Inspect usage & reservations' }).click();
  await p.waitForSelector('[data-testid="agent-usage-table"]', { timeout: 15000 });
  await p.waitForSelector('[data-testid="agent-reservations-table"]', { timeout: 15000 });
  out.A_usage_row = await p.getByTestId('agent-usage-table').locator('tbody tr').count();
  out.A_reservation_row = await p.getByTestId('agent-reservations-table').locator('tbody tr').count();
  out.A_stale_note = await p.getByTestId('agent-reservation-stale').textContent();
  out.A_release_buttons = await p.getByRole('button', { name: /release/i }).count();
  out.A_remaining_label = await p.getByText(/^remaining/i).count();
  await p.getByTestId('agent-usage-panel').scrollIntoViewIfNeeded();
  await p.screenshot({ path: '/tmp/p12/A-populated-1440.png', fullPage: false });
  // reopened read: reload, reselect, reopen
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(1200);
  await gotoAgent(p, SEEDED);
  await p.getByRole('button', { name: 'Inspect usage & reservations' }).click();
  await p.waitForSelector('[data-testid="agent-usage-table"]', { timeout: 15000 });
  out.B_reopened_usage_row = await p.getByTestId('agent-usage-table').locator('tbody tr').count();
  out.B_reopened_stale = await p.getByTestId('agent-reservation-stale').count();
  // empty state (Agent with no usage)
  await gotoAgent(p, EMPTY);
  await p.getByRole('button', { name: 'Inspect usage & reservations' }).click();
  await p.waitForTimeout(2000);
  out.C_empty_usage = await p.getByTestId('agent-usage-empty').count();
  out.C_empty_reservations = await p.getByTestId('agent-reservations-empty').count();
  out.C_empty_zero_text = await p.getByTestId('agent-usage-panel').textContent().then(t => /\b0 minor/.test(t));
  await p.screenshot({ path: '/tmp/p12/C-empty-1440.png' });
  // error state: force the usage read to fail (browser route only, nothing reaches the server)
  await p.route('**/internal/limit-usages?*', route => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'Diagnostic read failed (synthetic)' }) }));
  await gotoAgent(p, SEEDED);
  await p.getByRole('button', { name: 'Inspect usage & reservations' }).click();
  await p.waitForSelector('[data-testid="agent-usage-error"]', { timeout: 15000 });
  out.D_error_text = await p.getByTestId('agent-usage-error').textContent();
  out.D_error_shown_as_empty = await p.getByTestId('agent-usage-empty').count();
  await p.screenshot({ path: '/tmp/p12/D-error-1440.png' });
  await p.unroute('**/internal/limit-usages?*');
  out.writes = s.writes;
  out.reads = s.reads.slice(0, 12);
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})().catch(e => { console.error('ERR', e.message.slice(0, 600)); process.exit(1); });
