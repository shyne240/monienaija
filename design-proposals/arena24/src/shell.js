/**
 * ARENA 24 — proposed Admin Web shell. PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Navigation model proposed here is derived only from implemented views and the
 * `canAccessAdminView` function-code guards, regrouped by the job an operator is doing:
 *   Work (Dashboard, My queue)        Customers  (search, Customer 360, classes, support)
 *   Agents (directory, classes, funding)   Money (transactions, cash-in/out, cash-to-cash)
 *   Finance (ledger, reconciliation, funds, banking)   Pricing (fees, commissions, rewards,
 *   products, limits)   Risk (KYC, compliance, fraud)   Platform (workforce, roles, approvals,
 *   health, audit, notifications)
 * No destination is invented; every entry maps to an existing AdminView key.
 */
const { T, h, row, col, text, eyebrow, chip, avatar, proposedBadge, logomark, divider, iconSearch, iconChevron, sectionTile } = require('./ds');

const RAIL = [
  { short: 'HM', label: 'Home' },
  { short: 'CU', label: 'Customers' },
  { short: 'AG', label: 'Agents' },
  { short: 'MO', label: 'Money' },
  { short: 'FI', label: 'Finance' },
  { short: 'PR', label: 'Pricing' },
  { short: 'RK', label: 'Risk' },
  { short: 'PL', label: 'Platform' },
];

/**
 * The role-aware panel. `items` is an ordered list of {label, badge?, active?} and every item
 * shown is one this principal's function codes already open today.
 */
function sidebar({ role, roleLabel, sectionsActive = 0, items = [], user = { initials: 'AO', name: 'A. Okafor' }, width = 268, compact = false }) {
  const railWidth = 64;
  return row(
    { width, flexShrink: 0, alignSelf: 'stretch', borderRight: `1px solid ${T.line}` },
    [
      // Icon rail — section switch, not a menu of destinations.
      col(
        {
          width: railWidth,
          backgroundColor: T.green800,
          padding: '18px 0 14px',
          alignItems: 'center',
          gap: 6,
          flexShrink: 0,
          alignSelf: 'stretch',
        },
        [
          row({ height: 34, alignItems: 'center', justifyContent: 'center', marginBottom: 14 }, [logomark(26)]),
          ...RAIL.map((r, i) => sectionTile(r.short, i === sectionsActive)),
          h('div', { flexGrow: 1 }),
          avatar(user.initials, 32, 'gold'),
        ],
      ),
      // Section panel.
      col(
        {
          flexGrow: 1,
          backgroundColor: '#FCFDFC',
          padding: '18px 14px 16px',
          gap: 4,
          minWidth: 0,
          alignSelf: 'stretch',
        },
        [
          row({ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }, [
            eyebrow(RAIL[sectionsActive].label, { color: T.ink3 }),
            iconChevron(6, T.ink4, 'down'),
          ]),
          ...items.map((item, i) =>
            row(
              {
                padding: item.header ? '10px 10px 4px' : '8px 10px',
                borderRadius: 8,
                backgroundColor: item.active ? T.mint : 'transparent',
                border: item.active ? `1px solid ${T.mintStrong}` : '1px solid transparent',
                gap: 8,
                justifyContent: 'space-between',
              },
              item.header
                ? [eyebrow(item.label, { fontSize: 10, color: T.ink4 })]
                : [
                    text(item.label, {
                      fontSize: T.fs.sm,
                      fontWeight: item.active ? 650 : 500,
                      color: item.active ? T.green700 : T.ink2,
                      flexGrow: 1,
                    }),
                    item.badge
                      ? row(
                          {
                            minWidth: 20,
                            height: 18,
                            padding: '0 6px',
                            borderRadius: 9,
                            backgroundColor: item.badgeTone === 'warn' ? T.gold500 : T.green700,
                            alignItems: 'center',
                            justifyContent: 'center',
                          },
                          [
                            text(String(item.badge), {
                              fontSize: 10,
                              fontWeight: 700,
                              color: item.badgeTone === 'warn' ? '#22190A' : '#FFFFFF',
                            }),
                          ],
                        )
                      : null,
                  ].filter(Boolean),
            ),
          ),
          h('div', { flexGrow: 1 }),
          divider({ marginBottom: 10 }),
          // Persistent role context: who you are, what you can do, session assurance.
          col({ gap: 8 }, [
            row({ gap: 8, alignItems: 'center' }, [
              avatar(user.initials, 30),
              col({ gap: 0, flexGrow: 1, minWidth: 0 }, [
                text(user.name, { fontSize: T.fs.xs, fontWeight: 650, color: T.ink }),
                text(roleLabel, { fontSize: 10, color: T.ink3, fontWeight: 500 }),
              ]),
            ]),
            row({ gap: 5, flexWrap: 'wrap' }, [chip('MFA verified', 'ok', { compact: true, dot: true })]),
          ]),
        ],
      ),
    ],
  );
}

function statusBar({ title, subtitle = null, right = [], userName = 'A. Okafor', roleLabel = '' }) {
  return row(
    {
      height: 58,
      borderBottom: `1px solid ${T.line}`,
      backgroundColor: T.surface,
      padding: '0 26px',
      justifyContent: 'space-between',
      flexShrink: 0,
      gap: 16,
    },
    [
      row({ gap: 12, flexGrow: 1, minWidth: 0 }, [
        // The search is the only global control; it searches customers and workspaces only,
        // because those are the two search endpoints that exist.
        row(
          {
            width: 430,
            height: 36,
            border: `1px solid ${T.lineStrong}`,
            borderRadius: 8,
            backgroundColor: '#FBFCFB',
            padding: '0 11px',
            gap: 8,
          },
          [
            iconSearch(15, T.ink3),
            text('Search customers by name, reference or phone…', { fontSize: T.fs.sm, color: T.ink4, flexGrow: 1 }),
            row({ border: `1px solid ${T.line}`, borderRadius: 4, padding: '1px 5px' }, [
              text('Ctrl K', { fontSize: 9, fontWeight: 600, color: T.ink4 }),
            ]),
          ],
        ),
        ...right,
      ]),
      row({ gap: 10, flexShrink: 0 }, [
        row({ gap: 6, alignItems: 'center' }, [
          h('div', { width: 7, height: 7, borderRadius: 4, backgroundColor: T.green500 }),
          text('Live', { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
        ]),
        text('·', { color: T.lineStrong }),
        text('Session expires 02:41', { fontSize: T.fs.xs, color: T.ink3 }),
        avatar(userName.split(' ').map((p) => p[0]).join(''), 30),
      ]),
    ],
  );
}

/** Page header with breadcrumb, title, supporting copy and the primary action slot. */
function pageHeader({ crumbs = [], title, subtitle = null, actions = [], meta = null }) {
  return col({ padding: '22px 26px 18px', gap: 10, flexShrink: 0 }, [
    row({ justifyContent: 'space-between', alignItems: 'flex-start', gap: 18 }, [
      col({ gap: 7, flexGrow: 1, minWidth: 0 }, [
        crumbs.length ? require('./ds').breadcrumb(crumbs) : null,
        text(title, { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
        subtitle ? text(subtitle, { fontSize: T.fs.base, color: T.ink2, lineHeight: 1.5, maxWidth: 760 }) : null,
      ].filter(Boolean)),
      row({ gap: 8, flexShrink: 0, alignItems: 'center' }, actions),
    ]),
    meta || null,
  ]);
}

module.exports = { sidebar, statusBar, pageHeader, RAIL };
