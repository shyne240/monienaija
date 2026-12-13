/**
 * ARENA 24 — Scenario A: Customer Service searches for a customer and opens Customer 360.
 * PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Permissions verified against `src/authorization-catalogue/authorization-catalogue.seed.ts`
 * (CUSTOMER_SERVICE): customer.view, customer.view_wallets, customer.view_transactions,
 * customer.view_address, customer.view_contact_methods, customer.manage_support_case,
 * customer.manage_classes. It holds NO customer.activate/suspend/close, NO kyc.*, NO
 * compliance/risk function and NO agent function. Every action surfaced or withheld below
 * follows that list.
 */
const {
  T, h, row, col, text, naira, eyebrow, chip, button, card, field, notice, stat, kv,
  divider, breadcrumb, avatar, proposedBadge, iconSearch, iconChevron,
} = require('./ds');
const { sidebar, statusBar, pageHeader } = require('./shell');
const { desktop, mobile } = require('./render');

const PERSON = {
  name: 'Adaeze N. Okonkwo',
  legal: 'Adaeze Ngozi Okonkwo',
  reference: 'mn-••••4821',
  status: 'ACTIVE',
  kyc: 'LEVEL_2 · APPROVED',
  phone: '+234 80• •••• 4821',
  email: 'a•••@gmail.com',
  opened: '14 Apr 2026',
  class: 'Retail — Standard',
  wallets: '₦86,420.15',
  lastActive: '2 hours ago',
};

const CUSTOMER_SERVICE_NAV = {
  roleLabel: 'Customer Service',
  sectionsActive: 1,
  items: [
    { header: true, label: 'Find and serve' },
    { label: 'Customer search', active: true },
    { label: 'Support inbox', badge: 7, badgeTone: 'warn' },
    { header: true, label: 'Reference' },
    { label: 'Customer classes' },
    { label: 'What I can / cannot do' },
  ],
  user: { initials: 'AO', name: 'A. Okafor' },
};

/* ------------------------------------------------------------------ A1 */

