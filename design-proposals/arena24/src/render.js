/**
 * ARENA 24 — PNG renderer for the proposed screens. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Satori (HTML-like tree → SVG) + resvg (SVG → PNG). Everything is drawn from the token set in
 * ds.js so the eleven screens share one visual language. No product source is imported or run.
 */
const fs = require('fs');
const path = require('path');
const satori = require('satori').default || require('satori');
const { Resvg } = require('@resvg/resvg-js');
const { fonts, T, row, col } = require('./ds');

const OUT = path.join(__dirname, '..', 'out');
fs.mkdirSync(OUT, { recursive: true });

async function render(name, tree, { width = 1440, height = 1000, scale = 1 } = {}) {
  const svg = await satori(tree, { width, height, fonts: fonts() });
  fs.writeFileSync(path.join(OUT, `${name}.svg`), svg);
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: Math.round(width * scale) } })
    .render()
    .asPng();
  fs.writeFileSync(path.join(OUT, `${name}.png`), png);
  return { name, bytes: png.length };
}

/** 1440×1000 desktop frame: fixed 58px status bar over a two-column body. */
function desktop({ sidebar, statusBar, content }) {
  return col(
    { width: 1440, height: 1000, backgroundColor: T.canvas, overflow: 'hidden' },
    [
      statusBar,
      row({ flexGrow: 1, minHeight: 0, alignItems: 'stretch' }, [
        sidebar,
        col({ flexGrow: 1, minWidth: 0, overflow: 'hidden' }, [content]),
      ]),
    ],
  );
}

/** 390px mobile frame (Customer 360 adaptation). */
function mobile({ content, width = 390, height = 1000 }) {
  return col({ width, height, backgroundColor: T.canvas, overflow: 'hidden' }, [content]);
}

module.exports = { render, desktop, mobile, OUT };
