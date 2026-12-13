/**
 * ARENA 24 — Scenario B: find an eligible Agent, prepare a funding request for ₦50,000.00,
 * review it, submit it. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Verified backend (source, this revision aa6e706):
 *  - POST /internal/agents/:agentId/fund-request  (maker leg)  requires agent.fund
 *  - governed action AGENT_FUNDING_ACTIONS.FUND: initiating roles [AGENT_NETWORK_MANAGER],
 *    approving roles [FINANCE_CONTROLLER], MFA, self-approval prohibited, 1 approval required.
 *  - the funding service refuses: unknown/deleted Agent, Agent not ACTIVE, missing AGENT_FUNDING
 *    capability, inactive or non-NGN funding pool, and any institution-attributed wallet
 *    ("must be funded from the institution funds authority").
 *  - reason 1–500 chars; amount sent as integer minor units (kobo for NGN).
 *  - approval TTL defaults to 900 s (min 60, max 86 400).
 *
 * DISCLOSED MISMATCH: the brief names FINANCE_PREPARER as the preparer, but the seeded catalogue
 * gives FINANCE_PREPARER no agent.fund / agent.defund grant at all — the maker of this governed
 * action is AGENT_NETWORK_MANAGER. B1–B4 therefore show the maker step as it would run for the
 * role that can actually perform it, and B5 shows the honest denied state a Finance Preparer
 * meets today.
 */
const {
  T, h, row, col, text, naira, eyebrow, chip, button, card, notice, kv,
  divider, breadcrumb, avatar, iconSearch, iconChevron, progress, money,
} = require('./ds');
const { sidebar, statusBar, pageHeader } = require('./shell');
const { desktop } = require('./render');

const AGENT = {
  name: 'Bola Adeyemi',
  reference: 'AG-••••1042',
  status: 'ACTIVE',
  klass: 'Standard Agent',
  city: 'Wuse II, Abuja (FCT)',
  float: '₦184,500.00',
  phone: '+234 81• •••• 6610',
};

const MAKER_NAV = {
  roleLabel: 'Agent Network Manager',
  sectionsActive: 2,
  items: [
    { header: true, label: 'Agent network' },
    { label: 'Agent directory' },
    { label: 'Agent funding', active: true },
    { label: 'Classes & limits' },
    { header: true, label: 'Queue' },
    { label: 'Applications', badge: 3, badgeTone: 'warn' },
    { label: 'My submitted requests', badge: 1 },
  ],
  user: { initials: 'BO', name: 'B. Ogunleye' },
};

const PREPARER_NAV = {
  roleLabel: 'Finance Preparer',
  sectionsActive: 4,
  items: [
    { header: true, label: 'Finance' },
    { label: 'Ledger explorer' },
    { label: 'Agent funding', active: true },
    { label: 'Reconciliation' },
    { header: true, label: 'Pricing' },
    { label: 'Fee rules' },
    { label: 'Products' },
  ],
  user: { initials: 'TE', name: 'T. Eze' },
};

const ERR_LINE = 'Float fell below the operating floor of';

/* ------------------------------------------------------------------ shared bits */

function searchBox(value, width) {
  return row(
    {
      height: 46,
      width,
      border: `1px solid ${T.green600}`,
      boxShadow: `0 0 0 3px ${T.mint}`,
      backgroundColor: T.surface,
      borderRadius: T.radius.sm,
      padding: '0 12px',
      gap: 9,
      alignItems: 'center',
    },
    [
      iconSearch(15, T.ink3),
      text(value, { fontSize: T.fs.md, fontWeight: 600, flexGrow: 1 }),
      h('div', { width: 1.5, height: 20, backgroundColor: T.green600 }),
    ],
  );
}

