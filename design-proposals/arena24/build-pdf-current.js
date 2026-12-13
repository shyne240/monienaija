/**
 * ARENA 24 — CURRENT-STATE handoff PDF.
 * Distinct from build-pdf.js (the proposal walkthrough). Rasterise each page, then bind.
 */
const fs = require('fs');
const path = require('path');
const satori = require('satori').default || require('satori');
const { Resvg } = require('@resvg/resvg-js');
const { jsPDF } = require('jspdf');
const { fonts } = require('./src/ds');
const { PAGES, PW, PH } = require('./src/walkthrough-current');

const OUT = path.join(__dirname, 'revision');

(async () => {
  const doc = new jsPDF({ unit: 'pt', format: [PW, PH], orientation: 'portrait', compress: true });
  const scale = 1.5;
  for (let i = 0; i < PAGES.length; i++) {
    const tree = PAGES[i]();
    const svg = await satori(tree, { width: PW, height: PH, fonts: fonts() });
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: Math.round(PW * scale) } }).render().asPng();
    fs.writeFileSync(path.join(OUT, `doc-cur-${String(i + 1).padStart(2, '0')}.png`), png);
    if (i > 0) doc.addPage([PW, PH], 'portrait');
    doc.addImage(png, 'PNG', 0, 0, PW, PH, undefined, 'FAST');
    process.stdout.write(`.${i + 1}`);
  }
  const dest = path.join(OUT, 'arena24-current-state-handoff.pdf');
  doc.save(dest);
  console.log(`\n${dest}  ${Math.round(fs.statSync(dest).size / 1024)} KB  ${PAGES.length} pages`);
})();
