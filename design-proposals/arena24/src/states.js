/**
 * ARENA 24 — state library. The five states every operator flow must survive.
 * PROPOSED DESIGN — NOT IMPLEMENTED.
 *
 * Each frame is a real composition at reduced scale, not a swatch: the skeleton keeps the final
 * column widths, the empty state names the next step, the denied state names the owner, the
 * validation state points at the field it is about, and the saved state carries the reference the
 * operator needs to quote later.
 */
const { T, h, row, col, text, eyebrow, chip, button, card, notice, divider, money, iconSearch, avatar, naira } = require('./ds');
const { statusBar } = require('./shell');

const FRAME_W = 436;
const FRAME_H = 440;

function frame(label, caption, children, tone) {
  return col({ gap: 8, width: FRAME_W, flexShrink: 0 }, [
    row({ gap: 8, alignItems: 'center' }, [
      chip(label, tone, { compact: true, dot: true }),
      text(caption, { fontSize: 10, color: T.ink4, flexGrow: 1, lineHeight: 1.35 }),
    ]),
    col(
      {
        width: FRAME_W,
        height: FRAME_H,
        backgroundColor: T.canvas,
        border: `1px solid ${T.line}`,
        borderRadius: T.radius.lg,
        overflow: 'hidden',
      },
      [children],
    ),
  ]);
}

function bar(w, opts = {}) {
  return h('div', {
    width: w,
    height: opts.h || 10,
    borderRadius: 3,
    backgroundColor: opts.dark ? T.mintStrong : T.sunken,
    marginTop: opts.mt || 0,
  });
}

function appBar(title, right) {
  return row(
    {
      height: 40,
      padding: '0 14px',
      backgroundColor: T.surface,
      borderBottom: `1px solid ${T.line}`,
      justifyContent: 'space-between',
      width: FRAME_W,
      flexShrink: 0,
    },
    [text(title, { fontSize: 11, fontWeight: 700, color: T.ink2 }), right],
  );
}

/* ------------------------------------------------ 1. loading */
function loadingFrame() {
  return col({}, [
    appBar('Customer 360', chip('Loading', 'neutral', { compact: true })),
    col({ padding: 14, gap: 12, width: FRAME_W }, [
      row({ gap: 10, alignItems: 'center' }, [
        h('div', { width: 34, height: 34, borderRadius: 17, backgroundColor: T.sunken }),
        col({ gap: 6 }, [bar(190, { h: 14, dark: true }), bar(120)]),
      ]),
      // The strip keeps its final shape: five cells, five placeholders.
      row({ border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, width: FRAME_W - 28 }, [0, 1, 2, 3].map((i) =>
        col({ gap: 6, padding: '9px 10px', width: (FRAME_W - 28) / 4, borderRight: i === 3 ? 'none' : `1px solid ${T.line}` }, [
          bar(52, { h: 7 }),
          bar(i === 0 ? 34 : 60, { h: 12, dark: true }),
        ]),
      )),
      col({ gap: 8, border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, padding: 12, width: FRAME_W - 28 }, [
        bar(88, { h: 8 }),
        bar(300, { h: 12, dark: true }),
        bar(240),
        bar(268),
        bar(180),
      ]),
      row({ gap: 8 }, [bar(150, { h: 30 }), bar(150, { h: 30 })]),
      row({ gap: 6, alignItems: 'center' }, [
        h('div', { width: 12, height: 12, borderRadius: 6, border: `2px solid ${T.green500}` }),
        text('Reading the record, wallets and restrictions…', { fontSize: 10, color: T.ink3 }),
      ]),
    ]),
  ]);
}

/* ------------------------------------------------ 2. empty */
function emptyFrame() {
  return col({}, [
    appBar('Customer search', chip('0 results', 'neutral', { compact: true })),
    row({ padding: '12px 14px 0' }, [
      row({ height: 34, width: FRAME_W - 28, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, backgroundColor: T.surface, padding: '0 10px', gap: 7, alignItems: 'center' }, [
        iconSearch(13, T.ink3),
        text('Adeyemi Stores', { fontSize: 12, fontWeight: 600, flexGrow: 1 }),
      ]),
    ]),
    col({ padding: '18px 14px', gap: 9, alignItems: 'center', width: FRAME_W }, [
      col({ width: 44, height: 44, borderRadius: 22, backgroundColor: T.sunken, alignItems: 'center', justifyContent: 'center' }, [
        text('0', { fontSize: 15, fontWeight: 700, color: T.ink4 }),
      ]),
      text('No customer matches “Adeyemi Stores”', { fontSize: 13, fontWeight: 700, textAlign: 'center', width: 340 }),
      text('Searched display name, legal name, customer reference and authorised contact values.', {
        fontSize: 10.5,
        color: T.ink3,
        textAlign: 'center',
        lineHeight: 1.5,
        width: 340,
      }),
      col({ gap: 5, width: 340, marginTop: 2 }, [
        text('Try instead', { fontSize: 9, fontWeight: 700, letterSpacing: 0.5, color: T.ink4 }),
        text('· the customer reference from the ticket (mn-••••1234)', { fontSize: 10.5, color: T.ink2 }),
        text('· the phone number on the ticket, not the display name', { fontSize: 10.5, color: T.ink2 }),
        text('· a shorter fragment — “Adeye” finds “Adeyemi”', { fontSize: 10.5, color: T.ink2 }),
      ]),
      row({ gap: 8, marginTop: 4 }, [button('Clear search', { variant: 'secondary', size: 'sm' }), button('Search all statuses', { variant: 'ghost', size: 'sm' })]),
    ]),
  ]);
}

