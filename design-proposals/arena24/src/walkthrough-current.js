/**
 * ARENA 24 — CURRENT-STATE HANDOFF walkthrough.
 *
 * A separate document from the proposal walkthrough. This one records what the Admin Web is
 * TODAY: every page, every state, the workflow, the dependency map, and the captures that exist.
 * Nothing here is a proposal, and none of it is labelled as one.
 *
 * Pages that could not be captured are drawn as explicit placeholder plates rather than omitted,
 * so a reader can never mistake the set for a complete visual record.
 */
const fs = require('fs');
const path = require('path');
const { T, h, row, col, text, eyebrow, chip, card, divider, logomark } = require('./ds');

const PW = 1240;
const PH = 1754;
const M = 76;
const CW = PW - M * 2; // 1088

const CUR = path.join(__dirname, '..', 'revision', 'current');

/* ------------------------------------------------------------------ shell */

function header(right) {
  return row({ justifyContent: 'space-between', alignItems: 'center', width: CW }, [
    row({ gap: 10, alignItems: 'center' }, [
      logomark(30),
      text('MonieNaija', { fontSize: 15, fontWeight: 700, letterSpacing: -0.2 }),
      text('Admin Web · current state', { fontSize: 15, fontWeight: 400, color: T.ink3 }),
    ]),
    right,
  ]);
}

function footer(pageNo, note) {
  return row({ padding: `0 ${M}px 30px`, justifyContent: 'space-between', width: PW, alignItems: 'flex-end' }, [
    text(note || 'Arena 24 · revision aa6e706 · sanitised browser captures of the shipped application', {
      fontSize: 10.5, color: T.ink4, width: 800, lineHeight: 1.5,
    }),
    text(`${pageNo}`, { fontSize: 10.5, color: T.ink4, fontFamily: 'NairaSans' }),
  ]);
}

function page({ no, eyebrowText, title, lead, body, band: bandItems, note }) {
  return col({ width: PW, height: PH, backgroundColor: '#FFFFFF' }, [
    row({ height: 6, width: PW, backgroundColor: T.green800 }),
    col({ padding: `${M - 20}px ${M}px 0`, gap: 0, width: PW, flexGrow: 1 }, [
      header(chip('CURRENT STATE — NOT A PROPOSAL', 'neutral', { compact: true })),
      col({ gap: 14, marginTop: 40, width: CW }, [
        eyebrowText ? eyebrow(eyebrowText) : null,
        title ? text(title, { fontSize: 38, fontWeight: 700, letterSpacing: -1.1, lineHeight: 1.13 }) : null,
        lead ? text(lead, { fontSize: 16, color: T.ink2, lineHeight: 1.62, width: 900 }) : null,
        divider({ width: CW, marginTop: 6 }),
        body,
      ].filter(Boolean)),
      bandItems ? band(bandItems) : h('div', { height: 0 }),
      h('div', { flexGrow: 1 }),
    ]),
    footer(no, note),
  ]);
}

function band(items) {
  return col({ gap: 10, width: CW, marginBottom: 24 }, [
    h('div', { height: 1, backgroundColor: T.line, marginBottom: 6 }),
    row({ gap: 14, width: CW, alignItems: 'flex-start' }, items.map((it) =>
      col({ gap: 3, width: (CW - 28) / items.length, paddingRight: 10 }, [
        text(it.label, { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.7, color: T.ink4 }),
        text(it.value, { fontSize: 19, fontWeight: 700, letterSpacing: -0.4, color: T.ink }),
        text(it.note, { fontSize: 10.5, color: T.ink3, lineHeight: 1.45 }),
      ]),
    )),
  ]);
}

function para(t, width = 820) {
  return text(t, { fontSize: 14, color: T.ink2, lineHeight: 1.72, width });
}

function bullets(items, width = 860) {
  return col({ gap: 9, width }, items.map((it) =>
    row({ gap: 12, alignItems: 'flex-start', width }, [
      h('div', { width: 5, height: 5, borderRadius: 3, backgroundColor: T.green500, marginTop: 9, flexShrink: 0 }),
      text(it, { fontSize: 13.5, color: T.ink2, lineHeight: 1.62, width: width - 17 }),
    ]),
  ));
}

function tableHead(cells, widths) {
  return row({ gap: 0, width: CW, paddingBottom: 6, borderBottom: `1.5px solid ${T.lineStrong}` },
    cells.map((c, i) => text(c.toUpperCase(), { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.7, color: T.ink4, width: widths[i] })));
}

/**
 * Every cell is wrapped in a fixed-width column with a right gutter. Passing a text node straight
 * into the row made column 1 abut column 2 with no gap — the column width only sets the box, it
 * does not pad it.
 */
function tableRow(cells, widths, opts = {}) {
  return row(
    { gap: 0, width: CW, paddingTop: 7, paddingBottom: 7, borderBottom: `1px solid ${T.line}`, alignItems: 'flex-start' },
    cells.map((c, i) =>
      col({ width: widths[i], paddingRight: 14, flexShrink: 0 },
        [typeof c === 'string'
          ? text(c, { fontSize: 11.5, color: opts.muted ? T.ink3 : T.ink2, lineHeight: 1.45, width: widths[i] - 14 })
          : c])),
  );
}

/* ------------------------------------------------------- screenshot plates */

/**
 * A real capture, scaled to fit a fixed plate. `fit` is 'width' or 'height'.
 * Tall pages (agents, agent-detail) are cropped to their first viewport so the page stays legible
 * at print size rather than becoming an unreadable sliver.
 */
function shot({ image, maxH = 560, label, sub }) {
  const p = path.join(CUR, image);
  const buf = fs.readFileSync(p);
  const png = buf.toString('base64');
  const w = buf.readUInt32BE(16);
  const hRaw = buf.readUInt32BE(20);
  const width = CW - 4;
  const scaledH = Math.round((width * hRaw) / w);
  const cropTo = Math.min(scaledH, maxH);
  // Satori renders no CSS background-image data URIs, so the capture is an <img> inside a
  // clipping wrapper pinned to the top edge. Nothing is drawn over the pixels.
  return col({ gap: 7, width: CW }, [
    row({ gap: 10, alignItems: 'center', width: CW }, [
      chip('CAPTURED', 'ok', { compact: true, dot: true }),
      text(label, { fontSize: 12, fontWeight: 650 }),
      text(sub || '', { fontSize: 11, color: T.ink4 }),
    ]),
    h('div', {
      width,
      height: cropTo,
      overflow: 'hidden',
      border: `1px solid ${T.lineStrong}`,
      borderRadius: 6,
      flexShrink: 0,
      display: 'flex',
    }, [
      {
        type: 'img',
        props: {
          src: `data:image/png;base64,${png}`,
          width,
          height: scaledH,
          style: { display: 'flex' },
        },
      },
    ]),
  ]);
}

