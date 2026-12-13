/**
 * ARENA 24 — walkthrough document pages. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Pages are drawn with the same tokens as the screens and rasterised, then bound into a PDF, so the
 * document and the frames share one visual language (and the ₦ glyph renders correctly, which a
 * built-in PDF font would not guarantee).
 */
const { T, h, row, col, text, eyebrow, chip, card, divider, money, naira, logomark } = require('./ds');

const PW = 1240;
const PH = 1754;
const M = 76;

function page({ eyebrowText, title, lead, body, footer, band: bandItems }) {
  return col({ width: PW, height: PH, backgroundColor: '#FFFFFF' }, [
    // top rule
    row({ height: 6, width: PW, backgroundColor: T.green800 }),
    col({ padding: `${M - 20}px ${M}px 0`, gap: 0, width: PW, flexGrow: 1 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: PW - M * 2 }, [
        row({ gap: 10, alignItems: 'center' }, [
          logomark(30),
          text('MonieNaija', { fontSize: 15, fontWeight: 700, letterSpacing: -0.2 }),
          text('Admin Web', { fontSize: 15, fontWeight: 400, color: T.ink3 }),
        ]),
        chip('PROPOSED DESIGN — NOT IMPLEMENTED', 'gold', { compact: true }),
      ]),
      col({ gap: 14, marginTop: 44, width: PW - M * 2 }, [
        eyebrowText ? eyebrow(eyebrowText) : null,
        title ? text(title, { fontSize: 40, fontWeight: 700, letterSpacing: -1.1, lineHeight: 1.12 }) : null,
        lead
          ? text(lead, { fontSize: 16, color: T.ink2, lineHeight: 1.62, width: 900 })
          : null,
        divider({ width: PW - M * 2, marginTop: 8 }),
        body,
      ].filter(Boolean)),
      h('div', { flexGrow: 1 }),
      band(bandItems) || h('div', { height: 0 }),
    ]),
    row({ padding: `0 ${M}px 30px`, justifyContent: 'space-between', width: PW, alignItems: 'flex-end' }, [
      text(footer || 'Arena 24 · audit revision aa6e706 · illustrative data, no product code changed', {
        fontSize: 10.5,
        color: T.ink4,
        width: 760,
        lineHeight: 1.5,
      }),
      text('monienaija · admin ux', { fontSize: 10.5, color: T.ink4, letterSpacing: 0.4 }),
    ]),
  ]);
}


/** A bottom-anchored reference band: three facts that belong to the page, not filler. */
function band(items) {
  if (!items || !items.length) return null;
  return col({ gap: 10, width: PW - M * 2, marginBottom: 26 }, [
    h('div', { height: 1, backgroundColor: T.line, marginBottom: 6 }),
    row({ gap: 14, width: PW - M * 2, alignItems: 'flex-start' }, items.map((it) =>
      col({ gap: 3, width: (PW - M * 2 - 28) / items.length, paddingRight: 10 }, [
        text(it.label, { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.7, color: T.ink4 }),
        text(it.value, { fontSize: 19, fontWeight: 700, letterSpacing: -0.4, color: T.ink }),
        text(it.note, { fontSize: 10.5, color: T.ink3, lineHeight: 1.45 }),
      ]),
    )),
  ]);
}

function para(t) {
  return text(t, { fontSize: 14, color: T.ink2, lineHeight: 1.72, width: 760 });
}

function bullets(items) {
  return col(
    { gap: 10, width: 820 },
    items.map((it) =>
      row({ gap: 12, alignItems: 'flex-start', width: 820 }, [
        h('div', { width: 5, height: 5, borderRadius: 3, backgroundColor: T.green500, marginTop: 9, flexShrink: 0 }),
        text(it, { fontSize: 14, color: T.ink2, lineHeight: 1.65, width: 800 }),
      ]),
    ),
  );
}

function lead(title, body, tag) {
  return row({ gap: 14, alignItems: 'flex-start', width: 800, padding: '10px 0', borderTop: `1px solid ${T.line}` }, [
    text(tag, { fontSize: 11, fontWeight: 700, color: T.ink4, width: 92, letterSpacing: 0.5, fontFamily: 'NairaSans' }),
    col({ gap: 3, width: 690 }, [
      text(title, { fontSize: 14, fontWeight: 650 }),
      text(body, { fontSize: 13, color: T.ink2, lineHeight: 1.6 }),
    ]),
  ]);
}

/* ---------------------------------------------------------------- pages */

const fs = require('fs');
const path = require('path');

