// Probe: dump real control labels for capture-script accuracy (no writes).
const { open, login, navLeaf, openCustomer360 } = require('./lib.cjs');
(async () => {
  const { browser, page } = await open();
  await login(page, 'CUSTOMER_SERVICE');
  await openCustomer360(page, 0);
  const tabs = await page.$$eval('[role="tablist"][aria-label="Customer 360 sections"] [role="tab"]', els => els.map(e => e.textContent.trim()));
  console.log('TABS:', JSON.stringify(tabs));
  await page.click('[role="tab"]:has-text("Personal information")');
  await page.waitForTimeout(800);
  const btns = await page.$$eval('button', els => [...new Set(els.map(e => e.textContent.trim()).filter(t => t && t.length < 60))]);
  console.log('PERSONAL BUTTONS:', JSON.stringify(btns));
  await page.click('[role="tab"]:has-text("Access")');
  await page.waitForTimeout(800);
  const btns2 = await page.$$eval('button', els => [...new Set(els.map(e => e.textContent.trim()).filter(t => t && t.length < 60))]);
  console.log('ACCESS BUTTONS:', JSON.stringify(btns2));
  await page.click('[role="tab"]:has-text("Wallets")').catch(e => console.log('wallets tab err', String(e).slice(0,80)));
  await page.waitForTimeout(500);
  const h = await page.$$eval('h1,h2,h3', els => els.map(e => e.textContent.trim()).filter(t => t.length < 70));
  console.log('WALLETS HEADINGS:', JSON.stringify(h));
  await browser.close();
})().catch(e => { console.error('ERR', String(e).slice(0,300)); process.exit(1); });
