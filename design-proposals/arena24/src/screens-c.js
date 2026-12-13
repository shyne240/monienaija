/**
 * ARENA 24 — Scenario C: Finance Controller opens the request, inspects it, approves it, and then
 * executes it as a second, separate step. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Verified backend (source, this revision aa6e706):
 *  - GET  /internal/agents/funding-requests            (FINANCE_CONTROLLER + fund/defund APPROVE)
 *  - POST /internal/a2/workforce/approvals/:id/approve (checker decision, MFA, self-approval
 *    prohibited, approval TTL 900 s default, 60–86 400 s bounds)
 *  - POST /internal/agents/funding-requests/:id/execute (the executing Controller must be the
 *    approving Controller; re-verifies hash, fingerprint and approval binding)
 *  - reject: POST /internal/a2/workforce/approvals/:id/reject
 * No fee, no limit and no policy is asserted on these screens beyond what the source states.
 */
const {
  T, h, row, col, text, eyebrow, chip, button, card, notice,
  divider, breadcrumb, avatar, iconSearch, iconChevron, money,
} = require('./ds');
const { sidebar, statusBar, pageHeader } = require('./shell');
const { desktop } = require('./render');

const CONTROLLER_NAV = {
  roleLabel: 'Finance Controller',
  sectionsActive: 3,
  items: [
    { header: true, label: 'Decide' },
    { label: 'Approvals inbox', active: true, badge: 4, badgeTone: 'warn' },
    { label: 'Decided by me' },
    { header: true, label: 'Finance' },
    { label: 'Agents' },
    { label: 'Ledger explorer' },
    { label: 'Platform funds' },
    { header: true, label: 'Pricing' },
    { label: 'Fee rules' },
    { label: 'Commission rules' },
  ],
  user: { initials: 'NK', name: 'N. Kalu' },
};

const REQUEST = {
  ref: 'FR-••••9182',
  agent: 'Bola Adeyemi',
  agentRef: 'AG-••••1042',
  amount: '₦50,000.00',
  minor: '5,000,000',
  maker: 'B. Ogunleye · Agent Network Manager',
  created: '13 Dec 2026, 10:42 WAT',
  expires: '10:57 WAT',
  reason: 'Weekend cash-out demand at the Wuse II outlet. After Friday settlements the float drops below the operating floor of',
  reasonTail: 'after Friday settlements. This top-up restores Saturday cash-out capacity.',
  intent: '4f9c••••••••b7a1',
};

/* ------------------------------------------------------------------ C1 */