/** A screenshot page: the frame at 1092px wide, with annotations beside it. */
function shotPage({ eyebrowText, title, image, notes, evidence, footer, band: bandItems }) {
  const png = fs.readFileSync(path.join(__dirname, '..', 'out', image)).toString('base64');
  const W = 1092;
  const H = Math.round((W * 1000) / 1440);
  return col({ width: PW, height: PH, backgroundColor: '#FFFFFF' }, [
    row({ height: 6, width: PW, backgroundColor: T.green800 }),
    col({ padding: `${M - 20}px ${M}px 0`, gap: 0, width: PW, flexGrow: 1 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: PW - M * 2 }, [
        row({ gap: 10, alignItems: 'center' }, [
          logomark(30),
          text('MonieNaija', { fontSize: 15, fontWeight: 700, letterSpacing: -0.2 }),
          text('Admin Web', { fontSize: 15, fontWeight: 400, color: T.ink3 }),
        ]),
        chip('PROPOSED DESIGN — NOT IMPLEMENTED', 'gold', { compact: true }),
      ]),
      text(eyebrowText, { fontSize: 11, fontWeight: 700, letterSpacing: 0.7, color: T.ink4, marginTop: 28, marginBottom: 8 }),
      text(title, { fontSize: 30, fontWeight: 700, letterSpacing: -0.8, lineHeight: 1.14, width: 1000 }),
      col(
        {
          marginTop: 16,
          width: W,
          border: `1px solid ${T.line}`,
          borderRadius: 8,
          overflow: 'hidden',
        },
        [{ type: 'img', props: { src: `data:image/png;base64,${png}`, width: W, height: H, style: { objectFit: 'contain' } } }],
      ),
      col(
        { gap: 9, marginTop: 20, width: W },
        notes.map((n) =>
          row({ gap: 12, alignItems: 'flex-start', width: W }, [
            h('div', { width: 5, height: 5, borderRadius: 3, backgroundColor: T.green500, marginTop: 8, flexShrink: 0 }),
            text(n, { fontSize: 12.5, color: T.ink2, lineHeight: 1.55, width: W - 20 }),
          ]),
        ),
      ),
      evidence
        ? col({ gap: 7, marginTop: 18, width: W, padding: '13px 16px', backgroundColor: T.sunken, borderRadius: T.radius.md }, [
            text('WHAT IT REPLACES, AND ON WHAT EVIDENCE', { fontSize: 10, fontWeight: 700, letterSpacing: 0.7, color: T.ink4 }),
            ...evidence.map((e) =>
              row({ gap: 10, alignItems: 'flex-start', width: W - 32 }, [
                text(e.tag, { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.5, color: T.green700, width: 62, marginTop: 3 }),
                text(e.text, { fontSize: 11.5, color: T.ink2, lineHeight: 1.5, width: W - 110 }),
              ]),
            ),
          ])
        : null,
      h('div', { flexGrow: 1 }),
      band(bandItems) || h('div', { height: 0 }),
    ]),
    row({ padding: `0 ${M}px 30px`, justifyContent: 'space-between', width: PW, alignItems: 'flex-end' }, [
      text(footer, { fontSize: 10.5, color: T.ink4, width: 900, lineHeight: 1.5 }),
      text('monienaija · admin ux', { fontSize: 10.5, color: T.ink4 }),
    ]),
  ]);
}

function shotA() {
  return shotPage({
    eyebrowText: 'SCENARIO A · CUSTOMER SERVICE · CUSTOMER 360',
    title: 'One record that answers the operator’s three questions in order',
    image: 'a2-customer-360.png',
    notes: [
      'The access strip answers “can they transact right now?” before any balance is shown, in five facts — transactability, KYC, restrictions, service class, wallets. If the answer were no, this band would say so and name the block.',
      'Identity is masked with its reason stated, and the note explains that a failed transfer was refused by the per-transaction check, which this view does not evaluate — the distinction that resolves most support calls.',
      '“Not available to your role” names Operations, Compliance and Finance instead of rendering disabled buttons. A disabled control reads as temporarily broken; this is a routing fact.',
    ],
    evidence: [
      { tag: 'BROWSER', text: 'The current record opens with no page title, buries transaction access three levels down, and expresses permission limits as paragraphs (CONFIGURATION_REVIEW_REMEDY, blockNextAction) inside a policy-lock notice.' },
      { tag: 'SOURCE', text: 'Three tabs exist for six granular reads (view, wallets, transactions, address, contact methods, manage_classes); transactionAccess can return UNDETERMINED, which the UI renders as if nothing were blocking.' },
      { tag: 'ASSUMED', text: 'That a Customer Service operator’s first question is transactability rather than balance. If the owner disagrees, the strip order is the one thing on this screen to renegotiate.' },
    ],
    band: [
      { label: 'FACTS IN THE ACCESS STRIP', value: '5', note: 'transactability, KYC, restrictions, service class, wallets — one line, above the fold.' },
      { label: 'ACTIONS THIS ROLE CAN TAKE', value: '4', note: 'each backed by a function the role actually holds.' },
      { label: 'HAND-OFFS, NAMED', value: '3', note: 'Operations, Compliance, Finance — never a disabled button.' },
    ],
    footer: 'Frame A2, 1440 × 1000. Illustrative customer and amounts; permissions and masking rules read from source at aa6e706.',
  });
}