/* ------------------------------------------------ 3. denied */
function deniedFrame() {
  return col({}, [
    appBar('Support ticket · customer context', chip('Denied', 'danger', { compact: true })),
    col({ padding: 14, gap: 10 }, [
      notice('danger', 'Support cannot open the customer record', 'The Support principal holds three ticket scopes and customer.manage_support_case; its customer access is explicitly NONE. A ticket is a conversation about a customer, not the customer record.', { width: FRAME_W - 28 }),
      col({ gap: 8, border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, padding: 12, width: FRAME_W - 28 }, [
        eyebrow('WHAT SUPPORT CAN STILL DO'),
        text('Read and reply on the ticket', { fontSize: 11, color: T.ink2 }),
        text('Change ticket status', { fontSize: 11, color: T.ink2 }),
        divider({ width: FRAME_W - 52 }),
        eyebrow('WHO HOLDS THE RECORD'),
        row({ gap: 7, alignItems: 'center' }, [chip('CUSTOMER_SERVICE', 'neutral', { compact: true }), text('customer.view', { fontSize: 10, color: T.ink3, fontFamily: 'NairaSans' })]),
      ]),
      text('The agent never sees an empty shell of a screen with disabled fields — that reads as a broken product rather than a permission boundary.', {
        fontSize: 10.5,
        color: T.ink3,
        lineHeight: 1.5,
        width: FRAME_W - 28,
      }),
    ]),
  ]);
}

/* ------------------------------------------------ 4. validation */
function validationFrame() {
  return col({}, [
    appBar('Prepare a funding request', chip('2 errors', 'danger', { compact: true })),
    col({ padding: 14, gap: 10 }, [
      col({ gap: 5 }, [
        text('Amount', { fontSize: 10, fontWeight: 600, color: T.ink2 }),
        row({ height: 44, width: FRAME_W - 28, border: `2px solid ${T.danger}`, borderRadius: T.radius.md, backgroundColor: '#FFF9F8', padding: '0 12px', gap: 6, alignItems: 'baseline' }, [
          naira('₦', { fontSize: 20, color: T.danger }),
          text('5,000,000.00', { fontSize: 20, fontWeight: 700, color: T.ink }),
        ]),
        row({ gap: 5, alignItems: 'flex-start' }, [
          text('!', { fontSize: 10, fontWeight: 700, color: T.danger }),
          text('That is ₦5,000,000.00 — you entered kobo as naira. Enter the amount in naira: 50,000.00.', {
            fontSize: 10.5,
            color: T.danger,
            lineHeight: 1.45,
            width: 370,
          }),
        ]),
      ]),
      col({ gap: 5 }, [
        text('Business reason', { fontSize: 10, fontWeight: 600, color: T.ink2 }),
        row({ height: 52, width: FRAME_W - 28, border: `2px solid ${T.danger}`, borderRadius: T.radius.sm, backgroundColor: '#FFF9F8', padding: '8px 10px', alignItems: 'flex-start' }, [
          text('top up', { fontSize: 11, color: T.ink3 }),
        ]),
        row({ gap: 5, alignItems: 'flex-start' }, [
          text('!', { fontSize: 10, fontWeight: 700, color: T.danger }),
          text('Too short to decide on. State what the float is for — the Controller approving this needs the operational reason.', {
            fontSize: 10.5,
            color: T.danger,
            lineHeight: 1.45,
            width: 370,
          }),
        ]),
      ]),
      text('Errors appear under the field they belong to and name the fix. No modal, no toast that hides before it is read.', {
        fontSize: 10,
        color: T.ink4,
        lineHeight: 1.45,
        width: FRAME_W - 28,
        marginTop: 2,
      }),
    ]),
  ]);
}