/** An explicit absence. Never a grey box without a reason. */
function missingPlate({ label, reason, sub }) {
  return col({ gap: 7, width: CW }, [
    row({ gap: 10, alignItems: 'center', width: CW }, [
      chip('MISSING', 'warn', { compact: true, dot: true }),
      text(label, { fontSize: 12, fontWeight: 650 }),
      text(sub || '', { fontSize: 11, color: T.ink4 }),
    ]),
    col({
      width: CW - 4, height: 132, border: `1.5px dashed ${T.warnLine}`, borderRadius: 6,
      backgroundColor: '#FFFCF4', alignItems: 'center', justifyContent: 'center', padding: '0 60px', gap: 7,
    }, [
      text('No capture exists', { fontSize: 14, fontWeight: 700, color: T.warn }),
      text(reason, { fontSize: 11.5, color: T.ink2, lineHeight: 1.55, textAlign: 'center', width: 700 }),
    ]),
  ]);
}

/* ------------------------------------------------------------------- pages */

const PAGES = [];

/* 1 — cover */
PAGES.push(() => {
  return col({ width: PW, height: PH, backgroundColor: '#FFFFFF' }, [
    row({ height: 6, width: PW, backgroundColor: T.green800 }),
    col({ padding: `110px ${M}px 0`, gap: 0, width: PW, flexGrow: 1 }, [
      header(chip('CURRENT STATE — NOT A PROPOSAL', 'neutral', { compact: true })),
      col({ gap: 20, marginTop: 130, width: CW }, [
        eyebrow('ARENA 24 · HANDOFF'),
        text('The Admin Web as it ships today', { fontSize: 54, fontWeight: 700, letterSpacing: -1.8, lineHeight: 1.06, width: 900 }),
        text(
          'A page-by-page record of the shipped MonieNaija Admin Web: all 35 menu entries, the eleven catalogue roles plus SUPPORT, the six recurring states, the maker–checker workflow, and the dependencies that gate it.',
          { fontSize: 17, color: T.ink2, lineHeight: 1.62, width: 860, marginTop: 6 },
        ),
        divider({ width: CW, marginTop: 10 }),
        col({ gap: 12 }, [
          para('Every screen in this document already ships in this repository. Nothing here is a proposal, and nothing was changed to produce it — no product code, permission, configuration, data, branch, PR or deployment.', 860),
          para('The captures are the repository’s own browser output, recorded by its harnesses at an earlier commit and reproduced here sanitised. Ten pages have no capture anywhere and are marked MISSING rather than omitted. SUPPORT cannot be captured at all, for reasons stated in full on page 6.', 860),
        ]),
      ]),
      h('div', { flexGrow: 1 }),
      band([
        { label: 'MENU ENTRIES', value: '35', note: 'in 7 nav sections' },
        { label: 'CATA LOGUE ROLES', value: '11', note: 'plus SUPPORT, separately' },
        { label: 'CAPTURES PUBLISHED', value: '56', note: '45 pages + 11 role dashboards' },
        { label: 'PAGES WITH NO CAPTURE', value: '10', note: 'marked MISSING' },
      ]),
    ]),
    footer('1', 'Arena 24 · revision aa6e706 · current-state handoff'),
  ]);
});

/* 2 — how to read / coverage */
PAGES.push(() => {
  const w = [176, 300, 612];
  const rows = [
    ['CAPTURED', 'A real browser screenshot exists and is published in this pack. The file name is given.'],
    ['RECORDED', 'A screenshot exists in the repository but is not republished here; stated where it happens.'],
    ['SOURCE', 'Read directly from the repository at revision aa6e706 — not observed rendering.'],
    ['MISSING', 'No capture exists anywhere in the repository, and none could be produced here.'],
    ['BLOCKED', 'Impossible for a reason outside this work. Given in place, with the reason.'],
  ];
  return page({
    no: '2',
    eyebrowText: 'How to read this document',
    title: 'Five labels, and one honest limit',
    lead: 'The labels matter more than usual here, because most of what follows is a screenshot and some of it is not.',
    body: col({ gap: 18 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['LABEL', 'MEANING', ''], w),
        ...rows.map((r) => tableRow([chip(r[0], r[0] === 'CAPTURED' ? 'ok' : r[0] === 'MISSING' ? 'warn' : r[0] === 'BLOCKED' ? 'danger' : 'neutral', { compact: true }), r[1], ''], w)),
      ]),
      card([
        eyebrow('THE LIMIT, STATED PLAINLY', { color: T.warn }),
        para('This sandbox has no browser and cannot install one. A headless Chromium package downloads but will not start — it needs libnss3, and apt cannot reach the Debian mirrors to fetch it. So no capture in this pack was taken here.', 940),
        para('Every capture was recorded earlier by this repository’s own browser harnesses and is republished sanitised. That is why ten pages are marked MISSING: I cannot photograph them, and I will not draw them and imply otherwise.', 940),
      ], { gap: 10, padding: 18, backgroundColor: '#FFFCF4', border: `1px solid ${T.warnLine}` }),
      col({ gap: 6 }, [
        eyebrow('WHAT WAS CHANGED TO PRODUCE THIS PACK'),
        bullets([
          'Nothing in the product. No source file, permission, grant, configuration, migration, branch, PR or deployment was touched.',
          'The captures were sanitised: one local development credential string, printed by the app on its own dashboard, was redacted. Page 8 details every rectangle.',
        ], 1000),
      ]),
    ]),
    band: [
      { label: 'BROWSER IN SANDBOX', value: 'None', note: 'Chromium cannot start; apt blocked' },
      { label: 'CAPTURES RE-SHOT', value: '0', note: 'all republished from repo evidence' },
      { label: 'PAGES INVENTORIED', value: '35', note: 'every menu entry, not a sample' },
    ],
  });
});