function c1ApprovalsInbox() {
  const W = { body: 1120 };

  const rowItem = (ref, agent, klass, amount, maker, when, ttl, mine) =>
    row(
      {
        gap: 12,
        alignItems: 'center',
        width: 1084,
        padding: '13px 14px',
        borderRadius: T.radius.md,
        border: `1px solid ${mine ? T.goldLine || T.warnLine : T.line}`,
        backgroundColor: mine ? '#FFFDF7' : T.surface,
      },
      [
        col({ gap: 3, width: 320 }, [
          row({ gap: 8, alignItems: 'center' }, [
            text(ref, { fontSize: T.fs.sm, fontWeight: 700, fontFamily: 'NairaSans' }),
            chip('FUND', 'ok', { compact: true }),
            mine ? chip('New', 'gold', { compact: true }) : null,
          ].filter(Boolean)),
          row({ gap: 5, alignItems: 'center' }, [
            text(agent, { fontSize: T.fs.sm, fontWeight: 600 }),
            text('·', { color: T.lineStrong }),
            text(klass, { fontSize: T.fs.xs, color: T.ink3 }),
          ]),
        ]),
        col({ gap: 3, width: 170 }, [
          money(amount, { fontSize: T.fs.md }),
          text('NGN · platform pool', { fontSize: 10, color: T.ink4 }),
        ]),
        col({ gap: 3, width: 240 }, [
          text(maker, { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
          text(`Submitted ${when}`, { fontSize: 10, color: T.ink4 }),
        ]),
        col({ gap: 4, width: 190 }, [
          text('Decision window', { fontSize: 10, fontWeight: 600, color: T.ink4, letterSpacing: 0.4 }),
          row({ gap: 6, alignItems: 'center' }, [
            h('div', { width: 6, height: 6, borderRadius: 3, backgroundColor: ttl.startsWith('Expired') ? T.danger : T.warn }),
            text(ttl, { fontSize: T.fs.xs, fontWeight: 650, color: ttl.startsWith('Expired') ? T.danger : T.ink }),
          ]),
        ]),
        row({ gap: 8, flexGrow: 1, justifyContent: 'flex-end' }, [
          button('Open', { variant: mine ? 'primary' : 'secondary', size: 'sm' }),
        ]),
      ],
    );

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({
      right: [chip('Controller · MFA', 'ok', { compact: true, dot: true }), chip('4 waiting', 'warn', { compact: true })],
    }),
    pageHeader({
      crumbs: ['Approvals'],
      title: 'Decisions waiting on you',
      subtitle:
        'One queue for every governed action that needs a second pair of eyes. Funding requests are shown with the Agent, the maker and the time you have left — never with a bare identifier.',
    }),
    col({ padding: '0 26px 26px', gap: 14, flexGrow: 1 }, [
      card(
        [
          row({ gap: 12, alignItems: 'flex-end', width: 1084 }, [
            col({ gap: 6, width: 460 }, [
              text('Filter the queue', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row(
                {
                  height: 42,
                  width: 460,
                  border: `1px solid ${T.lineControl}`,
                  borderRadius: T.radius.sm,
                  padding: '0 12px',
                  gap: 9,
                  alignItems: 'center',
                  backgroundColor: T.surface,
                },
                [iconSearch(14, T.ink3), text('Agent, reference, maker or amount', { fontSize: T.fs.sm, color: T.ink3, flexGrow: 1 })],
              ),
            ]),
            col({ gap: 6, width: 240 }, [
              text('Action type', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 42, width: 240, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 12px', alignItems: 'center', justifyContent: 'space-between' }, [
                text('All governed actions', { fontSize: T.fs.sm }),
                iconChevron(6, T.ink4, 'down'),
              ]),
            ]),
            col({ gap: 6, width: 200 }, [
              text('Window', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 42, width: 200, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 12px', alignItems: 'center', justifyContent: 'space-between' }, [
                text('Open only', { fontSize: T.fs.sm }),
                iconChevron(6, T.ink4, 'down'),
              ]),
            ]),
            row({ gap: 6, flexGrow: 1, justifyContent: 'flex-end' }, [
              button('Clear filters', { variant: 'ghost', size: 'sm' }),
            ]),
          ]),
          divider({ width: 1084 }),
          row({ justifyContent: 'space-between', alignItems: 'center', width: 1084 }, [
            row({ gap: 8 }, [
              text('4 open decisions', { fontSize: T.fs.sm, fontWeight: 650 }),
              text('· 1 expiring soonest', { fontSize: T.fs.xs, color: T.ink3 }),
            ]),
            row({ gap: 7, alignItems: 'center' }, [
              h('div', { width: 24, height: 14, borderRadius: 7, backgroundColor: T.green700, alignItems: 'flex-end', justifyContent: 'center', paddingRight: 2 }, [
                h('div', { width: 10, height: 10, borderRadius: 5, backgroundColor: '#FFFFFF' }),
              ]),
              text('Hiding requests you submitted yourself', { fontSize: T.fs.xs, color: T.ink3 }),
            ]),
          ]),
          // Agent funding cluster — this scenario.
          col({ gap: 8, width: 1084 }, [
            row({ gap: 8, alignItems: 'center' }, [
              eyebrow('AGENT FUNDING'),
              text('2', { fontSize: 10, fontWeight: 700, color: T.ink4 }),
            ]),
            rowItem(REQUEST.ref, REQUEST.agent, 'Standard Agent · Abuja', REQUEST.amount, REQUEST.maker, '2 min ago', 'Expires in 12 min', true),
            rowItem('FR-••••9177', 'Yusuf Adama Stores', 'Standard Agent · Kaduna', '₦40,000.00', 'B. Ogunleye · Agent Network Manager', '18 min ago', 'Expires in 4 min', true),
          ]),
          col({ gap: 8, width: 1084 }, [
            row({ gap: 8, alignItems: 'center' }, [
              eyebrow('OTHER GOVERNED ACTIONS'),
              text('2', { fontSize: 10, fontWeight: 700, color: T.ink4 }),
            ]),
            otherRow('Institution attribution change', 'Kano Microfinance Bank', 'M. Bello · Operations', 'Expires in 41 min'),
            otherRow('Ledger journal reversal', 'JNL-••••3341 · ₦12,400.00', 'A. Musa · Finance Preparer', 'Expires in 51 min'),
          ]),
        ],
        { width: 1120, gap: 11, padding: 18 },
      ),
      notice(
        'info',
        'Approving here does not move money',
        'Approval records the decision. Execution is a separate action you take on the request itself, and it must be taken by the same Controller who approved. The queue says so on every funding row so nobody assumes an approval posted a journal.',
        { width: 1120 },
      ),
    ]),
  ]);

  return desktop({ sidebar: sidebar(CONTROLLER_NAV), statusBar: null, content });
}