function selectBox(label, width) {
  return row(
    {
      height: 46,
      width,
      border: `1px solid ${T.lineControl}`,
      borderRadius: T.radius.sm,
      padding: '0 12px',
      gap: 8,
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    [text(label, { fontSize: T.fs.sm }), iconChevron(6, T.ink4, 'down')],
  );
}

function mark(ok, size = 15) {
  return col(
    {
      width: size,
      height: size,
      borderRadius: size / 2,
      backgroundColor: ok ? T.okBg : T.warnBg,
      border: `1px solid ${ok ? '#BFE3D1' : T.warnLine}`,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      marginTop: 1,
    },
    [text(ok ? '✓' : '!', { fontSize: size - 6, fontWeight: 700, color: ok ? T.ok : T.warn, lineHeight: 1 })],
  );
}

function check(label, value, ok) {
  return row({ gap: 8, alignItems: 'flex-start' }, [
    mark(ok),
    col({ gap: 1, width: 286 }, [
      text(label, { fontSize: 11, color: T.ink3, fontWeight: 500 }),
      text(value, { fontSize: T.fs.xs, fontWeight: 650 }),
    ]),
  ]);
}

/** Naira amount followed by running text — split spans so the figure never re-flows. */
function amountSentence(amount, tail, size = T.fs.sm) {
  return row({ gap: 4, alignItems: 'baseline' }, [
    money(amount, { fontSize: size, fontWeight: 700 }),
    text(tail, { fontSize: size, color: T.ink, lineHeight: 1.55 }),
  ]);
}

function step(n, title, body) {
  return row({ gap: 11, alignItems: 'flex-start' }, [
    col(
      {
        width: 20,
        height: 20,
        borderRadius: 10,
        backgroundColor: n === 1 ? T.green700 : T.sunken,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      },
      [text(String(n), { fontSize: 10, fontWeight: 700, color: n === 1 ? '#FFFFFF' : T.ink3, lineHeight: 1 })],
    ),
    col({ gap: 1, width: 282 }, [
      text(title, { fontSize: T.fs.sm, fontWeight: 650 }),
      text(body, { fontSize: T.fs.xs, color: T.ink3, lineHeight: 1.5 }),
    ]),
  ]);
}

function checkbox(label) {
  return row({ gap: 9, alignItems: 'flex-start' }, [
    h('div', { width: 15, height: 15, borderRadius: 3, border: `1.5px solid ${T.lineControl}`, flexShrink: 0, marginTop: 1 }),
    text(label, { fontSize: T.fs.xs, color: T.ink2, lineHeight: 1.5, width: 276 }),
  ]);
}

function footerBar(left, right) {
  return row(
    {
      marginTop: 12,
      borderTop: `1px solid ${T.line}`,
      backgroundColor: T.surface,
      padding: '13px 26px',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexShrink: 0,
    },
    [left, right],
  );
}

/* ------------------------------------------------------------------ B1 */

function b1AgentSelection() {
  const W = { body: 1120 };

  const candidate = (active, initials, name, ref, meta, float, flag, flagTone) =>
    row(
      {
        padding: '10px 15px',
        gap: 12,
        alignItems: 'center',
        width: 1080,
        backgroundColor: active ? T.mint : T.surface,
        border: `1px solid ${active ? T.mintStrong : T.line}`,
        borderRadius: T.radius.md,
      },
      [
        // Selection is stated by the radio mark, never by tint alone.
        col(
          {
            width: 18,
            height: 18,
            borderRadius: 9,
            border: `2px solid ${active ? T.green700 : T.lineControl}`,
            backgroundColor: active ? T.green700 : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          },
          active ? [h('div', { width: 6, height: 6, borderRadius: 3, backgroundColor: '#FFFFFF' })] : [],
        ),
        avatar(initials, 34, active ? 'mint' : 'gold'),
        col({ gap: 2, width: 424 }, [
          row({ gap: 8, alignItems: 'center' }, [
            text(name, { fontSize: T.fs.md, fontWeight: 650 }),
            chip(ref, 'neutral', { compact: true }),
          ]),
          text(meta, { fontSize: T.fs.xs, color: T.ink3 }),
        ]),
        col({ gap: 2, width: 176 }, [
          text('NGN float', { fontSize: 10, fontWeight: 600, color: T.ink4, letterSpacing: 0.4 }),
          money(float, { fontSize: T.fs.base }),
        ]),
        col({ gap: 3, width: 340 }, [chip(flag, flagTone, { compact: true, dot: true })]),
      ],
    );

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({
      right: [chip('Maker step 1 of 3', 'gold', { compact: true }), chip('MFA verified', 'ok', { compact: true, dot: true })],
    }),
    col({ padding: '14px 26px 0', gap: 8 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: W.body }, [
        breadcrumb(['Agents', 'Funding', 'New request']),
        button('Cancel', { variant: 'ghost', size: 'sm' }),
      ]),
      row({ justifyContent: 'space-between', alignItems: 'flex-end', width: W.body }, [
        col({ gap: 6, width: 820 }, [
          text('Who are you funding?', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
          text(
            'Search by business name, Agent reference or verified phone. The identifier stays behind the screen — you choose the business, and the platform carries the identifier into the request.',
            { fontSize: T.fs.base, color: T.ink2, lineHeight: 1.5, width: 780 },
          ),
        ]),
        progress(1, 3),
      ]),
    ]),
    col({ padding: '12px 26px 0', gap: 12, flexGrow: 1 }, [
      card(
        [
          row({ gap: 14, alignItems: 'flex-end', width: 1084 }, [
            col({ gap: 6, width: 520 }, [
              text('Find an Agent', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              searchBox('Bola Adeyemi', 520),
              text('3 matches · matched business name, reference and verified phone. Never a raw identifier.', {
                fontSize: T.fs.xs,
                color: T.ink3,
              }),
            ]),
            col({ gap: 6, width: 220 }, [
              text('Status', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              selectBox('Active only', 220),
            ]),
            col({ gap: 6, width: 280 }, [
              text('Funding eligibility', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              selectBox('Eligible for float funding', 280),
            ]),
          ]),
          divider({ width: 1084 }),
          candidate(true, 'BA', AGENT.name, AGENT.reference, `Standard Agent · ${AGENT.city} · last funded 4 Dec`, AGENT.float, 'Eligible · capability present', 'ok'),
          candidate(false, 'YA', 'Yusuf Adama Stores', 'AG-••••2288', 'Standard Agent · Kaduna · never funded', '₦0.00', 'Eligible · no open request', 'ok'),
          candidate(false, 'OA', 'Okafor & Sons Ventures', 'AG-••••3371', 'Attributed to a financial institution · Lagos', '₦62,300.00', 'Ineligible — institution-attributed wallet', 'warn'),
        ],
        { gap: 8, padding: 16, width: 1120 },
      ),
      row({ gap: 14, alignItems: 'flex-start', width: 1120 }, [
        card(
          [
            eyebrow('ELIGIBILITY, CHECKED BEFORE YOU TYPE AN AMOUNT'),
            row({ gap: 10, alignItems: 'center', width: 660 }, [
              avatar('BA', 32, 'mint'),
              col({ gap: 1 }, [
                text('Bola Adeyemi · AG-••••1042', { fontSize: T.fs.sm, fontWeight: 650 }),
                row({ gap: 4, alignItems: 'baseline' }, [
                  text('Standard Agent, Wuse II Abuja · float held', { fontSize: T.fs.xs, color: T.ink3 }),
                  money('₦184,500.00', { fontSize: T.fs.xs, fontWeight: 650, color: T.ink2 }),
                ]),
              ]),
            ]),
            divider({ width: 660 }),
            row({ gap: 8, alignItems: 'flex-start', width: 660 }, [
              col({ gap: 7, width: 326 }, [
                check('Agent status', 'ACTIVE', true),
                check('AGENT_FUNDING capability', 'Granted by class', true),
                check('Wallet attribution', 'Unattributed — platform float rail', true),
              ]),
              col({ gap: 7, width: 326 }, [
                check('Open funding request', 'None since 4 Dec (executed)', true),
                check('Funding pool', 'AGENT_FUNDING_POOL-NGN · active · NGN', true),
                check('Institution float policy', 'Not applicable', true),
              ]),
            ]),
            notice(
              'info',
              'Why this check exists',
              'Today the screen asks for an Agent identifier and refuses only after submission: an institution-attributed wallet can never be funded from the platform pool. Checking here means the operator learns that before writing a reason, not after.',
              { width: 660, compact: true },
            ),
          ],
          { width: 716, gap: 10, padding: 16 },
        ),
        card(
          [
            eyebrow('NOT ELIGIBLE — EXPLAINED'),
            text('Okafor & Sons Ventures', { fontSize: T.fs.md, fontWeight: 650 }),
            text('AG-••••3371 · Lagos · attributed to a financial institution', { fontSize: T.fs.xs, color: T.ink3 }),
            divider({ width: 352 }),
            text(
              'Its NGN wallet is institution-attributed, so platform float cannot fund it — only the institution’s own funds authority can. Selecting it would fail after submission, so the row is not selectable and says why.',
              { fontSize: T.fs.sm, color: T.ink2, lineHeight: 1.55, width: 352 },
            ),
            row({ gap: 6 }, [chip('Server-enforced', 'neutral', { compact: true }), chip('Not a grant you can give', 'neutral', { compact: true })]),
          ],
          { width: 390, gap: 8, padding: 16 },
        ),
      ]),
    ]),
    footerBar(
      row({ gap: 8, alignItems: 'center' }, [
        h('div', { width: 6, height: 6, borderRadius: 3, backgroundColor: T.ok }),
        text('Eligibility confirmed for this Agent. It is checked again when you submit.', { fontSize: T.fs.xs, color: T.ink2 }),
      ]),
      row({ gap: 9 }, [
        button('Cancel', { variant: 'ghost', size: 'sm' }),
        button('Continue to request details', { variant: 'primary', size: 'lg' }),
      ]),
    ),
  ]);

  return desktop({ sidebar: sidebar(MAKER_NAV), statusBar: null, content });
}

/* ------------------------------------------------------------------ B2 */

function b2RequestForm() {
  const W = { body: 1120 };

  const summaryRow = (label, value) =>
    row({ justifyContent: 'space-between', gap: 12, width: 352 }, [
      text(label, { fontSize: T.fs.xs, color: T.ink3 }),
      typeof value === 'string' ? text(value, { fontSize: T.fs.xs, fontWeight: 650, color: T.ink }) : value,
    ]);

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({
      right: [chip('Maker step 2 of 3', 'gold', { compact: true }), chip('MFA verified', 'ok', { compact: true, dot: true })],
    }),
    col({ padding: '12px 26px 0', gap: 8 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: W.body }, [
        breadcrumb(['Agents', 'Funding', 'Bola Adeyemi', 'New request']),
        progress(2, 3),
      ]),
      row({ justifyContent: 'space-between', alignItems: 'flex-end', width: W.body }, [
        col({ gap: 6, width: 800 }, [
          text('Prepare a funding request', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
          text(
            'You are preparing, not moving money. Submitting creates a request that an independent Finance Controller must approve and then execute, as a second step.',
            { fontSize: T.fs.base, color: T.ink2, lineHeight: 1.5, width: 800 },
          ),
        ]),
        row({ gap: 10, alignItems: 'center' }, [
          avatar('BA', 34, 'mint'),
          col({ gap: 1 }, [text('Bola Adeyemi', { fontSize: T.fs.sm, fontWeight: 650 }), text('AG-••••1042 · Wuse II', { fontSize: T.fs.xs, color: T.ink3 })]),
          button('Change', { variant: 'ghost', size: 'sm' }),
        ]),
      ]),
    ]),
    row({ padding: '12px 26px 0', gap: 16, alignItems: 'flex-start', flexGrow: 1 }, [
      col({ gap: 12, width: 716 }, [
      card(
        [
          eyebrow('REQUEST DETAILS'),
          divider({ width: 664 }),
          col({ gap: 7 }, [
            text('Direction', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
            row({ gap: 8 }, [
              directionOption('Fund the Agent', 'Credits the Agent float from the platform funding pool.', true),
              directionOption('Defund the Agent', 'Debits the Agent float back to the pool.', false),
            ]),
          ]),
          divider({ width: 664 }),
          row({ gap: 16, alignItems: 'flex-start', width: 664 }, [
            col({ gap: 6, width: 328 }, [
              text('Amount', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row(
                {
                  height: 58,
                  width: 328,
                  border: `1px solid ${T.lineControl}`,
                  borderRadius: T.radius.md,
                  backgroundColor: T.surface,
                  padding: '0 14px',
                  gap: 10,
                  alignItems: 'center',
                },
                [
                  row({ gap: 0, alignItems: 'baseline', flexGrow: 1 }, [
                    naira('₦', { fontSize: 26, color: T.ink }),
                    text('50,000.00', { fontSize: 27, fontWeight: 700, letterSpacing: -0.4 }),
                  ]),
                  text('NGN', { fontSize: T.fs.xs, fontWeight: 700, color: T.ink3 }),
                ],
              ),
              text('Entered in naira and kobo; sent as 5,000,000 minor units. The request never carries a float.', {
                fontSize: T.fs.xs,
                color: T.ink3,
                width: 328,
                lineHeight: 1.45,
              }),
            ]),
            col({ gap: 7, width: 320 }, [
              text('Quick amounts', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ gap: 6 }, ['₦20,000', '₦50,000', '₦100,000', '₦200,000'].map((v, i) =>
                row(
                  {
                    padding: '6px 10px',
                    borderRadius: T.radius.pill,
                    border: `1px solid ${i === 1 ? T.green600 : T.line}`,
                    backgroundColor: i === 1 ? T.mint : T.surface,
                  },
                  [money(v, { fontSize: 11, fontWeight: 650, color: i === 1 ? T.green700 : T.ink2 })],
                ),
              )),
              row({ gap: 4, alignItems: 'baseline', marginTop: 3 }, [
                text('Agent float after posting:', { fontSize: T.fs.xs, color: T.ink3 }),
                money('₦234,500.00', { fontSize: T.fs.xs, fontWeight: 650, color: T.ink2 }),
              ]),
            ]),
          ]),
          divider({ width: 664 }),
          col({ gap: 6, width: 664 }, [
            row({ justifyContent: 'space-between', width: 664 }, [
              text('Business reason', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              text('The approver reads this box and nothing else about your intent · 84 / 500 characters', {
                fontSize: 10.5,
                color: T.ink4,
              }),
            ]),
            col({ gap: 3, width: 664, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, backgroundColor: T.surface, padding: '9px 12px' }, [
              text('Weekend cash-out demand at the Wuse II outlet. After Friday settlements the float drops below the operating floor of', { fontSize: T.fs.sm, color: T.ink, lineHeight: 1.5 }),
              amountSentence('₦150,000.00', 'after Friday settlements. This top-up restores Saturday cash-out capacity.', T.fs.sm),
            ]),
          ]),
          divider({ width: 664 }),
          row({ gap: 16, width: 664 }, [
            col({ gap: 6, width: 328 }, [
              text('Internal reference (optional)', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 38, width: 328, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 12px', alignItems: 'center' }, [
                text('FLOAT-2026-1213-WUSE2', { fontSize: T.fs.sm, color: T.ink }),
              ]),
              text('Stored on the request and searchable later. Nothing is inferred from it.', { fontSize: 11, color: T.ink4 }),
            ]),
            col({ gap: 6, width: 320 }, [
              text('Retry key', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 38, width: 320, border: `1px solid ${T.line}`, backgroundColor: T.sunken, borderRadius: T.radius.sm, padding: '0 12px', gap: 8, alignItems: 'center' }, [
                h('div', { width: 6, height: 6, borderRadius: 3, backgroundColor: T.ok }),
                text('Captured automatically', { fontSize: T.fs.sm, color: T.ink2, flexGrow: 1 }),
              ]),
              text('The screen holds the retry key, so a dropped response cannot create a second request.', { fontSize: 11, color: T.ink4 }),
            ]),
          ]),
        ],
        { width: 716, gap: 10, padding: 18 },
      ),
      card(
        [
          row({ justifyContent: 'space-between', alignItems: 'center', width: 684 }, [
            col({ gap: 2 }, [
              eyebrow('CONTEXT FOR THIS AMOUNT'),
              text('Bola Adeyemi · last 30 days of float funding', { fontSize: T.fs.sm, fontWeight: 650 }),
            ]),
            button('Open Agent record', { variant: 'ghost', size: 'sm' }),
          ]),
          row({ gap: 0, alignItems: 'stretch', width: 684 }, [
            ctx('Float now', '₦184,500.00', 'above the ₦150,000 floor until Friday settlement', false),
            ctx('Last funding', '₦40,000.00', '4 Dec 2026 · executed', false),
            ctx('Funding this month', '₦90,000.00', '3 requests · 2 executed, 1 rejected', false),
            ctx('Rejections', '1 of 4', 'reason: insufficient justification', true),
          ]),
        ],
        { width: 716, gap: 11, padding: 18 },
      ),
      ]),
      col({ gap: 12, width: 388 }, [
        card(
          [
            eyebrow('WHAT THE APPROVER WILL SEE'),
            divider({ width: 352 }),
            summaryRow('Agent', 'Bola Adeyemi'),
            summaryRow('Reference', 'AG-••••1042'),
            summaryRow('Direction', 'FUND'),
            summaryRow('Amount', money('₦50,000.00', { fontSize: T.fs.sm })),
            summaryRow('Minor units', '5,000,000'),
            summaryRow('Currency', 'NGN'),
            summaryRow('Fee', 'Not estimated here'),
            summaryRow('Commission', 'Not estimated here'),
            divider({ width: 352 }),
            text(
              'Fees and commission come from the live commercial rules when the request executes. This screen does not estimate them, because an estimate that disagrees with the posting is worse than none.',
              { fontSize: 11, color: T.ink3, lineHeight: 1.5, width: 352 },
            ),
          ],
          { width: 388, gap: 9 },
        ),
        card(
          [
            eyebrow('THE APPROVAL WINDOW'),
            row({ gap: 10, alignItems: 'center', width: 352 }, [
              h('div', { width: 8, height: 8, borderRadius: 4, backgroundColor: T.warn }),
              text('15 minutes by default', { fontSize: T.fs.sm, fontWeight: 650 }),
            ]),
            text(
              'The approval expires 900 seconds after you submit. If nobody decides in time, the request cannot be approved or executed and you prepare a new one. The expiry is shown to the approver.',
              { fontSize: T.fs.xs, color: T.ink2, lineHeight: 1.5, width: 352 },
            ),
          ],
          { width: 388, gap: 9 },
        ),
        card(
          [
            eyebrow('BEFORE YOU GO FURTHER'),
            row({ gap: 9, alignItems: 'flex-start', width: 352 }, [
              col(
                { width: 18, height: 18, borderRadius: 9, backgroundColor: T.mint, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 },
                [text('1', { fontSize: 9, fontWeight: 700, color: T.green700, lineHeight: 1 })],
              ),
              col({ gap: 2, width: 322 }, [
                text('You prepare, a Controller decides', { fontSize: 11.5, fontWeight: 650 }),
                text('The maker function is agent.fund:INITIATE. Approving needs fund:APPROVE, which this role does not hold.', { fontSize: 10, color: T.ink3, lineHeight: 1.45 }),
              ]),
            ]),
            row({ gap: 9, alignItems: 'flex-start', width: 352 }, [
              col(
                { width: 18, height: 18, borderRadius: 9, backgroundColor: T.mint, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 },
                [text('2', { fontSize: 9, fontWeight: 700, color: T.green700, lineHeight: 1 })],
              ),
              col({ gap: 2, width: 322 }, [
                text('They execute it separately, and only they can', { fontSize: 11.5, fontWeight: 650 }),
                text('Execution re-verifies the request and requires the approving Controller. Nobody else can post it.', { fontSize: 10, color: T.ink3, lineHeight: 1.45 }),
              ]),
            ]),
          ],
          { width: 388, gap: 10 },
        ),
      ]),
    ]),
    footerBar(
      row({ gap: 8, alignItems: 'center' }, [
        h('div', { width: 6, height: 6, borderRadius: 3, backgroundColor: T.gold500 }),
        text('Submitting creates a request only. No money moves until a Controller approves and executes.', {
          fontSize: T.fs.xs,
          color: T.ink2,
        }),
      ]),
      row({ gap: 9 }, [
        button('Save and finish later', { variant: 'ghost', size: 'sm' }),
        button('Review request', { variant: 'primary', size: 'lg' }),
      ]),
    ),
  ]);

  return desktop({ sidebar: sidebar(MAKER_NAV), statusBar: null, content });
}

