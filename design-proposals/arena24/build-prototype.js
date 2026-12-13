/**
 * ARENA 24 — clickable single-file prototype. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * The frames are the exported PNGs, inlined as data URIs so the file works offline from a memory
 * stick. Hotspots are invisible buttons laid over the exact regions that would navigate; each one
 * carries a label so the prototype is also usable with a keyboard and a screen reader.
 */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'out');
const dest = path.join(OUT, 'arena24-prototype.html');

const dataUri = (f) => `data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString('base64')}`;

/** [x, y, w, h] in the frame's own pixel space. */
const FRAMES = [
  {
    id: 'a1',
    file: 'a1-search.png',
    title: 'A1 · Customer search',
    caption:
      'One search box for name, reference or an authorised contact. Four matches, each showing status and last activity before you open the record, and a role card that says what Customer Service may do next.',
    hotspots: [{ to: 'a2', label: 'Open Adaeze N. Okonkwo — Customer 360', box: [305, 399, 1006, 58] }],
    jumps: [],
  },
  {
    id: 'a2',
    file: 'a2-customer-360.png',
    title: 'A2 · Customer 360',
    caption:
      'Who this is, whether they can transact right now, what happened, and what this operator may do — with the owner named for everything they may not do.',
    hotspots: [{ to: 'a1', label: 'Back to search results', box: [1170, 72, 138, 26] }],
    jumps: [{ to: 'm1', why: 'the 390px adaptation of this record' }],
  },
  {
    id: 'm1',
    file: 'm1-customer-360-390.png',
    title: 'M1 · Customer 360 at 390px',
    caption:
      'The same four answers in the same order, with the sidebar replaced by a four-item sheet, and hand-offs kept as named owners rather than dead buttons.',
    hotspots: [{ to: 'a2', label: 'Back to the desktop Customer 360 (app mark)', box: [8, 8, 132, 26] }],
    jumps: [],
  },
  {
    id: 'b1',
    file: 'b1-agent-selection.png',
    title: 'B1 · Find the Agent (maker step 1)',
    caption:
      'Search by business name, reference or verified phone. Eligibility is checked before an amount is typed, and an institution-attributed Agent is explained rather than offered.',
    hotspots: [{ to: 'b2', label: 'Continue to request details', box: [1203, 948, 201, 44] }],
    jumps: [{ to: 'b5', why: 'the same job attempted by a Finance Preparer' }],
  },
  {
    id: 'b2',
    file: 'b2-request-form.png',
    title: 'B2 · Prepare the request (maker step 2)',
    caption:
      '₦50,000.00 entered in naira and kobo, sent as 5,000,000 minor units. The side panel shows exactly what the approver will see, and refuses to guess at fees.',
    hotspots: [
      { to: 'b3', label: 'Review request', box: [1273, 949, 131, 40] },
      { to: 'b1', label: 'Change Agent', box: [1338, 152, 70, 30] },
    ],
    jumps: [{ to: 'states', why: 'validation and expired states for this form' }],
  },
  {
    id: 'b3',
    file: 'b3-review.png',
    title: 'B3 · Review (maker step 3)',
    caption:
      'The exact instruction the Controller will approve. The maker cannot approve it; the four-step explanation says who acts, in what order, and that approval is not payment.',
    hotspots: [
      { to: 'b4', label: 'Submit for independent approval', box: [1167, 947, 237, 42] },
      { to: 'b2', label: 'Back to details', box: [296, 952, 138, 30] },
    ],
    jumps: [],
  },
  {
    id: 'b4',
    file: 'b4-submitted.png',
    title: 'B4 · Submitted — waiting on Finance',
    caption:
      'Nothing moved. The ladder shows this request at step two, the countdown is explicit, and the maker keeps a list of what they prepared.',
    hotspots: [{ to: 'b4', label: 'Read the request', box: [1046, 421, 352, 46] }],
    jumps: [{ to: 'c1', why: 'the Controller’s inbox, where this request now sits' }],
  },
  {
    id: 'b5',
    file: 'b5-denied-preparer.png',
    title: 'B5 · Denied — Finance Preparer holds no funding maker function',
    caption:
      'The honest state behind the brief’s role mismatch: no form is rendered for a function this principal does not hold, and the decision the owner must make is named.',
    hotspots: [{ to: 'c1', label: 'Go to my queue', box: [316, 566, 118, 30] }],
    jumps: [{ to: 'b1', why: 'the maker flow that does exist today' }],
  },
  {
    id: 'c1',
    file: 'c1-approvals-inbox.png',
    title: 'C1 · Approvals inbox (Controller)',
    caption:
      'One queue for every governed action, with the Agent, the maker and the remaining decision window on the row — plus a standing reminder that approval does not move money.',
    hotspots: [{ to: 'c2', label: 'Open FR-••••9182', box: [1327, 393, 67, 28] }],
    jumps: [{ to: 'b4', why: 'the maker’s view of the same request' }],
  },
  {
    id: 'c2',
    file: 'c2-request-detail.png',
    title: 'C2 · Request detail — approval is step 1 of 2',
    caption:
      'The instruction, the platform’s own verification, and the split between approving and executing stated as two staged steps taken by the same Controller.',
    hotspots: [
      { to: 'c3', label: 'Approve request', box: [1042, 697, 358, 37] },
      { to: 'c1', label: 'Back to inbox', box: [1180, 75, 128, 22] },
    ],
    jumps: [],
  },
  {
    id: 'c3',
    file: 'c3-approved.png',
    title: 'C3 · Approved — now execute it',
    caption:
      'Step 1 is done and nothing has posted. Step 2 is a separate, irreversible action; the screen says who acts next (you) and then who does not.',
    hotspots: [{ to: 'c3', label: 'Execute approved request', box: [770, 398, 207, 38] }],
    jumps: [{ to: 'states', why: 'the expired-approval state this screen can become' }],
  },
  {
    id: 'tokens',
    file: 'tokens.png',
    title: 'Design system',
    caption: 'One token set behind every frame: brand palette, type ramp, spacing, radius and the state rules.',
    hotspots: [],
    jumps: [{ to: 'states', why: 'the six states drawn from these tokens' }],
  },
  {
    id: 'states',
    file: 'states.png',
    title: 'State library',
    caption:
      'Loading, empty, denied, validation, saved and expired. Each frame names what happened and what to do next.',
    hotspots: [],
    jumps: [{ to: 'a1', why: 'back to Scenario A' }],
  },
];