function a1SearchResults() {
  const W = { body: 1120 };

  const result = (name, ref, status, tone, sub, active) =>
    row(
      {
        padding: '12px 14px',
        gap: 13,
        alignItems: 'center',
        backgroundColor: active ? T.mint : T.surface,
        border: `1px solid ${active ? T.mintStrong : T.line}`,
        borderRadius: T.radius.md,
        width: 996,
      },
      [
        avatar(name.split(' ').map((p) => p[0]).slice(0, 2).join(''), 34, active ? 'mint' : 'gold'),
        col({ gap: 2, width: 520 }, [
          row({ gap: 8, alignItems: 'center' }, [
            text(name, { fontSize: T.fs.md, fontWeight: 650 }),
            chip(status, tone, { compact: true, dot: true }),
          ]),
          text(sub, { fontSize: T.fs.xs, color: T.ink3 }),
        ]),
        col({ gap: 2, width: 200 }, [
          text(ref, { fontSize: T.fs.xs, color: T.ink2, fontWeight: 600, fontFamily: 'NairaSans' }),
          text('NIN-linked · 1 wallet', { fontSize: T.fs.xs, color: T.ink4 }),
        ]),
        h('div', { width: 1, height: 28, backgroundColor: T.line }),
        button('Open Customer 360', { variant: active ? 'primary' : 'secondary', size: 'sm' }),
      ],
    );

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({}),
    pageHeader({
      crumbs: ['Customers'],
      title: 'Customer search',
      subtitle:
        'One search box for the three identifiers staff hold: name, customer reference, or an authorised contact. Filters narrow the queue; they never widen what you may see.',
    }),
    col({ padding: '0 26px 26px', gap: 14, flexGrow: 1 }, [
      card(
        [
          row({ gap: 14, alignItems: 'flex-start', width: 1084 }, [
            col({ gap: 6, width: 420 }, [
              text('Search', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row(
                {
                  height: 46,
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
                  text('Adaeze', { fontSize: T.fs.md, fontWeight: 600, flexGrow: 1 }),
                  h('div', { width: 1.5, height: 20, backgroundColor: T.green600 }),
                ],
              ),
              text('Matches display name, legal name, reference and authorised contact values.', {
                fontSize: T.fs.xs,
                color: T.ink3,
              }),
            ]),
            col({ gap: 6, width: 196 }, [
              text('Status', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 46, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 12px', gap: 8, justifyContent: 'space-between' }, [
                text('All open statuses', { fontSize: T.fs.xs, color: T.ink }),
                iconChevron(6, T.ink4, 'down'),
              ]),
            ]),
            col({ gap: 6, width: 168 }, [
              text('KYC level', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 46, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 12px', gap: 8, justifyContent: 'space-between' }, [
                text('Any level', { fontSize: T.fs.xs, color: T.ink }),
                iconChevron(6, T.ink4, 'down'),
              ]),
            ]),
            col({ gap: 6, width: 156 }, [
              text('Opened', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
              row({ height: 46, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 12px', gap: 8, justifyContent: 'space-between' }, [
                text('Any time', { fontSize: T.fs.xs, color: T.ink }),
                iconChevron(6, T.ink4, 'down'),
              ]),
            ]),
            col({ gap: 6, width: 96, justifyContent: 'flex-end', alignItems: 'flex-end' }, [
              text(' ', { fontSize: T.fs.xs }),
              button('Clear', { variant: 'ghost', size: 'sm' }),
            ]),
          ]),
          divider({ width: 1084 }),
          row({ justifyContent: 'space-between', alignItems: 'center', width: 1084 }, [
            row({ gap: 8, alignItems: 'center' }, [
              text('4 matches for “Adaeze”', { fontSize: T.fs.sm, fontWeight: 650 }),
              chip('Ranked: reference, name, contact', 'neutral', { compact: true }),
            ]),
            text('Masked contact values are matched server-side; the search term is not stored.', {
              fontSize: T.fs.xs,
              color: T.ink4,
            }),
          ]),
          result(PERSON.name, PERSON.reference, 'Active', 'ok', 'Individual · Level 2 · Abuja (FCT) · last active 2 hours ago', true),
          result('Adaeze Okonkwo-Bello', 'mn-••••7712', 'Suspended', 'danger', 'Individual · Level 1 · Lagos · suspended 9 Nov 2026', false),
          result('Adaeze Ventures Ltd', 'mn-••••3390', 'Pending KYC', 'warn', 'Business · Level 0 · Kano · submitted 2 Dec 2026', false),
          result('Chiadiké Adaeze', 'mn-••••1044', 'Active', 'ok', 'Individual · Level 2 · Enugu · last active yesterday', false),
        ],
        { gap: 11, padding: 18, width: 1120 },
      ),
      // Non-blocking guidance: what this role can act on once a record is open.
      row({ gap: 14, alignItems: 'stretch', width: 1120 }, [
        card(
          [
            eyebrow('YOUR ROLE'),
            text('Customer Service — read, serve, route', { fontSize: T.fs.md, fontWeight: 650 }),
            text(
              'You can read the customer, their wallets and their transactions, log and answer support tickets, and move a customer between service classes. Lifecycle changes, KYC decisions and restriction lifts belong to another team — Customer 360 names who, so you can hand off without guessing.',
              { fontSize: T.fs.sm, color: T.ink2, lineHeight: 1.55, width: 654 },
            ),
            row({ gap: 6 }, [chip('7 tickets in my queue', 'warn', { compact: true }), chip('No lifecycle authority', 'neutral', { compact: true })]),
          ],
          { width: 700 },
        ),
        card(
          [
            eyebrow('SEARCH COVERAGE'),
            text('What this box does not search', { fontSize: T.fs.md, fontWeight: 650 }),
            text(
              'Agents, tickets, journals and audit events keep their own workspace and their own permission. Listing them here would offer a result you could not open.',
              { fontSize: T.fs.sm, color: T.ink2, lineHeight: 1.55, width: 356 },
            ),
          ],
          { width: 406 },
        ),
      ]),
    ]),
  ]);

  return desktop({ sidebar: sidebar(CUSTOMER_SERVICE_NAV), statusBar: null, content });
}

/* ------------------------------------------------------------------ A2 */