function ctx(label, value, note, warn) {
  return col({ gap: 3, width: 170, padding: '8px 12px', borderLeft: `1px solid ${T.line}` }, [
    text(label, { fontSize: 10, fontWeight: 600, letterSpacing: 0.3, color: T.ink4 }),
    money(value, { fontSize: T.fs.md }),
    text(note, { fontSize: 10, color: warn ? T.warn : T.ink3, lineHeight: 1.4 }),
  ]);
}

function directionOption(title, body, active) {
  return row(
    {
      width: 328,
      padding: '9px 13px',
      gap: 10,
      alignItems: 'flex-start',
      border: `1px solid ${active ? T.green600 : T.line}`,
      backgroundColor: active ? T.mint : T.surface,
      borderRadius: T.radius.md,
    },
    [
      col(
        {
          width: 16,
          height: 16,
          borderRadius: 8,
          border: `2px solid ${active ? T.green700 : T.lineControl}`,
          backgroundColor: active ? T.green700 : 'transparent',
          marginTop: 1,
          flexShrink: 0,
        },
        [],
      ),
      col({ gap: 2, width: 270 }, [
        text(title, { fontSize: T.fs.sm, fontWeight: 650, color: active ? T.green700 : T.ink }),
        text(body, { fontSize: 11, color: T.ink3, lineHeight: 1.45 }),
      ]),
    ],
  );
}