const byId = Object.fromEntries(FRAMES.map((f) => [f.id, f]));

const order = ['a1', 'a2', 'm1', 'b1', 'b2', 'b3', 'b4', 'b5', 'c1', 'c2', 'c3', 'tokens', 'states'];

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MonieNaija Admin — Arena 24 proposed flows (not implemented)</title>
<style>
  :root {
    --ink: #0C1F17; --ink2: #33463D; --ink3: #5A6C63; --ink4: #7C8C84;
    --line: #DEE7E0; --canvas: #F4F7F4; --surface: #fff;
    --green: #0C512B; --green600: #0F6B3C; --mint: #E7F3EB; --gold: #C58F16; --gold100: #FBF1DA;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body {
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    color: var(--ink); background: var(--canvas); -webkit-font-smoothing: antialiased;
  }
  header {
    position: sticky; top: 0; z-index: 20; background: var(--surface);
    border-bottom: 1px solid var(--line); padding: 12px 20px;
    display: flex; align-items: center; gap: 14px; flex-wrap: wrap;
  }
  .mark {
    font-size: 10px; font-weight: 700; letter-spacing: .08em; color: #051208;
    background: var(--gold100); border: 1px solid #E4D5B3; padding: 5px 8px; border-radius: 5px;
  }
  h1 { font-size: 15px; margin: 0; font-weight: 700; letter-spacing: -.2px; }
  header .sub { font-size: 11.5px; color: var(--ink3); }
  .warn {
    font-size: 10.5px; font-weight: 700; letter-spacing: .06em; color: #6b4a00;
    background: #FFF4DD; border: 1px solid #E9C97D; border-radius: 4px; padding: 4px 7px;
  }
  nav { display: flex; gap: 6px; flex-wrap: wrap; padding: 12px 20px; }
  nav button {
    font: inherit; font-size: 11.5px; padding: 6px 10px; border-radius: 999px; cursor: pointer;
    border: 1px solid var(--line); background: var(--surface); color: var(--ink2);
  }
  nav button[aria-current="true"] { background: var(--green); border-color: var(--green); color: #fff; font-weight: 600; }
  nav button:focus-visible, .hot:focus-visible, .frame:focus-visible { outline: 3px solid #2FA96E; outline-offset: 2px; }
  main { padding: 0 20px 56px; }
  .stage { display: flex; gap: 20px; align-items: flex-start; flex-wrap: wrap; }
  .frame {
    position: relative; background: var(--surface); border: 1px solid var(--line);
    border-radius: 12px; overflow: hidden; box-shadow: 0 1px 2px rgba(12,31,23,.05), 0 12px 32px -18px rgba(12,31,23,.35);
    max-width: 100%;
  }
  .frame img { display: block; width: 100%; height: auto; }
  .frame.narrow { max-width: 390px; }
  .stage { align-items: flex-start; }
  .frame-wrap { flex: 0 1 auto; max-width: min(100%, 1180px); }
  .hot {
    position: absolute; border: 0; padding: 0; margin: 0; cursor: pointer; border-radius: 6px;
    background: transparent; transition: background .12s ease, box-shadow .12s ease;
  }
  .hot:hover { background: rgba(15,107,60,.10); box-shadow: inset 0 0 0 2px rgba(15,107,60,.45); }
  .hot span {
    position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap;
  }
  aside { flex: 1 1 300px; min-width: 280px; max-width: 420px; }
  aside .card { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
  aside h2 { font-size: 16px; margin: 0 0 8px; letter-spacing: -.3px; }
  aside p { font-size: 12.5px; line-height: 1.6; color: var(--ink2); margin: 0 0 12px; }
  aside .kicker { font-size: 10px; font-weight: 700; letter-spacing: .07em; color: var(--ink4); margin-bottom: 6px; }
  .next { display: flex; flex-direction: column; gap: 7px; margin-top: 4px; }
  .next a {
    display: block; text-decoration: none; font-size: 12px; font-weight: 600; color: var(--green);
    border: 1px solid var(--line); border-radius: 8px; padding: 9px 11px; background: #FCFDFC;
  }
  .next a:hover { border-color: #BFD6C8; background: var(--mint); }
  .next a small { display: block; font-weight: 500; color: var(--ink3); font-size: 10.5px; margin-top: 2px; }
  .meta { font-size: 10.5px; color: var(--ink4); margin-top: 14px; line-height: 1.6; }
  .legend { display: flex; gap: 10px; flex-wrap: wrap; font-size: 10.5px; color: var(--ink3); padding: 0 20px 10px; }
  .legend i { display: inline-block; width: 9px; height: 9px; border-radius: 2px; background: rgba(15,107,60,.18); box-shadow: inset 0 0 0 1.5px rgba(15,107,60,.5); margin-right: 5px; }
  @media print { nav, .legend, aside .next { display: none; } header { position: static; } }
</style>
</head>
<body>
<header>
  <span class="mark">PROPOSED DESIGN — NOT IMPLEMENTED</span>
  <div>
    <h1>MonieNaija Admin Web — three operator flows</h1>
    <div class="sub">Arena 24 · audit revision aa6e706 · illustrative data only · no product code was changed</div>
  </div>
  <span class="warn">NOT A BUILD</span>
</header>

<nav id="nav" aria-label="Frames"></nav>
<div class="legend"><span><i></i>highlighted areas are clickable</span><span>keyboard: Tab, then Enter</span><span>data is invented for illustration and labelled as such in the audit</span></div>

<main>
  <div class="stage">
    <div class="frame-wrap">
      <div class="frame" id="frame" tabindex="0" role="group" aria-label="Proposed screen">
        <img id="shot" alt="">
        <div id="hots"></div>
      </div>
    </div>
    <aside>
      <div class="card">
        <div class="kicker" id="kicker"></div>
        <h2 id="title"></h2>
        <p id="caption"></p>
        <div class="kicker">ON THIS SCREEN</div>
        <div class="next" id="next"></div>
        <div class="kicker" id="jumpKicker" style="margin-top:14px">RELATED FRAMES</div>
        <div class="next" id="jumps"></div>
        <div class="meta" id="meta"></div>
      </div>
    </aside>
  </div>
</main>

<script>
const FRAMES = ${JSON.stringify(
  FRAMES.map((f) => ({
    id: f.id,
    title: f.title,
    caption: f.caption,
    file: f.file,
    width: f.id === 'm1' ? 390 : 1440,
    height: f.id === 'states' ? 1180 : 1000,
    hotspots: f.hotspots,
    jumps: f.jumps || [],
  })),
)};
const IMAGES = {
${FRAMES.map((f) => `  "${f.id}": "${dataUri(f.file)}"`).join(',\n')}
};
const ORDER = ${JSON.stringify(order)};
const byId = Object.fromEntries(FRAMES.map(f => [f.id, f]));

const nav = document.getElementById('nav');
ORDER.forEach(id => {
  const b = document.createElement('button');
  b.textContent = byId[id].title.replace(' · ', ' — ');
  b.dataset.id = id;
  b.addEventListener('click', () => show(id, true));
  nav.appendChild(b);
});

function show(id, push) {
  const f = byId[id];
  if (!f) return;
  document.getElementById('shot').src = IMAGES[id];
  document.getElementById('shot').alt = f.title + ' — proposed design, not implemented';
  document.getElementById('title').textContent = f.title;
  document.getElementById('caption').textContent = f.caption;
  document.getElementById('kicker').textContent = 'FRAME ' + (ORDER.indexOf(id) + 1) + ' OF ' + ORDER.length;

  const frame = document.getElementById('frame');
  frame.classList.toggle('narrow', id === 'm1');

  const hots = document.getElementById('hots');
  hots.innerHTML = '';
  f.hotspots.forEach(h => {
    const b = document.createElement('button');
    b.className = 'hot';
    b.style.left = (h.box[0] / f.width * 100) + '%';
    b.style.top = (h.box[1] / f.height * 100) + '%';
    b.style.width = (h.box[2] / f.width * 100) + '%';
    b.style.height = (h.box[3] / f.height * 100) + '%';
    const s = document.createElement('span');
    s.textContent = h.label;
    b.appendChild(s);
    b.title = h.label;
    b.addEventListener('click', () => show(h.to, true));
    hots.appendChild(b);
  });

  const next = document.getElementById('next');
  next.innerHTML = '';
  if (!f.hotspots.length) {
    const p = document.createElement('div');
    p.style.cssText = 'font-size:12px;color:var(--ink3);line-height:1.55';
    p.textContent = 'No in-frame navigation — this frame is a reference sheet. Use the related frames below.';
    next.appendChild(p);
  }
  f.hotspots.forEach(h => {
    const a = document.createElement('a');
    a.href = '#' + h.to;
    a.innerHTML = h.label + '<small>' + byId[h.to].title + '</small>';
    a.addEventListener('click', e => { e.preventDefault(); show(h.to, true); });
    next.appendChild(a);
  });

  const jumps = document.getElementById('jumps');
  jumps.innerHTML = '';
  if (f.jumps.length) {
    f.jumps.forEach(j => {
      const a = document.createElement('a');
      a.href = '#' + j.to;
      a.innerHTML = byId[j.to].title + '<small>' + j.why + '</small>';
      a.addEventListener('click', e => { e.preventDefault(); show(j.to, true); });
      jumps.appendChild(a);
    });
  } else {
    document.getElementById('jumpKicker').style.display = 'none';
  }
  document.getElementById('jumpKicker').style.display = f.jumps.length ? '' : 'none';

  document.getElementById('meta').textContent =
    'Frame ' + f.width + ' × ' + f.height + ' px. Source: design-proposals/arena24/src — drawn with satori, no product source imported. ' +
    'Names, balances, references and timestamps are illustrative. Permissions, routes and the approval TTL quoted on these screens are read from the repository at revision aa6e706.';

  document.querySelectorAll('#nav button').forEach(b => b.setAttribute('aria-current', String(b.dataset.id === id)));
  frame.setAttribute('aria-label', f.title + ' (proposed design)');
  if (push) history.replaceState(null, '', '#' + id);
}

window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (byId[id]) show(id, false);
});

document.addEventListener('keydown', e => {
  const i = ORDER.indexOf(location.hash.slice(1));
  if (e.key === 'ArrowRight' && i > -1 && i < ORDER.length - 1) { show(ORDER[i + 1], true); }
  if (e.key === 'ArrowLeft' && i > 0) { show(ORDER[i - 1], true); }
});

const start = byId[location.hash.slice(1)] ? location.hash.slice(1) : 'a1';
show(start, false);
</script>
</body>
</html>
`;

fs.writeFileSync(dest, html);
console.log(`${dest}  ${Math.round(fs.statSync(dest).size / 1024)} KB`);