/* ------------------------------------------------ 5. saved */
function savedFrame() {
  return col({}, [
    appBar('Request FR-••••9182', chip('Saved', 'ok', { compact: true, dot: true })),
    col({ padding: 14, gap: 11 }, [
      row({ gap: 9, alignItems: 'center', width: FRAME_W - 28, border: `1px solid #BFE3D1`, backgroundColor: T.okBg, borderRadius: T.radius.md, padding: '10px 12px' }, [
        col({ width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, [
          text('✓', { fontSize: 12, fontWeight: 700, color: T.ok, lineHeight: 1 }),
        ]),
        col({ gap: 2 }, [
          text('Request submitted', { fontSize: 12, fontWeight: 700, color: T.ink }),
          text('Reference FR-••••9182 · copy this into the handoff note', { fontSize: 10, color: T.ink2 }),
        ]),
      ]),
      col({ gap: 8, border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, padding: 12, width: FRAME_W - 28 }, [
        eyebrow('WHAT WAS STORED'),
        row({ justifyContent: 'space-between', width: FRAME_W - 52 }, [text('Action', { fontSize: 10, color: T.ink3 }), text('FUND', { fontSize: 10, fontWeight: 700 })]),
        row({ justifyContent: 'space-between', width: FRAME_W - 52 }, [text('Amount', { fontSize: 10, color: T.ink3 }), money('₦50,000.00', { fontSize: 10 })]),
        row({ justifyContent: 'space-between', width: FRAME_W - 52 }, [text('Minor units', { fontSize: 10, color: T.ink3 }), text('5,000,000', { fontSize: 10, fontWeight: 700, fontFamily: 'NairaSans' })]),
        row({ justifyContent: 'space-between', width: FRAME_W - 52 }, [text('State', { fontSize: 10, color: T.ink3 }), chip('Awaiting approval', 'warn', { compact: true })]),
        divider({ width: FRAME_W - 52 }),
        text('No money has moved. This becomes a movement only after a Finance Controller approves and then executes it.', {
          fontSize: 10,
          color: T.ink3,
          lineHeight: 1.45,
          width: FRAME_W - 52,
        }),
      ]),
      row({ gap: 7 }, [button('Open the request', { variant: 'secondary', size: 'sm' }), button('Prepare another', { variant: 'ghost', size: 'sm' })]),
    ]),
  ]);
}

/* ------------------------------------------------ 6. expired / error recovery */
function expiredFrame() {
  return col({}, [
    appBar('Approvals · FR-••••9182', chip('Expired', 'danger', { compact: true, dot: true })),
    col({ padding: 14, gap: 10 }, [
      notice('warn', 'The approval window closed at 10:57 WAT', 'This request can no longer be approved or executed. Nothing posted and nothing will. The maker has to prepare a new request; the audit trail keeps this one.', { width: FRAME_W - 28 }),
      col({ gap: 7, border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, padding: 12, width: FRAME_W - 28 }, [
        eyebrow('WHY THIS STATE EXISTS'),
        text('Approval TTL is 900 s by default (bounded 60–86 400 s). An expired approval is not a soft failure — the execute call will refuse it. The screen says so plainly instead of offering a button that cannot work.', {
          fontSize: 10.5,
          color: T.ink2,
          lineHeight: 1.5,
          width: FRAME_W - 52,
        }),
        divider({ width: FRAME_W - 52 }),
        row({ gap: 7 }, [button('Read the closed request', { variant: 'secondary', size: 'sm' }), button('Notify the maker', { variant: 'ghost', size: 'sm' })]),
      ]),
      // request-failed variant
      col({ gap: 6, border: `1px solid ${T.line}`, borderRadius: T.radius.md, backgroundColor: T.surface, padding: 12, width: FRAME_W - 28 }, [
        eyebrow('AND WHEN THE CALL ITSELF FAILS'),
        text('“Could not execute — the approval binding did not match the request. Nothing posted. Reload before retrying.”', {
          fontSize: 10.5,
          color: T.ink2,
          lineHeight: 1.5,
          width: FRAME_W - 52,
        }),
        text('Stated with whether money moved, what to do next, and without a raw error code as the headline.', { fontSize: 10, color: T.ink4, lineHeight: 1.45, width: FRAME_W - 52 }),
      ]),
    ]),
  ]);
}

function statesSheet() {
  return col({ width: 1440, height: 1180, backgroundColor: T.canvas, overflow: 'hidden' }, [
    statusBar({ right: [chip('State library', 'neutral', { compact: true }), chip('PROPOSED — NOT IMPLEMENTED', 'gold', { compact: true })] }),
    col({ padding: '18px 20px 0', gap: 4 }, [
      text('Every flow carries six states', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
      text('Drawn from the same tokens as the eleven screens. Loading, empty, denied, validation, saved and expired — the states an operator actually meets, each naming what happened and what to do next.', {
        fontSize: T.fs.base,
        color: T.ink2,
        width: 1000,
        lineHeight: 1.5,
      }),
    ]),
    row({ padding: '16px 20px 0', gap: 14, alignItems: 'flex-start' }, [
      frame('LOADING', 'Skeleton keeps final widths — no layout jump', loadingFrame(), 'neutral'),
      frame('EMPTY', 'Names the search coverage and three next tries', emptyFrame(), 'neutral'),
      frame('DENIED', 'Names the owner, never a disabled form', deniedFrame(), 'danger'),
    ]),
    row({ padding: '14px 20px 0', gap: 14, alignItems: 'flex-start' }, [
      frame('VALIDATION', 'Errors under the field, naming the fix', validationFrame(), 'danger'),
      frame('SAVED', 'Carries the reference and what did not happen', savedFrame(), 'ok'),
      frame('EXPIRED', 'Says nothing posted, and what to do', expiredFrame(), 'warn'),
    ]),
  ]);
}

module.exports = { statesSheet };