/* ------------------------------------------------------------------ B3 */

function b3ReviewAndSubmit() {
  const W = { body: 1120 };
  const line = (label, value, mono) =>
    row({ justifyContent: 'space-between', gap: 14, width: 1004, padding: '5px 0' }, [
      text(label, { fontSize: T.fs.sm, color: T.ink3 }),
      typeof value === 'string'
        ? text(value, { fontSize: T.fs.sm, fontWeight: 650, fontFamily: mono ? 'NairaSans' : 'Inter' })
        : value,
    ]);

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({
      right: [chip('Maker step 3 of 3', 'gold', { compact: true }), chip('MFA verified', 'ok', { compact: true, dot: true })],
    }),
    col({ padding: '15px 26px 0', gap: 8 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: W.body }, [
        breadcrumb(['Agents', 'Funding', 'Bola Adeyemi', 'Review']),
        progress(3, 3),
      ]),
      col({ gap: 5, width: 820 }, [
        text('Review before you submit', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
        text(
          'This is the instruction the Controller will approve. After submission you can read it but not change it — a change needs a new request and a new approval.',
          { fontSize: T.fs.base, color: T.ink2, lineHeight: 1.5, width: 810 },
        ),
      ]),
    ]),
    col({ padding: '10px 26px 0', gap: 10, flexGrow: 1, justifyContent: 'flex-start' }, [
      card(
        [
          row({ gap: 14, alignItems: 'center', width: 1004 }, [
            avatar('BA', 44, 'mint'),
            col({ gap: 2, flexGrow: 1 }, [
              row({ gap: 8, alignItems: 'center' }, [
                text('Fund Bola Adeyemi', { fontSize: T.fs.lg, fontWeight: 700 }),
                chip('FUND', 'ok', { compact: true }),
              ]),
              text('AG-••••1042 · Standard Agent · Wuse II, Abuja (FCT)', { fontSize: T.fs.xs, color: T.ink3 }),
            ]),
            money('₦50,000.00', { fontSize: 28, letterSpacing: -0.6 }),
          ]),
          divider({ width: 1004 }),
          line('Direction', 'FUND — credit the Agent float from the platform pool'),
          line('Amount', money('₦50,000.00', { fontSize: T.fs.sm })),
          line('Amount sent to the API', '5,000,000 minor units (kobo) · NGN'),
          line('Agent float after posting', money('₦234,500.00', { fontSize: T.fs.sm })),
          line('Internal reference', 'FLOAT-2026-1213-WUSE2'),
          divider({ width: 1004 }),
          col({ gap: 4, width: 1004 }, [
            text('Business reason', { fontSize: T.fs.xs, color: T.ink3, fontWeight: 500 }),
            text('Weekend cash-out demand at the Wuse II outlet. After Friday settlements the float drops below the operating floor of', { fontSize: T.fs.sm, color: T.ink, lineHeight: 1.55 }),
            amountSentence('₦150,000.00', 'after Friday settlements. This top-up restores Saturday cash-out capacity.'),
          ]),
        ],
        { width: 1040, gap: 4, padding: 16 },
      ),
      row({ gap: 16, alignItems: 'flex-start', width: W.body }, [
        card(
          [
            eyebrow('WHAT HAPPENS WHEN YOU SUBMIT'),
            row({ gap: 14, alignItems: 'flex-start', width: 672 }, [
              col({ gap: 10, width: 322 }, [
                step(1, 'Your request is stored, not executed', 'The API persists the instruction and links an approval. No journal is posted.'),
                step(2, 'A Finance Controller decides independently', 'A Controller who is not you sees this reason and this amount.'),
              ]),
              col({ gap: 12, width: 336 }, [
                step(3, 'The same Controller executes it', 'Approval and execution are separate postings, by the same Controller.'),
                step(4, 'The ledger posts, and you get a receipt', 'A journal id is attached; fees are computed then.'),
              ]),
            ]),
            notice('warn', 'You cannot approve this request', 'Maker–checker separation is enforced server-side: your own request never appears in your own approval queue, and you cannot execute it. A second person is the point of the flow, not a delay in it.', { width: 672 }),
          ],
          { width: 716, gap: 12, padding: 16 },
        ),
        card(
          [
            eyebrow('BEFORE YOU SUBMIT'),
            checkbox('I checked the Agent is the business I mean, not a similarly named one.'),
            checkbox('The amount is the amount I intend, in naira, not kobo.'),
            checkbox('The reason states the operational need, so an independent Controller can judge it.'),
            divider({ width: 316 }),
            col({ gap: 3, width: 316 }, [
              text('Submitting as', { fontSize: 10, fontWeight: 600, letterSpacing: 0.3, color: T.ink4 }),
              row({ gap: 8, alignItems: 'center' }, [
                avatar('BO', 22, 'mint'),
                text('B. Ogunleye · Agent Network Manager', { fontSize: 11, fontWeight: 650 }),
              ]),
              text('MFA satisfied at 10:41 WAT. This is the identity the approval will record.', { fontSize: 10, color: T.ink3, lineHeight: 1.45 }),
            ]),
          ],
          { width: 356, gap: 9, padding: 14 },
        ),
      ]),
      // What the submission actually creates: three records and their owners.
      card(
        [
          row({ gap: 0, alignItems: 'stretch', width: 1004 }, [
            record('1', 'Funding request', 'Reference allocated on submit · immutable afterwards', 'Agent Network Manager'),
            record('2', 'Approval', 'Opened at the same instant · TTL 900 s · one decision required', 'Finance Controller'),
            record('3', 'Ledger journal', 'Created only by execution, never by submission', 'Executing Controller'),
          ]),
        ],
        { width: 1040, gap: 6, padding: 13 },
      ),
    ]),
    footerBar(
      button('← Back to details', { variant: 'ghost', size: 'sm' }),
      row({ gap: 10, alignItems: 'center' }, [
        text('Submits as B. Ogunleye · Agent Network Manager', { fontSize: T.fs.xs, color: T.ink3 }),
        button('Submit for independent approval', { variant: 'primary', size: 'lg' }),
      ]),
    ),
  ]);

  return desktop({ sidebar: sidebar(MAKER_NAV), statusBar: null, content });
}