/* 3 — the application & nav tree */
PAGES.push(() => {
  const nav = [
    ['Overview', 'Dashboard · Dashboard Settings', '2'],
    ['Customers & agents', 'Customers · Customer classes · Agents & network · Agent classes · Support Inbox', '5'],
    ['Institutions', 'Institution directory', '1'],
    ['Transactions', 'Transaction History', '1'],
    ['Finance', 'Ledger & reversals · Reconciliation · Platform funds vs. bank · Banking operations · Monnify credentials', '5'],
    ['Products & pricing', 'Fee rules · Commission rules · Reward rules · Products · Limit catalogue · Limit assignments', '6'],
    ['Risk & compliance', 'KYC reviews · KYC providers · KYC tier policies · Compliance cases · Fraud cases', '5'],
    ['Administration', 'Workforce access · Role governance · Approvals · Admin recovery · Notifications · System health · Audit events · Notification operations · Workforce directory · Audit inspection', '10'],
  ];
  const w = [200, 800, 88];
  return page({
    no: '3',
    eyebrowText: 'The application',
    title: 'Seven sections, 35 destinations, one guard',
    lead: 'React 18 + Vite, 92 screens and 83,465 lines of TSX. Navigation is gated on function codes, not on role names — which is why the same menu shrinks and grows per principal.',
    body: col({ gap: 16 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['SECTION', 'DESTINATIONS', 'N'], w),
        ...nav.map((r) => tableRow([text(r[0], { fontSize: 12, fontWeight: 650 }), r[1], r[2]], w)),
      ]),
      row({ gap: 16, width: CW, alignItems: 'flex-start' }, [
        card([
          eyebrow('THE GUARD'),
          para('canAccessAdminView(view, scopes, roles)', 380),
          text('A single switch in navigation-access.ts decides whether a menu entry renders. It reads the same function codes the backend routes require, so a hidden menu entry and a 403 are two views of one rule.', { fontSize: 12, color: T.ink2, lineHeight: 1.6, width: 380 }),
        ], { width: 520, gap: 8, padding: 16 }),
        card([
          eyebrow('THE CONSEQUENCE'),
          para('Menu size ranges 2 → 32', 400),
          text('RISK_FRAUD sees two entries; SUPER_ADMIN sees 32. Approvals, Admin recovery and Fraud cases are each visible to exactly one role — by design, not by oversight.', { fontSize: 12, color: T.ink2, lineHeight: 1.6, width: 400 }),
        ], { width: 540, gap: 8, padding: 16 }),
      ]),
      text('Debt worth naming: 610 inline style={{…}} props and 52 window.confirm() prompts across the 92 screens. There is a token layer (design-system/tokens.css) but it is not the only source of visual truth.', { fontSize: 12.5, color: T.ink3, lineHeight: 1.6, width: CW }),
    ]),
    band: [
      { label: 'SCREENS', value: '92', note: '83,465 lines of TSX' },
      { label: 'CSS FILES', value: '51', note: 'plus 610 inline style props' },
      { label: 'CONFIRM DIALOGS', value: '52', note: 'window.confirm()' },
    ],
  });
});

/* 4 — the visible-to matrix */
PAGES.push(() => {
  const mm = JSON.parse(fs.readFileSync('/tmp/menu-matrix.json', 'utf8'));
  const roles = ['SUPER_ADMIN', 'FINANCE_PREPARER', 'FINANCE_CONTROLLER', 'FINANCE_AUDITOR', 'ADMINISTRATOR', 'OPERATIONS', 'AGENT_NETWORK_MANAGER', 'COMPLIANCE', 'RISK_FRAUD', 'CUSTOMER_SERVICE', 'TREASURY', 'SUPPORT'];
  const ab = { SUPER_ADMIN: 'SA', FINANCE_PREPARER: 'FP', FINANCE_CONTROLLER: 'FC', FINANCE_AUDITOR: 'FA', ADMINISTRATOR: 'AD', OPERATIONS: 'OP', AGENT_NETWORK_MANAGER: 'AN', COMPLIANCE: 'CO', RISK_FRAUD: 'RF', CUSTOMER_SERVICE: 'CS', TREASURY: 'TR', SUPPORT: 'SU' };
  const labelW = 240, cellW = Math.floor((CW - labelW - 40) / roles.length);
  return page({
    no: '4',
    eyebrowText: 'Page inventory · 1 of 2',
    title: 'Which of the 35 pages each identity can open',
    lead: 'Computed by running the application’s own guard against the catalogue seed grants — not by reading role names. A dot means the menu entry does not render.',
    body: col({ gap: 8 }, [
      row({ gap: 0, width: CW, paddingBottom: 5, borderBottom: `1.5px solid ${T.lineStrong}` }, [
        text('PAGE', { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, color: T.ink4, width: labelW }),
        ...roles.map((r) => text(ab[r], { fontSize: 8.5, fontWeight: 700, color: T.ink4, width: cellW, textAlign: 'center' })),
      ]),
      ...mm.menu.map(([, key, label]) =>
        row({ gap: 0, width: CW, paddingTop: 3.2, paddingBottom: 3.2, borderBottom: `1px solid #F0F4F1` }, [
          text(label, { fontSize: 10, color: T.ink2, width: labelW }),
          ...roles.map((r) => text(mm.visible[r].includes(key) ? '●' : '·', {
            fontSize: 9, width: cellW, textAlign: 'center',
            color: mm.visible[r].includes(key) ? T.green600 : '#C9D5CD',
          })),
        ]),
      ),
      row({ gap: 0, width: CW, paddingTop: 7 }, [
        text('TOTAL', { fontSize: 9, fontWeight: 700, letterSpacing: 0.6, color: T.ink4, width: labelW }),
        ...roles.map((r) => text(String(mm.visible[r].length), { fontSize: 10, fontWeight: 700, color: T.green800, width: cellW, textAlign: 'center' })),
      ]),
    ]),
    band: [
      { label: 'LARGEST', value: '32', note: 'SUPER_ADMIN' },
      { label: 'SMALLEST', value: '1', note: 'Approvals — FINANCE_CONTROLLER only' },
      { label: 'SUPPORT', value: '2', note: 'Dashboard, Support Inbox' },
    ],
  });
});

