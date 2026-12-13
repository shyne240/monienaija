/**
 * ARENA 24 — token sheet: the single visual language the eleven screens are drawn from.
 * PROPOSED DESIGN — NOT IMPLEMENTED.
 */
const { T, h, row, col, text, eyebrow, chip, button, card, notice, divider, money, naira, avatar, iconSearch } = require('./ds');
const { statusBar } = require('./shell');
const { render } = require('./render');

function swatch(name, hex, onDark) {
  return col({ gap: 3, width: 104, flexShrink: 0 }, [
    h('div', { width: 104, height: 38, borderRadius: T.radius.sm, backgroundColor: hex, border: `1px solid rgba(12,31,23,0.08)` }),
    text(name, { fontSize: 10, fontWeight: 650, color: T.ink2 }),
    text(hex, { fontSize: 10, color: T.ink4, fontFamily: 'NairaSans' }),
  ]);
}

function typeRow(size, weight, usage, sample) {
  return row({ gap: 12, alignItems: 'baseline', width: 570, padding: '7px 0', borderTop: `1px solid ${T.line}` }, [
    text(String(size), { fontSize: 11, fontWeight: 700, color: T.ink4, fontFamily: 'NairaSans', width: 26 }),
    text(String(weight), { fontSize: 11, color: T.ink4, width: 32 }),
    text(sample, { fontSize: size, fontWeight: weight, letterSpacing: size >= 26 ? -0.6 : 0, width: 300, lineHeight: 1.2 }),
    text(usage, { fontSize: 10.5, color: T.ink3, flexGrow: 1, lineHeight: 1.4 }),
  ]);
}

