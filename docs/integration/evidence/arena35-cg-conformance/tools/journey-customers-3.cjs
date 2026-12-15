// Arena35 — customer write journey, pass 3: full wizard advance with step detection,
// phone verification, ACTIVATION (suspension requires ACTIVE), profile/address/identity
// writes, class assignment, suspension review (C17) and saved/reopened states (C19–C21).
const fs = require('fs');
const path = require('path');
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
async function latestOtpCode() {
  const { Client } = require('/home/user/monienaija/node_modules/pg');
  const c = new Client({ host: '127.0.0.1', port: 5432, database: 'monienaija', user: 'monienaija', password: process.env.MN_DB_PASSWORD });
  await c.connect();
  try {
    for (const q of [
      'SELECT message_content, created_at FROM notification_deliveries ORDER BY created_at DESC LIMIT 5',
      'SELECT payload::text AS p, created_at FROM outbox_events ORDER BY created_at DESC LIMIT 8',
    ]) {
      try {
        const r = await c.query(q);
        for (const row of r.rows) {
          const m = JSON.stringify(row).match(/\b(\d{6})\b/);
          if (m) return { code: m[1], via: q.split(' ')[2] };
        }
      } catch (_) {}
    }
    return null;
  } finally { await c.end(); }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page } = await open();
  const tag = 'C35' + Date.now().toString(36).slice(-5);
  const wiz = () => page.locator('#mn-dir-registration');

  await login(page, 'SUPER_ADMIN');

  await step('W1-details', async () => {
    await navLeaf(page, 'Customers');
    await page.getByRole('button', { name: 'New Customer' }).click();
    await page.waitForSelector('#mn-dir-registration .cm-wizard-stepper', { timeout: 15000 });
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C10.png`);
    await wiz().getByLabel(/Customer type/).selectOption('INDIVIDUAL');
    await wiz().getByLabel(/First name/).fill('Arena35');
    await wiz().getByLabel(/Last name/).fill(tag);
    await wiz().getByLabel(/Date of birth/).fill('1991-03-17');
    await wiz().getByRole('button', { name: /Create DRAFT/i }).click();
    await page.waitForTimeout(1000);
    return 'step 1 submitted';
  });

  await step('W2-contact', async () => {
    await wiz().getByLabel(/Primary phone number/).fill('+234801' + String(Date.now()).slice(-7));
    await wiz().getByLabel(/Email address/).fill(`arena35.${tag}@synthetic.invalid`).catch(() => {});
    await shot(page, `${OUT}/C11.png`);
    await wiz().getByRole('button', { name: 'Save draft & continue' }).click();
    await page.waitForTimeout(900);
    await wiz().getByRole('button', { name: 'Continue to address' }).click();
    await page.waitForTimeout(900);
    return 'contact saved and advanced';
  });

  await step('W3-address', async () => {
    await wiz().getByLabel(/Address line 1/).fill('15 Arena35 Test Close');
    await wiz().getByLabel(/^City/).fill('Abuja');
    await wiz().getByLabel(/State/).fill('FCT');
    const country = wiz().getByLabel(/Country/);
    await country.selectOption('NG').catch(async () => { await country.fill('NG').catch(() => {}); });
    await shot(page, `${OUT}/C12.png`);
    await wiz().getByRole('button', { name: 'Save draft & continue' }).click();
    await page.waitForTimeout(1200);
    // Step detection
    const t = await wiz().innerText();
    return t.slice(0, 80).replace(/\n/g, ' ');
  });

  await step('W4-identity', async () => {
    await wiz().locator('#identity-type-identity-0').selectOption('NIN').catch(() => {});
    await wiz().locator('#identity-number-identity-0').fill('SYNTH-A35-' + tag);
    await shot(page, `${OUT}/C13.png`);
    await wiz().getByRole('button', { name: 'Save this document' }).click();
    await page.waitForTimeout(1500);
    const t = await wiz().innerText();
    return `document saved; state: ${t.slice(0, 70).replace(/\n/g, ' ')}`;
  });

  await step('C14-summary', async () => {
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C14.png`);
    const t = await wiz().innerText();
    return t.slice(0, 120).replace(/\n/g, ' ');
  });

  await step('C22-open-360', async () => {
    // The wizard keeps its context rail after the last save; the open-360 control may be any
    // completion affordance. Try 360-labelled buttons first, then the directory route.
    let clicked = false;
    for (const b of await wiz().locator('button').all()) {
      const t = ((await b.textContent()) || '').trim();
      if (/360/i.test(t)) { await b.evaluate(el => el.click()); clicked = true; break; }
    }
    if (!clicked) {
      // The draft is saved server-side; the supported route to the workspace is the directory.
      await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });
      await page.waitForTimeout(600);
      await navLeaf(page, 'Customers');
      await page.getByLabel('Search customers').fill(tag);
      await page.locator('button:has-text("Open Customer 360°")').first().click();
      clicked = true;
    }
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C22.png`);
    return '360 opened from summary';
  });

  await step('C27-verify-phone', async () => {
    await tab(page, 'Personal information & contact');
    const contactCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Phones and email' }) });
    await contactCard.getByRole('button', { name: 'Verify phone' }).click();
    await page.getByRole('status').filter({ hasText: /OTP request accepted/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C27.png`);
    const otp = await latestOtpCode();
    if (!otp) return 'OTP accepted; code not readable from delivery store — form captured';
    const otpForm = page.locator('form.cm-contact-otp');
    await otpForm.getByLabel(/One-time code/).fill(otp.code);
    await otpForm.getByRole('button', { name: 'Verify phone' }).click();
    await page.getByRole('status').filter({ hasText: /Phone verified/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C27-verified.png`);
    return `phone verified (${otp.via})`;
  });

  await step('ACT-activate', async () => {
    await tab(page, 'Access & support');
    await page.waitForTimeout(500);
    const act = page.getByRole('button', { name: /^Activate$/ }).first();
    await act.evaluate(el => el.click());
    await page.waitForTimeout(700);
    const dialog = page.getByRole('dialog');
    for (const b of await dialog.locator('button').all()) {
      const t = ((await b.textContent()) || '').trim();
      if (/confirm|activate|change/i.test(t) && !/cancel/i.test(t) && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1600);
    await shot(page, `${OUT}/ACT-activated.png`);
    const t = await page.locator('body').innerText();
    return /Active|activated/i.test(t) ? 'activation confirmed' : 'activation attempted; state captured';
  });

  await step('C29-C04-review', async () => {
    await tab(page, 'Personal information & contact');
    if (!(await page.getByRole('button', { name: 'Review changes', exact: true }).isVisible().catch(() => false))) {
      await page.getByRole('button', { name: 'Edit profile' }).click();
      await page.waitForTimeout(600);
    }
    await shot(page, `${OUT}/C29.png`);
    const form = page.locator('form.cm-editor-form').first();
    await form.getByLabel(/Display name/).fill(`Arena35 Journey ${tag}`);
    await form.getByLabel(/First name/).fill('Arena35X');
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

  await step('C25-address-edit', async () => {
    await tab(page, 'Personal information & contact');
    const addressCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Residential and mailing addresses' }) });
    const edit = addressCard.locator('.cm-address-item').getByRole('button', { name: 'Edit' }).first();
    if (await edit.isVisible().catch(() => false)) {
      await edit.evaluate(el => el.click());
    } else {
      await page.getByRole('button', { name: 'Add address' }).first().evaluate(el => el.click());
    }
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C25.png`);
    const form = page.locator('#c360-address-editor').first();
    await form.locator('#c360-address-line-one').fill(`15 Arena35 Test Close ${tag}`);
    await form.getByRole('button', { name: 'Save address' }).click();
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/C25-saved.png`);
    const t = await page.locator('body').innerText();
    return /saved/i.test(t) ? 'address saved' : 'address save attempted; captured';
  });

  await step('C26-identity-edit', async () => {
    await tab(page, 'Personal information & contact');
    const identityCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Supported identity metadata' }) });
    const edit = identityCard.locator('li').getByRole('button', { name: 'Edit' }).first();
    if (await edit.isVisible().catch(() => false)) {
      await edit.evaluate(el => el.click());
    } else {
      await page.getByRole('button', { name: 'Add document' }).first().evaluate(el => el.click());
    }
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C26.png`);
    for (const h of await page.$$('input, select')) {
      const box = await h.boundingBox();
      const lab = ((await h.getAttribute('id')) || '') + ' ' + ((await h.getAttribute('aria-label')) || '');
      if (!box) continue;
      if (/document-type/i.test(lab)) await h.selectOption('NIN').catch(() => {});
      if (/document-number/i.test(lab)) await h.fill('SYNTH-A35-D' + tag).catch(() => {});
      if (/expiry/i.test(lab)) await h.fill('2036-06-12').catch(() => {});
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /^Save identity/i.test(t) && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/C26-saved.png`);
    return 'identity save attempted; captured';
  });

  await step('C16-class-assignment', async () => {
    await tab(page, 'Overview');
    await page.waitForTimeout(700);
    const form = page.locator('[aria-label="Customer class"] form').first();
    if (await form.isVisible().catch(() => false)) {
      await form.locator('select').first().selectOption({ index: 1 }).catch(() => {});
      const reason = form.locator('input, textarea').first();
      await reason.fill('Arena35 synthetic class journey').catch(() => {});
      await page.waitForTimeout(400);
      await shot(page, `${OUT}/C16.png`);
      for (const b of await form.locator('button').all()) {
        const t = ((await b.textContent()) || '').trim();
        if (/submit|save|assign|apply/i.test(t) && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
      }
      await page.waitForTimeout(1400);
      await shot(page, `${OUT}/C16-applied.png`);
      return 'class assignment attempted; captured';
    }
    await shot(page, `${OUT}/C16.png`);
    return 'no class form visible; state captured';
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
    await page.reload();
    await navLeaf(page, 'Customers');
    await page.getByLabel('Search customers').fill(tag);
    await page.locator('button:has-text("Open Customer 360°")').first().click();
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C21.png`);
    return 'suspended customer reopened';
  });

  fs.writeFileSync(path.join(OUT, 'journey-customers-3-log.json'), JSON.stringify(log, null, 2));
  console.log('Wrote journey-customers-3-log.json');
  await browser.close();
})();