function shotB() {
  return shotPage({
    eyebrowText: 'SCENARIO B · THE REVIEW STEP',
    title: 'The exact instruction the Controller will approve — and who may not approve it',
    image: 'b3-review.png',
    notes: [
      'The amount is shown twice on purpose: ₦50,000.00 as the operator typed it, and 5,000,000 minor units as the API receives it. That is where a decimal error happens, so that is where the mapping is stated.',
      'The four-step explanation puts approval and execution in order: stored, decided independently, executed separately by the same Controller, then posted. The maker is told their job ends at submission.',
      'The maker cannot approve their own request. That is enforced server-side (self-approval prohibited, maker ≠ checker); the screen says so before the operator tries, rather than after.',
    ],
    evidence: [
      { tag: 'BROWSER', text: 'The existing approvals evidence shows raw identifier columns and a handoff token, with no statement that approving is not paying.' },
      { tag: 'SOURCE', text: 'AGENT_FUNDING_ACTIONS.FUND: initiator AGENT_NETWORK_MANAGER, approver FINANCE_CONTROLLER, MFA, self-approval prohibited, one approval, TTL 900 s (60–86 400 s).' },
      { tag: 'SOURCE', text: 'Finance Preparer holds no agent.* function and cannot reach agents or the approvals inbox — so this maker step is drawn for the role that can actually perform it.' },
    ],
    band: [
      { label: 'AMOUNT SHOWN TWICE', value: '₦50,000.00', note: 'and 5,000,000 minor units — the pairing that catches a decimal error.' },
      { label: 'APPROVAL TTL', value: '900 s', note: 'counted from submission; shown to the approver as a deadline.' },
      { label: 'SELF-APPROVAL', value: 'Refused', note: 'enforced server-side; the screen says so before the attempt.' },
    ],
    footer: 'Frame B3, 1440 × 1000. Approval TTL 900 s default (bounds 60–86 400 s) and maker/checker rules quoted from source at aa6e706.',
  });
}

function shotC() {
  return shotPage({
    eyebrowText: 'SCENARIO C · APPROVED, NOT YET EXECUTED',
    title: 'The state between approving and paying, drawn so it cannot be mistaken',
    image: 'c3-approved.png',
    notes: [
      'A four-cell timeline — prepared, approved, executed, posted — with the pending cell highlighted. The Controller can see that step 1 is complete and the money has not moved.',
      'Execution is irreversible and the screen says so, including that a correction would be a separate governed reversal decided by someone else. No window.confirm() can carry that.',
      '“Who acts next” answers the question twice: you, now; then nobody — it is posted. The right column states what the record will show after execution, so the operator leaves with proof rather than a status word.',
    ],
    evidence: [
      { tag: 'SOURCE', text: 'POST /internal/agents/funding-requests/:id/execute re-verifies the request hash, fingerprint and approval binding, and requires the executing Controller to be the approving one.' },
      { tag: 'SOURCE', text: 'An expired approval cannot be executed; the request closes. There is no cancel route, so an expired window is the only exit for a request nobody decides.' },
      { tag: 'BROWSER', text: '52 native window.confirm() prompts exist across the screens; none can carry an amount, an Agent identity or an irreversibility statement.' },
    ],
    band: [
      { label: 'POSTED AT THIS POINT', value: 'Nothing', note: 'the approval is recorded; the ledger entry has not been created.' },
      { label: 'WHO CAN EXECUTE', value: 'You', note: 'the same Controller who approved, inside the remaining window.' },
      { label: 'IF THE WINDOW CLOSES', value: 'Expires', note: 'nothing posts and a new request is needed; no cancel route exists.' },
    ],
    footer: 'Frame C3, 1440 × 1000. Execution requirements (hash, fingerprint, approval binding, same Controller) quoted from source at aa6e706.',
  });
}

