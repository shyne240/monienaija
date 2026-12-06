const { chromium } = require('playwright');
const Chromium = require('@sparticuz/chromium').default;
(async () => {
  const [src, out, y, h, w] = process.argv.slice(2);
  const b = await chromium.launch({
    executablePath: await Chromium.executablePath(),
    args: Chromium.args,
    headless: true,
  });
  const p = await b.newPage({ viewport: { width: Number(w || 1500), height: 1000 } });
  const fs = require('fs');
  const data = fs.readFileSync(src).toString('base64');
  await p.setContent(
    `<body style="margin:0;background:#fff"><div style="width:${w || 1500}px;height:${h}px;overflow:hidden;position:relative"><img src="data:image/png;base64,${data}" style="position:absolute;top:-${y}px;left:0;width:${w || 1500}px"></div></body>`,
    { waitUntil: 'load' },
  );
  await p.waitForTimeout(400);
  await p.screenshot({ path: out });
  await b.close();
})();
