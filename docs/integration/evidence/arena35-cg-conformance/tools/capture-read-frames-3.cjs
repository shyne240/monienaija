// Arena35 — read-only C/G frame captures, pass 3: exact selectors discovered by probing,
// with a workspace reset before every target so one open editor cannot block the next.
const fs = require('fs');
const path = require('path');
const { BASE, open, login, navLeaf, shot, openCustomer360, open360Tab, openAgentRecord } = require('./lib.cjs');

const OUT = process.env.MN_CAPTURE_DIR || '/tmp/arena35/captures';
const results = [];

async function reset(page) {
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="desktop-nav"]', { timeout: 20000 });
  await page.waitForTimeout(500);
}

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

async function personalTab(page) {
  await openCustomer360(page, 0);
  await open360Tab(page, 'Personal information & contact');
  await page.locator('button:has-text("Show values")').first().click().catch(() => {});
  await page.waitForTimeout(400);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const { browser, page } = await open();

  await login(page, 'SUPER_ADMIN');

  await target(page, 'C29', async () => {
    await reset(page); await personalTab(page);
    await page.locator('button:has-text("Edit profile")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C29.png`);
  });

  await target(page, 'C04', async () => {
    await reset(page); await personalTab(page);
    await page.locator('button:has-text("Edit profile")').first().click();
    await page.waitForTimeout(500);
    const first = page.locator('input[type="text"]').nth(1);
    await first.fill('Hauwa');
    await page.locator('button:has-text("Review changes")').first().click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/C04.png`);
    await page.locator('button:has-text("Cancel")').first().click().catch(() => {});
  });

  await target(page, 'C24', async () => {
    await reset(page); await personalTab(page);
    await page.locator('button:has-text("Add contact")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C24.png`);
  });

  await target(page, 'C25', async () => {
    await reset(page); await personalTab(page);
    await page.locator('button:has-text("Add address")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C25.png`);
  });

  await target(page, 'C26', async () => {
    await reset(page); await personalTab(page);
    await page.locator('button:has-text("Add identity metadata"), button:has-text("Add document")').first().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/C26.png`);
  });

  await target(page, 'C27', async () => {
    await reset(page); await personalTab(page);
    // Phone-ownership controls appear on the contact card (send/verify one-time code).
    const v = page.locator('button:has-text("Verify"), button:has-text("Send code"), button:has-text("one-time"), button:has-text("Send one-time")').first();
    await v.click({ timeout: 8000 });
    await page.waitForTimeout(800);
    await shot(page, `${OUT}/C27.png`);
    await page.keyboard.press('Escape').catch(() => {});
  });

  await login(page, 'AGENT_NETWORK_MANAGER');

  await target(page, 'G05', async () => {
    await reset(page);
    await navLeaf(page, 'Agents & network');
    await page.waitForTimeout(800);
    await page.locator('button:has-text("New onboarding application")').first().click();
    await page.waitForSelector('[aria-label="Agent application onboarding form"]', { timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G05.png`);
    await page.locator('[aria-label="Discard application changes"] button').first().click().catch(() => {});
  });

  await target(page, 'G08', async () => {
    await reset(page);
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.locator('[aria-label="Agent record sections"] button:has-text("Funding")').last().click();
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G08.png`);
  });

  await target(page, 'G09', async () => {
    await reset(page);
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.locator('[aria-label="Agent record sections"] button:has-text("Funding")').last().click();
    await page.waitForTimeout(500);
    await page.locator('input[aria-label="Funding amount in naira"]').first().fill('5000');
    await page.locator('input[aria-label="Funding reason"]').first().fill('Arena35 visual capture');
    await page.locator('button:has-text("Review request")').first().click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G09.png`);
  });

  await target(page, 'G16', async () => {
    await reset(page);
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.locator('[aria-label="Agent record sections"] button:has-text("Funding")').last().click();
    await page.waitForTimeout(500);
    await page.locator('select[aria-label="funding-direction"], select[name="funding-direction"]').first().selectOption('DEFUND').catch(async () => {
      await page.locator('button:has-text("DEFUND"), label:has-text("DEFUND")').first().click().catch(() => {});
    });
    await page.waitForTimeout(600);
    await shot(page, `${OUT}/G16.png`);
  });

  await target(page, 'G19', async () => {
    await page.locator('input[aria-label="Funding amount in naira"]').first().fill('1000').catch(() => {});
    await page.locator('button:has-text("Review request")').first().click().catch(() => {});
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G19.png`);
  });

  await target(page, 'G03', async () => {
    await reset(page);
    await openAgentRecord(page, 'DEMO-AGENT-ORDINARY-001');
    await page.locator('[aria-label="Agent record sections"] button:has-text("Services & limits")').first().click();
    await page.waitForTimeout(400);
    await page.locator('button:has-text("Load agent limits")').first().click().catch(() => {});
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G03.png`);
  });

  await target(page, 'G14', async () => {
    await reset(page);
    await navLeaf(page, 'Agent classes');
    await page.waitForSelector('text=Class catalogue', { timeout: 15000 });
    await page.waitForTimeout(700);
    await shot(page, `${OUT}/G14.png`);
  });

  await target(page, 'G26', async () => {
    await reset(page);
    await navLeaf(page, 'Agent classes');
    await page.waitForSelector('text=Class catalogue', { timeout: 15000 });
    await page.locator('tr:has-text("Demo Ordinary Agent") button:has-text("Review / edit")').first().click();
    await page.waitForTimeout(900);
    await shot(page, `${OUT}/G26.png`);
  });

  fs.writeFileSync(path.join(OUT, 'read-frames-3-log.json'), JSON.stringify(results, null, 2));
  console.log('Wrote read-frames-3-log.json');
  await browser.close();
})();