/** One row of "what this creates", used on the review screen. */
function record(n, title, body, owner) {
  return col({ gap: 3, width: 335, padding: '2px 14px', borderLeft: `1px solid ${T.line}` }, [
    row({ gap: 7, alignItems: 'center' }, [
      text(n, { fontSize: 10, fontWeight: 700, color: T.green700, fontFamily: 'NairaSans' }),
      text(title, { fontSize: T.fs.sm, fontWeight: 650 }),
    ]),
    text(body, { fontSize: 10.5, color: T.ink3, lineHeight: 1.45 }),
    text(owner, { fontSize: 9.5, fontWeight: 700, letterSpacing: 0.3, color: T.ink4 }),
  ]);
}

/* ------------------------------------------------------------------ B4 */

function b4Submitted() {
  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({ right: [chip('Request submitted', 'ok', { compact: true, dot: true })] }),
    pageHeader({
      crumbs: ['Agents', 'Funding', 'Bola Adeyemi', 'Request FR-••••9182'],
      title: 'Request submitted — waiting on Finance',
      subtitle: 'Nothing has moved. The request is stored and is now visible only to an independent Finance Controller, in their approval queue.',
    }),
    row({ padding: '0 26px 26px', gap: 16, alignItems: 'flex-start' }, [
      col({ gap: 14, width: 716 }, [
        card(
          [
            row({ gap: 14, alignItems: 'center', width: 664 }, [
              col(
                { width: 40, height: 40, borderRadius: 20, backgroundColor: T.okBg, border: '1px solid #BFE3D1', alignItems: 'center', justifyContent: 'center' },
                [text('✓', { fontSize: 18, fontWeight: 700, color: T.ok, lineHeight: 1 })],
              ),
              col({ gap: 3, flexGrow: 1 }, [
                row({ gap: 7, alignItems: 'baseline' }, [
                  text('Fund Bola Adeyemi', { fontSize: T.fs.lg, fontWeight: 700 }),
                  text('·', { fontSize: T.fs.lg, color: T.lineStrong }),
                  money('₦50,000.00', { fontSize: T.fs.lg }),
                ]),
                text('Request FR-••••9182 · created 13 Dec 2026, 10:42 WAT', { fontSize: T.fs.xs, color: T.ink3 }),
              ]),
              chip('PENDING', 'warn', { dot: true }),
            ]),
            divider({ width: 664 }),
            row({ gap: 10, alignItems: 'flex-start', width: 664 }, [
              ladder('Submitted', 'You · Agent Network Manager', 'done'),
              ladder('Awaiting approval', 'Finance Controller, independent', 'current'),
              ladder('Awaiting execution', 'Same Controller, separate step', 'todo'),
              ladder('Posted to ledger', 'Journal receipt issued', 'todo'),
            ]),
            notice(
              'info',
              'Your job on this request is finished',
              'You may read it at any time, and a rejection reason is shown here. If the 15-minute approval window closes first, the request expires and can be neither approved nor executed — you would prepare a new one.',
              { width: 664 },
            ),
          ],
          { width: 716, gap: 13, padding: 18 },
        ),
      ]),
      col({ gap: 14, width: 388 }, [
        card(
          [
            eyebrow('APPROVAL WINDOW'),
            row({ gap: 10, alignItems: 'baseline', width: 350 }, [
              text('Expires 10:57 WAT', { fontSize: T.fs.md, fontWeight: 700 }),
              text('· in 14 min 12 s', { fontSize: T.fs.xs, color: T.ink3 }),
            ]),
            // Countdown rendered as a meter, not a number to be recomputed by the operator.
            row({ width: 350, height: 6, borderRadius: 3, backgroundColor: T.sunken }, [
              h('div', { width: 330, height: 6, borderRadius: 3, backgroundColor: T.gold500 }),
            ]),
            text(
              'The clock starts at submission and cannot be extended. Shown to you and to the Controller, so nobody is guessing at the deadline.',
              { fontSize: 11, color: T.ink3, lineHeight: 1.5, width: 350 },
            ),
          ],
          { width: 388, gap: 9 },
        ),
        card(
          [
            eyebrow('WHAT YOU CAN DO NOW'),
            detailAction('Read the request', 'Immutable once submitted.'),
            detailAction('Prepare another request', 'For a different Agent, or this one later.'),
            divider({ width: 350 }),
            text('No approval, no execution, no cancellation', { fontSize: T.fs.xs, fontWeight: 700, color: T.ink2 }),
            text(
              'The maker cannot decide their own request, and funding requests have no cancel route in this revision — an expired window is the only exit.',
              { fontSize: 11, color: T.ink3, lineHeight: 1.5, width: 350 },
            ),
          ],
          { width: 388, gap: 9 },
        ),
      ]),
    ]),
    // The maker keeps a record: the request is now other people's work, and the list says who.
    row({ padding: '0 26px 26px' }, [
      card(
        [
          row({ justifyContent: 'space-between', alignItems: 'center', width: 1084 }, [
            col({ gap: 2 }, [eyebrow('REQUESTS YOU PREPARED'), text('Last 7 days', { fontSize: T.fs.md, fontWeight: 650 })]),
            button('Open my submitted requests', { variant: 'secondary', size: 'sm' }),
          ]),
          divider({ width: 1084 }),
          reqRow('FR-••••9182', 'Bola Adeyemi', '₦50,000.00', 'FUND', 'Awaiting approval', 'warn', 'Expires 10:57'),
          reqRow('FR-••••8914', 'Yusuf Adama Stores', '₦40,000.00', 'FUND', 'Posted to ledger', 'ok', 'Executed 4 Dec'),
          reqRow('FR-••••8871', 'Musa Danladi Kiosk', '₦25,000.00', 'DEFUND', 'Rejected', 'danger', 'Reason recorded'),
        ],
        { width: 1120, gap: 10, padding: 18 },
      ),
    ]),
  ]);
  return desktop({ sidebar: sidebar(MAKER_NAV), statusBar: null, content });
}

