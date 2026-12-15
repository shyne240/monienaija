// READ-ONLY P15 role check: entitled operator (SUPER_ADMIN) and restricted auditor. Normal navigation only.
const fs = require('fs');
const { open, login } = require('/tmp/ui/lib.cjs');
const src = fs.readFileSync('/home/user/monienaija/scripts/a11-group2-browser-evidence.cjs', 'utf8');
const superPw = src.match(/super-admin@monienaija\.local',\s*password: '([^']+)'/)[1];
const audPw = src.match(/const PASSWORD = '([^']+)'/)[1];

async function run(label, email, pw, shot) {
  const s = await open();
  const p = s.p;
  await login(p, email, pw);
  await p.waitForTimeout(1200);
  const navBtn = p.getByRole('button', { name: /Products & pricing/ }).first();
  if ((await navBtn.count()) === 0) {
    return { label, pricingNav: false };
  }
  await navBtn.click().catch(() => {});
  await p.waitForTimeout(400);
  const feeLink = p.locator('[data-testid="desktop-nav"] button', { hasText: 'Fee rules' }).first();
  if ((await feeLink.count()) === 0) {
    return { label, pricingNav: true, feeRulesNav: false };
  }
  await feeLink.click();
  await p.waitForTimeout(1500);
  const rows = await p.getByRole('button', { name: 'View details' }).count();
  if (rows === 0) {
    return { label, pricingNav: true, feeRulesNav: true, rows };
  }
  await p.getByRole('button', { name: 'View details' }).first().click();
  await p.waitForTimeout(1000);
  const region = p.getByRole('region', { name: 'Commercial rule details' });
  const proposeBtn = p.getByRole('button', { name: 'Propose a governed change' });
  const proposeCount = await proposeBtn.count();
  const disabled = proposeCount ? await proposeBtn.first().isDisabled() : null;
  const legacyDrawer = await p.getByRole('dialog', { name: 'Fees record details' }).count();
  await p.screenshot({ path: shot });
  return {
    label,
    pricingNav: true,
    feeRulesNav: true,
    rows,
    detailRegion: await region.count(),
    proposeButtonPresent: proposeCount > 0,
    proposeButtonDisabled: disabled,
    legacyDrawerDialogs: legacyDrawer,
    writes: s.writes,
  };
}

(async () => {
  const which = process.argv[2];
  const prePw = process.env.MN_PREPARER_PASSWORD || '';
  if (!prePw) throw new Error('MN_PREPARER_PASSWORD not set');
  const out = which === 'auditor'
    ? await run('restricted-auditor', 'finance-auditor@monienaija.local', audPw, '/tmp/vis3/p15-role-auditor-1440.png')
    : which === 'preparer'
      ? await run('finance-preparer', 'finance-preparer@monienaija.local', prePw, '/tmp/vis3/p15-role-preparer-1440.png')
      : await run('entitled-super-admin', 'super-admin@monienaija.local', superPw, '/tmp/vis3/p15-role-super-admin-1440.png');
  console.log(JSON.stringify(out, null, 1));
})().catch((e) => {
  console.error('ERR', e.message.slice(0, 300));
  process.exit(1);
});
