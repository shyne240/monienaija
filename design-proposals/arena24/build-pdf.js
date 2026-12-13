/**
 * ARENA 24 — walkthrough PDF. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Each document page is rendered to PNG with the same token set as the screens, then bound into a
 * PDF at a fixed page size. Rasterising first is deliberate: it guarantees the ₦ glyph and the
 * brand type treatment appear exactly as in the frames, which a built-in PDF font would not.
 */
const fs = require('fs');
const path = require('path');
const satori = require('satori').default || require('satori');
const { Resvg } = require('@resvg/resvg-js');
const { jsPDF } = require('jspdf');
const { fonts } = require('./src/ds');
const { PAGES, PW, PH } = require('./src/walkthrough');
const { render } = require('./src/render');

(async () => {
  const doc = new jsPDF({ unit: 'pt', format: [PW, PH], orientation: 'portrait', compress: true });
  const scale = 1.5; // rasterise above 1:1 so the PDF reads cleanly at 150–200 %

  for (let i = 0; i < PAGES.length; i++) {
    const tree = PAGES[i]();
    const svg = await satori(tree, { width: PW, height: PH, fonts: fonts() });
    const png = new Resvg(svg, { fitTo: { mode: 'width', value: Math.round(PW * scale) } }).render().asPng();
    const name = `doc-${String(i + 1).padStart(2, '0')}`;
    fs.writeFileSync(path.join(__dirname, 'out', `${name}.png`), png);
    if (i > 0) doc.addPage([PW, PH], 'portrait');
    doc.addImage(png, 'PNG', 0, 0, PW, PH, undefined, 'FAST');
  }
  const dest = path.join(__dirname, 'out', 'arena24-walkthrough.pdf');
  doc.save(dest);
  console.log(`${dest}  ${Math.round(fs.statSync(dest).size / 1024)} KB  ${PAGES.length} pages`);
})();