function otherRow(type, subject, maker, ttl) {
  return row(
    { gap: 12, alignItems: 'center', width: 1084, padding: '11px 14px', borderRadius: T.radius.md, border: `1px solid ${T.line}` },
    [
      col({ gap: 2, width: 400 }, [
        text(type, { fontSize: T.fs.sm, fontWeight: 650 }),
        text(subject, { fontSize: T.fs.xs, color: T.ink3 }),
      ]),
      text(maker, { fontSize: T.fs.xs, color: T.ink2, width: 300 }),
      col({ gap: 2, width: 190 }, [text(ttl, { fontSize: T.fs.xs, fontWeight: 650 })]),
      row({ flexGrow: 1, justifyContent: 'flex-end' }, [button('Open', { variant: 'secondary', size: 'sm' })]),
    ],
  );
}

/* ------------------------------------------------------------------ C2 */

function c2RequestDetail() {
  const W = { body: 1120 };
  const line = (label, value) =>
    row({ justifyContent: 'space-between', gap: 14, width: 640, padding: '8px 0', borderTop: `1px solid ${T.line}` }, [
      text(label, { fontSize: T.fs.sm, color: T.ink3 }),
      typeof value === 'string' ? text(value, { fontSize: T.fs.sm, fontWeight: 650 }) : value,
    ]);

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({
      right: [chip('Controller · MFA', 'ok', { compact: true, dot: true }), chip('Expires in 12 min', 'warn', { compact: true })],
    }),
    col({ padding: '16px 26px 0', gap: 11 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: W.body }, [
        breadcrumb(['Approvals', 'Agent funding', REQUEST.ref]),
        row({ gap: 8 }, [button('← Back to inbox', { variant: 'ghost', size: 'sm' }), button('Copy reference', { variant: 'secondary', size: 'sm' })]),
      ]),
      row({ justifyContent: 'space-between', alignItems: 'flex-end', width: W.body }, [
        col({ gap: 6, width: 860 }, [
          row({ gap: 10, alignItems: 'center' }, [
            text('Fund Bola Adeyemi', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
            chip('AWAITING APPROVAL', 'warn', { dot: true }),
          ]),
          row({ gap: 10, alignItems: 'baseline' }, [
            text('Request', { fontSize: T.fs.xs, color: T.ink3 }),
            text(REQUEST.ref, { fontSize: T.fs.xs, fontWeight: 700, fontFamily: 'NairaSans' }),
            text('· prepared by', { fontSize: T.fs.xs, color: T.ink3 }),
            text(REQUEST.maker, { fontSize: T.fs.xs, fontWeight: 600 }),
            text('· 13 Dec 2026, 10:42 WAT', { fontSize: T.fs.xs, color: T.ink3 }),
          ]),
        ]),
        money(REQUEST.amount, { fontSize: 34, letterSpacing: -0.9 }),
      ]),
    ]),
    row({ padding: '14px 26px 0', gap: 16, alignItems: 'flex-start', flexGrow: 1 }, [
      col({ gap: 14, width: 716 }, [
        card(
          [
            eyebrow('THE INSTRUCTION YOU ARE APPROVING'),
            line('Action', 'FUND — credit the Agent float from the platform pool'),
            line('Agent', 'Bola Adeyemi · AG-••••1042 · Standard Agent, Wuse II Abuja'),
            line('Amount', money(REQUEST.amount, { fontSize: T.fs.sm })),
            line('Minor units', `${REQUEST.minor} · NGN`),
            line(
              'Agent float now → after posting',
              row({ gap: 7, alignItems: 'baseline' }, [
                money('₦184,500.00', { fontSize: T.fs.sm }),
                text('→', { fontSize: T.fs.sm, color: T.ink3 }),
                money('₦234,500.00', { fontSize: T.fs.sm }),
              ]),
            ),
            line('Fees and commission', 'Computed by the posting, not by this request'),
            col({ gap: 4, width: 640, padding: '10px 0 2px', borderTop: `1px solid ${T.line}` }, [
              text('Reason given by the maker', { fontSize: T.fs.xs, color: T.ink3, fontWeight: 500 }),
              text(REQUEST.reason, { fontSize: T.fs.sm, color: T.ink, lineHeight: 1.55 }),
              row({ gap: 4, alignItems: 'baseline' }, [
                money('₦150,000.00', { fontSize: T.fs.sm, fontWeight: 700 }),
                text(REQUEST.reasonTail, { fontSize: T.fs.sm, color: T.ink, lineHeight: 1.55 }),
              ]),
            ]),
          ],
          { width: 716, gap: 4, padding: 18 },
        ),
        // Evidence the checker can actually rely on.
        card(
          [
            eyebrow('WHAT THE PLATFORM VERIFIED'),
            row({ gap: 12, width: 664 }, [
              col({ gap: 7, width: 322 }, [
                verify('Eligibility at submission', 'Agent ACTIVE, capability present', true),
                verify('Eligibility re-checked now', 'Unchanged since submission', true),
                verify('Funding pool', 'AGENT_FUNDING_POOL-NGN active', true),
              ]),
              col({ gap: 7, width: 322 }, [
                verify('Maker ≠ checker', 'You did not submit this request', true),
                verify('Request fingerprint', `Matches ${REQUEST.intent}`, true),
                verify('Instruction since submission', 'Unchanged — no amendment route exists', true),
              ]),
            ]),
          ],
          { width: 716, gap: 11, padding: 18 },
        ),
      ]),
      // ---- the split: approval then execution, in that order, by the same person
      col({ gap: 14, width: 388 }, [
        card(
          [
            eyebrow('TWO STEPS, ONE DECISION-MAKER'),
            stage(1, 'Approve or reject', 'Active now', 'current', 'Your decision is recorded against this request. No journal is posted.'),
            connector(),
            stage(2, 'Execute the approved request', 'Unlocks after step 1', 'locked', 'A second, deliberate action. You must be the Controller who approved.'),
            divider({ width: 352 }),
            row({ gap: 10, alignItems: 'flex-start', width: 352 }, [
              h('div', { width: 8, height: 8, borderRadius: 4, backgroundColor: T.warn, marginTop: 5, flexShrink: 0 }),
              col({ gap: 2, width: 334 }, [
                text('Approval expires 10:57 WAT', { fontSize: T.fs.xs, fontWeight: 700 }),
                text('If it lapses before execution, the approved request can no longer be executed and a new request is needed.', {
                  fontSize: 11,
                  color: T.ink3,
                  lineHeight: 1.45,
                }),
              ]),
            ]),
          ],
          { width: 388, gap: 10, padding: 16 },
        ),
        card(
          [
            eyebrow('YOUR DECISION'),
            row({ gap: 5, alignItems: 'baseline', width: 352 }, [
              text('Approve', { fontSize: T.fs.md, fontWeight: 650 }),
              money('₦50,000.00', { fontSize: T.fs.md, fontWeight: 700 }),
              text('to Bola Adeyemi?', { fontSize: T.fs.md, fontWeight: 650 }),
            ]),
            text('Approving confirms the amount, the Agent and the stated reason — nothing more. Execution is a separate action on the next screen.', {
              fontSize: 11,
              color: T.ink3,
              lineHeight: 1.5,
              width: 352,
            }),
            row({ gap: 8 }, [button('Reject with reason', { variant: 'secondary', size: 'md' })]),
            button('Approve request', { variant: 'primary', size: 'lg', full: true }),
            text('You will be asked to confirm with MFA before the approval is recorded.', {
              fontSize: 10,
              color: T.ink4,
              textAlign: 'center',
              width: 352,
            }),
          ],
          { width: 388, gap: 9, padding: 16 },
        ),
      ]),
    ]),
    row({ padding: '0 26px 18px' }, [
      card(
        [
          row({ gap: 10, alignItems: 'center', width: 1084 }, [
            eyebrow('AUDIT TRAIL'),
            text('Append-only · visible to Finance Auditor and Internal Audit', { fontSize: 10, color: T.ink4, flexGrow: 1 }),
            button('Open full history', { variant: 'ghost', size: 'sm' }),
          ]),
          divider({ width: 1084 }),
          trail('10:42:04', 'Request created', 'B. Ogunleye · Agent Network Manager · MFA satisfied', T.ok),
          trail('10:42:04', 'Approval opened', 'TTL 900 s · expires 10:57:04', T.info),
          trail('10:44:31', 'Opened for review', 'N. Kalu · Finance Controller', T.ink4),
        ],
        { width: 1120, gap: 9, padding: 16 },
      ),
    ]),
  ]);

  return desktop({ sidebar: sidebar(CONTROLLER_NAV), statusBar: null, content });
}

