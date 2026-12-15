// Arena35 — read-only C/G frame captures, pass 2: frames whose triggers were discovered
// after pass 1, plus post-load states (G03/G04/G17 with their read-only load buttons).
// Editor states (C24–C27, C29) need the principal holding customer correction functions
// (SUPER_ADMIN on this disposable stack); the Customer Service role's correction gate is
// captured separately as C29-gate.
const fs = require('fs');
const path = require('path');
const { open, login, navLeaf, shot, openCustomer360, open360Tab, openAgentRecord } = require('./lib.cjs');

const OUT = process.env.MN_CAPTURE_DIR || '/tmp/arena35/captures';
const results = [];

async function target(page, id, fn) {
  try {
    await fn();
    results.push({ id, ok: true });
    console.log(`OK   ${id}`);
  } catch (e) {
    results.push({ id, ok: false, error: String(e).slice(0, 300) });
    console.log(`FAIL ${id}: ${String(e).slice(0, 160)}`);
  }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page } = await open();

  // ---------- SUPER_ADMIN: customer write surfaces (read-only capture of open editors) ----------
  await login(page, 'SUPER_ADMIN');

  await target(page, 'C29', async () => {
    await openCustomer360(page, 0);
    await open360Tab(page, 'Personal information & contact');
    await page.locator('button:has-text("Show values")').first().click().catch(() => {});
    await page.locator('button:has-text("Edit profile"), button:has-text("Edit")').first().click();
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C29.png`);
  });

  await target(page, 'C04', async () => {
    // Review state: make a small edit in the open editor and click "Review profile change".
    const first = page.locator('input[aria-label*="First name"], input:below(:text("First name"))').first();
    await first.fill('Hauwa').catch(() => {});
    await page.locator('button:has-text("Review profile change")').first().click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/C04.png`);
  });

  await target(page, 'C24', async () => {
    await open360Tab(page, 'Personal information & contact');
    await page.locator('button:has-text("Add contact"), button:has-text("Add phone"), button:has-text("Add email")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C24.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C25', async () => {
    await open360Tab(page, 'Personal information & contact');
    await page.locator('button:has-text("Add address")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C25.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C26', async () => {
    await open360Tab(page, 'Personal information & contact');
    await page.locator('button:has-text("Add identity metadata"), button:has-text("Add document")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C26.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C27', async () => {
    await open360Tab(page, 'Personal information & contact');
    await page.locator('button:has-text("Verify"), button:has-text("Send code"), button:has-text("one-time")').first().click();
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C27.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await target(page, 'C29-gate', async () => {
    // Customer Service's honest restricted state on the same panel (permission gate visible).
    await open360Tab(page, 'Access & support');
    await page.waitForTimeout(500);
    await shot(page, `${OUT}/C29-gate.png`);
  });

  // ---------- AGENT_NETWORK_MANAGER: agent frames pass 2 ----------
  await login(page, 'AGENT_NETWORK_MANAGER');

  await target(page, 'G05', async () => {
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    await page.locator('button:has-text("New onboarding application")').first().click();
    await page.waitForSelector('[aria-label="Agent application onboarding form"]', { timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G05.png`);
  });

  await target(page, 'G08', async () => {
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.locator('[aria-label="Agent record sections"] button:has-text("Funding"), button:has-text("Funding")').last().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G08.png`);
  });

  await target(page, 'G09', async () => {
    const amount = page.locator('input[type="number"], input[aria-label*="Amount"], input[name="amount"]').first();
    await amount.fill('5000');
    await page.locator('button:has-text("Review request")').first().click();
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G09.png`);
  });

  await target(page, 'G03', async () => {
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.locator('[aria-label="Agent record sections"] button:has-text("Services & limits")').first().click();
    await page.waitForTimeout(400);
    await page.locator('button:has-text("Load agent limits")').first().click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G03.png`);
  });

  await target(page, 'G04', async () => {
    await page.locator('[aria-label="Agent record sections"] button:has-text("Outlets")').first().click();
    await page.waitForTimeout(400);
    await page.locator('button:has-text("Load outlets & terminals")').first().click().catch(() => {});
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/G04.png`);
  });

  await target(page, 'G17', async () => {
    await page.locator('[aria-label="Agent record sections"] button:has-text("Activity")').first().click();
    await page.waitForTimeout(400);
    await page.locator('button:has-text("Load unified stream")').first().click().catch(() => {});
    await page.waitForTimeout(1000);
    await shot(page, `${OUT}/G17.png`);
  });

  await target(page, 'G15', async () => {
    await page.locator('[aria-label="Agent record sections"] button:has-text("Access & support")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G15.png`);
  });

  await target(page, 'G14', async () => {
    await navLeaf(page, 'Agent classes');
    await page.waitForSelector('text=Class catalogue', { timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G14.png`);
  });

  await target(page, 'G26', async () => {
    await page.locator('tr:has-text("Demo Ordinary Agent") button:has-text("Review / edit")').first().click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G26.png`);
  });

  fs.writeFileSync(path.join(OUT, 'read-frames-2-log.json'), JSON.stringify(results, null, 2));
  console.log('Wrote read-frames-2-log.json');
  await browser.close();
})();