function cover() {
  return col({ width: PW, height: PH, backgroundColor: T.green900 }, [
    col({ padding: `${M}px ${M}px 0`, gap: 0, width: PW, flexGrow: 1 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: PW - M * 2 }, [
        row({ gap: 12, alignItems: 'center' }, [
          logomark(40),
          col({ gap: 1 }, [
            text('MonieNaija', { fontSize: 18, fontWeight: 700, color: '#FFFFFF', letterSpacing: -0.3 }),
            text('Your Money, Your Way.', { fontSize: 11, color: T.onDarkMuted }),
          ]),
        ]),
        chip('PROPOSED DESIGN — NOT IMPLEMENTED', 'gold', { compact: true }),
      ]),
      col({ gap: 16, marginTop: 132, width: 900 }, [
        text('Admin Web', { fontSize: 66, fontWeight: 700, color: '#FFFFFF', letterSpacing: -2.2, lineHeight: 1.02 }),
        text('Three operator flows, audited and redesigned', {
          fontSize: 30,
          fontWeight: 400,
          color: '#CFE3D8',
          letterSpacing: -0.6,
          lineHeight: 1.25,
        }),
        h('div', { width: 92, height: 3, backgroundColor: T.gold500, marginTop: 12, marginBottom: 4 }),
        text(
          'Customer Service serving a customer · Agent Network Manager preparing a ₦50,000.00 funding request · Finance Controller approving and then executing it.',
          { fontSize: 16, color: T.onDarkMuted, lineHeight: 1.65, width: 780 },
        ),
      ]),
      col({ gap: 0, marginTop: 64, width: 760 }, [
        h('div', { height: 1, backgroundColor: 'rgba(255,255,255,0.14)', marginBottom: 18 }),
        ...['What exists today, and how it is labelled',
            'The eleven roles: task against permitted workspace',
            'Fifteen prioritised usability problems, with evidence',
            'Proposed role-aware navigation',
            'Scenario A — Customer Service serves a customer',
            'Scenario B — preparing ₦50,000.00, without paying it',
            'Scenario C — approving, then executing',
            'States, dependencies and the checkpoint'].map((t, i) =>
          row({ gap: 14, alignItems: 'flex-start', width: 760, padding: '5px 0' }, [
            text(String(i + 1).padStart(2, '0'), { fontSize: 10, fontWeight: 700, color: '#9DBFAE', width: 22, fontFamily: 'NairaSans' }),
            text(t, { fontSize: 13, color: '#CFE3D8', lineHeight: 1.45, width: 700 }),
          ]),
        ),
      ]),
    ]),
    col({ padding: `0 ${M}px 60px`, gap: 8, width: PW }, [
      row({ gap: 0, width: PW - M * 2, borderTop: '1px solid rgba(255,255,255,0.16)', paddingTop: 20 }),
      row({ justifyContent: 'space-between', width: PW - M * 2 }, [
        col({ gap: 3 }, [
          text('AUDIT REVISION', { fontSize: 10, fontWeight: 700, letterSpacing: 0.9, color: '#9DBFAE' }),
          text('aa6e706907fa42614e6367f40f8ed5daaa89dcfd', { fontSize: 10.5, color: '#CFE3D8', fontFamily: 'NairaSans' }),
        ]),
        col({ gap: 3 }, [
          text('SCOPE', { fontSize: 10, fontWeight: 700, letterSpacing: 0.9, color: '#9DBFAE' }),
          text('11 workforce roles + SUPPORT · 3 scenarios', { fontSize: 10.5, color: '#CFE3D8' }),
        ]),
        col({ gap: 3 }, [
          text('DATA', { fontSize: 10, fontWeight: 700, letterSpacing: 0.9, color: '#9DBFAE' }),
          text('Illustrative only · no production access', { fontSize: 10.5, color: '#CFE3D8' }),
        ]),
      ]),
    ]),
  ]);
}