function verify(label, value, ok) {
  return row({ gap: 8, alignItems: 'flex-start' }, [
    col(
      { width: 15, height: 15, borderRadius: 8, backgroundColor: T.okBg, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 1 },
      [text('✓', { fontSize: 9, fontWeight: 700, color: T.ok, lineHeight: 1 })],
    ),
    col({ gap: 1, width: 296 }, [
      text(label, { fontSize: 11, color: T.ink3 }),
      text(value, { fontSize: T.fs.xs, fontWeight: 650 }),
    ]),
  ]);
}

function stage(n, title, badge, state, body) {
  const active = state === 'current';
  return row(
    {
      gap: 10,
      alignItems: 'flex-start',
      width: 352,
      padding: '11px 12px',
      borderRadius: T.radius.md,
      border: `1px solid ${active ? T.green600 : T.line}`,
      backgroundColor: active ? T.mint : T.surface,
    },
    [
      col(
        {
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: active ? T.green700 : T.sunken,
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        },
        [text(String(n), { fontSize: 10, fontWeight: 700, color: active ? '#FFFFFF' : T.ink3, lineHeight: 1 })],
      ),
      col({ gap: 3, width: 288 }, [
        row({ gap: 7, alignItems: 'center' }, [
          text(title, { fontSize: T.fs.sm, fontWeight: 650, color: active ? T.green700 : T.ink2 }),
          chip(badge, active ? 'ok' : 'neutral', { compact: true }),
        ]),
        text(body, { fontSize: 10, color: T.ink3, lineHeight: 1.45 }),
      ]),
    ],
  );
}

