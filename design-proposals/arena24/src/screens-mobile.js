/**
 * ARENA 24 — 390px Customer 360 adaptation. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * The desktop record answers four questions in reading order: who is this, can they transact,
 * what happened, what may I do. The narrow frame keeps exactly that order and drops everything
 * else — the same facts, never a squeezed copy of the 1440 layout.
 */
const {
  T, h, row, col, text, eyebrow, chip, button, card, notice,
  divider, avatar, iconChevron, money, naira, logomark, iconSearch,
} = require('./ds');
const { mobile } = require('./render');

function m1Customer360Mobile() {
  const W = 390;
  const pad = 16;
  const inner = W - pad * 2;

  const fact = (label, value, sub) =>
    col({ gap: 2, width: inner / 2 - 8 }, [
      text(label, { fontSize: 9, fontWeight: 700, letterSpacing: 0.5, color: T.ink4 }),
      value,
      sub ? text(sub, { fontSize: 10, color: T.ink4, lineHeight: 1.35 }) : null,
    ].filter(Boolean));

  const action = (label, meta, primary) =>
    row(
      {
        padding: primary ? '11px 12px' : '10px 12px',
        borderRadius: T.radius.md,
        border: `1px solid ${primary ? T.green600 : T.line}`,
        backgroundColor: primary ? T.green700 : T.surface,
        justifyContent: 'space-between',
        alignItems: 'center',
        width: inner,
      },
      [
        col({ gap: 1, width: inner - 80 }, [
          text(label, { fontSize: 13, fontWeight: 650, color: primary ? '#FFFFFF' : T.ink }),
          text(meta, { fontSize: 10, color: primary ? '#CFE3D8' : T.ink3, lineHeight: 1.35 }),
        ]),
        text(primary ? 'Open' : 'Open', { fontSize: 10, fontWeight: 700, color: primary ? '#FFFFFF' : T.green700 }),
      ],
    );

  const handoff = (label, owner) =>
    row({ justifyContent: 'space-between', alignItems: 'center', width: inner, padding: '8px 2px', borderBottom: `1px solid ${T.line}` }, [
      text(label, { fontSize: 11.5, color: T.ink3 }),
      text(owner, { fontSize: 9, fontWeight: 700, letterSpacing: 0.3, color: T.ink4 }),
    ]);

  return mobile({
    content: col({ width: W, height: 1000, backgroundColor: T.canvas }, [
      // App bar — back, context, search. No rail: the rail is a desktop affordance.
      col({ backgroundColor: T.green800, padding: '12px 16px 10px' }, [
        row({ alignItems: 'center', justifyContent: 'space-between', width: inner }, [
          row({ gap: 10, alignItems: 'center' }, [
            logomark(22),
            text('Customer 360', { fontSize: 11, fontWeight: 700, color: '#FFFFFF', letterSpacing: 0.6 }),
          ]),
          row({ gap: 7, alignItems: 'center' }, [
            text('CS', { fontSize: 9, fontWeight: 700, color: '#0B3D2E', letterSpacing: 0.4, backgroundColor: T.gold500, padding: '3px 6px', borderRadius: 4 }),
            avatar('MO', 24, 'gold'),
          ]),
        ]),
        row({ gap: 8, alignItems: 'center', marginTop: 10, width: inner }, [
          row({ gap: 5, alignItems: 'center' }, [
            iconChevron(7, '#BFD6C8', 'left'),
            text('Results', { fontSize: 11, fontWeight: 600, color: '#CFE3D8' }),
          ]),
          h('div', { flexGrow: 1 }),
          row(
            {
              height: 30,
              padding: '0 9px',
              gap: 6,
              alignItems: 'center',
              backgroundColor: 'rgba(255,255,255,0.10)',
              borderRadius: T.radius.sm,
              border: '1px solid rgba(255,255,255,0.16)',
            },
            [iconSearch(12, '#CFE3D8'), text('Search', { fontSize: 11, color: '#CFE3D8' })],
          ),
        ]),
      ]),

      col({ padding: `14px ${pad}px 0`, gap: 12 }, [
        // 1. Who this is.
        row({ gap: 11, alignItems: 'center', width: inner }, [
          avatar('AO', 44),
          col({ gap: 3, flexGrow: 1 }, [
            text('Adaeze N. Okonkwo', { fontSize: 19, fontWeight: 700, letterSpacing: -0.4, lineHeight: 1.15 }),
            row({ gap: 5 }, [text('mn-••••4821', { fontSize: 10, fontWeight: 600, color: T.ink2, fontFamily: 'NairaSans' }), chip('ACTIVE', 'ok', { compact: true, dot: true })]),
          ]),
        ]),

        // 2. Can they transact — the answer before any detail.
        row({ border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, width: inner }, [
          col({ gap: 2, padding: '10px 12px', width: inner / 2, borderRight: `1px solid ${T.line}` }, [
            text('CAN TRANSACT NOW', { fontSize: 9, fontWeight: 700, letterSpacing: 0.5, color: T.ink4 }),
            row({ gap: 6, alignItems: 'center' }, [
              h('div', { width: 7, height: 7, borderRadius: 4, backgroundColor: T.ok }),
              text('Yes', { fontSize: 15, fontWeight: 700, color: T.ok }),
            ]),
            text('No lifecycle or restriction block', { fontSize: 10, color: T.ink3, lineHeight: 1.35 }),
          ]),
          col({ gap: 2, padding: '10px 12px', width: inner / 2 - 1 }, [
            text('BALANCE', { fontSize: 9, fontWeight: 700, letterSpacing: 0.5, color: T.ink4 }),
            money('₦86,420.15', { fontSize: 17 }),
            text('NGN · 2 wallets open', { fontSize: 10, color: T.ink3 }),
          ]),
        ]),

        // 3. The strip becomes two rows of facts, not five columns.
        col({ gap: 9, width: inner, padding: '2px 0' }, [
          row({ gap: 8 }, [
            fact('KYC', text('Level 2 · Approved', { fontSize: 12, fontWeight: 650 }), 'Caps outbound at ₦200,000/day'),
            fact('RESTRICTIONS', text('None active', { fontSize: 12, fontWeight: 650, color: T.ok }), 'No freeze, hold or config block'),
          ]),
          row({ gap: 8 }, [
            fact('SERVICE CLASS', text('Retail — Standard', { fontSize: 12, fontWeight: 650 }), 'Sets fees and limits'),
            fact('LAST ACTIVITY', text('Cash-in 2 h ago', { fontSize: 12, fontWeight: 650 }), 'Agent Bola Adeyemi, Abuja'),
          ]),
        ]),

        notice(
          'neutral',
          'Nothing on this record is blocking a transfer',
          'A failed transfer was refused by the per-transaction check, not by this account state. Open Wallets & activity before raising a ticket.',
          { width: inner },
        ),

        // 4. What you may do — primary action first, hand-offs named.
        col({ gap: 7, width: inner }, [
          eyebrow('PERMITTED NEXT ACTIONS'),
          action('Log a support ticket', 'Opens the queue with this customer prefilled.', true),
          action('View wallet statement', 'Read-only NGN statement.', false),
          action('Move service class', 'A second operator approves.', false),
        ]),

        col({ gap: 0, width: inner, marginTop: 2 }, [
          eyebrow('NOT YOURS TO DO'),
          handoff('Suspend or close customer', 'OPERATIONS'),
          handoff('Approve KYC / lift restriction', 'COMPLIANCE'),
        ]),
      ]),

      h('div', { flexGrow: 1 }),

      // Bottom sheet: what the desktop sidebar carried, in three taps.
      row(
        {
          borderTop: `1px solid ${T.line}`,
          backgroundColor: T.surface,
          padding: '9px 16px 12px',
          justifyContent: 'space-between',
          width: W,
        },
        ['Search', 'Record', 'Ticket', 'Handoff'].map((l, i) =>
          col({ alignItems: 'center', gap: 4, width: 74 }, [
            h('div', { width: 18, height: 18, borderRadius: 5, backgroundColor: i === 1 ? T.mint : T.sunken, border: `1px solid ${i === 1 ? T.mintStrong : T.line}` }),
            text(l, { fontSize: 9.5, fontWeight: i === 1 ? 700 : 500, color: i === 1 ? T.green700 : T.ink3 }),
          ]),
        ),
      ),
      row({ backgroundColor: T.green800, padding: '5px 16px', justifyContent: 'space-between', alignItems: 'center', width: W }, [
        text('Session 02:41 · MFA', { fontSize: 8.5, color: '#BFD6C8', fontWeight: 600, letterSpacing: 0.3 }),
        text('PROPOSED · NOT IMPLEMENTED', { fontSize: 8, color: '#9DBFAE', fontWeight: 700, letterSpacing: 0.3 }),
      ]),
    ]),
  });
}

module.exports = { m1Customer360Mobile };
