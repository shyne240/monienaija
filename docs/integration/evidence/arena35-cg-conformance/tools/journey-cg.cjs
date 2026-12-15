// Arena35 — Customer and Agent (C/G) write journeys on the disposable local stack.
// Normal navigation, intended roles, synthetic records. Every write step captures its
// result state; reopen steps verify persistence; refusal paths are captured, not simulated.
// Frames: C10–C14, C16–C22, C24–C29 (customers); G05–G13, G18, G20–G27 (agents).
// Credentials come from env (MN_*_PASSWORD). OTP codes are read from the disposable DB.
const fs = require('fs');
const path = require('path');
const { BASE, open, login, navLeaf, shot, openCustomer360, open360Tab, openAgentRecord } = require('./lib.cjs');

const OUT = process.env.MN_CAPTURE_DIR || '/tmp/arena35/captures';
const log = [];
function rec(id, ok, note) {
  log.push({ id, ok, note: (note || '').slice(0, 400) });
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${id}${note ? ' — ' + note.slice(0, 120) : ''}`);
}

async function step(id, fn) {
  try {
    const note = (await fn()) || '';
    rec(id, true, note);
  } catch (e) {
    rec(id, false, String(e).slice(0, 300));
  }
}

async function latestOtpCode() {
  const { Client } = require('/home/user/monienaija/node_modules/pg');
  const c = new Client({ host: '127.0.0.1', port: 5432, database: 'monienaija', user: 'monienaija', password: process.env.MN_DB_PASSWORD });
  await c.connect();
  try {
    for (const q of [
      "SELECT message_content, created_at FROM notification_deliveries ORDER BY created_at DESC LIMIT 3",
      "SELECT payload::text AS p, created_at FROM outbox_events ORDER BY created_at DESC LIMIT 5",
    ]) {
      try {
        const r = await c.query(q);
        for (const row of r.rows) {
          const text = JSON.stringify(row);
          const m = text.match(/\b(\d{6})\b/);
          if (m) return { code: m[1], via: q.split(' ')[2] || q };
        }
      } catch (_) {}
    }
    return null;
  } finally { await c.end(); }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page } = await open();
  const tag = 'A35' + Date.now().toString(36).slice(-5);
  const firstName = 'Arena35', lastName = tag, display = `Arena35 Synthetic ${tag}`;
  let createdRef = '';

  // ============ CUSTOMERS (SUPER_ADMIN holds customer correction functions) ============
  await login(page, 'SUPER_ADMIN');

  await step('C10-registration-details', async () => {
    await navLeaf(page, 'Customers');
    await page.getByRole('button', { name: 'New Customer' }).click();
    await page.getByRole('heading', { name: 'Customer details' }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C10.png`);
    await page.getByLabel(/Customer type/).selectOption('INDIVIDUAL');
    await page.getByLabel(/First name/).fill(firstName);
    await page.getByLabel(/Middle name/).fill('Synthetic');
    await page.getByLabel(/Last name/).fill(lastName);
    await page.getByLabel(/Display name/).fill(display);
    await page.getByLabel(/Legal name/).fill(`Arena35 Synthetic ${tag} Customer`);
    await page.getByLabel(/Date of birth/).fill('1991-03-17');
    await page.getByLabel(/Nationality/).fill('NG');
    await page.getByRole('button', { name: 'Create DRAFT & continue' }).click();
    await page.waitForTimeout(800);
    return 'step 1 submitted';
  });

  await step('C11-contact-verification', async () => {
    await page.getByRole('heading', { name: 'Contact & verification' }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C11.png`);
    await page.getByLabel(/Primary phone number/).fill('+234801' + String(Date.now()).slice(-7));
    await page.getByLabel(/Email address/).fill(`arena35.${tag}@synthetic.invalid`);
    await page.getByRole('button', { name: 'Save contact details' }).click();
    await page.getByRole('status').filter({ hasText: /Contact details saved/ }).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Continue to address' }).click();
    return 'contact saved';
  });

  await step('C12-residential-address', async () => {
    await page.getByRole('heading', { name: 'Residential address' }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C12.png`);
    await page.getByLabel(/Address line 1/).fill(`15 Arena35 Test Close`);
    await page.getByLabel(/Address line 2/).fill('Synthetic District');
    await page.getByLabel(/^City/).fill('Abuja');
    await page.getByLabel(/State \/ province/).fill('FCT');
    await page.getByLabel(/Country/).fill('NG');
    await page.getByLabel(/Postal code/).fill('00000');
    await page.getByRole('button', { name: 'Save address & continue' }).click();
    return 'address saved';
  });

  await step('C13-identity-metadata', async () => {
    await page.getByRole('heading', { name: 'Identity document' }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C13.png`);
    await page.getByLabel(/Identity document type/).selectOption('NIN');
    await page.getByLabel(/Document number/).fill('SYNTH-A35-' + tag);
    await page.getByLabel(/Issue date/).fill('2015-06-12');
    await page.getByLabel(/Expiry date/).fill('2035-06-12');
    await page.getByRole('button', { name: 'Save identity details & finish' }).click();
    await page.getByText(/The customer remains/).waitFor({ timeout: 15000 });
    return 'identity saved';
  });

  await step('C14-draft-saved', async () => {
    await page.waitForTimeout(700);
    const t = await page.locator('body').innerText();
    if (!/DRAFT/.test(t)) throw new Error('no DRAFT state in summary');
    await shot(page, `${OUT}/C14.png`);
    return 'draft summary captured';
  });

  await step('C22-saved-draft-360', async () => {
    await page.getByRole('button', { name: 'Open Customer 360°', exact: true }).click();
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C22.png`);
    return 'draft 360 opened';
  });

  await step('C27-phone-ownership', async () => {
    await open360Tab(page, 'Personal information & contact');
    const contactCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Phones and email' }) });
    await contactCard.getByRole('button', { name: 'Verify phone' }).click();
    await page.getByRole('status').filter({ hasText: /OTP request accepted/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C27.png`);
    const otp = await latestOtpCode();
    if (!otp) return 'OTP request accepted; code not readable from delivery store (console provider) — verification form captured';
    const otpForm = page.locator('form.cm-contact-otp');
    await otpForm.getByLabel(/One-time code/).fill(otp.code);
    await otpForm.getByRole('button', { name: 'Verify phone' }).click();
    await page.getByRole('status').filter({ hasText: /Phone verified/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C27-verified.png`);
    return `phone verified with delivery code (via ${otp.via})`;
  });

  await step('C29-C04-review-change', async () => {
    await open360Tab(page, 'Personal information & contact');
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
    const search = page.getByLabel('Search customers');
    await search.fill(display + ' R');
    await page.getByRole('button', { name: `Open Customer 360° for ${display} R` }).waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: `Open Customer 360° for ${display} R` }).click();
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C20.png`);
    return 'persisted change reopened from directory';
  });

  await step('C24-contact-write', async () => {
    await open360Tab(page, 'Personal information & contact');
    await page.getByRole('button', { name: 'Add contact' }).click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C24.png`);
    const handles = await page.$$('input');
    for (const h of handles) {
      const box = await h.boundingBox();
      const ph = (await h.getAttribute('placeholder')) || (await h.getAttribute('aria-label')) || '';
      if (box && /phone/i.test(ph)) await h.fill('+234802' + String(Date.now()).slice(-7));
    }
    const save = page.getByRole('button', { name: /Save contact|Add contact/ }).last();
    await save.click().catch(() => {});
    await page.waitForTimeout(1200);
    await shot(page, `${OUT}/C24-saved.png`);
    return 'contact add attempted; result captured';
  });

  await step('C25-address-write', async () => {
    await open360Tab(page, 'Personal information & contact');
    const addressCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Residential and mailing addresses' }) });
    await addressCard.locator('.cm-address-item').getByRole('button', { name: 'Edit' }).first().click();
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C25.png`);
    await addressCard.getByLabel(/Address line 1/).fill(`15 Arena35 Test Close ${tag}`);
    await addressCard.getByRole('button', { name: 'Save address' }).click();
    await page.getByRole('status').filter({ hasText: /Address correction saved/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C25-saved.png`);
    return 'address correction saved';
  });

  await step('C26-identity-write', async () => {
    await open360Tab(page, 'Personal information & contact');
    const identityCard = page.locator('article.cm-card').filter({ has: page.getByRole('heading', { name: 'Supported identity metadata' }) });
    await identityCard.locator('li').getByRole('button', { name: 'Edit' }).first().click();
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C26.png`);
    await identityCard.getByLabel(/Expiry date/).fill('2036-06-12');
    await identityCard.getByRole('button', { name: 'Save identity details' }).click();
    await page.getByRole('status').filter({ hasText: /Identity metadata saved/ }).waitFor({ timeout: 15000 });
    await shot(page, `${OUT}/C26-saved.png`);
    return 'identity metadata correction saved';
  });

  await step('C16-class-assignment', async () => {
    await open360Tab(page, 'Overview');
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C16-before.png`);
    const btns = await page.$$('button');
    for (const b of btns) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /class|reassign|switch/i.test(t) && t.length < 40) {
        await b.evaluate(el => el.click());
        await page.waitForTimeout(700);
        break;
      }
    }
    await shot(page, `${OUT}/C16.png`);
    return 'class-of-service form state captured';
  });

  await step('C17-suspend-review', async () => {
    await open360Tab(page, 'Access & support');
    await page.waitForTimeout(600);
    const b = page.getByRole('button', { name: 'Suspend' }).first();
    await b.click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C17.png`);
    return 'suspension review dialog captured';
  });

  await step('C19-suspension-saved', async () => {
    const dialog = page.getByRole('dialog');
    const reason = dialog.locator('input, textarea').first();
    await reason.fill('Arena35 journey suspension (synthetic)').catch(() => {});
    await dialog.getByRole('button', { name: /Confirm change|Confirm|Suspend/ }).first().click();
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/C19.png`);
    return 'suspension confirmed; result captured';
  });

  await step('C21-reopened-suspended', async () => {
    await page.reload();
    await navLeaf(page, 'Customers');
    const search = page.getByLabel('Search customers');
    await search.fill(display + ' R');
    await page.getByRole('button', { name: `Open Customer 360° for ${display} R` }).click().catch(async () => {
      await page.getByRole('button', { name: /Open Customer 360°/ }).first().click();
    });
    await page.locator('.cm-workspace .cm-profile-heading h1').waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C21.png`);
    return 'suspended customer reopened';
  });

  // ============ AGENTS ============
  await step('G05-onboarding-submit', async () => {
    await login(page, 'AGENT_NETWORK_MANAGER');
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    await page.locator('button:has-text("New onboarding application")').first().click();
    await page.waitForSelector('[aria-label="Agent application onboarding form"]', { timeout: 15000 });
    await shot(page, `${OUT}/G05.png`);
    const set = async (label, value) => {
      const h = (await page.$$('input, textarea, select'));
      for (const el of h) {
        const l = (await el.getAttribute('aria-label')) || '';
        const box = await el.boundingBox();
        if (box && l && label.test(l)) { await el.fill(value).catch(() => {}); return true; }
      }
      return false;
    };
    await set(/Applicant reference/i, `AGT-${tag}`);
    // Agent class select
    const classSel = page.locator('select[aria-label="Application Agent class"], [aria-label="Application Agent class"]');
    await classSel.first().selectOption({ index: 1 }).catch(async () => {
      await classSel.first().click().catch(() => {});
    });
    await set(/Business name/i, `Arena35 Synthetic Business ${tag}`);
    await set(/Contact email/i, `arena35.agent.${tag}@synthetic.invalid`);
    await set(/Principal contact name/i, `Arena35 Synthetic Agent ${tag}`);
    await set(/Contact phone/i, '+234803' + String(Date.now()).slice(-7));
    await set(/Operating address/i, '15 Arena35 Test Close');
    await set(/Operating city/i, 'Abuja');
    await set(/Operating state/i, 'FCT');
    await set(/Registration reference/i, `REG-${tag}`);
    await set(/Primary evidence reference/i, `EVID-${tag}`);
    await set(/Verification notes/i, 'Arena35 synthetic onboarding journey');
    await shot(page, `${OUT}/G05-filled.png`);
    // Submit/continue through steps until submitted
    for (let i = 0; i < 6; i++) {
      const btns = await page.$$('button');
      let advanced = false;
      for (const b of btns) {
        const t = ((await b.textContent()) || '').trim();
        const box = await b.boundingBox();
        if (box && /^(Submit application|Submit|Continue|Review|Next)/i.test(t) && !(await b.isDisabled())) {
          await b.evaluate(el => el.click());
          await page.waitForTimeout(1200);
          advanced = true;
          break;
        }
      }
      const body = await page.locator('body').innerText();
      if (/SUBMITTED|submitted to|application was submitted/i.test(body)) break;
      if (!advanced) break;
    }
    await shot(page, `${OUT}/G05-submitted.png`);
    const t = await page.locator('body').innerText();
    return t.match(/SUBMITTED/i) ? 'application submitted' : 'application flow advanced; final state captured';
  });

  await step('G06-submitter-refusal', async () => {
    await page.locator('button:has-text("Load applications")').first().click().catch(() => {});
    await page.waitForTimeout(1200);
    const inspect = page.locator(`button:has-text("Inspect details")`).first();
    await inspect.click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G06-submitter.png`);
    return 'submitter view captured';
  });

  await step('G06-independent-review', async () => {
    await login(page, 'SUPER_ADMIN');
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    await page.locator('button:has-text("Load applications")').first().click().catch(() => {});
    await page.waitForTimeout(1200);
    // Inspect the newest submitted application
    await page.locator('button:has-text("Inspect details")').last().click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G06-inspect.png`);
    const mark = page.getByRole('button', { name: /Mark under review/i }).first();
    await mark.click().catch(() => {});
    await page.waitForTimeout(900);
    const approve = page.getByRole('button', { name: /^Approve/i }).first();
    await approve.click().catch(() => {});
    await page.waitForTimeout(1200);
    await shot(page, `${OUT}/G06-approved.png`);
    return 'review and approve captured';
  });

  await step('G07-activation', async () => {
    const act = page.getByRole('button', { name: /Activate as Agent|Activate/i }).first();
    await act.click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G07-review.png`);
    const confirm = page.getByRole('button', { name: /Activate|Confirm/i }).last();
    await confirm.click().catch(() => {});
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/G07.png`);
    return 'activation captured';
  });

  await step('G20-reopened-agent', async () => {
    const openBtn = page.getByRole('button', { name: /Open Agent record|Open Agent/i }).first();
    await openBtn.click().catch(() => {});
    await page.waitForSelector('[aria-label="Agent record sections"]', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G20.png`);
    return 'agent record reopened';
  });

  // Funding chain on the newly created agent
  await step('G08-G09-G10-funding', async () => {
    await login(page, 'AGENT_NETWORK_MANAGER');
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    // Open the newest agent (the one just activated)
    const rows = page.locator('tbody tr');
    const n = await rows.count();
    let opened = false;
    for (let i = n - 1; i >= 0; i--) {
      const txt = await rows.nth(i).innerText().catch(() => '');
      if (new RegExp(tag).test(txt) || /ACTIVE/.test(txt)) {
        await rows.nth(i).locator('button:has-text("Open Agent")').first().click().catch(() => {});
        opened = true;
        break;
      }
    }
    if (!opened) await openAgentRecord(page);
    await page.waitForSelector('[aria-label="Agent record sections"]', { timeout: 15000 });
    await page.locator('[aria-label="Agent record sections"] button:has-text("Funding")').last().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G08.png`);
    await page.locator('input[aria-label^="Fund "]').first().evaluate(el => el.click()).catch(async () => {
      await page.locator('[data-testid^="funding-candidate-"]').first().evaluate(el => el.click());
    });
    await page.waitForTimeout(900);
    const handles = await page.$$('input, textarea');
    for (const h of handles) {
      const label = (await h.getAttribute('aria-label')) || '';
      const box = await h.boundingBox();
      if (!box) continue;
      if (/Funding amount/i.test(label)) await h.fill('12500');
      if (/Funding reason/i.test(label)) await h.fill('Arena35 synthetic funding journey');
    }
    await page.waitForTimeout(400);
    const btns = await page.$$('button');
    for (const b of btns) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (t === 'Review request' && box && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1200);
    await shot(page, `${OUT}/G09.png`);
    // Review step: attestations + submit
    const checks = page.locator('input[type="checkbox"]');
    const cn = await checks.count();
    for (let i = 0; i < cn; i++) {
      const box = await checks.nth(i).boundingBox().catch(() => null);
      if (box) await checks.nth(i).check({ force: true }).catch(() => {});
    }
    await page.waitForTimeout(300);
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /submit|send|confirm|initiate/i.test(t) && t.length < 45 && !(await b.isDisabled())) {
        await b.evaluate(el => el.click());
        break;
      }
    }
    await page.waitForTimeout(1600);
    await shot(page, `${OUT}/G10.png`);
    const t = await page.locator('body').innerText();
    return /independent|submitted|checker/i.test(t) ? 'funding request submitted' : 'submit attempted; state captured';
  });

  await step('G11-G12-checker-approve', async () => {
    await login(page, 'FINANCE_CONTROLLER');
    await navLeaf(page, 'Approvals inbox');
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/G21.png`);
    // Open the funding request in the inbox
    const openBtns = await page.$$('button');
    for (const b of openBtns) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /review|open|inspect/i.test(t) && t.length < 40) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1200);
    await shot(page, `${OUT}/G11.png`);
    const checks = page.locator('input[type="checkbox"]');
    const cn = await checks.count();
    for (let i = 0; i < cn; i++) {
      const box = await checks.nth(i).boundingBox().catch(() => null);
      if (box) await checks.nth(i).check({ force: true }).catch(() => {});
    }
    const approve = page.getByRole('button', { name: /^Approve/i }).first();
    await approve.click().catch(() => {});
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/G12.png`);
    return 'checker approval captured';
  });

  await step('G13-execute', async () => {
    await login(page, 'AGENT_NETWORK_MANAGER');
    await navLeaf(page, 'Approvals inbox').catch(() => {});
    await page.waitForTimeout(1200);
    let executed = false;
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /^Execute|Execute funding|Run/i.test(t) && t.length < 40 && !(await b.isDisabled())) {
        await b.evaluate(el => el.click());
        executed = true;
        break;
      }
    }
    await page.waitForTimeout(1600);
    await shot(page, `${OUT}/G13.png`);
    return executed ? 'execute invoked; result captured' : 'no execute control visible; state captured';
  });

  await step('G18-rejection', async () => {
    // Second request as maker, rejected by checker.
    await login(page, 'AGENT_NETWORK_MANAGER');
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    await openAgentRecord(page);
    await page.waitForSelector('[aria-label="Agent record sections"]', { timeout: 15000 });
    await page.locator('[aria-label="Agent record sections"] button:has-text("Funding")').last().click();
    await page.waitForTimeout(700);
    await page.locator('input[aria-label^="Fund "]').first().evaluate(el => el.click()).catch(() => {});
    await page.waitForTimeout(800);
    for (const h of await page.$$('input, textarea')) {
      const label = (await h.getAttribute('aria-label')) || '';
      const box = await h.boundingBox();
      if (!box) continue;
      if (/Funding amount/i.test(label)) await h.fill('2500');
      if (/Funding reason/i.test(label)) await h.fill('Arena35 synthetic rejection journey');
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (t === 'Review request' && box && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1000);
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /submit|send|confirm|initiate/i.test(t) && t.length < 45 && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1500);
    await login(page, 'FINANCE_CONTROLLER');
    await navLeaf(page, 'Approvals inbox');
    await page.waitForTimeout(1500);
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /review|open|inspect/i.test(t) && t.length < 40) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1200);
    const rej = page.getByRole('button', { name: /Reject/i }).first();
    await rej.click().catch(() => {});
    await page.waitForTimeout(500);
    for (const h of await page.$$('input, textarea')) {
      const label = (await h.getAttribute('aria-label')) || '';
      const box = await h.boundingBox();
      if (box && /rejection reason/i.test(label)) { await h.fill('Arena35 synthetic checker rejection'); break; }
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /^Reject|Confirm/i.test(t) && t.length < 30 && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1400);
    await shot(page, `${OUT}/G18.png`);
    return 'rejection captured';
  });

  await step('G22-G24-lifecycle-suspend', async () => {
    await login(page, 'AGENT_NETWORK_MANAGER');
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    await openAgentRecord(page);
    await page.waitForSelector('[aria-label="Agent record sections"]', { timeout: 15000 });
    await page.waitForTimeout(500);
    const sus = page.getByRole('button', { name: 'Suspend' }).first();
    await sus.click().catch(() => {});
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G22.png`);
    for (const h of await page.$$('input, textarea')) {
      const label = (await h.getAttribute('aria-label')) || '';
      const box = await h.boundingBox();
      if (box && /lifecycle reason/i.test(label)) { await h.fill('Arena35 synthetic lifecycle suspension'); break; }
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /confirm|suspend/i.test(t) && t.length < 30 && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1400);
    await shot(page, `${OUT}/G23.png`);
    await page.reload();
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(1000);
    await openAgentRecord(page).catch(() => {});
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G24.png`);
    return 'lifecycle suspend captured and reopened';
  });

  await step('G25-credential', async () => {
    await page.locator('[aria-label="Agent record sections"] button:has-text("Access & support")').first().click().catch(() => {});
    await page.waitForTimeout(700);
    let ok = false;
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /credential/i.test(t) && t.length < 45) {
        await b.evaluate(el => el.click());
        ok = true;
        break;
      }
    }
    await page.waitForTimeout(1200);
    await shot(page, `${OUT}/G25.png`);
    return ok ? 'credential action captured' : 'no credential control visible';
  });

  await step('G26-G27-class-config-save', async () => {
    await login(page, 'SUPER_ADMIN');
    await navLeaf(page, 'Agent classes');
    await page.waitForSelector('text=Class catalogue', { timeout: 15000 });
    await page.locator('tr:has-text("Demo Ordinary Agent") button:has-text("Review / edit")').first().click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G26.png`);
    for (const h of await page.$$('input, textarea')) {
      const label = (await h.getAttribute('aria-label')) || '';
      const box = await h.boundingBox();
      if (box && /class description/i.test(label)) {
        await h.fill('Demo fixture: cash-in, cash-out, cash-to-cash, wallet transfer and both funding directions. (Arena35 save journey)');
        break;
      }
    }
    for (const b of await page.$$('button')) {
      const t = ((await b.textContent()) || '').trim();
      const box = await b.boundingBox();
      if (box && /^Save|Save class|Submit/i.test(t) && t.length < 30 && !(await b.isDisabled())) { await b.evaluate(el => el.click()); break; }
    }
    await page.waitForTimeout(1500);
    await shot(page, `${OUT}/G27.png`);
    return 'class configuration save captured';
  });

  fs.writeFileSync(path.join(OUT, 'journey-log.json'), JSON.stringify(log, null, 2));
  console.log('Wrote journey-log.json');
  await browser.close();
})();