function connector() {
  return row({ width: 352, padding: '0 0 0 21px', height: 10 }, [h('div', { width: 1, height: 10, backgroundColor: T.lineStrong })]);
}

function trail(time, what, who, tone) {
  return row({ gap: 12, alignItems: 'center', width: 1084 }, [
    text(time, { fontSize: 11, fontWeight: 650, color: T.ink3, fontFamily: 'NairaSans', width: 60 }),
    h('div', { width: 7, height: 7, borderRadius: 4, backgroundColor: tone }),
    text(what, { fontSize: T.fs.xs, fontWeight: 650, width: 170 }),
    text(who, { fontSize: T.fs.xs, color: T.ink3, flexGrow: 1 }),
  ]);
}

/* ------------------------------------------------------------------ C3 */

function c3ApprovedThenExecuted() {
  const W = { body: 1120 };
  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({ right: [chip('Approved · awaiting execution', 'gold', { compact: true, dot: true }), chip('Controller · MFA', 'ok', { compact: true })] }),
    col({ padding: '16px 26px 0', gap: 11 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: W.body }, [
        breadcrumb(['Approvals', 'Agent funding', REQUEST.ref, 'Approved']),
        button('Print decision record', { variant: 'secondary', size: 'sm' }),
      ]),
      row({ justifyContent: 'space-between', alignItems: 'flex-end', width: W.body }, [
        col({ gap: 6, width: 880 }, [
          row({ gap: 10, alignItems: 'center' }, [
            text('Approved — now execute it', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
            chip('STEP 1 OF 2 DONE', 'ok', { compact: true }),
          ]),
          text('The approval is recorded and nothing has posted. Execution is your second action, and only you can take it.', {
            fontSize: T.fs.base,
            color: T.ink2,
            lineHeight: 1.5,
            width: 800,
          }),
        ]),
      ]),
    ]),
    row({ padding: '14px 26px 0', gap: 16, alignItems: 'flex-start', flexGrow: 1 }, [
      col({ gap: 14, width: 716 }, [
        card(
          [
            row({ gap: 12, alignItems: 'center', width: 664 }, [
              col(
                { width: 36, height: 36, borderRadius: 18, backgroundColor: T.okBg, border: '1px solid #BFE3D1', alignItems: 'center', justifyContent: 'center' },
                [text('✓', { fontSize: 16, fontWeight: 700, color: T.ok, lineHeight: 1 })],
              ),
              col({ gap: 2, flexGrow: 1 }, [
                text('Approved by N. Kalu · Finance Controller', { fontSize: T.fs.md, fontWeight: 650 }),
                text('13 Dec 2026, 10:47:00 WAT · approval A-••••5502 · MFA satisfied', { fontSize: T.fs.xs, color: T.ink3 }),
              ]),
              chip('Expires 10:57 WAT', 'warn', { compact: true }),
            ]),
            divider({ width: 664 }),
            // The split, drawn as a timeline so the state is unmistakable.
            row({ gap: 0, alignItems: 'stretch', width: 664 }, [
              stateCell('1 · Prepared', 'B. Ogunleye · Agent Network Manager', '10:42', 'done'),
              stateCell('2 · Approved', 'N. Kalu · Finance Controller', '10:47', 'done'),
              stateCell('3 · Executed', 'N. Kalu · Finance Controller', 'Pending', 'current'),
              stateCell('4 · Posted', 'Ledger journal', '—', 'todo'),
            ]),
            divider({ width: 664 }),
            row({ justifyContent: 'space-between', alignItems: 'center', width: 664 }, [
              col({ gap: 3 }, [
                row({ gap: 6, alignItems: 'baseline' }, [
                  text('Amount to execute', { fontSize: T.fs.xs, color: T.ink3 }),
                  money('₦50,000.00', { fontSize: T.fs.md }),
                ]),
                text('Bola Adeyemi · AG-••••1042 · NGN · platform pool', { fontSize: T.fs.xs, color: T.ink2 }),
              ]),
              button('Execute approved request', { variant: 'primary', size: 'lg' }),
            ]),
            notice(
              'warn',
              'Execution is irreversible',
              'Once executed, the ledger posts and the Agent float moves. There is no reversal route from this screen — a correction would be a separate governed reversal, decided by someone else.',
              { width: 664 },
            ),
          ],
          { width: 716, gap: 12, padding: 18 },
        ),
        card(
          [
            eyebrow('WHO ACTS NEXT'),
            row({ gap: 10, alignItems: 'flex-start', width: 664 }, [
              col({ gap: 2, width: 320 }, [
                text('You, now', { fontSize: T.fs.sm, fontWeight: 700, color: T.green700 }),
                text('Execute within the remaining window, or let it lapse. Nobody else can execute your approval.', { fontSize: 11, color: T.ink3, lineHeight: 1.5 }),
              ]),
              col({ gap: 2, width: 320 }, [
                text('Then nobody — it is posted', { fontSize: T.fs.sm, fontWeight: 700 }),
                text('The maker sees the receipt. Finance Auditor reads the journal. No approval step remains.', { fontSize: 11, color: T.ink3, lineHeight: 1.5 }),
              ]),
            ]),
          ],
          { width: 716, gap: 10, padding: 16 },
        ),
      ]),
      col({ gap: 14, width: 388 }, [
        card(
          [
            eyebrow('AFTER EXECUTION'),
            text('What the record will show', { fontSize: T.fs.md, fontWeight: 650 }),
            divider({ width: 352 }),
            kvPair('Journal', 'Created and linked to the request'),
            kvPair(
              'Agent float',
              row({ gap: 4, alignItems: 'baseline' }, [
                money('₦234,500.00', { fontSize: T.fs.xs }),
                text('+ ₦50,000', { fontSize: 10, color: T.ink3 }),
              ]),
            ),
            kvPair('Fees', 'Computed by the posting'),
            kvPair('Receipt', 'Readable by the maker'),
            divider({ width: 352 }),
            text('The screen will replace this panel with the journal receipt and its reference, so the operator leaves with proof rather than a status word.', {
              fontSize: 11,
              color: T.ink3,
              lineHeight: 1.5,
              width: 352,
            }),
          ],
          { width: 388, gap: 8, padding: 16 },
        ),
        card(
          [
            eyebrow('IF IT LAPSES'),
            text('Nothing posts', { fontSize: T.fs.md, fontWeight: 650 }),
            text('An expired approval cannot be executed. The request closes as expired and the maker prepares a new one. The design says this before the operator waits, not after.', {
              fontSize: 11,
              color: T.ink3,
              lineHeight: 1.5,
              width: 352,
            }),
          ],
          { width: 388, gap: 8, padding: 16 },
        ),
      ]),
    ]),
  ]);

  return desktop({ sidebar: sidebar(CONTROLLER_NAV), statusBar: null, content });
}

