/**
 * ARENA 24 — HTML report. PROPOSED DESIGN — NOT IMPLEMENTED.
 * One self-contained file: images inlined, no external requests, printable to PDF.
 */
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'out');
const uri = (f) => `data:image/png;base64,${fs.readFileSync(path.join(OUT, f)).toString('base64')}`;

const frame = (id, title, blurb, notes, img) => ({ id, title, blurb, notes, img });
const FRAMES = [
  frame('A1', 'Customer search', 'One box for name, reference or an authorised contact; status visible before depth.', [
    'Four matches ranked reference-first, each with status and last activity.',
    'A role card states what Customer Service may do — and that it has no lifecycle authority.',
    'A second card names what this box deliberately does not search.',
  ], 'a1-search.png'),
  frame('A2', 'Customer 360', 'Who this is, whether they can transact right now, what happened, what may I do.', [
    'A five-fact access strip answers transactability above the balance.',
    'Identity masking is stated with its reason; identity documents sit with Compliance.',
    'Permitted next actions carry an owner for everything this role cannot do.',
  ], 'a2-customer-360.png'),
  frame('M1', 'Customer 360 at 390px', 'The same four answers, in the same order, for a phone-width operator.', [
    'The rail becomes a four-item sheet; the five-cell strip becomes two rows of facts.',
    'Hand-offs stay as named owners rather than buttons that would fail.',
  ], 'm1-customer-360-390.png'),
  frame('B1', 'Find the Agent', 'Search the business, not the UUID — and check eligibility before an amount exists.', [
    'Six eligibility checks run before the amount field is reached.',
    'An institution-attributed Agent is shown with its reason, not offered and refused later.',
  ], 'b1-agent-selection.png'),
  frame('B2', 'Prepare the request', '₦50,000.00 in, 5,000,000 minor units out, and what the approver will see.', [
    'The naira-to-kobo mapping is stated where a decimal error would happen.',
    'Fees and commission are not estimated: the posting computes them.',
    'The approval window is stated before submission, not after.',
  ], 'b2-request-form.png'),
  frame('B3', 'Review', 'The exact instruction the Controller will approve — and who may not approve it.', [
    'Amount appears twice: as typed, and as the API receives it.',
    'Four steps put approval and execution in order; the maker’s job ends at submission.',
    'Self-approval is refused server-side and the screen says so before the attempt.',
  ], 'b3-review.png'),
  frame('B4', 'Submitted', 'Nothing moved. Status ladder, explicit countdown, and the maker’s own list.', [
    'The ladder places the request at step two of four.',
    '“No approval, no execution, no cancellation” is stated plainly.',
  ], 'b4-submitted.png'),
  frame('B5', 'Denied — Finance Preparer', 'The honest state behind the brief’s role mismatch.', [
    'No form is rendered for a function this principal does not hold.',
    'The owner who must decide is named, with the two options stated.',
  ], 'b5-denied-preparer.png'),
  frame('C1', 'Approvals inbox', 'One queue, with the Agent, the maker and the remaining decision window.', [
    'Funding rows carry business names and a countdown, never a bare identifier.',
    'The Controller’s own submissions are absent, and the screen says so.',
  ], 'c1-approvals-inbox.png'),
  frame('C2', 'Request detail', 'The instruction, what the platform verified, and the two-step split.', [
    'Eligibility at submission and again now; maker ≠ checker; fingerprint; no amendment route.',
    'Approve is active; execute unlocks only after step 1, by the same Controller.',
  ], 'c2-request-detail.png'),
  frame('C3', 'Approved — now execute it', 'Step 1 done, nothing posted, step 2 irreversible.', [
    'A four-cell timeline: prepared, approved, executed, posted.',
    '“Who acts next” answers twice: you, now; then nobody — it is posted.',
  ], 'c3-approved.png'),
];

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>MonieNaija Admin Web — Arena 24 audit and proposed designs</title>
<style>
  :root{--ink:#0C1F17;--ink2:#33463D;--ink3:#5A6C63;--ink4:#7C8C84;--line:#DEE7E0;--canvas:#F4F7F4;--surface:#fff;--green:#0C512B;--green600:#0F6B3C;--mint:#E7F3EB;--gold:#C58F16;--gold100:#FBF1DA;--danger:#A8261E}
  *{box-sizing:border-box}
  body{margin:0;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--canvas);line-height:1.55;-webkit-font-smoothing:antialiased}
  .wrap{max-width:1180px;margin:0 auto;padding:0 22px 90px}
  header.top{background:#08301F;color:#fff;padding:26px 0 30px;margin-bottom:26px}
  .top .wrap{padding-bottom:0}
  .brandrow{display:flex;align-items:center;gap:12px;justify-content:space-between;flex-wrap:wrap}
  .wordmark{font-size:15px;font-weight:700;letter-spacing:-.2px}
  .wordmark span{font-weight:400;color:#A9C3B7}
  .pill{font-size:10px;font-weight:700;letter-spacing:.07em;color:#051208;background:var(--gold100);border:1px solid #E4D5B3;border-radius:4px;padding:5px 8px}
  h1{font-size:38px;line-height:1.1;letter-spacing:-1.2px;margin:26px 0 10px;max-width:840px}
  .lede{font-size:15.5px;color:#CFE3D8;max-width:780px;margin:0}
  .meta{display:flex;gap:26px;flex-wrap:wrap;margin-top:22px;font-size:10.5px;color:#9DBFAE;letter-spacing:.05em}
  .meta b{display:block;color:#EAF3ED;font-size:11px;letter-spacing:0;font-weight:600;margin-top:2px}
  h2{font-size:23px;letter-spacing:-.5px;margin:44px 0 6px}
  h3{font-size:15px;margin:26px 0 6px}
  p{margin:0 0 12px;font-size:14px;color:var(--ink2)}
  .sub{color:var(--ink3);font-size:13px}
  .grid{display:grid;gap:14px}
  .g3{grid-template-columns:repeat(3,1fr)}
  .g2{grid-template-columns:repeat(2,1fr)}
  .card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:16px}
  .card h4{margin:0 0 4px;font-size:13.5px}
  .card p{margin:0;font-size:12.5px;color:var(--ink3)}
  .num{font-size:22px;font-weight:700;letter-spacing:-.5px;margin:2px 0}
  .k{font-size:9.5px;font-weight:700;letter-spacing:.08em;color:var(--ink4)}
  table{width:100%;border-collapse:collapse;font-size:13px;background:var(--surface);border:1px solid var(--line);border-radius:10px;overflow:hidden}
  th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
  th{font-size:10px;letter-spacing:.06em;color:var(--ink4);background:#FBFCFB}
  tr:last-child td{border-bottom:0}
  td.n{font-variant-numeric:tabular-nums;white-space:nowrap}
  figure{margin:22px 0 0;background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  figure img{display:block;width:100%;height:auto}
  figcaption{padding:14px 16px;border-top:1px solid var(--line)}
  figcaption b{display:block;font-size:13.5px}
  figcaption span{font-size:12.5px;color:var(--ink3)}
  ul{margin:6px 0 0;padding-left:18px}
  li{font-size:12.5px;color:var(--ink2);margin-bottom:4px}
  .tag{display:inline-block;font-size:9.5px;font-weight:700;letter-spacing:.05em;padding:2px 6px;border-radius:3px;margin-right:6px}
  .t-b{background:#E7F3EB;color:#0C512B}
  .t-s{background:#EAF1FC;color:#1F4FA0}
  .t-a{background:#FFF4DD;color:#8A5703}
  .note{background:var(--surface);border:1px solid var(--line);border-left:3px solid var(--green600);border-radius:8px;padding:13px 15px;font-size:12.5px;color:var(--ink2)}
  .warn{border-left-color:var(--danger)}
  .files{font-size:12.5px;color:var(--ink2)}
  .files code{background:#EDF2EE;border:1px solid var(--line);border-radius:4px;padding:1px 5px;font-size:11.5px}
  footer{margin-top:50px;padding-top:18px;border-top:1px solid var(--line);font-size:11.5px;color:var(--ink4)}
  @media (max-width:820px){.g3,.g2{grid-template-columns:1fr}h1{font-size:28px}}
  @media print{header.top{background:#08301F !important;-webkit-print-color-adjust:exact}body{background:#fff}.card,table,figure{break-inside:avoid}}
</style>
</head>
<body>
<header class="top">
  <div class="wrap">
    <div class="brandrow">
      <div class="wordmark">MonieNaija <span>Admin Web</span></div>
      <div class="pill">PROPOSED DESIGN — NOT IMPLEMENTED</div>
    </div>
    <h1>Three operator flows, audited and redesigned</h1>
    <p class="lede">Customer Service serving a customer; Agent Network Manager preparing a ₦50,000.00 funding request for Bola Adeyemi; Finance Controller approving and then executing it. Eleven frames, one design system, and the evidence behind each decision labelled by provenance.</p>
    <div class="meta">
      <div>AUDIT REVISION<b>aa6e706 · arena/5-main-web-integration</b></div>
      <div>SCOPE<b>11 catalogue roles + SUPPORT</b></div>
      <div>DATA<b>Illustrative only</b></div>
      <div>PRODUCT CODE CHANGED<b>None</b></div>
    </div>
  </div>
</header>

<main class="wrap">
  <h2>What the audit found</h2>
  <p class="sub">Each claim carries its provenance: <span class="tag t-b">BROWSER</span> observed in a running copy or the project’s own evidence; <span class="tag t-s">SOURCE</span> read from the repository and not observed running; <span class="tag t-a">ASSUMED</span> my inference or design choice.</p>

  <h3>The finding that changes the brief</h3>
  <div class="note warn"><b>Scenario B’s named maker cannot perform the task today.</b> The funding maker function (<code>agent.fund</code> / <code>agent.defund</code>, INITIATE) belongs to <b>Agent Network Manager</b>. The seeded catalogue gives <b>Finance Preparer</b> no <code>agent.*</code> function at all, and the role cannot reach <code>agents</code> or the approvals inbox. The design responds by running the maker flow for the role that can actually perform it, and by drawing an honest denied screen (B5) for Finance Preparer — with the decision the owner has to make, rather than an invented grant. <span class="tag t-s">SOURCE</span></div>

  <h3>Approval and execution are two actions, presented as one</h3>
  <div class="note"><b>Approve → execute → post</b> are separate calls. Execution re-verifies the request hash, fingerprint and approval binding, requires the executing Controller to be the approving one, and refuses an expired approval (default TTL 900 s, bounds 60–86 400 s). A single “approve” affordance invites the belief that an approval paid the Agent. It did not. <span class="tag t-s">SOURCE</span></div>

  <h3>Customer search cannot work against the real backend</h3>
  <div class="note"><b>The UI sends what the API rejects.</b> The directory sends <code>search</code>, <code>kycLevel</code> and <code>kycStatus</code> and validates a paged envelope; the DTO whitelists only status/type/page/limit under <code>forbidNonWhitelisted</code>, so <code>search</code> is a 400, and the list endpoint returns a bare array. Only the synthetic preview server returns the shape the UI expects. This is the highest-value finding in the audit: the demo path and the product path diverged. <span class="tag t-s">SOURCE</span></div>

  <div class="grid g3" style="margin-top:18px">
    <div class="card"><div class="k">CATALOGUE ROLES</div><div class="num">11 + SUPPORT</div><p>SUPPORT is a principal type with three ticket scopes and <code>customerAccess: NONE</code> — not a catalogue role, inspected separately.</p></div>
    <div class="card"><div class="k">MENU ITEMS RENDERED</div><div class="num">35</div><p>Across 8 sections in <code>Layout.tsx</code>; the <code>AdminView</code> union holds ~48 members, 38 of them reachable through <code>canAccessAdminView</code>.</p></div>
    <div class="card"><div class="k">GRANTED BUT DEAD</div><div class="num">3 views</div><p><code>cashToCashOps</code>, <code>cashIn</code>, <code>cashOut</code> are granted to three roles, yet <code>CashToCashOperationsScreen</code> is never imported by the shell.</p></div>
  </div>

  <h3>Reachability by role</h3>
  <table>
    <thead><tr><th>Role</th><th class="n">Views reachable</th><th>The gap that matters</th></tr></thead>
    <tbody>
      <tr><td>SUPER_ADMIN</td><td class="n">32 / 38</td><td>—</td></tr>
      <tr><td>FINANCE_AUDITOR</td><td class="n">27 / 38</td><td>Broad read access, yet no approvals inbox — the decisions are the audit.</td></tr>
      <tr><td>FINANCE_CONTROLLER</td><td class="n">15 / 38</td><td>Approves and executes funding, but cannot open a customer record.</td></tr>
      <tr><td>OPERATIONS</td><td class="n">13 / 38</td><td>Owns lifecycle and cash operations; no approvals inbox.</td></tr>
      <tr><td><b>FINANCE_PREPARER</b></td><td class="n">10 / 38</td><td><b>No agents, no approvals inbox, no transfers — and no <code>agent.*</code> function at all.</b></td></tr>
      <tr><td>ADMINISTRATOR</td><td class="n">10 / 38</td><td>Workforce and recovery; no money surface.</td></tr>
      <tr><td>AGENT_NETWORK_MANAGER</td><td class="n">6 / 38</td><td>Can initiate Agent funding but cannot see the approval it produces.</td></tr>
      <tr><td>COMPLIANCE</td><td class="n">6 / 38</td><td>Reads the customer record but has no support workspace.</td></tr>
      <tr><td>CUSTOMER_SERVICE</td><td class="n">4 / 38</td><td>Four workspaces, deliberately: no money surface anywhere.</td></tr>
      <tr><td>TREASURY</td><td class="n">3 / 38</td><td>Reconciliation and banking only.</td></tr>
      <tr><td>RISK_FRAUD</td><td class="n">2 / 38</td><td>One function, two views.</td></tr>
    </tbody>
  </table>

  <h2>Proposed navigation</h2>
  <p>The existing rail groups by entity, so a Controller’s daily queue sits inside “Platform” and a Preparer’s pricing work sits under “Pricing”. The proposal groups by the job being done, and every entry still maps to an existing <code>AdminView</code> — no destination is invented.</p>
  <table>
    <thead><tr><th>Section</th><th>Items</th><th>Why it is grouped this way</th></tr></thead>
    <tbody>
      <tr><td><b>Work</b></td><td>Dashboard · My queue</td><td>What is waiting for me, before what exists.</td></tr>
      <tr><td><b>Customers</b></td><td>Search · Customer 360 · Classes · Support</td><td>The service job, in the order an operator does it.</td></tr>
      <tr><td><b>Agents</b></td><td>Directory · Classes &amp; limits · Funding</td><td>Funding is an Agent job, not a Finance menu item.</td></tr>
      <tr><td><b>Money</b></td><td>Transactions · Cash-in/out · Cash-to-cash</td><td>Three views that exist in policy and need screens.</td></tr>
      <tr><td><b>Finance</b></td><td>Ledger · Reconciliation · Platform funds · Banking</td><td>The books, separate from pricing.</td></tr>
      <tr><td><b>Pricing</b></td><td>Fees · Commission · Rewards · Products · Limits</td><td>Rules a Preparer authors; a Controller approves.</td></tr>
      <tr><td><b>Risk</b></td><td>KYC queue · Compliance · Fraud</td><td>Decision queues, not settings.</td></tr>
      <tr><td><b>Platform</b></td><td>Workforce · Roles · <b>Approvals</b> · Health · Audit · Notifications</td><td>Approvals is promoted out of settings: it is a daily queue.</td></tr>
    </tbody>
  </table>

  <h2>The three scenarios</h2>
  ${FRAMES.map(
    (f) => `<figure id="${f.id.toLowerCase()}">
    <img src="${uri(f.img)}" alt="${f.id} — ${f.title} (proposed design, not implemented)">
    <figcaption>
      <b>${f.id} · ${f.title}</b>
      <span>${f.blurb}</span>
      <ul>${f.notes.map((n) => `<li>${n}</li>`).join('')}</ul>
    </figcaption>
  </figure>`,
  ).join('\n')}

  <h2>Design system and states</h2>
  <figure>
    <img src="${uri('tokens.png')}" alt="Design system token sheet (proposed)">
    <figcaption><b>Design system</b><span>Brand palette sampled from the supplied identity, an Inter type ramp with a Naira-capable face for the ₦ glyph and reference strings, spacing, radius and the rules every frame obeys.</span></figcaption>
  </figure>
  <figure>
    <img src="${uri('states.png')}" alt="State library: loading, empty, denied, validation, saved, expired (proposed)">
    <figcaption><b>State library</b><span>Loading, empty, denied, validation, saved and expired — plus a failed-call variant. Every state names what happened and what to do next; none of them is a disabled form.</span></figcaption>
  </figure>

  <h2>Dependencies the designs assume</h2>
  <table>
    <thead><tr><th>#</th><th>Dependency</th><th>Owner decision</th></tr></thead>
    <tbody>
      <tr><td class="n">1</td><td>Customer search accepting name/reference/contact, returning <code>{items,total}</code></td><td>Product + API — today <code>search</code> is a 400</td></tr>
      <tr><td class="n">2</td><td>Agent search by business name/reference/phone with an eligibility projection</td><td>API (new read)</td></tr>
      <tr><td class="n">3</td><td>Approval record exposing <code>expiresAt</code> and its request link</td><td>API</td></tr>
      <tr><td class="n">4</td><td>Fee and commission preview for a funding request</td><td>Product — or keep “computed by the posting”</td></tr>
      <tr><td class="n">5</td><td>A maker function for Finance Preparer — or not</td><td><b>Product.</b> Do not resolve by widening a grant quietly</td></tr>
      <tr><td class="n">6</td><td>Cancel a funding request</td><td>Product — today an expired window is the only exit</td></tr>
    </tbody>
  </table>

  <h2>Assumptions</h2>
  <ul>
    <li>The eleven-role catalogue is authoritative, and <code>SUPPORT</code> is a principal type outside it. <span class="tag t-a">ASSUMED</span></li>
    <li>The brief’s “Finance Preparer prepares the funding request” is product intent not yet landed in grants, not a description of current behaviour. <span class="tag t-a">ASSUMED</span></li>
    <li>Agent funding is illustrated for a platform-attributed Agent, because institution-attributed wallets are refused server-side. <span class="tag t-a">ASSUMED</span></li>
    <li>Amounts are NGN with two decimals; the API’s minor unit is the kobo. All names, references, balances and timestamps are invented for illustration; no production data was accessed. <span class="tag t-a">ASSUMED</span></li>
    <li>Only the supplied logo and its sampled palette were used. No MonieNaija font, icon set or illustration file was supplied, so the type and icon treatment is a proposal rather than a recovered original. <span class="tag t-a">ASSUMED</span></li>
  </ul>

  <h2>Coverage limits and checkpoint</h2>
  <div class="grid g2">
    <div class="card"><h4>What could not be done</h4><p>No headless browser was available (Playwright download blocked; no Chromium, Postgres or Docker), so no journey was completed inside the product and no live API was called. Funding, approvals and support-session behaviour is source-read only. Support has no admin-web call site in this revision. MUSE’s proposal was not opened, read or copied.</p></div>
    <div class="card"><h4>Checkpoint</h4><p>Reviewed revision <code>aa6e706</code>; working tree clean; nothing modified in product code, no permission changed, nothing pushed, merged or deployed. Deliverables: 13 PNG frames, a clickable single-file prototype, this report and an 11-page walkthrough PDF. Next action: the owner and the coordinating chat compare this direction with MUSE’s independent proposal and select one.</p></div>
  </div>

  <h2>Deliverables in this pack</h2>
  <p class="files">
    <code>a1-search.png</code> <code>a2-customer-360.png</code> <code>m1-customer-360-390.png</code>
    <code>b1-agent-selection.png</code> <code>b2-request-form.png</code> <code>b3-review.png</code> <code>b4-submitted.png</code> <code>b5-denied-preparer.png</code>
    <code>c1-approvals-inbox.png</code> <code>c2-request-detail.png</code> <code>c3-approved.png</code>
    <code>tokens.png</code> <code>states.png</code>
    <br>
    <code>arena24-prototype.html</code> — clickable, offline, images inlined ·
    <code>arena24-walkthrough.pdf</code> — 11 pages ·
    <code>arena24-report.html</code> — this document ·
    <code>AUDIT.md</code> — the full written audit
  </p>

  <footer>
    MonieNaija Admin Web · Arena 24 · audit revision aa6e706907fa42614e6367f40f8ed5daaa89dcfd ·
    illustrative data only · no product code, permission, configuration or data was changed · nothing pushed, merged or deployed.
  </footer>
</main>
</body>
</html>
`;

const dest = path.join(OUT, 'arena24-report.html');
fs.writeFileSync(dest, html);
console.log(`${dest}  ${Math.round(fs.statSync(dest).size / 1024)} KB`);