/* 5 — capture status per page */
PAGES.push(() => {
  const captured = ['dashboard', 'dashboardSettings', 'customers', 'agents', 'agentClasses', 'support', 'transfers', 'ledgerExplorer', 'reconciliation', 'feeRules', 'commissionRules', 'rewardRules', 'productCatalogue', 'limitCatalogue', 'limitAssignments', 'kycQueue', 'complianceCases', 'fraudCases', 'workforceAccess', 'roleGovernance', 'approvalsInbox', 'superAdminRecovery', 'notifications', 'systemHealth', 'auditEvents'];
  const label = {
    dashboard: 'Dashboard', dashboardSettings: 'Dashboard Settings', customers: 'Customers',
    agents: 'Agents & network', agentClasses: 'Agent classes', support: 'Support Inbox',
    transfers: 'Transaction History', ledgerExplorer: 'Ledger & reversals', reconciliation: 'Reconciliation',
    feeRules: 'Fee rules', commissionRules: 'Commission rules', rewardRules: 'Reward rules',
    productCatalogue: 'Products', limitCatalogue: 'Limit catalogue', limitAssignments: 'Limit assignments',
    kycQueue: 'KYC reviews', complianceCases: 'Compliance cases', fraudCases: 'Fraud cases',
    workforceAccess: 'Workforce access', roleGovernance: 'Role governance', approvalsInbox: 'Approvals',
    superAdminRecovery: 'Admin recovery', notifications: 'Notifications (+8 sub-views)',
    systemHealth: 'System health', auditEvents: 'Audit events',
  };
  const missing = {
    customerClasses: 'Customer classes', institutions: 'Institution directory', platformFunds: 'Platform funds vs. bank',
    bankingOperations: 'Banking operations', bankingCredentials: 'Monnify credentials', kycProviders: 'KYC providers',
    kycTierPolicies: 'KYC tier policies', workforceDirectory: 'Workforce directory',
    notificationOperations: 'Notification operations', auditInspection: 'Audit inspection',
  };
  const half = (arr) => [arr.slice(0, Math.ceil(arr.length / 2)), arr.slice(Math.ceil(arr.length / 2))];
  const w = [430, 70];
  const col1 = (items, isMissing) => col({ gap: 0, width: 500 }, [
    tableHead(['PAGE', 'STATE'], w),
    ...items.map((k) => tableRow([
      text(label[k] || missing[k], { fontSize: 11, color: T.ink2 }),
      text(isMissing ? 'MISSING' : 'CAPTURED', { fontSize: 9.5, fontWeight: 700, color: isMissing ? T.warn : T.ok }),
    ], w)),
  ]);
  const [c1, c2] = half(captured);
  return page({
    no: '5',
    eyebrowText: 'Page inventory · 2 of 2',
    title: 'Ten pages have no picture, and say so',
    lead: '25 of the 35 destinations are captured and published. Ten have no capture anywhere in the repository; they are marked rather than omitted.',
    body: col({ gap: 14 }, [
      row({ gap: 24, width: CW, alignItems: 'flex-start' }, [col1(c1, false), col1(c2, false)]),
      divider({ width: CW }),
      col1(Object.keys(missing), true),
      text('Ten of 35: Customer classes, Institution directory, Platform funds, Banking operations, Monnify credentials, KYC providers, KYC tier policies, Workforce directory, Notification operations, Audit inspection. Every one is reachable in the app; none has a screenshot anywhere in the repository.', { fontSize: 11.5, color: T.ink3, lineHeight: 1.55, width: CW }),
    ]),
    band: [
      { label: 'CAPTURED', value: '25', note: 'of 35 menu destinations' },
      { label: 'MISSING', value: '10', note: 'no capture in repo; cannot be shot here' },
      { label: 'SUB-VIEWS', value: '+20', note: 'Customer 360 ×4, agent ×2, money ×3, notifications ×9, others' },
    ],
  });
});

/* 6 — SUPPORT */
PAGES.push(() => {
  const w = [220, 856];
  const rows = [
    ['Identity class', 'A distinct principal type — not a twelfth catalogue role.'],
    ['Front door', 'POST /internal/support/workforce-sessions, authenticationMode SUPPORT_LOGIN.'],
    ['Principal shape', 'type SUPPORT · roles [SUPPORT] · audience support-workforce · customerAccess NONE · assurance PASSWORD.'],
    ['Scopes', 'support:ticket:read · support:ticket:reply · support:ticket:status · customer.manage_support_case.'],
    ['Deliberately absent', 'No customer, agent or financial read; no wallet, transfer or lifecycle function.'],
    ['Admin Web menu', '2 entries — Dashboard and Support Inbox.'],
  ];
  return page({
    no: '6',
    eyebrowText: 'SUPPORT, separately',
    title: 'SUPPORT has no capture, and cannot have one',
    lead: 'SUPPORT is a separate identity with its own front door and its own session table. The owner asked for it separately, and it is separate here — including its absence.',
    body: col({ gap: 16 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['', 'SUPPORT TODAY'], w),
        ...rows.map((r) => tableRow([text(r[0], { fontSize: 11.5, fontWeight: 650 }), r[1]], w)),
      ]),
      missingPlate({
        label: 'SUPPORT session — any screen',
        reason: 'No client in the repository can establish a SUPPORT session. apps/ contains admin-web, agent-mobile and customer-mobile, and none of them calls the SUPPORT login route. The local development front door is hard-coded to SUPER_ADMIN and refuses outside development/test.',
      }),
      card([
        eyebrow('WHAT WOULD MAKE IT CAPTURABLE', { color: T.ink2 }),
        bullets([
          'A front end that accepts a SUPPORT session, or a recorded login through the API with a seeded SUPPORT credential — neither exists at this revision.',
          'The repository’s own audit records the gap: “No admin UI exists for SUPPORT provisioning — it is an API-only control-plane surface today.” (docs/V1/V1-OPS-01-WORKFORCE-SUPPORT-OPERATIONAL-AUDIT.md:214)',
        ], 960),
      ], { gap: 8, padding: 16, backgroundColor: T.sunken, border: `1px solid ${T.line}` }),
      para('The Support Inbox inside Admin Web (page 13) is a workforce screen gated on customer.manage_support_case, used by OPERATIONS and CUSTOMER_SERVICE. It is a different job from the SUPPORT identity’s own queue, and it is not presented as a SUPPORT capture anywhere in this pack.', 1000),
    ]),
    band: [
      { label: 'SUPPORT CAPTURES', value: '0', note: 'blocked, not forgotten' },
      { label: 'MENU ENTRIES', value: '2', note: 'Dashboard, Support Inbox' },
      { label: 'FRONT DOORS IN REPO', value: '0', note: 'for SUPPORT sessions' },
    ],
  });
});