function stateCell(label, who, time, state) {
  const tone = {
    done: { bar: T.ok, bg: T.surface },
    current: { bar: T.gold500, bg: '#FFFBF1' },
    todo: { bar: T.lineStrong, bg: T.surface },
  }[state];
  return col({ gap: 4, width: 166, padding: '10px 10px', backgroundColor: tone.bg, borderTop: `2px solid ${tone.bar}` }, [
    text(label, { fontSize: 11, fontWeight: 700, color: state === 'todo' ? T.ink3 : T.ink }),
    text(who, { fontSize: 10, color: T.ink3, lineHeight: 1.4, width: 146 }),
    text(time, { fontSize: 10, fontWeight: 650, color: state === 'current' ? T.warn : T.ink4 }),
  ]);
}

function kvPair(label, value) {
  return row({ justifyContent: 'space-between', gap: 10, width: 352, alignItems: 'baseline' }, [
    text(label, { fontSize: T.fs.xs, color: T.ink3 }),
    typeof value === 'string'
      ? text(value, { fontSize: T.fs.xs, fontWeight: 650, color: T.ink, textAlign: 'right', maxWidth: 230 })
      : value,
  ]);
}

module.exports = { c1ApprovalsInbox, c2RequestDetail, c3ApprovedThenExecuted, CONTROLLER_NAV, REQUEST };
