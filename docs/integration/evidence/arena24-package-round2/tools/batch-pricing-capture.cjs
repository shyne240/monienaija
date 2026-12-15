// BATCH capture: one login per role, many frames, per-frame failure isolation. Normal navigation only.
// Writes PNGs to /tmp/vis3/batch/ and a manifest JSON. Session material is never written.
const fs = require('fs');
const path = require('path');
const { open, login } = require('/tmp/ui/lib.cjs');

const role = process.argv[2] || 'preparer';
// Credentials come from the environment only; nothing is written to the repository.
const creds = {
  preparer: ['finance-preparer@monienaija.local', process.env.MN_PREPARER_PASSWORD || ''],
};
const [email, pw] = creds[role];
if (!pw) throw new Error('set MN_PREPARER_PASSWORD in the environment');
const outDir = '/tmp/vis3/batch';
fs.mkdirSync(outDir, { recursive: true });

// Frame = { id, nav: [visible nav labels in order], capture: name }
const FRAMES = [
  { id: 'P17-commission-list', nav: ['Products & pricing', 'Commission rules'], capture: 'p17-commission-list' },
  { id: 'P18-reward-list', nav: ['Products & pricing', 'Reward rules'], capture: 'p18-reward-list' },
  { id: 'P19-products', nav: ['Products & pricing', 'Products'], capture: 'p19-products' },
  { id: 'P16-limit-catalogue', nav: ['Products & pricing', 'Limit catalogue'], capture: 'p16-limit-catalogue' },
];

async function gotoNav(p, labels) {
  const leafLabel = labels[labels.length - 1];
  const leafFind = () => {
    const exact = p.locator('[data-testid="desktop-nav"] button', { hasText: new RegExp('^\\s*' + leafLabel.replace('&', '\\&') + '\\s*$') });
    return exact.count().then((n) => (n ? exact.first() : p.locator('[data-testid="desktop-nav"] button', { hasText: leafLabel }).first()));
  };
  let leaf = await leafFind();
  if ((await leaf.count()) && (await leaf.isVisible().catch(() => false))) {
    await leaf.click();
    await p.waitForTimeout(700);
    return;
  }
  for (const label of labels.slice(0, -1)) {
    const group = p.locator('[data-testid="desktop-nav"] button', { hasText: label }).first();
    if ((await group.count()) === 0) throw new Error('group not found: ' + label);
    await group.click();
    await p.waitForTimeout(500);
  }
  leaf = await leafFind();
  if ((await leaf.count()) === 0) throw new Error('nav leaf not found: ' + leafLabel);
  await leaf.click();
  await p.waitForTimeout(700);
}

(async () => {
  const s = await open();
  const p = s.p;
  const manifest = { role, email, startedAt: new Date().toISOString(), frames: [] };
  await login(p, email, pw);
  await p.waitForTimeout(1200);
  for (const f of FRAMES) {
    const rec = { id: f.id, status: 'pending' };
    try {
      // Re-open the Pricing group each frame so the group toggle state is known.
      await gotoNav(p, f.nav);
      await p.waitForTimeout(1200);
      const file = path.join(outDir, f.capture + '-1440x1000.png');
      await p.screenshot({ path: file });
      rec.status = 'captured';
      rec.file = file;
      rec.h1 = await p.locator('h1').allInnerTexts();
      rec.rows = await p.locator('table tbody tr').count();
    } catch (e) {
      rec.status = 'failed';
      rec.error = String(e.message || e).slice(0, 200);
    }
    manifest.frames.push(rec);
  }
  manifest.writes = s.writes;
  manifest.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(outDir, 'manifest-' + role + '.json'), JSON.stringify(manifest, null, 1));
  console.log(JSON.stringify(manifest.frames, null, 1));
  console.log('writes', JSON.stringify(s.writes));
  await s.b.close();
})().catch((e) => {
  console.error('ERR', e.message.slice(0, 300));
  process.exit(1);
});
