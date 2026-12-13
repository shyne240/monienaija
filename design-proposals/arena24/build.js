/**
 * ARENA 24 — build every proposed frame. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 *   node build.js            → renders out/*.png
 *   node build.js --check    → also prints a size table
 *
 * No product source is imported, executed or modified. The only inputs are the token module, the
 * shell module and the screen compositions written for this audit.
 */
const fs = require('fs');
const path = require('path');
const { render, OUT } = require('./src/render');
const a = require('./src/screens-a');
const b = require('./src/screens-b');
const c = require('./src/screens-c');
const m = require('./src/screens-mobile');
const { tokenSheet } = require('./src/tokens-sheet');
const { statesSheet } = require('./src/states');

const FRAMES = [
  ['a1-search', a.a1SearchResults, { width: 1440, height: 1000 }],
  ['a2-customer-360', a.a2Customer360, { width: 1440, height: 1000 }],
  ['b1-agent-selection', b.b1AgentSelection, { width: 1440, height: 1000 }],
  ['b2-request-form', b.b2RequestForm, { width: 1440, height: 1000 }],
  ['b3-review', b.b3ReviewAndSubmit, { width: 1440, height: 1000 }],
  ['b4-submitted', b.b4Submitted, { width: 1440, height: 1000 }],
  ['b5-denied-preparer', b.b5DeniedForPreparer, { width: 1440, height: 1000 }],
  ['c1-approvals-inbox', c.c1ApprovalsInbox, { width: 1440, height: 1000 }],
  ['c2-request-detail', c.c2RequestDetail, { width: 1440, height: 1000 }],
  ['c3-approved', c.c3ApprovedThenExecuted, { width: 1440, height: 1000 }],
  ['m1-customer-360-390', m.m1Customer360Mobile, { width: 390, height: 1000 }],
  ['tokens', tokenSheet, { width: 1440, height: 1000 }],
  ['states', statesSheet, { width: 1440, height: 1180 }],
];

(async () => {
  const results = [];
  for (const [name, fn, size] of FRAMES) {
    const tree = fn();
    const r = await render(name, tree, size);
    results.push({ ...r, ...size });
  }
  // Drop the exploratory smoke frames so out/ holds only deliverables.
  for (const f of fs.readdirSync(OUT)) {
    if (f.startsWith('t-') || f.startsWith('smoke') || f.startsWith('tokens-tall') || f.startsWith('a2-360.')) {
      fs.unlinkSync(path.join(OUT, f));
    }
  }
  if (process.argv.includes('--check')) {
    console.table(results.map((r) => ({ frame: r.name, w: r.width, h: r.height, kb: Math.round(r.bytes / 1024) })));
  } else {
    console.log(results.map((r) => `${r.name}  ${r.width}x${r.height}  ${Math.round(r.bytes / 1024)} KB`).join('\n'));
  }
})();