function pageHow() {
  return page({
    eyebrowText: 'HOW TO READ THIS DOCUMENT',
    title: 'Two labels carry all the weight',
    lead:
      'Nothing in this pack describes the product as built unless it is marked as such. Three labels do that work, and they are not interchangeable.',
    body: col({ gap: 16, marginTop: 10 }, [
      lead('Browser', 'Seen in a running copy of the app in this workspace, or in the project’s own checked-in acceptance screenshots.', 'BROWSER'),
      lead('Source', 'Read out of the repository at the audited revision and not observed running: route policy, function grants, component logic, service rules.', 'SOURCE'),
      lead('Assumption', 'My inference, or my proposed design choice. Not a fact about the product.', 'ASSUMED'),
      col({ gap: 8, marginTop: 12, width: 820, padding: 18, backgroundColor: T.sunken, borderRadius: T.radius.md }, [
        text('What could not be done, and why', { fontSize: 13.5, fontWeight: 700 }),
        para(
          'No headless browser was available here (Playwright download blocked; no Chromium, no Postgres, no Docker). No journey was completed inside the product, and no live API was called. Funding, approvals and support-session behaviour is source-read only. Support has no admin-web call site in this revision, so its screens are described from the server contract rather than observed. MUSE’s proposal was not opened, read or copied.',
        ),
      ]),
    ]),
    band: [
      { label: 'BROWSER EVIDENCE', value: '2 sources', note: 'the dev server in this workspace, and the project’s own acceptance screenshots.' },
      { label: 'JOURNEYS COMPLETED IN PRODUCT', value: '0', note: 'no Chromium, no Postgres, no Docker — stated rather than implied.' },
      { label: 'MUSE PROPOSAL', value: 'Not opened', note: 'this direction is independent by instruction, not by comparison.' },
    ],
    footer:
      'Coverage limit · no end-to-end browser run; funding and approval behaviour is source-read; Support described from its server contract.',
  });
}

function pageNav() {
  const cell = (role, views, note) =>
    row({ padding: '7px 0', borderTop: `1px solid ${T.line}`, width: 800 }, [
      text(role, { fontSize: 12.5, fontWeight: 650, width: 250 }),
      text(views, { fontSize: 12.5, color: T.ink2, width: 90, fontFamily: 'NairaSans' }),
      text(note, { fontSize: 12, color: T.ink3, width: 460, lineHeight: 1.5 }),
    ]);
  return page({
    eyebrowText: 'FINDING 1 · THE MENU IS ROLE-AWARE, THE ROLE MODEL IS NOT',
    title: 'Every role gets a menu. Two roles get the wrong one.',
    lead:
      'Executing canAccessAdminView for each of the eleven catalogue roles shows what every principal can actually open. The gaps are not random: they follow the money, and two of them break the scenarios this audit was asked to design.',
    body: col({ gap: 2, marginTop: 6 }, [
      row({ padding: '0 0 7px', width: 800 }, [
        text('ROLE', { fontSize: 10, fontWeight: 700, letterSpacing: 0.7, color: T.ink4, width: 250 }),
        text('VIEWS', { fontSize: 10, fontWeight: 700, letterSpacing: 0.7, color: T.ink4, width: 90 }),
        text('THE GAP THAT MATTERS', { fontSize: 10, fontWeight: 700, letterSpacing: 0.7, color: T.ink4, width: 460 }),
      ]),
      cell('FINANCE_PREPARER', '10 / 38', 'No agents, no approvals inbox, no transfers — and no agent.* function at all.'),
      cell('AGENT_NETWORK_MANAGER', '6 / 38', 'Can initiate Agent funding but cannot see the approval it produces.'),
      cell('FINANCE_CONTROLLER', '15 / 38', 'Approves and executes funding, but cannot open a customer record.'),
      cell('FINANCE_AUDITOR', '27 / 38', 'Broad read access, yet no approvals inbox — the decisions are the audit.'),
      cell('CUSTOMER_SERVICE', '4 / 38', 'Four workspaces, deliberately: no money surface anywhere.'),
      cell('RISK_FRAUD', '2 / 38', 'One function, two views. Honest, but the fraud queue stands alone.'),
      col({ gap: 10, marginTop: 22, width: 800 }, [
        text('Three consequences', { fontSize: 13.5, fontWeight: 700 }),
        bullets([
          'The brief’s Scenario B — a Finance Preparer preparing a funding request — has no route in this revision. Not hidden; nonexistent. The design responds with an honest denied screen and a decision for the owner, not with an invented grant.',
          'Approval and execution are two API actions but one idea in the UI. An operator can believe approving a request paid the Agent. It did not.',
          'Agent funding is addressed by identifier, so the operator picks a UUID and the platform refuses institution-attributed wallets only after submission.',
        ]),
      ]),
    ]),
    band: [
      { label: 'CATALOGUE ROLES', value: '11 + SUPPORT', note: 'SUPPORT is a principal type, not a catalogue role.' },
      { label: 'MENU ITEMS RENDERED', value: '35', note: 'across 8 sections in Layout.tsx.' },
      { label: 'VIEWS IN THE UNION', value: '~48', note: '38 reachable through canAccessAdminView today.' },
      { label: 'DEAD ENTRIES', value: '3', note: 'cashToCashOps, cashIn, cashOut: granted, but never imported.' },
    ],
    footer: 'Source: Layout.tsx, navigation-access.ts, governed-action.registry.ts, agent-funding.service.ts at aa6e706.',
  });
}