function ladder(label, who, state) {
  const map = {
    done: { dot: T.ok },
    current: { dot: T.gold500 },
    todo: { dot: T.lineStrong },
  }[state];
  return row(
    {
      width: 157,
      gap: 8,
      alignItems: 'flex-start',
      padding: '10px 10px',
      borderRadius: T.radius.md,
      backgroundColor: state === 'current' ? '#FFFBF1' : T.surface,
      border: `1px solid ${state === 'current' ? T.warnLine : T.line}`,
    },
    [
      h('div', { width: 8, height: 8, borderRadius: 4, backgroundColor: map.dot, marginTop: 4, flexShrink: 0 }),
      col({ gap: 2, width: 121 }, [
        text(label, { fontSize: 11, fontWeight: 700, color: state === 'todo' ? T.ink3 : T.ink, lineHeight: 1.35 }),
        text(who, { fontSize: 10, color: T.ink3, lineHeight: 1.4 }),
      ]),
    ],
  );
}

function detailAction(label, meta) {
  return row(
    {
      padding: '9px 11px',
      border: `1px solid ${T.line}`,
      borderRadius: T.radius.md,
      justifyContent: 'space-between',
      alignItems: 'center',
      width: 350,
      gap: 8,
    },
    [
      col({ gap: 1, width: 248 }, [
        text(label, { fontSize: T.fs.sm, fontWeight: 650 }),
        text(meta, { fontSize: 10, color: T.ink3, lineHeight: 1.4 }),
      ]),
      text('Open', { fontSize: 10, fontWeight: 700, color: T.green700 }),
    ],
  );
}