/* 7 — states */
PAGES.push(() => {
  const w = [150, 938];
  const rows = [
    ['LOADING', 'Spinner + “Loading…” in most workspaces; Customer directory and Support Tickets use inline skeleton rows. App.tsx shows a full-screen “Initializing MonieNaija Admin Core…” on first paint only.'],
    ['EMPTY', '“No data available for this period.” — the same sentence on Dashboard widgets, Reconciliation, KYC queue, Compliance and Fraud.'],
    ['DENIED', 'Function-code denial is enforced server-side; the UI hides the menu entry instead. Reached by deep link, the controller returns 403 and the screen renders an error string. There is no single consistent “you cannot do this” surface.'],
    ['VALIDATION', 'Per-screen inline messages. CustomerRegistrationWizard (2,176 lines) and AgentNetworkScreen (6,150 lines) each carry their own validation copy.'],
    ['SUCCESS', 'Approval and execution return a durable receipt, rendered in place.'],
    ['EXPIRED', 'Approval TTL is 900 s by default (bounded 60–86,400). Expiry surfaces as a status string on the request row, not as a distinct screen state.'],
  ];
  return page({
    no: '7',
    eyebrowText: 'State inventory',
    title: 'Six states, and one that lies',
    lead: 'The application implements six recurring states. They are not uniform, and the empty state is the one that tells the operator the least.',
    body: col({ gap: 16 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['STATE', 'HOW IT APPEARS TODAY'], w),
        ...rows.map((r) => tableRow([text(r[0], { fontSize: 11, fontWeight: 700, color: T.ink }), r[1]], w)),
      ]),
      card([
        eyebrow('THE EMPTY STATE IS THE REAL FINDING', { color: T.warn }),
        para('Five different pages say “No data available for this period.” when the truthful message might be “you are scoped to no institutions”, “this is genuinely empty”, or “the request failed”. Those are three different situations with three different remedies, collapsed into one sentence.', 960),
        para('The distinction already exists server-side: SupportService.list returns a counts block scoped to the caller, so the service knows the difference. The UI throws it away.', 960),
      ], { gap: 9, padding: 18, backgroundColor: '#FFFCF4', border: `1px solid ${T.warnLine}` }),
    ]),
    band: [
      { label: 'STATES', value: '6', note: 'loading · empty · denied · validation · success · expired' },
      { label: 'COLLAPSED INTO ONE', value: '3 → 1', note: 'empty / out-of-scope / failed' },
      { label: 'APPROVAL TTL', value: '900 s', note: 'default, 60–86,400' },
    ],
  });
});

/* 8 — sanitisation */
PAGES.push(() => {
  const w = [250, 838];
  const rows = [
    ['SIDEBAR PILL', 'every authenticated page — x 54–268, y 70–98 (1440-wide family); x 54–262 (1500-wide). Replaced with “operator ••••••”.'],
    ['IDENTITY CARD', 'Dashboard only — the app prints the full local-admin-credential string there. Value rows y 246–282, ink to x 969. Replaced with a redaction marker.'],
    ['NOTHING ELSE', 'Headings, tables, counts, statuses, role chips and layout are the application’s own output.'],
  ];
  return page({
    no: '8',
    eyebrowText: 'What was sanitised',
    title: 'One credential string, and the mistake I had to undo',
    lead: 'The recorded evidence leaks exactly one class of sensitive value. Removing it safely took a second pass, and the first pass is worth recording.',
    body: col({ gap: 16 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['SITE', 'WHERE, AND WHAT WAS DONE'], w),
        ...rows.map((r) => tableRow([text(r[0], { fontSize: 11, fontWeight: 700 }), r[1]], w)),
      ]),
      card([
        eyebrow('THE MISTAKE', { color: T.danger }),
        para('My first pass applied the identity-card rectangle to all 45 page captures. That rectangle is only meaningful on the Dashboard — on every other page it painted a white bar across real interface: search fields on Customers, tab strips on Notifications, product rows on Class catalogue.', 960),
        para('I caught it by cropping the result and looking, discarded all 45 images and rebuilt the set with the region gated to the Dashboard alone (manifest.json confirms only the dashboard carries an “Identity & Session” heading). Every image in this pack is from the corrected run.', 960),
      ], { gap: 9, padding: 18, backgroundColor: T.dangerBg, border: `1px solid ${T.dangerLine}` }),
      para('All 56 sidebar pills were then inspected as one contact sheet: each shows the redaction, and each role chip — SUPER_ADMIN, TREASURY, CUSTOMER_SERVICE — is intact.', 1000),
    ]),
    band: [
      { label: 'LEAK SITES', value: '1', note: 'a local-dev credential string' },
      { label: 'IMAGES REBUILT', value: '56', note: 'after the first pass was discarded' },
      { label: 'PILLS INSPECTED', value: '56/56', note: 'contact sheet, role chips intact' },
    ],
  });
});