function pageA() {
  return page({
    eyebrowText: 'SCENARIO A · CUSTOMER SERVICE',
    title: 'Serve the customer in front of you',
    lead:
      'A customer-service operator opens a record to answer three questions: is this the right person, can they transact right now, and what am I allowed to do about it. The current record answers the first late and the other two in prose.',
    body: col({ gap: 18, marginTop: 8 }, [
      col({ gap: 6, width: 820 }, [
        text('A1 · Customer search', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'One box for the three identifiers staff hold — name, customer reference, an authorised contact. Each result states status and last activity before you open it, so a suspended record is visible without a click. A role card says what Customer Service may do next and what it may not; no filters are offered that the backend cannot honour.',
        ),
      ]),
      col({ gap: 6, width: 820 }, [
        text('A2 · Customer 360', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'The record answers "can they transact now?" before it shows a balance, in one five-fact strip: transactability, KYC, restrictions, service class, wallets. Then identity (masked, with the reason), then relevant activity limited to what this role may read, then permitted next actions with the owner named for everything else. The neutral notice explains that a failed transfer was refused by the per-transaction check, which this view does not evaluate — the distinction that turns a support call around.',
        ),
      ]),
      col({ gap: 6, width: 820 }, [
        text('M1 · The same record at 390px', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'Same four answers in the same order. The rail becomes a four-item sheet, five columns become two rows of facts, and hand-offs stay as named owners rather than buttons that would fail.',
        ),
      ]),
      col({ gap: 8, marginTop: 4, width: 820, padding: 16, backgroundColor: T.mint, borderRadius: T.radius.md }, [
        text('The contract mismatch this design runs into', { fontSize: 13, fontWeight: 700 }),
        text(
          'The existing directory sends search, kycLevel and kycStatus and validates a paged envelope, but the backend whitelists only status/type/page/limit under forbidNonWhitelisted — so search is a 400 — and returns a bare array. Only the synthetic preview server returns the shape the UI expects. A1 is designed for the service the role needs; the audit recommends fixing the API, not the screenshot.',
          { fontSize: 12.5, color: T.ink2, lineHeight: 1.62, width: 788 },
        ),
      ]),
    ]),
    band: [
      { label: 'GRANTS HELD BY CUSTOMER SERVICE', value: '7', note: 'view, wallets, transactions, support case, classes, address, contact methods — no identity documents, no KYC, no lifecycle.' },
      { label: 'WORKSPACES IT CAN OPEN', value: '4 of 38', note: 'dashboard, customers, customer classes, support.' },
      { label: 'SEARCH FIELDS THE API ACCEPTS', value: '0 of 3', note: 'search, kycLevel and kycStatus are all rejected by the DTO whitelist.' },
    ],
    footer: 'Screens A1, A2, M1 in this pack. All three are PROPOSED DESIGN — NOT IMPLEMENTED.',
  });
}

function pageB() {
  return page({
    eyebrowText: 'SCENARIO B · PREPARE ₦50,000.00 FOR AGENT BOLA ADEYEMI',
    title: 'Choose the business, not the identifier — and prepare, never pay',
    lead:
      'The maker flow is four steps: find the Agent, enter the request, review the exact instruction, submit for an independent decision. The design’s job is to make "this creates a request, not a payment" impossible to misread.',
    body: col({ gap: 16, marginTop: 8 }, [
      col({ gap: 6, width: 820 }, [
        text('B1 · Find the Agent', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'Search by business name, reference or verified phone. Six eligibility checks run before an amount is typed — status, capability, wallet attribution, open request, pool, institution policy. The institution-attributed Agent is shown greyed with its reason instead of being offered and refused later.',
        ),
      ]),
      col({ gap: 6, width: 820 }, [
        text('B2 · Prepare the request', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          '₦50,000.00 entered in naira and kobo, sent as 5,000,000 minor units, with the mapping stated on the screen because that is exactly where a decimal error happens. The side panel shows what the approver will see — and refuses to estimate fees or commission, because an estimate that disagrees with the posting is worse than none.',
        ),
      ]),
      col({ gap: 6, width: 820 }, [
        text('B3 · Review, then B4 · Submitted', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'Review shows the instruction the Controller will approve, word for word, and states that the maker cannot approve it. After submission the ladder places the request at step two of four and the approval window is a visible countdown: 900 seconds by default. "No approval, no execution, no cancellation" is said plainly rather than discovered.',
        ),
      ]),
      col({ gap: 8, marginTop: 2, width: 820, padding: 16, backgroundColor: '#FFF4DD', borderRadius: T.radius.md, border: `1px solid ${T.warnLine}` }, [
        text('The mismatch this scenario exposes', { fontSize: 13, fontWeight: 700 }),
        text(
          'The brief names Finance Preparer as the maker. The catalogue gives that role no agent.* function and no route to agents or the approvals inbox; the maker of this governed action is Agent Network Manager. These frames therefore run the maker step for the role that can perform it, and B5 shows the honest denied state a Preparer meets today — with the decision the owner must make: grant the maker function to Preparer, or stop describing the job as Finance.',
          { fontSize: 12.5, color: T.ink2, lineHeight: 1.62, width: 788 },
        ),
      ]),
    ]),
    band: [
      { label: 'AMOUNT, AS ENTERED', value: '₦50,000.00', note: 'naira and kobo, grouped, two decimals.' },
      { label: 'AMOUNT, AS SENT', value: '5,000,000', note: 'minor units (kobo). The mapping is stated on the screen.' },
      { label: 'APPROVAL WINDOW', value: '900 s', note: 'default TTL; bounds 60–86 400 s. Visible to maker and approver.' },
      { label: 'NOTHING MOVES AT SUBMIT', value: 'True', note: 'the request is stored and an approval is opened; no journal is posted.' },
    ],
    footer: 'Screens B1–B5 in this pack. Approval TTL, role split and refusal rules quoted from source at aa6e706.',
  });
}