/* ------------------------------------------------------------------ B5 */

function roleCan(label, ok) {
  return row({ gap: 8, alignItems: 'flex-start' }, [
    col(
      {
        width: 15,
        height: 15,
        borderRadius: 8,
        backgroundColor: ok ? T.okBg : T.dangerBg,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        marginTop: 1,
      },
      [text(ok ? '✓' : '×', { fontSize: 10, fontWeight: 700, color: ok ? T.ok : T.danger, lineHeight: 1 })],
    ),
    text(label, { fontSize: T.fs.xs, color: ok ? T.ink2 : T.ink3, lineHeight: 1.45, width: 246 }),
  ]);
}

function b5DeniedForPreparer() {
  const W = 1120;
  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({ right: [chip('Denied by function', 'danger', { compact: true, dot: true })] }),
    pageHeader({
      crumbs: ['Finance', 'Agent funding'],
      title: 'This job is not yours to do',
      subtitle: 'The screen says so before rendering a form you could never submit.',
    }),
    row({ padding: '0 26px 26px', gap: 16, alignItems: 'flex-start', width: W }, [
      card(
        [
          notice(
            'danger',
            'Funding requests are not available to Finance Preparer',
            'This release gives the funding maker function (agent.fund / agent.defund, INITIATE) to Agent Network Manager only. Finance Preparer holds ledger, pricing, product and limit functions — and none in the Agent domain.',
            { width: 664 },
          ),
          divider({ width: 664 }),
          row({ gap: 12, width: 664 }, [
            col({ gap: 6, width: 326 }, [
              eyebrow('WHO HOLDS IT NOW'),
              row({ gap: 8, alignItems: 'center' }, [chip('INITIATE', 'neutral', { compact: true }), text('Agent Network Manager', { fontSize: T.fs.sm, fontWeight: 650 })]),
              row({ gap: 8, alignItems: 'center' }, [chip('APPROVE', 'neutral', { compact: true }), text('Finance Controller', { fontSize: T.fs.sm, fontWeight: 650 })]),
            ]),
            col({ gap: 6, width: 326 }, [
              eyebrow('WHAT THIS SCREEN DOES'),
              text(
                'It never renders a form you cannot submit. A disabled form implies the block is temporary; this is a routing fact about who owns the job.',
                { fontSize: T.fs.xs, color: T.ink2, lineHeight: 1.5 },
              ),
            ]),
          ]),
          divider({ width: 664 }),
          col({ gap: 5, width: 664 }, [
            eyebrow('WHY, AND WHAT THE OWNER MUST DECIDE'),
            text(
              'The maker split is a recorded product decision, not a UI omission. Two honest options exist and the owner should choose one: grant the maker function to Finance Preparer, or keep the job with Agent Network Manager and stop describing the maker as “Finance”. Leaving the menu item reachable is the only option that is not honest.',
              { fontSize: T.fs.sm, color: T.ink2, lineHeight: 1.6 },
            ),
          ]),
          row({ gap: 9 }, [
            button('Go to my queue', { variant: 'secondary', size: 'sm' }),
            button('Read the access matrix', { variant: 'ghost', size: 'sm' }),
          ]),
        ],
        { width: 716, gap: 12, padding: 20 },
      ),
      card(
        [
          eyebrow('WHAT YOUR ROLE CAN DO'),
          roleCan('Ledger explorer — read journals, request reversals', true),
          roleCan('Fee, commission, reward and product rules — prepare', true),
          roleCan('Limit catalogue and limit assignments', true),
          roleCan('Institution attribution — prepare', true),
          divider({ width: 270 }),
          roleCan('Agent funding — initiate', false),
          roleCan('Agent funding — approve', false),
          roleCan('Approve your own proposals', false),
        ],
        { width: 306, gap: 10, padding: 18 },
      ),
    ]),
  ]);

  return desktop({ sidebar: sidebar(PREPARER_NAV), statusBar: null, content });
}

function reqRow(ref, agent, amount, dir, status, tone, note) {
  return row({ gap: 12, alignItems: 'center', width: 1084, padding: '9px 0', borderTop: `1px solid ${T.line}` }, [
    text(ref, { fontSize: T.fs.xs, fontWeight: 650, fontFamily: 'NairaSans', width: 132 }),
    text(agent, { fontSize: T.fs.sm, fontWeight: 600, width: 300 }),
    chip(dir, dir === 'FUND' ? 'ok' : 'info', { compact: true }),
    money(amount, { fontSize: T.fs.sm, width: 150 }),
    chip(status, tone, { compact: true, dot: true }),
    text(note, { fontSize: T.fs.xs, color: T.ink3, flexGrow: 1, textAlign: 'right' }),
  ]);
}

module.exports = {
  b1AgentSelection,
  b2RequestForm,
  b3ReviewAndSubmit,
  b4Submitted,
  b5DeniedForPreparer,
  AGENT,
  MAKER_NAV,
  PREPARER_NAV,
  roleCan,
};