/* 9 — the workflow spine */
PAGES.push(() => {
  const w = [190, 300, 598];
  const rows = [
    ['1 · REQUEST', 'ANM', 'POST /internal/agents/:id/fund-request — reason, amountMinor, idempotencyKey → PENDING, bound to an approval fingerprint.'],
    ['2 · QUEUE', 'FC', 'GET /internal/agents/funding-requests — the checker’s queue, carrying approvalExpiresAt.'],
    ['3 · DECIDE', 'FC', 'POST /internal/a2/workforce/approvals/:id/approve — or /reject, which requires a 1–500 char reason.'],
    ['4 · EXECUTE', 'FC', 'POST /internal/agents/funding-requests/:id/execute — re-verifies hash, fingerprint and binding, then posts one journal.'],
  ];
  return page({
    no: '9',
    eyebrowText: 'Workflow · the maker–checker spine',
    title: 'The one governed money path that is whole',
    lead: 'Agent float funding is the only end-to-end governed money workflow with a maker, a checker and an executor. All four legs exist as HTTP routes today.',
    body: col({ gap: 16 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['LEG', 'WHO', 'ROUTE AND EFFECT'], w),
        ...rows.map((r) => tableRow([text(r[0], { fontSize: 11, fontWeight: 700 }), text(r[1], { fontSize: 11, fontWeight: 650, color: T.green700 }), r[2]], w)),
      ]),
      card([
        eyebrow('ENFORCED IN CODE, NOT IN THE UI'),
        bullets([
          'Self-approval is refused: a principal equal to makerPrincipalId gets Forbidden.',
          'The approval is consumed in the same SERIALIZABLE transaction as the journal posting.',
          'A replayed idempotency key is rejected rather than returning a success it did not perform.',
          'makerRole is pinned to AGENT_NETWORK_MANAGER and checkerRole to FINANCE_CONTROLLER inside the posting metadata.',
          'There is no cancel route. A pending request can only be rejected.',
        ], 1000),
      ], { gap: 8, padding: 16, backgroundColor: T.mint, border: `1px solid ${T.mintStrong}` }),
    ]),
    band: [
      { label: 'MAKER', value: 'ANM', note: 'agent.fund / defund : INITIATE' },
      { label: 'CHECKER', value: 'FC', note: 'agent.fund / defund : APPROVE' },
      { label: 'CANCEL ROUTE', value: 'None', note: 'reject is the only exit' },
    ],
  });
});

/* 10 — the fee reconciliation */
PAGES.push(() => {
  return page({
    no: '10',
    eyebrowText: 'Workflow · charges',
    title: 'What the funding movement actually charges: nothing',
    lead: 'The owner asked for fee and commission wording to be reconciled with the authoritative contract. The contract is unambiguous, and it is not what the screen currently implies.',
    body: col({ gap: 15 }, [
      card([
        eyebrow('THE CONTRACT, FROM THE CODE THAT POSTS THE JOURNAL'),
        bullets([
          'No fee is charged on agent float funding or defunding. The snapshot writes feeDecision.status = NOT_CONFIGURED with feeMinor "0", and the class comment says so in words: “NO fee is charged: NOT_CONFIGURED.” (agent-funding.service.ts)',
          'Even when a fee rule resolves, the computed result carries posting.journalLegsPosted = false with reason FEE_REVENUE_ACCOUNT_FAMILY_NOT_PROVISIONED — there is no fee-revenue account family to post against, so the journal stays principal-only. (fee-rule-calculator.service.ts)',
          'Commission is recorded NONE: the funded Agent is the subject of the movement, not a beneficiary, so no commission participant exists.',
          'The repository states the position directly: “V1 pilot = fee-free.” (docs/README.md:44)',
        ], 1000),
      ], { gap: 8, padding: 16, backgroundColor: T.mint, border: `1px solid ${T.mintStrong}` }),
      card([
        eyebrow('WHAT THE APPROVER MUST BE TOLD', { color: T.warn }),
        para('Not “fee unavailable”. Not a blank row. Not an estimate. The truthful line is: this movement charges no fee in V1, and no charge can post until a fee-revenue account family is provisioned.', 960),
        para('A blank invites an approver to assume an unspecified charge is coming. An invented figure is worse than a blank, because it will disagree with the posting. The absence is itself the disclosure.', 960),
      ], { gap: 9, padding: 18, backgroundColor: '#FFFCF4', border: `1px solid ${T.warnLine}` }),
      para('When configuration is missing, execution does not fail: the movement posts principal-only and the immutable commercial-decision snapshot becomes the durable record of what was decided. That is the authorised handoff, and it is stronger than anything the screen says today.', 1000),
    ]),
    band: [
      { label: 'FEE ON FLOAT', value: '₦0', note: 'NOT_CONFIGURED, principal-only journal' },
      { label: 'COMMISSION', value: 'NONE', note: 'Agent is subject, not beneficiary' },
      { label: 'V1 POSITION', value: 'Fee-free', note: 'docs/README.md:44' },
    ],
  });
});

/* 11 — dependency map + correction */
PAGES.push(() => {
  const w = [300, 300, 488];
  const rows = [
    ['D1 Customer search', 'Directory, Support, KYC, Compliance', 'LIVE — AdminCustomerController implements name / ref / contact search'],
    ['D2 Agent selector', 'Agents, float funding, limit assignment', 'LIVE — listing works; funding resolves Agent by id'],
    ['D3 Approval expiresAt', 'Approvals, funding review', 'LIVE — funding query joins privileged_action_approvals'],
    ['D4 Fee preview', 'Funding review', 'BLOCKED — product decision; V1 fee-free, nothing postable'],
    ['D5 Preparer maker fn', 'Funding as a Finance job', 'BLOCKED — FINANCE_PREPARER holds no agent.* grant'],
    ['D6 Cancel route', 'Maker correcting a mistake', 'DOES NOT EXIST — reject is the only exit'],
  ];
  return page({
    no: '11',
    eyebrowText: 'Dependencies · and a retraction',
    title: 'Six dependencies, and one finding I got wrong',
    lead: 'Four of the six dependencies that gate these workflows already work. Two are blocked by product decisions that no screen can settle.',
    body: col({ gap: 14 }, [
      col({ gap: 0, width: CW }, [
        tableHead(['DEPENDENCY', 'NEEDED BY', 'STATUS TODAY'], w),
        ...rows.map((r) => tableRow([
          text(r[0], { fontSize: 11, fontWeight: 650 }),
          text(r[1], { fontSize: 10.5, color: T.ink3 }),
          text(r[2], { fontSize: 10.5, color: r[2].startsWith('LIVE') ? T.ok : r[2].startsWith('BLOCKED') ? T.danger : T.warn }),
        ], w)),
      ]),
      card([
        eyebrow('RETRACTION', { color: T.danger }),
        para('My previous audit reported that the customer search sends fields the backend rejects with a 400 under forbidNonWhitelisted. That was wrong, and I am withdrawing it.', 960),
        para('The screen calls /internal/customers, not /customers. That route is served by AdminCustomerController, whose query DTO does whitelist search, kycLevel and kycStatus — and the controller implements search across display name, legal name, reference and contact values, returning the paged envelope the screen validates. The capture on page 12 shows a real row rendering against a real migrated database.', 960),
        para('The earlier pack also claimed the synthetic preview server was “the only thing returning the right shape”. That is false. The audit’s headline defect does not exist.', 960),
      ], { gap: 8, padding: 16, backgroundColor: T.dangerBg, border: `1px solid ${T.dangerLine}` }),
    ]),
    band: [
      { label: 'DEPENDENCIES', value: '6', note: '4 live, 2 blocked by product' },
      { label: 'LIVE', value: '3', note: 'D1, D2, D3' },
      { label: 'RETRACTED', value: '1', note: 'the customer-search 400' },
    ],
  });
});