function pageC() {
  return page({
    eyebrowText: 'SCENARIO C · FINANCE CONTROLLER',
    title: 'Approve is not pay. Execute is.',
    lead:
      'The Controller opens the request, inspects it, approves it, and then executes it as a second, deliberate action. Every screen in this scenario repeats that split in a different shape, because the failure mode is an operator believing an approval moved money.',
    body: col({ gap: 16, marginTop: 8 }, [
      col({ gap: 6, width: 820 }, [
        text('C1 · Approvals inbox', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'One queue for every governed action, grouped by kind. A funding row carries the Agent, the amount, the maker and the remaining decision window — never a bare UUID. Rows the Controller submitted themselves are not listed, and the screen says so. A standing notice states that approving here does not move money.',
        ),
      ]),
      col({ gap: 6, width: 820 }, [
        text('C2 · Request detail', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'The instruction being approved, then what the platform independently verified: eligibility at submission and again now, pool state, maker ≠ checker, request fingerprint, and that no amendment route exists. The right column draws the two steps — approve (active) and execute (locked until step 1) — with the approval expiry stated between them.',
        ),
      ]),
      col({ gap: 6, width: 820 }, [
        text('C3 · Approved — now execute it', { fontSize: 13, fontWeight: 700, color: T.green700 }),
        para(
          'Step 1 is done and nothing has posted. A four-cell timeline shows prepared, approved, executed, posted, with the pending cell highlighted. The execute button carries the amount and the consequence; an irreversible-action notice says there is no reversal route from this screen. "Who acts next" names the Controller now and nobody afterwards.',
        ),
      ]),
      col({ gap: 8, marginTop: 2, width: 820, padding: 16, backgroundColor: T.dangerBg, borderRadius: T.radius.md, border: `1px solid ${T.dangerLine}` }, [
        text('What the source adds that the design must not hide', { fontSize: 13, fontWeight: 700 }),
        text(
          'executeApprovedRequest re-verifies the request hash, the fingerprint and the approval binding, and requires the executing Controller to be the approving one. An expired approval cannot be executed. So the UI has to say: same person, second action, inside a 900-second window — three facts a single "approve & execute" button would erase.',
          { fontSize: 12.5, color: T.ink2, lineHeight: 1.62, width: 788 },
        ),
      ]),
    ]),
    band: [
      { label: 'APPROVALS NEEDED', value: '1', note: 'a single Controller, who must not be the maker.' },
      { label: 'STEPS TO POST', value: '2', note: 'approve, then execute — separate calls, same person.' },
      { label: 'RE-VERIFIED AT EXECUTION', value: '3', note: 'request hash, fingerprint, approval binding.' },
      { label: 'REVERSAL FROM THIS SCREEN', value: 'None', note: 'a correction is a separate governed reversal decided by someone else.' },
    ],
    footer: 'Screens C1–C3 in this pack. Execution guarantees quoted from source at aa6e706.',
  });
}