function a2Customer360() {
  // Body geometry is explicit so every column has a real width: 1440 − 268 rail − 52 gutters = 1120,
  // split 746 (record) / 356 (actions). Cards inside the record row are 446 and 284.
  const W = { rail: 268, body: 1120, record: 746, actions: 356, cardA: 446, cardB: 284 };

  const tab = (label, active, count) =>
    row(
      {
        padding: '11px 2px',
        gap: 7,
        borderBottom: active ? `2px solid ${T.green700}` : '2px solid transparent',
        marginBottom: -1,
      },
      [
        text(label, { fontSize: T.fs.sm, fontWeight: active ? 700 : 500, color: active ? T.green700 : T.ink3 }),
        count ? chip(String(count), 'neutral', { compact: true }) : null,
      ].filter(Boolean),
    );

  const accessCell = (label, value, sub, last) =>
    col(
      {
        gap: 3,
        padding: '9px 15px',
        width: 224,
        borderRight: last ? 'none' : `1px solid ${T.line}`,
      },
      [
        text(label, { fontSize: T.fs.label, fontWeight: 600, color: T.ink3, letterSpacing: 0.4 }),
        value,
        text(sub, { fontSize: 11, color: T.ink4, lineHeight: 1.4 }),
      ],
    );

  // Amounts are separate spans: a ₦ glyph comes from a different font, and a space at that
  // boundary is dropped by the renderer, so the value is never embedded mid-sentence.
  const timeline = (time, title, amount, tail, body, tone) =>
    row({ gap: 12, alignItems: 'flex-start' }, [
      col({ alignItems: 'center', width: 12 }, [
        h('div', { width: 9, height: 9, borderRadius: 5, backgroundColor: tone }),
      ]),
      col({ gap: 2, width: 676 }, [
        row({ gap: 7, alignItems: 'center' }, [
          text(title, { fontSize: T.fs.sm, fontWeight: 650 }),
          amount ? naira(amount, { fontSize: T.fs.sm, fontWeight: 700 }) : null,
          tail ? text(tail, { fontSize: T.fs.sm, color: T.ink2 }) : null,
          text(time, { fontSize: T.fs.xs, color: T.ink4 }),
        ].filter(Boolean)),
        text(body, { fontSize: T.fs.xs, color: T.ink2, lineHeight: 1.5 }),
      ]),
    ]);

  const actionRow = (label, meta, variant, handoff) =>
    row(
      {
        padding: '8px 11px',
        border: `1px solid ${handoff ? T.line : T.lineStrong}`,
        borderRadius: T.radius.md,
        backgroundColor: handoff ? '#FAFBFA' : T.surface,
        justifyContent: 'space-between',
        gap: 10,
        width: 320,
      },
      [
        col({ gap: 1, width: handoff ? 230 : 206 }, [
          text(label, { fontSize: T.fs.sm, fontWeight: 650, color: handoff ? T.ink3 : T.ink }),
          text(meta, { fontSize: T.fs.xs, color: handoff ? T.ink4 : T.ink3, lineHeight: 1.45 }),
        ]),
        // A hand-off is stated as text, never rendered as a button that would fail on click.
        handoff
          ? text(handoff, { fontSize: 10, fontWeight: 700, letterSpacing: 0.3, color: T.ink4 })
          : button('Open', { variant, size: 'sm' }),
      ],
    );

  const content = col({ flexGrow: 1, minHeight: 0 }, [
    statusBar({
      right: [chip('Customer Service', 'neutral', { compact: true }), chip('MFA', 'ok', { compact: true, dot: true })],
    }),
    // Identity band — who this is, before any card.
    col({ padding: '10px 26px 0', gap: 10 }, [
      row({ justifyContent: 'space-between', alignItems: 'center', width: W.body }, [
        breadcrumb(['Customers', 'Search', 'Customer 360']),
        row({ gap: 8 }, [
          button('← Back to results', { variant: 'ghost', size: 'sm' }),
          button('Copy reference', { variant: 'secondary', size: 'sm' }),
        ]),
      ]),
      row({ gap: 16, alignItems: 'center', width: W.body }, [
        avatar('AO', 58),
        col({ gap: 6, width: 900 }, [
          row({ gap: 10, alignItems: 'center' }, [
            text(PERSON.name, { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.1 }),
            chip('ACTIVE', 'ok', { dot: true }),
            chip('Individual', 'neutral'),
            chip('Level 2 KYC', 'info'),
          ]),
          row({ gap: 12 }, [
            text(`Ref ${PERSON.reference}`, { fontSize: T.fs.xs, color: T.ink2, fontWeight: 600, fontFamily: 'NairaSans' }),
            text('·', { color: T.lineStrong }),
            text(`Legal name ${PERSON.legal}`, { fontSize: T.fs.xs, color: T.ink3 }),
            text('·', { color: T.lineStrong }),
            text(`Customer since ${PERSON.opened}`, { fontSize: T.fs.xs, color: T.ink3 }),
          ]),
        ]),
      ]),
      // Answer to "can they transact right now?" — one line, five facts.
      row(
        { border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, width: W.body },
        [
          accessCell('CAN TRANSACT NOW', row({ gap: 7 }, [h('div', { width: 8, height: 8, borderRadius: 4, backgroundColor: T.ok }), text('Yes', { fontSize: T.fs.sm, fontWeight: 700, color: T.ok })]), 'Lifecycle, wallet and restrictions all clear.'),
          accessCell('KYC', text(PERSON.kyc, { fontSize: T.fs.sm, fontWeight: 650 }), 'Caps outbound at ₦200,000 a day.'),
          accessCell('RESTRICTIONS', text('None active', { fontSize: T.fs.sm, fontWeight: 650, color: T.ok }), 'No frozen, blacklisted or configuration block.'),
          accessCell('SERVICE CLASS', text(PERSON.class, { fontSize: T.fs.sm, fontWeight: 650 }), 'Class sets fees and limits, not access.'),
          accessCell('WALLETS', text('2 open · NGN', { fontSize: T.fs.sm, fontWeight: 650 }), 'Ledger-derived balance, never a cached column.', true),
        ],
      ),
    ]),
    // Tabs on a hairline, so the whole record reads as one object.
    col({ padding: '2px 26px 0', borderBottom: `1px solid ${T.line}` }, [
      row({ gap: 24, width: W.body }, [
        tab('Overview', true),
        tab('Wallets & activity', false, 2),
        tab('Support tickets', false, 1),
        tab('Personal & contact', false),
        tab('Proof of address', false),
        tab('Lifecycle & audit', false),
      ]),
    ]),
    row({ padding: '13px 26px 0', gap: 18, alignItems: 'flex-start', flexGrow: 1, minHeight: 0 }, [
      col({ gap: 16, width: W.record }, [
        row({ gap: 16, alignItems: 'flex-start' }, [
          card(
            [
              row({ justifyContent: 'space-between', alignItems: 'center', width: 414 }, [
                eyebrow('ACCOUNT & ACCESS'),
                chip('Checked 2 min ago', 'neutral', { compact: true }),
              ]),
              row({ gap: 20, width: 414 }, [
                col({ gap: 2, width: 200 }, [
                  text('Total balance', { fontSize: T.fs.xs, color: T.ink3 }),
                  naira(PERSON.wallets, { fontSize: 30, color: T.ink, letterSpacing: -0.8 }),
                  text('NGN across 2 wallets', { fontSize: 11, color: T.ink4 }),
                ]),
                col({ gap: 8, width: 186 }, [
                  kv('Wallet state', row({ gap: 6 }, [h('div', { width: 7, height: 7, borderRadius: 4, backgroundColor: T.ok }), text('Open', { fontSize: T.fs.sm, fontWeight: 650 })])),
                  kv('Last cash-in', row({ gap: 6 }, [naira('₦15,000.00', { fontSize: T.fs.sm }), text('· 2 h ago', { fontSize: T.fs.xs, color: T.ink3 })])),
                  kv('Daily outbound used', text('₦18,000 / ₦200,000', { fontSize: T.fs.sm, fontWeight: 650 })),
                ]),
              ]),
              divider({ width: 414 }),
              notice(
                'neutral',
                'No restriction is blocking this customer',
                'If the customer reports a failed transfer, the refusal came from the per-transaction check, not from this account state. Check the failed item under Wallets & activity before raising a ticket.',
                { width: 414 },
              ),
            ],
            { width: W.cardA, gap: 11, padding: 16 },
          ),
          card(
            [
              eyebrow('IDENTITY'),
              text('Verified identity', { fontSize: T.fs.md, fontWeight: 650 }),
              kv('Primary phone', row({ gap: 6 }, [text(PERSON.phone, { fontSize: T.fs.sm, fontWeight: 600 }), chip('Verified', 'ok', { compact: true })])),
              kv('Email', row({ gap: 6 }, [text(PERSON.email, { fontSize: T.fs.sm, fontWeight: 600 }), chip('Verified', 'ok', { compact: true })])),
              kv('KYC level', text('Level 2 — BVN + ID', { fontSize: T.fs.sm, fontWeight: 600 })),
              divider({ width: 246 }),
              text('Contact values are masked for every role. Identity documents are readable by Compliance only.', {
                fontSize: T.fs.xs,
                color: T.ink3,
                lineHeight: 1.5,
              }),
            ],
            { width: W.cardB, gap: 10, padding: 16 },
          ),
        ]),
        // Relevant activity, limited to what this role may actually read.
        card(
          [
            row({ justifyContent: 'space-between', alignItems: 'center', width: 714 }, [
              col({ gap: 2 }, [
                eyebrow('RELEVANT ACTIVITY'),
                text('Last 30 days', { fontSize: T.fs.md, fontWeight: 650 }),
              ]),
              row({ gap: 7 }, [
                chip('Wallets', 'neutral', { compact: true }),
                chip('Transactions', 'neutral', { compact: true }),
                chip('Tickets', 'neutral', { compact: true }),
                button('Open full history', { variant: 'secondary', size: 'sm' }),
              ]),
            ]),
            divider({ width: 714 }),
            timeline('2 h ago', 'Cash-in', '₦15,000.00', '· Agent Bola Adeyemi', 'Completed. Cash-to-wallet at AG-••••1042, Abuja. No fee applied.', T.ok),
            timeline('Yesterday', 'Support ticket SUP-••••2215', null, 'resolved', '“Wallet not showing balance” — closed after the ledger settled.', T.info),
            timeline('3 days ago', 'Transfer out', '₦9,500.00', '· MonieNaija wallet', 'Completed. Beneficiary reference is stored on the transaction, never on this record.', T.ink4),
          ],
          { width: W.record, gap: 11, padding: 16 },
        ),
      ]),
      // ------------------------------------------------ permitted next actions
      card(
        [
          eyebrow('PERMITTED NEXT ACTIONS'),
          text('What you can do, from here', { fontSize: T.fs.md, fontWeight: 650 }),
          text('Every action is backed by a function your role holds. Actions you cannot take name their owner.', {
            fontSize: T.fs.xs,
            color: T.ink3,
            lineHeight: 1.45,
          }),
          divider({ width: 320 }),
          actionRow('Log a support ticket', 'Opens the queue with this customer prefilled.', 'primary'),
          actionRow('Open support inbox', '1 open · 3 resolved this month.', 'secondary'),
          actionRow('Move service class', 'A second operator approves the change.', 'secondary'),
          actionRow('View wallet statement', 'Read-only NGN statement.', 'secondary'),
          divider({ width: 320 }),
          eyebrow('NOT AVAILABLE TO YOUR ROLE'),
          actionRow('Suspend or close customer', 'Operations owns customer lifecycle.', null, 'OPERATIONS'),
          actionRow('Approve KYC, lift a restriction', 'Compliance decides; Risk lifts holds.', null, 'COMPLIANCE'),
          actionRow('Move money or fund a wallet', 'Finance posts every movement.', null, 'FINANCE'),
        ],
        { width: W.actions, gap: 7, padding: 15 },
      ),
    ]),
  ]);

  return desktop({ sidebar: sidebar(CUSTOMER_SERVICE_NAV), statusBar: null, content });
}

module.exports = { a1SearchResults, a2Customer360, PERSON, CUSTOMER_SERVICE_NAV };