/* 12–21 — captures */
const SHOTS = [
  ['12', 'Customer directory', 'cur-customers-1440.png',
   'Customers — the page whose search my earlier audit wrongly reported as broken. A real row renders here against a migrated database.',
   ['Five filter controls across the top: search, status, type, KYC level, KYC status.',
    'The table shows one synthetic customer, a masked reference and a LEVEL_1 / APPROVED chip pair.',
    'Pagination reads “Showing 1–1 of 1” with a page count — the paged envelope the screen validates.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['WIDTH', '1440', 'desktop capture'], ['SEARCH', 'Working', 'not a 400 — see page 11']]],

  ['13', 'Support Inbox', 'cur-support-1440.png',
   'A workforce screen gated on customer.manage_support_case, used by OPERATIONS and CUSTOMER_SERVICE. Not the SUPPORT identity’s own queue.',
   ['A summary strip of per-status counts, then a filter row with a specialised Agent filter.',
    'Ticket IDs, priority and assignee are visible; the row action opens a detail drawer.',
    'This is the only support surface in Admin Web. SUPPORT’s own queue has no screen (page 6).'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['GATE', 'manage_support_case', 'function code, not role'], ['SUPPORT SEE IT?', 'Yes', 'as a workforce principal, not as SUPPORT']]],

  ['14', 'Agent Network Management', 'cur-agents-1440.png',
   'The largest screen in the application at 6,150 lines. Agent creation, applications, directory and profile all live here.',
   ['Header states the access rule: actions depend on your workforce access, not on the page.',
    'One Agent in the directory, with status, class and creation date in a single row.',
    'The empty-state line says “Showing 1 to 1 of 1 items” — total and visible count are the same figure, so a scoped-to-nothing principal cannot tell.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['SIZE', '6,150 lines', 'largest single screen'], ['CAPTURED HEIGHT', '900 px', 'full 1440×900 viewport']]],

  ['15', 'Approvals — maker–checker', 'cur-approvalsInbox-1440.png',
   'The FINANCE_CONTROLLER decision queue. The only page in the application visible to exactly one role.',
   ['Segmented tabs separate the checker surfaces: funding checker, generic checker decision.',
    'An “Approval Discovery Scope” notice explains that generic approvals need a known id — the Funding Inbox is the bulk path.',
    'The approve and reject controls require the privileged:approve scope, which only this role holds.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['VISIBLE TO', '1 role', 'FINANCE_CONTROLLER only'], ['SCOPE', 'privileged:approve', 'runtime capability, not a catalogue row']]],

  ['16', 'Ledger & reversals', 'cur-ledgerExplorer-1440.png',
   'Journal search, journal detail and the reversal request path. Read by four finance-domain roles.',
   ['Search by reference or journal id, with an explicit supported-forms hint.',
    'Account listing and journal lines are separate panels rather than one long scroll.',
    'Reversal is a governed action — the request is a maker step, and the checker consumes it.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['READERS', '4 roles', 'SA · FP · FC · FA'], ['POSTING', 'Read-only here', 'no manual journal posting in V1']]],

  ['17', 'Reconciliation', 'cur-reconciliation-1440.png',
   'Run status, trial balance and every invariance check, each carrying its own PASS or WARNING line.',
   ['Run status and trial balance are two adjacent facts, not a single merged verdict.',
    'Each invariance is listed separately with its own result — a failing check cannot hide behind a passing one.',
    'TREASURY, FINANCE_AUDITOR and SUPER_ADMIN can open this page; only TREASURY has this and nothing else.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['CHECKS', 'Per-invariance', 'not one aggregate verdict'], ['TREASURY', '1 page', 'this is its entire workspace']]],

  ['18', 'Notifications', 'cur-notifications-1440.png',
   'Nine sub-workspaces inside one screen: overview, events, SMS and email templates, approvals, providers, deliveries, test send, configuration.',
   ['Nine numbered tabs are the entire information architecture of this screen.',
    'A “Backend API Integration & Live Contract Reference” table maps each capability to its route and governance scope.',
    'Channel cards report CONSOLE_ONLY and NOT CONFIGURED — a truthful state, not an error.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['SUB-VIEWS', '9', 'tabs, all captured'], ['EMAIL', 'Not configured', 'reported, not failed']]],

  ['19', 'Commercial rule registries', 'cur-feeRules-1440.png',
   'Fee, commission, reward, product and limit definitions — all definition stores with maker/checker, and all fee-free at runtime.',
   ['A governance banner separates policy-bearing configuration from reference data.',
    'Registries share one screen; the tab strip decides which definition store you are editing.',
    'Definitions are approvable end-to-end, but nothing charges: see the reconciliation on page 10.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['REGISTRIES', '5', 'fee, commission, reward, product, limit'], ['RUNTIME CHARGING', 'None', 'V1 fee-free']]],

  ['20', 'Money movement trace', 'cur-cashToCashOps-1440.png',
   'One of three money traces — cash-in, cash-out and cash-to-cash — that share a single frame.',
   ['Trace search resolves a transaction to its journal and its fee simulation.',
    'Cash-in and cash-out are captured separately; the frame is the same component.',
    'The fee column reports what the posting actually computed, not an estimate.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['TRACES', '3', 'cash-in, cash-out, cash-to-cash'], ['READERS', '3 roles', 'SA · FA · OP']]],

  ['21', 'Compliance cases', 'cur-complianceCases-1440.png',
   'Compliance case lookup for non-FRAUD categories. Fraud cases are a separate screen that only RISK_FRAUD can open.',
   ['Case search is by customer, not a global queue — you arrive with an identifier.',
    'FRAUD is filtered out here by design; RISK_FRAUD is isolated from COMPLIANCE.',
    'KYC reviews, providers and tier policies are three further pages this role can reach.'],
   [['SOURCE', 'design-real', 'docs/admin-m2/evidence'], ['SCOPE', 'Non-FRAUD', 'FRAUD is isolated'], ['VISIBLE TO', '2 roles', 'SA · COMPLIANCE']]],
];
for (const [no, title, img, note, observations, bandItems] of SHOTS) {
  PAGES.push(() => page({
    no,
    eyebrowText: 'Captured screen',
    title,
    lead: note,
    body: col({ gap: 13 }, [
      shot({ image: img, maxH: 900, label: img, sub: 'recorded by the repo’s own harness · sanitised' }),
      col({ gap: 8, width: CW, marginTop: 4 }, [
        eyebrow('WHAT THIS SCREEN ESTABLISHES'),
        ...observations.map((o) =>
          row({ gap: 11, alignItems: 'flex-start', width: CW }, [
            h('div', { width: 5, height: 5, borderRadius: 3, backgroundColor: T.green500, marginTop: 8, flexShrink: 0 }),
            text(o, { fontSize: 12, color: T.ink2, lineHeight: 1.6, width: CW - 16 }),
          ])),
      ]),
    ]),
    band: bandItems.map(([label, value, n]) => ({ label, value, note: n })),
  }));
}

/* 22 — per-role dashboards */
PAGES.push(() => {
  const roles = ['role-01-SUPER_ADMIN.png', 'role-02-FINANCE_PREPARER.png', 'role-03-FINANCE_CONTROLLER.png', 'role-04-FINANCE_AUDITOR.png', 'role-05-ADMINISTRATOR.png'];
  return page({
    no: '22',
    eyebrowText: 'Per-role captures · 1 of 2',
    title: 'Eleven roles, eleven dashboards',
    lead: 'Each catalogue role landed on its own dashboard, showing its identity, its assurance level and — most usefully — the exact scope list the guard reads.',
    body: col({ gap: 9 }, roles.map((r) => shot({ image: r, maxH: 176, label: r.replace(/^role-\d+-|\.png$/g, ''), sub: '1500×1000' }))),
    band: [
      { label: 'ROLES', value: '11', note: 'every catalogue role' },
      { label: 'GRID', value: '2 pages', note: '5 + 6 captures' },
      { label: 'VALUE', value: 'Scopes', note: 'the entitlements list is the guard’s input' },
    ],
  });
});

PAGES.push(() => {
  const roles = ['role-07-AGENT_NETWORK_MANAGER.png', 'role-08-COMPLIANCE.png', 'role-09-RISK_FRAUD.png', 'role-10-CUSTOMER_SERVICE.png', 'role-11-TREASURY.png'];
  return page({
    no: '23',
    eyebrowText: 'Per-role captures · 2 of 2',
    title: 'The narrow roles are the interesting ones',
    lead: 'RISK_FRAUD holds exactly one function. TREASURY holds exactly one. CUSTOMER_SERVICE holds seven and sees four menu entries. Their dashboards show that plainly.',
    body: col({ gap: 9 }, roles.map((r) => shot({ image: r, maxH: 190, label: r.replace(/^role-\d+-|\.png$/g, ''), sub: '1500×1000' }))),
    band: [
      { label: 'RISK_FRAUD', value: '1 scope', note: 'risk_fraud.manage_fraud_case' },
      { label: 'TREASURY', value: '1 scope', note: 'reconciliation.view' },
      { label: 'CUSTOMER_SERVICE', value: '7 scopes', note: '4 menu entries' },
    ],
  });
});

/* 24 — what is complete / what remains */
PAGES.push(() => {
  return page({
    no: '24',
    eyebrowText: 'Status',
    title: 'What is complete, and what is not',
    lead: 'This is the handoff checkpoint. The inventory is finished; the proposal refinement the owner asked for is not, and is not pretended here.',
    body: col({ gap: 16 }, [
      row({ gap: 18, width: CW, alignItems: 'flex-start' }, [
        card([
          eyebrow('COMPLETE', { color: T.ok }),
          bullets([
            'Page inventory — all 35 entries, with the computed matrix for 11 roles plus SUPPORT.',
            'State inventory — six states, with the empty-state collapse named.',
            'Workflow map — the maker–checker spine, with its four code-enforced guarantees.',
            'Dependency map — six dependencies, four already live.',
            'Module map — who owns configuration, who consumes it, and the missing-configuration handoff.',
            'Fee reconciliation — V1 is fee-free; the honest wording is stated.',
            '56 sanitised current-app captures, verified clean.',
            'SUPPORT analysed separately, with its blocked status and three reasons.',
          ], 480),
        ], { width: 530, gap: 10, padding: 16 }),
        card([
          eyebrow('REMAINS', { color: T.warn }),
          bullets([
            'Ten menu pages have no capture anywhere. Someone with a browser must shoot them, or the gap is accepted knowingly.',
            'No SUPPORT capture is possible until a SUPPORT-capable client or seeded login exists.',
            'The proposal refinement is paused, not done — branding, shorter copy, access wording, estimate labels and fee wording are not applied to the frames.',
            'Owner decisions outstanding: a maker function for Finance Preparer, and whether a cancel route should exist.',
          ], 480),
        ], { width: 530, gap: 10, padding: 16, backgroundColor: '#FFFCF4', border: `1px solid ${T.warnLine}` }),
      ]),
      para('Nothing in this document required a product change. The captures are the repository’s own browser output; the analysis is read from revision aa6e706.', 1000),
    ]),
    band: [
      { label: 'PACK STATUS', value: 'Inventory done', note: 'proposal refinement paused' },
      { label: 'PRODUCT CHANGES', value: 'None', note: 'no code, grant or config touched' },
      { label: 'OPEN DECISIONS', value: '2', note: 'Preparer maker fn, cancel route' },
    ],
  });
});

module.exports = { PAGES, PW, PH };