function pageStates() {
  return page({
    eyebrowText: 'STATES · WHAT HAPPENS WHEN IT DOES NOT GO WELL',
    title: 'Six states, drawn rather than described',
    lead:
      'A flow is only as good as its worst state. Each of these is a real composition using the same tokens, so the operator recognises it as the same product.',
    body: col({ gap: 12, marginTop: 8 }, [
      lead('Loading', 'Skeleton keeps the final column widths, so nothing jumps when data lands. A quiet line says what is being read.', 'STATE'),
      lead('Empty', 'Names what was searched and three concrete next tries, instead of a bare "no results".', 'STATE'),
      lead('Denied', 'Names the owner of the function. Never a disabled form — a disabled field reads as "temporarily broken", which is false.', 'STATE'),
      lead('Validation', 'The error sits under the field it belongs to and names the fix, including the kobo-as-naira trap the minor-units API invites.', 'STATE'),
      lead('Saved', 'Carries the reference to quote, the facts that were stored, and what did not happen ("no money has moved").', 'STATE'),
      lead('Expired', 'The approval window lapsed: nothing posted, the request cannot be executed, the maker prepares a new one. Also covers a failed call — stating whether money moved before anything else.', 'STATE'),
      col({ gap: 6, marginTop: 10, width: 820 }, [
        text('A note on the 52 window.confirm() prompts', { fontSize: 13, fontWeight: 700 }),
        para(
          'Across the current screens there are 52 native confirm dialogs (AgentNetworkScreen 15, AgentFundingPanel 8, NotificationManagementScreen 5, and five more). A browser confirm box cannot show the amount, the Agent, the approval state or the consequence. Every irreversible action in this pack carries its facts in the frame instead.',
        ),
      ]),
    ]),
    band: [
      { label: 'STATES DRAWN', value: '6', note: 'loading, empty, denied, validation, saved, expired — plus a failed-call variant.' },
      { label: 'NATIVE CONFIRM PROMPTS TODAY', value: '52', note: 'across eight screens; none can carry a fact an operator must weigh.' },
      { label: 'DISABLED FORMS IN THIS PACK', value: '0', note: 'a denied state names the owner instead.' },
    ],
    footer: 'State library sheet accompanies this page. All states are PROPOSED DESIGN — NOT IMPLEMENTED.',
  });
}

function pageClose() {
  return page({
    eyebrowText: 'DEPENDENCIES · ASSUMPTIONS · NEXT ACTION',
    title: 'What this direction needs before it can ship',
    lead:
      'The screens are presentational, but four of them rest on reads that do not exist yet. Shipping the UI before the reads would repeat the exact divergence this audit found in customer search.',
    body: col({ gap: 14, marginTop: 8 }, [
      lead('1 · Customer search', 'An endpoint accepting name/reference/contact and returning {items,total} with status, KYC and opened date. Today search is a 400 and the list is a bare array.', 'DEPEND'),
      lead('2 · Agent search', 'Find an Agent by business name, reference or verified phone, with an eligibility projection. The rules exist in the funding service; they are not exposed as a read.', 'DEPEND'),
      lead('3 · Approval surface', 'The approval record must expose its expiry and its link to the request, so the inbox can show a decision window.', 'DEPEND'),
      lead('4 · Fee and commission', 'Either expose a preview, or keep the honest "computed by the posting" that B2 says today.', 'DECIDE'),
      lead('5 · The maker role', 'Grant the funding maker function to Finance Preparer, or keep it with Agent Network Manager and stop calling it Finance. Do not resolve this by widening a grant quietly.', 'DECIDE'),
      lead('6 · Cancel a funding request', 'No cancel route exists; today an expired window is the only exit. Worth a product decision, not a UI trick.', 'DECIDE'),
      col({ gap: 8, marginTop: 8, width: 820, padding: 16, backgroundColor: T.sunken, borderRadius: T.radius.md }, [
        text('Next action', { fontSize: 13, fontWeight: 700 }),
        text(
          'The owner and the coordinating chat compare this direction with MUSE’s independent proposal and select one. Do not begin implementation from this pack: three of the six dependencies above are API reads, and one is a role decision that changes who may prepare money.',
          { fontSize: 12.5, color: T.ink2, lineHeight: 1.62, width: 788 },
        ),
      ]),
    ]),
    band: [
      { label: 'API READS MISSING', value: '3', note: 'customer search, Agent eligibility search, approval expiry — all block B and C.' },
      { label: 'PRODUCT DECISIONS', value: '3', note: 'maker role, fee preview, funding-request cancel.' },
      { label: 'PRODUCT CODE CHANGED', value: 'None', note: 'audit and proposals only; nothing pushed, merged or deployed.' },
    ],
    footer:
      'Audit revision aa6e706907fa42614e6367f40f8ed5daaa89dcfd · no product code, permission, configuration or data was changed · nothing pushed, merged or deployed.',
  });
}

module.exports = { PAGES: [cover, pageHow, pageNav, pageA, shotA, pageB, shotB, pageC, shotC, pageStates, pageClose], PW, PH };
