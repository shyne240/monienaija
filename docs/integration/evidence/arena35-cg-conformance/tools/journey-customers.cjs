// Arena35 — customer write journey, pass 2 with wizard-scoped anchors (#mn-dir-registration,
// .cm-wizard-stepper). Frames: C10–C14, C16–C22, C24–C29. SUPER_ADMIN holds the correction
// functions. Synthetic records only; OTP read from the disposable DB delivery store.
const fs = require('fs');
const path = require('path');
const { BASE, open, login, navLeaf, shot, open360Tab } = require('./lib.cjs');

async function tab(page, name) {
  const t = page.locator(`[role="tab"]:has-text("${name}")`);
  try { await t.click({ timeout: 6000 }); }
  catch (_) { await t.first().evaluate(el => el.click()); }
  await page.waitForTimeout(700);
}

const OUT = process.env.MN_CAPTURE_DIR || '/tmp/arena35/captures';
const log = [];
function rec(id, ok, note) {
  log.push({ id, ok, note: (note || '').slice(0, 400) });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${id}${note ? ' — ' + note.slice(0, 120) : ''}`);
}
async function step(id, fn) {
  try { rec(id, true, (await fn()) || ''); } catch (e) { rec(id, false, String(e).slice(0, 300)); }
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
  const tag = 'B35' + Date.now().toString(36).slice(-5);
  const display = `Arena35 Journey ${tag}`;
  const wiz = () => page.locator('#mn-dir-registration');

  await login(page, 'SUPER_ADMIN');

  await step('C10-registration-details', async () => {
    await navLeaf(page, 'Customers');
    await page.getByRole('button', { name: 'New Customer' }).click();
    await page.waitForSelector('#mn-dir-registration .cm-wizard-stepper', { timeout: 15000 });
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C10.png`);
    await wiz().getByLabel(/Customer type/).selectOption('INDIVIDUAL');
    await wiz().getByLabel(/First name/).fill('Arena35');
    await wiz().getByLabel(/Middle name/).fill('Synthetic');
    await wiz().getByLabel(/Last name/).fill(tag);
    await wiz().getByLabel(/Date of birth/).fill('1991-03-17');
    await wiz().getByLabel(/Nationality/).fill('NG');
    await wiz().getByRole('button', { name: 'Create DRAFT & continue' }).click();
    await page.waitForTimeout(900);
    return 'step 1 submitted';
  });

  await step('C11-contact-verification', async () => {
    await wiz().getByRole('heading', { name: 'Contact & verification' }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C11.png`);
    await wiz().getByLabel(/Primary phone number/).fill('+234801' + String(Date.now()).slice(-7));
    await wiz().getByLabel(/Email address/).fill(`arena35.${tag}@synthetic.invalid`).catch(() => {});
    await wiz().getByRole('button', { name: 'Save draft & continue' }).click();
    await page.waitForTimeout(900);
    await wiz().getByRole('button', { name: 'Continue to address' }).click();
    return 'contact saved';
  });

  await step('C12-residential-address', async () => {
    await wiz().getByRole('heading', { name: 'Residential address' }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C12.png`);
    await wiz().getByLabel(/Address line 1/).fill('15 Arena35 Test Close');
    await wiz().getByLabel(/Address line 2/).fill('Synthetic District');
    await wiz().getByLabel(/^City/).fill('Abuja');
    await wiz().getByLabel(/State \/ province/).fill('FCT');
    await wiz().getByLabel(/Country/).fill('NG');
    await wiz().getByLabel(/Postal code/).fill('00000');
    await wiz().getByRole('button', { name: 'Save draft & continue' }).click();
    return 'address saved';
  });

  await step('C13-identity-metadata', async () => {
    await wiz().getByRole('heading', { name: /Identity/ }).first().waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C13.png`);
    await wiz().getByLabel(/Identity document type/).selectOption('NIN');
    await wiz().getByLabel(/Document number/).fill('SYNTH-A35-' + tag);
    await wiz().getByLabel(/Issue date/).fill('2015-06-12');
    await wiz().getByLabel(/Expiry date/).fill('2035-06-12');
    await wiz().getByRole('button', { name: /Save draft & continue|Save identity|Finish/i }).first().click();
    await page.waitForTimeout(1200);
    return 'identity saved';
  });

  await step('C14-draft-saved', async () => {
    await page.waitForTimeout(800);
    const t = await wiz().innerText();
    if (!/DRAFT|Draft/i.test(t)) throw new Error('no DRAFT state in summary');
    await shot(page, `${OUT}/C14.png`);
    return 'draft summary captured';
  });

  await step('C22-saved-draft-360', async () => {
    let clicked = false;
    for (const b of await wiz().locator('button').all()) {
      const t = ((await b.textContent()) || '').trim();
      if (/Customer 360|Open the customer|Open customer/i.test(t)) { await b.evaluate(el => el.click()); clicked = true; break; }
    }
    if (!clicked) throw new Error('no open-360 control on summary');
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C22.png`);
    return 'draft 360 opened';
  });

  await step('C27-phone-ownership', async () => {
    await tab(page, 'Personal information & contact');
    const contactCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Phones and email' }) });
    await contactCard.getByRole('button', { name: 'Verify phone' }).click();
    await page.getByRole('status').filter({ hasText: /OTP request accepted/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C27.png`);
    const otp = await latestOtpCode();
    if (!otp) return 'OTP request accepted; code not readable from delivery store — form state captured';
    const otpForm = page.locator('form.cm-contact-otp');
    await otpForm.getByLabel(/One-time code/).fill(otp.code);
    await otpForm.getByRole('button', { name: 'Verify phone' }).click();
    await page.getByRole('status').filter({ hasText: /Phone verified/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C27-verified.png`);
    return `phone verified with delivery code (${otp.via})`;
  });

  await step('C29-C04-review', async () => {
    await tab(page, 'Personal information & contact');
    if (!(await page.getByRole('button', { name: 'Review changes', exact: true }).isVisible().catch(() => false))) {
      await page.getByRole('button', { name: 'Edit profile' }).click();
      await page.waitForTimeout(600);
    }
    await shot(page, `${OUT}/C29.png`);
    const form = page.locator('form.cm-editor-form').first();
    await form.getByLabel(/Display name/).fill(display + ' R');
    await form.getByLabel(/First name/).fill('Arena35X');
    await page.getByRole('button', { name: 'Review changes', exact: true }).click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/C04.png`);
    return 'review state captured';
  });

  await step('C28-change-saved', async () => {
    await page.getByRole('button', { name: 'Save profile' }).click();
    await page.getByRole('status').filter({ hasText: /Personal information saved/ }).waitFor({ timeout: 15000 });
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C28.png`);
    return 'profile change saved';
  });

  await step('C20-reopened-after-edit', async () => {
    await page.reload();
    await navLeaf(page, 'Customers');
    await page.getByLabel('Search customers').fill(tag);
    const openBtn = page.locator('button:has-text("Open Customer 360°")').first();
    await openBtn.waitFor({ timeout: 15000 });
    await openBtn.click();
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C20.png`);
    return 'persisted change reopened from directory';
  });

  await step('C24-contact-write', async () => {
    await tab(page, 'Personal information & contact');
    await page.getByRole('button', { name: 'Add contact' }).click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C24.png`);
    for (const h of await page.$$('input')) {
      const box = await h.boundingBox();
      const label = (await h.getAttribute('aria-label')) || (await h.getAttribute('placeholder')) || '';
      if (box && /phone/i.test(label)) { await h.fill('+234802' + String(Date.now()).slice(-7)); break; }
    }
    // The add-contact form renders visible inputs without aria-labels; fill the first visible empty text input.
    for (const h of await page.$$('input')) {
      const box = await h.boundingBox();
      const type = await h.getAttribute('type');
      if (box && box.width > 80 && (type === null || type === 'text') && !(await h.inputValue())) {
        await h.fill('+234802' + String(Date.now()).slice(-7));
        break;
      }
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /^Save contact|Add contact$/i.test(t) && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1400);
    await shot(page, `${OUT}/C24-saved.png`);
    return 'contact add attempted; result captured';
  });

  await step('C25-address-write', async () => {
    await tab(page, 'Personal information & contact');
    const add = page.getByRole('button', { name: 'Add address' }).first();
    await add.evaluate(el => el.click());
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C25.png`);
    const form = page.locator('#c360-address-editor').first();
    await form.getByLabel(/Address type/).selectOption('RESIDENTIAL').catch(() => {});
    await form.getByLabel(/Address line 1/).fill(`15 Arena35 Test Close ${tag}`);
    await form.getByLabel(/^City/).fill('Abuja');
    await form.getByLabel(/State \/ province/).fill('FCT');
    await form.getByLabel(/Country/).fill('NG');
    await form.getByRole('button', { name: 'Save address' }).click();
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/C25-saved.png`);
    const t = await page.locator('body').innerText();
    if (/Address .*saved|correction saved/i.test(t)) return 'address saved';
    return 'address save attempted; result captured';
  });

  await step('C26-identity-write', async () => {
    await tab(page, 'Personal information & contact');
    const add = page.getByRole('button', { name: 'Add document' }).first();
    await add.evaluate(el => el.click());
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C26.png`);
    for (const h of await page.$$('input, select')) {
      const box = await h.boundingBox();
      const lab = (await h.getAttribute('aria-label')) || (await h.getAttribute('id')) || '';
      if (!box) continue;
      if (/document-type|document type/i.test(lab)) await h.selectOption('NIN').catch(() => {});
      if (/document-number|document number/i.test(lab)) await h.fill('SYNTH-A35-D' + tag);
      if (/expiry/i.test(lab)) await h.fill('2036-06-12').catch(() => {});
      if (/issue/i.test(lab)) await h.fill('2015-06-12').catch(() => {});
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /^Save identity|Save document|Save/i.test(t) && t.length < 30 && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/C26-saved.png`);
    return 'identity metadata save attempted; result captured';
  });

  await step('C16-class-assignment', async () => {
    await tab(page, 'Overview');
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C16-before.png`);
    // Class-of-service reassignment form lives in the Overview servicing card.
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /reassign|switch class|change class|class of service/i.test(t) && t.length < 45) {
        await b.evaluate(el => el.click());
        await page.waitForTimeout(800);
        break;
      }
    }
    await shot(page, `${OUT}/C16.png`);
    return 'class-of-service form state captured';
  });

  await step('C17-suspend-review', async () => {
    await tab(page, 'Access & support');
    await page.waitForTimeout(600);
    const sus = page.getByRole('button', { name: /Review account suspension/i }).first();
    await sus.evaluate(el => el.click());
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C17.png`);
    return 'suspension review dialog captured';
  });

  await step('C19-suspension-saved', async () => {
    const dialog = page.getByRole('dialog');
    const reason = dialog.locator('input, textarea').first();
    await reason.fill('Arena35 journey suspension (synthetic)').catch(() => {});
    let clicked = false;
    for (const b of await dialog.locator('button').all()) {
      const t = ((await b.textContent()) || '').trim();
      if (/confirm|suspend|save|apply|change/i.test(t) && !/cancel|close|back/i.test(t) && t.length < 40 && !(await b.isDisabled())) { await b.evaluate(el => el.click()); clicked = true; break; }
    }
    if (!clicked) throw new Error('no confirm control in dialog');
    await page.waitForTimeout(1600);
    await shot(page, `${OUT}/C19.png`);
    return 'suspension confirmed; result captured';
  });

  await step('C21-reopened-suspended', async () => {
    await page.reload();
    await navLeaf(page, 'Customers');
    await page.getByLabel('Search customers').fill(tag);
    const openBtn = page.locator('button:has-text("Open Customer 360°")').first();
    await openBtn.waitFor({ timeout: 15000 });
    await openBtn.click();
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C21.png`);
    return 'suspended customer reopened';
  });

  fs.writeFileSync(path.join(OUT, 'journey-customers-log.json'), JSON.stringify(log, null, 2));
  console.log('Wrote journey-customers-log.json');
  await browser.close();
})();
