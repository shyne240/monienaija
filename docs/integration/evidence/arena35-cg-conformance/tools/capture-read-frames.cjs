// Arena35 — read-only C/G frame captures (normal navigation, no writes recorded).
// Frames captured here: C01–C03, C05–C09, C15, C23–C26, C27(form), C29(editor),
// G01–G04, G05(form), G08, G09(review only, abandoned), G14, G15, G16, G17,
// G19(review only, abandoned), G21, G26.
// A target that fails is recorded and the rest continue. Credentials from env only.
const fs = require('fs');
const path = require('path');
const { open, login, navLeaf, shot, openCustomer360, open360Tab, openAgentRecord } = require('./lib.cjs');

const OUT = process.env.MN_CAPTURE_DIR || '/tmp/arena35/captures';
const RUNLOG = path.join(OUT, 'read-frames-log.json');
const results = [];

async function target(page, id, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ id, ok: true, ms: Date.now() - t0, consoleErrors: page.__consoleErrors || [] });
    console.log(`OK   ${id}`);
  } catch (e) {
    results.push({ id, ok: false, error: String(e).slice(0, 300) });
    console.log(`FAIL ${id}: ${String(e).slice(0, 160)}`);
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page } = await open();

  // ---------- CUSTOMER_SERVICE: Customers ----------
  await login(page, 'CUSTOMER_SERVICE');

  await target(page, 'C01', async () => {
    await navLeaf(page, 'Customers');
    await page.waitForSelector('text=Open Customer 360°', { timeout: 20000 });
    await shot(page, `${OUT}/C01.png`);
  });

  await target(page, 'C02', async () => {
    await openCustomer360(page, 0);
    await shot(page, `${OUT}/C02.png`);
  });

  await target(page, 'C03', async () => {
    await open360Tab(page, 'Personal information & contact');
    await page.waitForSelector('text=Phones and email', { timeout: 15000 }).catch(() => {});
    await shot(page, `${OUT}/C03.png`);
  });

  await target(page, 'C29', async () => {
    // Editor open state on the personal tab (no save).
    const edit = page.locator('button:has-text("Edit"), button:has-text("Edit personal information")').first();
    await edit.click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C29.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C24', async () => {
    await open360Tab(page, 'Personal information & contact');
    const add = page.locator('button:has-text("Add phone"), button:has-text("Add contact"), button:has-text("Add email")').first();
    await add.click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C24.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C25', async () => {
    await open360Tab(page, 'Personal information & contact');
    const add = page.locator('button:has-text("Add address"), button:has-text("Edit address"), button:has-text("Add residential")').first();
    await add.click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C25.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C26', async () => {
    await open360Tab(page, 'Personal information & contact');
    const add = page.locator('button:has-text("Add identity"), button:has-text("Correct identity"), button:has-text("Edit identity"), button:has-text("Add document")').first();
    await add.click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C26.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C27', async () => {
    await open360Tab(page, 'Personal information & contact');
    const v = page.locator('button:has-text("Verify"), button:has-text("Send code"), button:has-text("one-time")').first();
    await v.click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C27.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C05', async () => {
    await open360Tab(page, 'Address evidence');
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C05.png`);
  });

  await target(page, 'C06', async () => {
    await open360Tab(page, 'Wallets');
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C06.png`);
  });

  await target(page, 'C07', async () => {
    await open360Tab(page, 'Activity');
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C07.png`);
  });

  await target(page, 'C08', async () => {
    await open360Tab(page, 'Institutions');
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C08.png`);
  });

  await target(page, 'C09', async () => {
    await open360Tab(page, 'Access & support');
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C09.png`);
  });

  await target(page, 'C15', async () => {
    await navLeaf(page, 'Customer classes');
    await page.waitForSelector('text=Class catalogue', { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C15.png`);
  });

  await target(page, 'C23', async () => {
    const manage = page.locator('button:has-text("Manage class"), summary:has-text("Manage class"), button:has-text("Manage")').first();
    await manage.click();
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/C23.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  // ---------- AGENT_NETWORK_MANAGER: Agents ----------
  await login(page, 'AGENT_NETWORK_MANAGER');

  await target(page, 'G01', async () => {
    await navLeaf(page, 'Agents & network');
    await page.waitForSelector('text=Agent directory', { timeout: 20000 });
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G01.png`);
  });

  await target(page, 'G02', async () => {
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await shot(page, `${OUT}/G02.png`);
  });

  await target(page, 'G03', async () => {
    const nav = page.locator('[aria-label="Agent record sections"] button, [aria-label="Agent record sections"] a');
    const n = await nav.count();
    let clicked = false;
    for (let i = 0; i < n; i++) {
      const t = ((await nav.nth(i).textContent()) || '').trim();
      if (/service|limit/i.test(t)) { await nav.nth(i).click(); clicked = true; break; }
    }
    if (!clicked) {
      const fallback = page.locator('button:has-text("Services"), button:has-text("Limits")').first();
      await fallback.click();
    }
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G03.png`);
  });

  await target(page, 'G04', async () => {
    const nav = page.locator('[aria-label="Agent record sections"] button, [aria-label="Agent record sections"] a');
    const n = await nav.count();
    let clicked = false;
    for (let i = 0; i < n; i++) {
      const t = ((await nav.nth(i).textContent()) || '').trim();
      if (/outlet|terminal|site/i.test(t)) { await nav.nth(i).click(); clicked = true; break; }
    }
    if (!clicked) {
      await page.locator('section[aria-label="Agent outlets and terminals"]').scrollIntoViewIfNeeded().catch(() => {});
    }
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G04.png`);
  });

  await target(page, 'G15', async () => {
    const nav = page.locator('[aria-label="Agent record sections"] button, [aria-label="Agent record sections"] a');
    const n = await nav.count();
    let clicked = false;
    for (let i = 0; i < n; i++) {
      const t = ((await nav.nth(i).textContent()) || '').trim();
      if (/access|credential|support|pin/i.test(t)) { await nav.nth(i).click(); clicked = true; break; }
    }
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G15.png`);
  });

  await target(page, 'G17', async () => {
    const nav = page.locator('[aria-label="Agent record sections"] button, [aria-label="Agent record sections"] a');
    const n = await nav.count();
    let clicked = false;
    for (let i = 0; i < n; i++) {
      const t = ((await nav.nth(i).textContent()) || '').trim();
      if (/activity|history/i.test(t)) { await nav.nth(i).click(); clicked = true; break; }
    }
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G17.png`);
  });

  await target(page, 'G05', async () => {
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(600);
    const trigger = page.locator('button:has-text("New application"), button:has-text("Prepare onboarding"), button:has-text("Start onboarding"), button:has-text("New onboarding")').first();
    await trigger.click();
    await page.waitForSelector('[aria-label="Agent application onboarding form"]', { timeout: 15000 });
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/G05.png`);
    await page.locator('[aria-label="Discard application changes"] button').first().click().catch(() => {});
  });

  await target(page, 'G08', async () => {
    // Funding prepare form lives in the Agent record funding section.
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.waitForTimeout(500);
    const prepare = page.locator('button:has-text("Prepare funding"), button:has-text("New funding"), button:has-text("Funding request")').first();
    await prepare.click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G08.png`);
  });

  await target(page, 'G09', async () => {
    // Fill a minimal funding draft and open the review step; do NOT submit.
    const amount = page.locator('[aria-label="Amount"], input[name="amount"], input[type="number"]').first();
    await amount.fill('5000');
    const review = page.locator('button:has-text("Review")').first();
    await review.click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G09.png`);
  });

  await target(page, 'G16', async () => {
    // Defunding prepare: switch direction to DEFUND if a toggle exists.
    const defund = page.locator('button:has-text("Defund"), label:has-text("DEFUND"), button:has-text("DEFUND")').first();
    await defund.click().catch(() => {});
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/G16.png`);
  });

  await target(page, 'G19', async () => {
    const amount = page.locator('[aria-label="Amount"], input[name="amount"], input[type="number"]').first();
    await amount.fill('1000').catch(() => {});
    const review = page.locator('button:has-text("Review")').first();
    await review.click().catch(() => {});
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G19.png`);
  });

  await target(page, 'G14', async () => {
    await navLeaf(page, 'Agent classes');
    await page.waitForSelector('text=Class catalogue', { timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G14.png`);
  });

  await target(page, 'G26', async () => {
    const row = page.locator('tr:has-text("Demo Ordinary Agent")').first();
    await row.click().catch(async () => {
      await page.locator('button:has-text("Open"), button:has-text("Details"), button:has-text("Edit")').first().click();
    });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G26.png`);
  });

  // ---------- FINANCE_CONTROLLER: approvals inbox ----------
  await login(page, 'FINANCE_CONTROLLER');

  await target(page, 'G21', async () => {
    await navLeaf(page, 'Approvals inbox');
    await page.waitForTimeout(1200);
    const funding = page.locator('button:has-text("Funding"), [aria-label="Filter funding approval status"]').first();
    await funding.click().catch(() => {});
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G21.png`);
  });

  fs.writeFileSync(RUNLOG, JSON.stringify(results, null, 2));
  console.log('Wrote', RUNLOG);
  await browser.close();
})();
