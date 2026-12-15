// Arena35 — final state captures on a seeded ACTIVE customer: profile edit (C04/C28),
// address add (C25), identity add (C26), class assignment (C16), suspension review (C17),
// suspension confirmation (C19) and reopened suspended state (C21). All synthetic writes.
const fs = require('fs');
const { BASE, open, login, navLeaf, shot } = require('./lib.cjs');

const OUT = process.env.MN_CAPTURE_DIR || '/tmp/arena35/captures';
const log = [];
function rec(id, ok, note) {
  log.push({ id, ok, note: (note || '').slice(0, 400) });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${id}${note ? ' — ' + note.slice(0, 130) : ''}`);
}
async function step(id, fn) {
  try { rec(id, true, (await fn()) || ''); } catch (e) { rec(id, false, String(e).slice(0, 300)); }
}
async function tab(page, name) {
  const t = page.locator(`[role="tab"]:has-text("${name}")`);
  try { await t.click({ timeout: 6000 }); } catch (_) { await t.first().evaluate(el => el.click()); }
  await page.waitForTimeout(700);
}
async function openCustomer(page, tag) {
  await navLeaf(page, 'Customers');
  await page.getByLabel('Search customers').fill(tag);
  await page.locator('button:has-text("Open Customer 360°")').first().click();
  await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
  await page.waitForTimeout(800);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page } = await open();
  const tag = 'J' + Date.now().toString(36).slice(-5);

  await login(page, 'SUPER_ADMIN');
  await openCustomer(page, 'cust-ops-kyc-001');

  await step('C29-C04-review', async () => {
    await tab(page, 'Personal information & contact');
    if (!(await page.getByRole('button', { name: 'Review changes', exact: true }).isVisible().catch(() => false))) {
      await page.getByRole('button', { name: 'Edit profile' }).click();
      await page.waitForTimeout(600);
    }
    await shot(page, `${OUT}/C29.png`);
    const form = page.locator('form.cm-editor-form').first();
    await form.getByLabel(/Display name/).fill(`Arena35 Journey ${tag}`);
    await form.getByLabel(/First name/).fill('Amina');
    await page.getByRole('button', { name: 'Review changes', exact: true }).click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/C04.png`);
    return 'review state captured';
  });

  await step('C28-save-profile', async () => {
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.getByRole('status').filter({ hasText: /Personal information saved/ }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C28.png`);
    return 'profile saved';
  });

  await step('C25-address-add', async () => {
    await tab(page, 'Personal information & contact');
    await page.getByRole('button', { name: 'Add address' }).first().evaluate(el => el.click());
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C25.png`);
    const form = page.locator('#c360-address-editor').first();
    await form.locator('#c360-address-line-one').fill(`15 Arena35 Test Close ${tag}`);
    await form.locator('#c360-address-city').fill('Abuja');
    await form.locator('#c360-address-state').fill('FCT');
    await form.getByRole('button', { name: 'Save address' }).click();
    await page.waitForTimeout(1600);
    await shot(page, `${OUT}/C25-saved.png`);
    const t = await page.locator('body').innerText();
    return /address/i.test(t) ? 'address write attempted; captured' : 'captured';
  });

  await step('C26-identity-add', async () => {
    await tab(page, 'Personal information & contact');
    await page.getByRole('button', { name: 'Add document' }).first().evaluate(el => el.click());
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C26.png`);
    const sel = page.locator('select[id^="identity-type"]').first();
    await sel.selectOption('NIN').catch(() => {});
    await page.locator('input[id^="identity-number"]').first().fill('SYNTH-A35-D' + tag).catch(() => {});
    let saved = false;
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      if (/save/i.test(t) && !(await b.isDisabled()) && (await b.boundingBox())) { await b.evaluate(el => el.click()); saved = true; break; }
    }
    await page.waitForTimeout(1600);
    await shot(page, `${OUT}/C26-saved.png`);
    return `identity save clicked=${saved}; captured`;
  });

  await step('C16-class-assignment', async () => {
    await tab(page, 'Overview');
    await page.waitForTimeout(800);
    const form = page.locator('[aria-label="Customer class"] form').first();
    if (await form.isVisible().catch(() => false)) {
      await form.locator('select').first().selectOption({ index: 1 }).catch(() => {});
      const reason = form.locator('input, textarea').first();
      await reason.fill('Arena35 synthetic class journey').catch(() => {});
      await page.waitForTimeout(500);
      await shot(page, `${OUT}/C16.png`);
      for (const b of await form.locator('button').all()) {
        const t = ((await b.textContent()) || '').trim();
        if (/submit|save|assign|apply/i.test(t) && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
      }
      await page.waitForTimeout(1500);
      await shot(page, `${OUT}/C16-applied.png`);
      return 'class assignment attempted; captured';
    }
    await shot(page, `${OUT}/C16.png`);
    const card = page.locator('[aria-label="Customer class"]').first();
    const txt = (await card.innerText().catch(() => 'no card')).slice(0, 220).replace(/\n/g, ' | ');
    return `no class form visible (canManage gate); card state: ${txt}`;
  });

  await step('C17-suspend-review', async () => {
    await tab(page, 'Access & support');
    await page.waitForTimeout(500);
    const sus = page.getByRole('button', { name: /Review account suspension/i }).first();
    if (!(await sus.isVisible().catch(() => false))) throw new Error('suspension trigger not visible');
    await sus.evaluate(el => el.click());
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/C17.png`);
    return 'suspension review captured';
  });

  await step('C19-suspension-saved', async () => {
    const dialog = page.getByRole('dialog');
    const reason = dialog.locator('input, textarea').first();
    await reason.fill('Arena35 journey suspension (synthetic)').catch(() => {});
    let clicked = false;
    for (const b of await dialog.locator('button').all()) {
      const t = ((await b.textContent()) || '').trim();
      if (/confirm|suspend|change|save/i.test(t) && !/cancel|close|back/i.test(t) && !(await b.isDisabled())) { await b.evaluate(el => el.click()); clicked = true; break; }
    }
    if (!clicked) throw new Error('no confirm control in dialog');
    await page.waitForTimeout(1800);
    await shot(page, `${OUT}/C19.png`);
    return 'suspension confirmed';
  });

  await step('C21-reopened-suspended', async () => {
    await openCustomer(page, 'cust-ops-kyc-001');
    await shot(page, `${OUT}/C21.png`);
    return 'suspended customer reopened';
  });

  fs.writeFileSync(`${OUT}/journey-final-log.json`, JSON.stringify(log, null, 2));
  console.log('Wrote journey-final-log.json');
  await browser.close();
})();