function tokenSheet() {
  const W = 1440;
  return col({ width: W, height: 1000, backgroundColor: T.canvas, overflow: 'hidden' }, [
    statusBar({ right: [chip('Design system v1', 'neutral', { compact: true }), chip('PROPOSED — NOT IMPLEMENTED', 'gold', { compact: true })] }),
    col({ padding: '20px 20px 0', gap: 4 }, [
      text('One visual language for every screen', { fontSize: T.fs.h1, fontWeight: 700, letterSpacing: -0.7, lineHeight: 1.15 }),
      text(
        'Every screen in this proposal is drawn from the token set below. Brand hues come from the supplied MonieNaija identity; nothing here is a product-code change.',
        { fontSize: T.fs.base, color: T.ink2, width: 900, lineHeight: 1.5 },
      ),
    ]),
    row({ padding: '16px 20px 0', gap: 14, alignItems: 'flex-start' }, [
      // ---- colour
      col({ gap: 14, width: 456, flexShrink: 0 }, [
        card(
          [
            eyebrow('COLOUR · BRAND & STATE'),
            row({ gap: 7, flexWrap: 'wrap', width: 420 }, [
              swatch('green900', T.green900), swatch('green800', T.green800), swatch('green700', T.green700),
              swatch('green600', T.green600), swatch('green500', T.green500), swatch('mint', T.mint),
            ]),
            row({ gap: 7, flexWrap: 'wrap', width: 420 }, [
              swatch('gold600', T.gold600), swatch('gold500', T.gold500), swatch('gold100', T.gold100),
              swatch('ok', T.ok), swatch('warn', T.warn), swatch('danger', T.danger),
            ]),
            divider({ width: 420 }),
            text('Semantic colours always appear as a tint + ink pair, never as a tint alone: ok/warn/danger/info each carry a filled dot or a text label, so state is readable without colour vision.', {
              fontSize: 11,
              color: T.ink3,
              lineHeight: 1.5,
              width: 420,
            }),
          ],
          { width: 456, gap: 12, padding: 18, flexShrink: 0 },
        ),
        card(
          [
            eyebrow('SURFACES & LINES'),
            row({ gap: 7, flexWrap: 'wrap', width: 420 }, [
              swatch('canvas', T.canvas), swatch('surface', T.surface), swatch('sunken', T.sunken),
              swatch('line', T.line), swatch('lineStrong', T.lineStrong), swatch('lineControl', T.lineControl),
            ]),
            text('Controls use the darker --line-control border so a field edge passes 3:1 against the surface; decorative dividers stay light.', {
              fontSize: 11,
              color: T.ink3,
              lineHeight: 1.5,
              width: 420,
            }),
          ],
          { width: 456, gap: 12, padding: 18, flexShrink: 0 },
        ),
      ]),
      // ---- type
      col({ gap: 14, width: 606, flexShrink: 0 }, [
      card(
        [
          eyebrow('TYPE · INTER, WITH A NAIRA FACE FOR MONEY'),
          text('Inter for interface text; DejaVu Sans (NairaSans) only for the ₦ glyph and reference strings, so a figure never renders as tofu.', {
            fontSize: 11,
            color: T.ink3,
            lineHeight: 1.5,
            width: 570,
          }),
          typeRow(34, 700, 'Screen title — one per screen', 'Customer search'),
          typeRow(26, 650, 'Record title', 'Adaeze N. Okonkwo'),
          typeRow(18, 650, 'Section heading', 'What you can do, from here'),
          typeRow(14, 400, 'Body copy — never below 13px', 'One search box for the identifiers staff hold.'),
          typeRow(12, 500, 'Metadata, captions', 'NIN-linked · 1 wallet · Abuja (FCT)'),
          typeRow(11, 700, 'Eyebrow — uppercase, tracked +0.6', 'PERMITTED NEXT ACTIONS'),
          divider({ width: 570 }),
          row({ gap: 10, alignItems: 'baseline', width: 570 }, [
            eyebrow('MONEY'),
            money('₦86,420.15', { fontSize: 22 }),
            text('· kobo always shown, grouped, glyph optically tightened', { fontSize: 10.5, color: T.ink3 }),
          ]),
        ],
        { width: 606, gap: 10, padding: 18, flexShrink: 0 },
      ),
      rulesCard(),
      ]),

      // ---- spacing, radius, controls, states
      col({ gap: 14, width: 298, flexShrink: 0 }, [
        card(
          [
            eyebrow('SPACING'),
            text('4-point base. 8 inside a control, 12 between fields, 16 inside a card, 26 page gutter.', {
              fontSize: 10.5,
              color: T.ink3,
              lineHeight: 1.45,
              width: 262,
            }),
            row({ gap: 4, alignItems: 'center', width: 262 }, [4, 8, 12, 16, 20, 26].map((v) =>
              col({ gap: 3, alignItems: 'center' }, [
                h('div', { width: v * 1.6, height: 10, backgroundColor: T.mintStrong, borderRadius: 2 }),
                text(String(v), { fontSize: 9, color: T.ink4 }),
              ]),
            )),
            divider({ width: 262 }),
            eyebrow('RADIUS'),
            row({ gap: 8 }, [6, 10, 14, 999].map((r) =>
              col({ gap: 4, alignItems: 'center' }, [
                h('div', { width: 34, height: 24, borderRadius: r, border: `1.5px solid ${T.lineStrong}`, backgroundColor: T.surface }),
                text(String(r), { fontSize: 9, color: T.ink4 }),
              ]),
            )),
          ],
          { width: 298, gap: 10, padding: 18, flexShrink: 0 },
        ),
        card(
          [
            eyebrow('CONTROLS & STATE'),
            row({ gap: 8 }, [button('Primary', { variant: 'primary', size: 'sm' }), button('Secondary', { variant: 'secondary', size: 'sm' })]),
            row({ gap: 8 }, [
              row({ height: 34, flexGrow: 1, border: `1px solid ${T.lineControl}`, borderRadius: T.radius.sm, padding: '0 10px', gap: 7, alignItems: 'center' }, [
                iconSearch(13, T.ink3),
                text('Field', { fontSize: 12, color: T.ink3 }),
              ]),
            ]),
            row({ gap: 6, flexWrap: 'wrap', width: 262 }, [
              chip('Ok', 'ok', { compact: true, dot: true }),
              chip('Pending', 'warn', { compact: true, dot: true }),
              chip('Denied', 'danger', { compact: true, dot: true }),
              chip('Info', 'info', { compact: true }),
            ]),
            notice('warn', 'State is never colour alone', 'Every chip and notice carries a dot or a word.', { width: 262, compact: true }),
          ],
          { width: 298, gap: 10, padding: 18, flexShrink: 0 },
        ),
      ]),
    ]),
  ]);
}


/**
 * The four layout rules, stated as rules rather than illustrated — they constrain every frame in
 * this proposal and belong on the same sheet as the tokens.
 */
function rulesCard() {
  const item = (title, body) =>
    row({ gap: 10, alignItems: 'flex-start', width: 570 }, [
      h('div', { width: 3, height: 34, borderRadius: 2, backgroundColor: T.mintStrong, flexShrink: 0 }),
      col({ gap: 1, width: 555 }, [
        text(title, { fontSize: 11, fontWeight: 700, color: T.ink2, letterSpacing: 0.3 }),
        text(body, { fontSize: 10.5, color: T.ink3, lineHeight: 1.45 }),
      ]),
    ]);
  return card(
    [
      eyebrow('LAYOUT & STATE RULES'),
      item('LAYOUT', '1440 × 1000 frame; 64px icon rail + 204px panel; 58px status bar; 1120px body; 26px gutter. Cards are 716/388 or 1040/336 — never a third arbitrary width.'),
      item('DENSITY', 'One decision per card: eyebrow, then the fact, then the prose. Nothing an operator must act on sits below the 1000px fold.'),
      item('STATES', 'Loading, empty, denied, validation and saved are drawn per flow. A skeleton keeps column widths; an empty state names the next step; a denied state names the owner.'),
      item('BRAND LIMITATION', 'Only the supplied logo and its sampled palette were used. No MonieNaija font, icon set or illustration file was supplied, so the type and icon treatment is a proposal.'),
    ],
    { width: 606, gap: 10, padding: 18, flexShrink: 0 },
  );
}

module.exports = { tokenSheet };
