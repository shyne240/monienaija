/**
 * ARENA 24 — MonieNaija Admin Web proposed design system (PROPOSED DESIGN — NOT IMPLEMENTED).
 *
 * This module is a *drawing* library, not product code. It renders a proposed visual language to
 * PNG so the owner and the coordinating chat can compare directions without any product source
 * being edited. Every colour, size and radius here is declared once and reused by every screen.
 *
 * Brand basis: `docs/V1/V1-BRAND-01-assets/MonieNaija-Fintech-Logo-Identity-original.png`
 * (the supplied MonieNaija identity). Sampled brand hues: deep green #0C512B / #097645,
 * mid green #138F56, and the gold ribbon #D29715 / #C5A02B. Ink is a warm near-black (#0B1A14)
 * chosen for legibility on the pale surfaces, not a sampled logo colour.
 */

const fs = require('fs');
const path = require('path');

const FONT_DIR = path.join(__dirname, '..', 'node_modules', '@fontsource', 'inter', 'files');
const DEJAVU = '/usr/share/fonts/truetype/dejavu';

let fontsCache = null;
function fonts() {
  if (fontsCache) return fontsCache;
  const read = (f) => fs.readFileSync(path.join(FONT_DIR, f));
  fontsCache = [
    { name: 'Inter', data: read('inter-latin-400-normal.woff'), weight: 400, style: 'normal' },
    { name: 'Inter', data: read('inter-latin-500-normal.woff'), weight: 500, style: 'normal' },
    { name: 'Inter', data: read('inter-latin-600-normal.woff'), weight: 600, style: 'normal' },
    { name: 'Inter', data: read('inter-latin-700-normal.woff'), weight: 700, style: 'normal' },
    {
      name: 'NairaSans',
      data: fs.readFileSync(path.join(DEJAVU, 'DejaVuSans.ttf')),
      weight: 400,
      style: 'normal',
    },
    {
      name: 'NairaSans',
      data: fs.readFileSync(path.join(DEJAVU, 'DejaVuSans-Bold.ttf')),
      weight: 700,
      style: 'normal',
    },
  ];
  return fontsCache;
}

/* ------------------------------------------------------------------ tokens */

const T = {
  // Brand
  green900: '#08301F',
  green800: '#0B3D2E',
  green700: '#0C512B',
  green600: '#0F6B3C',
  green500: '#138F56',
  green400: '#2FA96E',
  gold600: '#A87811',
  gold500: '#C58F16',
  gold400: '#D9A93F',
  gold100: '#FBF1DA',

  // Surfaces
  canvas: '#F4F7F4',
  surface: '#FFFFFF',
  sunken: '#EDF2EE',
  mint: '#E7F3EB',
  mintStrong: '#D6EADD',
  navHover: '#14493A',

  // Ink
  ink: '#0C1F17',
  ink2: '#33463D',
  ink3: '#5A6C63',
  ink4: '#7C8C84',
  onDark: '#EAF3ED',
  onDarkMuted: '#A9C3B7',

  // Lines
  line: '#DEE7E0',
  lineStrong: '#C3D2C8',
  lineControl: '#6F8379',

  // Semantic
  ok: '#146B47',
  okBg: '#E4F4EC',
  warn: '#8A5703',
  warnBg: '#FFF4DD',
  warnLine: '#E9C97D',
  danger: '#A8261E',
  dangerBg: '#FDECEA',
  dangerLine: '#EBB4AE',
  info: '#1F4FA0',
  infoBg: '#EAF1FC',

  // Type scale (px)
  fs: {
    label: 11,
    xs: 12,
    sm: 13,
    base: 14,
    md: 16,
    lg: 18,
    xl: 22,
    h2: 26,
    h1: 34,
    hero: 42,
  },
  radius: { sm: 6, md: 10, lg: 14, xl: 18, pill: 999 },
  space: [0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64],
};

/* --------------------------------------------------------------- primitives */

const h = (type, style, children, extra = {}) => ({
  type,
  props: { ...extra, style: { display: 'flex', ...style }, children },
});

const row = (style, children, extra = {}) =>
  h('div', { flexDirection: 'row', alignItems: 'center', ...style }, children, extra);
const col = (style, children, extra = {}) =>
  h('div', { flexDirection: 'column', ...style }, children, extra);

function text(value, style = {}) {
  return {
    type: 'div',
    props: {
      style: {
        display: 'flex',
        fontFamily: style.fontFamily || 'Inter',
        fontSize: style.fontSize ?? T.fs.base,
        fontWeight: style.fontWeight ?? 400,
        color: style.color ?? T.ink,
        lineHeight: style.lineHeight ?? 1.45,
        letterSpacing: style.letterSpacing ?? 0,
        ...style,
      },
      children: value,
    },
  };
}

const naira = (v, style = {}) =>
  text(v, { fontFamily: 'NairaSans', fontWeight: 700, ...style });

/** Small caps section eyebrow. */
const eyebrow = (value, style = {}) =>
  text(value.toUpperCase(), {
    fontSize: T.fs.label,
    fontWeight: 700,
    letterSpacing: 0.9,
    color: style.color ?? T.ink3,
    ...style,
  });

function chip(label, tone = 'neutral', opts = {}) {
  const map = {
    neutral: { bg: T.sunken, fg: T.ink2, bd: T.line },
    ok: { bg: T.okBg, fg: T.ok, bd: '#BFE3D1' },
    warn: { bg: T.warnBg, fg: T.warn, bd: T.warnLine },
    danger: { bg: T.dangerBg, fg: T.danger, bd: T.dangerLine },
    info: { bg: T.infoBg, fg: T.info, bd: '#C6D8F5' },
    gold: { bg: T.gold100, fg: T.gold600, bd: '#EBD49B' },
    dark: { bg: T.green800, fg: '#FFFFFF', bd: T.green800 },
  }[tone];
  return row(
    {
      backgroundColor: map.bg,
      border: `1px solid ${map.bd}`,
      borderRadius: T.radius.sm,
      padding: opts.compact ? '2px 7px' : '3px 9px',
      gap: 6,
      flexShrink: 0,
      alignSelf: 'flex-start',
    },
    [
      opts.dot
        ? h('div', {
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: map.fg,
            flexShrink: 0,
          })
        : null,
      text(label, {
        fontSize: opts.fontSize ?? T.fs.xs,
        fontWeight: 600,
        color: map.fg,
        lineHeight: 1.35,
      }),
    ].filter(Boolean),
  );
}

function button(label, { variant = 'primary', size = 'md', icon = null, disabled = false, width = null } = {}) {
  const base = {
    primary: {
      bg: disabled ? '#B9C6BE' : T.green700,
      fg: disabled ? '#F2F5F3' : '#FFFFFF',
      bd: disabled ? '#B9C6BE' : T.green700,
    },
    secondary: { bg: T.surface, fg: disabled ? T.ink4 : T.green700, bd: disabled ? T.line : T.lineStrong },
    ghost: { bg: 'transparent', fg: disabled ? T.ink4 : T.ink2, bd: 'transparent' },
    danger: { bg: disabled ? '#EBD5D3' : T.danger, fg: disabled ? '#8E7C7A' : '#FFFFFF', bd: 'transparent' },
    gold: { bg: T.gold500, fg: '#231803', bd: T.gold600 },
  }[variant];
  const pad = size === 'sm' ? '6px 11px' : size === 'lg' ? '11px 20px' : '9px 15px';
  return row(
    {
      backgroundColor: base.bg,
      border: `1px solid ${base.bd}`,
      borderRadius: T.radius.sm,
      padding: pad,
      gap: 8,
      flexShrink: 0,
      ...(width ? { width } : {}),
      justifyContent: 'center',
    },
    [icon ? text(icon, { fontSize: T.fs.sm, color: base.fg }) : null, text(label, { fontSize: size === 'sm' ? T.fs.xs : T.fs.sm, fontWeight: 600, color: base.fg, lineHeight: 1.2 })].filter(Boolean),
  );
}

function card(children, style = {}) {
  return col(
    {
      backgroundColor: T.surface,
      flexShrink: 0,
      border: `1px solid ${T.line}`,
      borderRadius: T.radius.lg,
      padding: 20,
      gap: 14,
      ...style,
    },
    children,
  );
}

function field(label, value, opts = {}) {
  const {
    placeholder = false,
    hint = null,
    error = null,
    icon = null,
    suffix = null,
    width = null,
    emphasis = false,
    mono = false,
  } = opts;
  return col(
    { gap: 6, ...(width ? { width } : {}) },
    [
      row({ gap: 6 }, [
        text(label, { fontSize: T.fs.xs, fontWeight: 600, color: T.ink2 }),
        opts.required ? text('Required', { fontSize: 10, fontWeight: 600, color: T.ink4 }) : null,
      ].filter(Boolean)),
      row(
        {
          height: emphasis ? 46 : 40,
          border: `1px solid ${error ? T.danger : T.lineControl}`,
          backgroundColor: T.surface,
          borderRadius: T.radius.sm,
          padding: '0 12px',
          gap: 8,
          boxShadow: error ? `0 0 0 3px ${T.dangerBg}` : 'none',
        },
        [
          icon ? text(icon, { fontSize: T.fs.base, color: T.ink4 }) : null,
          text(value, {
            fontSize: emphasis ? T.fs.md : T.fs.base,
            fontWeight: placeholder ? 400 : emphasis ? 600 : 500,
            color: placeholder ? T.ink4 : T.ink,
            fontFamily: mono ? 'NairaSans' : 'Inter',
            flexGrow: 1,
          }),
          suffix ? text(suffix, { fontSize: T.fs.xs, fontWeight: 600, color: T.ink3 }) : null,
        ].filter(Boolean),
      ),
      error
        ? text(error, { fontSize: T.fs.xs, color: T.danger, fontWeight: 500 })
        : hint
          ? text(hint, { fontSize: T.fs.xs, color: T.ink3 })
          : null,
    ].filter(Boolean),
  );
}

function notice(tone, title, body, opts = {}) {
  // `opts.width` is a fixed width for side-by-side notices (never a flex rule).
  const map = {
    ok: { bg: T.okBg, bd: '#BFE3D1', fg: T.ok, icon: '✓' },
    warn: { bg: T.warnBg, bd: T.warnLine, fg: T.warn, icon: '!' },
    danger: { bg: T.dangerBg, bd: T.dangerLine, fg: T.danger, icon: '×' },
    info: { bg: T.infoBg, bd: '#C6D8F5', fg: T.info, icon: 'i' },
    neutral: { bg: T.sunken, bd: T.line, fg: T.ink2, icon: 'i' },
  }[tone];
  return h(
    'div',
    {
      backgroundColor: map.bg,
      border: `1px solid ${map.bd}`,
      borderRadius: T.radius.md,
      padding: opts.compact ? '10px 12px' : '13px 14px',
      gap: 12,
      alignItems: 'flex-start',
      ...(opts.width ? { width: opts.width, flexShrink: 0 } : { width: '100%' }),
    },
    [
      h('div', {
        width: 18,
        height: 18,
        borderRadius: 9,
        backgroundColor: map.fg,
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: 700,
        textAlign: 'center',
        lineHeight: 18,
        flexShrink: 0,
      }, map.icon),
      col({ gap: 4, flexGrow: 1, flexShrink: 1, minWidth: 0 }, [
        title ? text(title, { fontSize: T.fs.sm, fontWeight: 700, color: map.fg }) : null,
        body
          ? typeof body === 'string'
            ? text(body, { fontSize: T.fs.sm, color: T.ink2, lineHeight: 1.5 })
            : body
          : null,
      ].filter(Boolean)),
      opts.action || null,
    ],
  );
}

function stat(label, value, sub, opts = {}) {
  return col({ gap: 3, ...(opts.style || {}) }, [
    text(label, { fontSize: T.fs.xs, color: T.ink3, fontWeight: 500 }),
    typeof value === 'string' ? text(value, { fontSize: opts.size ?? T.fs.xl, fontWeight: 700, color: opts.color ?? T.ink, letterSpacing: -0.3 }) : value,
    sub ? text(sub, { fontSize: T.fs.xs, color: T.ink3 }) : null,
  ].filter(Boolean));
}

function kv(label, value, opts = {}) {
  return col({ gap: 2, ...(opts.style || {}) }, [
    text(label, { fontSize: T.fs.xs, color: T.ink3, fontWeight: 500 }),
    typeof value === 'string'
      ? text(value, { fontSize: T.fs.sm, fontWeight: opts.weight ?? 600, color: opts.color ?? T.ink })
      : value,
  ]);
}

function divider(style = {}) {
  return h('div', { height: 1, backgroundColor: T.line, width: '100%', ...style });
}

function progress(step, total) {
  return row(
    { gap: 6, alignItems: 'center' },
    Array.from({ length: total }, (_, i) =>
      h('div', {
        height: 4,
        borderRadius: 2,
        flexGrow: 1,
        backgroundColor: i < step ? T.green600 : T.line,
      }),
    ),
  );
}

function breadcrumb(items) {
  const out = [];
  items.forEach((item, i) => {
    out.push(text(item, { fontSize: T.fs.xs, color: i === items.length - 1 ? T.ink2 : T.ink3, fontWeight: i === items.length - 1 ? 600 : 500 }));
    if (i < items.length - 1) out.push(text('›', { fontSize: T.fs.xs, color: T.ink4 }));
  });
  return row({ gap: 7 }, out);
}

function avatar(initials, size = 40, tone = 'mint') {
  const bg = tone === 'mint' ? T.mintStrong : tone === 'gold' ? T.gold100 : T.sunken;
  const fg = tone === 'mint' ? T.green700 : tone === 'gold' ? T.gold600 : T.ink2;
  return row(
    {
      width: size,
      height: size,
      borderRadius: size / 2,
      backgroundColor: bg,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    [text(initials, { fontSize: Math.round(size * 0.36), fontWeight: 700, color: fg, lineHeight: 1 })],
  );
}

/* -------------------------------------------------------------- provenance */

/** The required label on every proposed screen. */
function proposedBadge(compact) {
  return row(
    {
      backgroundColor: '#FFF8E6',
      border: '1px solid #E3C87A',
      borderRadius: T.radius.sm,
      padding: compact ? '3px 8px' : '5px 10px',
      gap: 7,
      flexShrink: 0,
    },
    [
      h('div', { width: 6, height: 6, borderRadius: 3, backgroundColor: T.gold600, flexShrink: 0 }),
      text('PROPOSED DESIGN — NOT IMPLEMENTED', {
        fontSize: compact ? 10 : T.fs.label,
        fontWeight: 700,
        letterSpacing: 0.8,
        color: '#6B4E05',
      }),
    ],
  );
}

/* --------------------------------------------------------------------- logo */

const EMBLEM = path.join(__dirname, '..', 'assets', 'emblem.png');

function logomark(size = 30) {
  return {
    type: 'img',
    props: {
      src: `data:image/png;base64,${fs.readFileSync(EMBLEM).toString('base64')}`,
      width: size,
      height: Math.round(size * (212 / 300)),
      style: { objectFit: 'contain' },
    },
  };
}



/**
 * Split a money string so the ₦ glyph renders in a font that has it, while the figure stays in
 * Inter. Two spans: this also stops the figure from being re-flowed mid-value.
 */
function amountParts(value) {
  const s = String(value);
  const i = s.indexOf('₦');
  if (i === -1) return { prefix: null, rest: s };
  return { prefix: '₦', rest: s.slice(i + 1) };
}

/** Naira amount with an explicit gap between glyph and figure (never collapses). */
function money(value, style = {}) {
  const { prefix, rest } = amountParts(value);
  if (!prefix) return text(rest, style);
  return row(
    { gap: 0, alignItems: 'baseline', flexShrink: 0 },
    [
      // The naira glyph in NairaSans carries its own side bearing; a small negative margin
      // restores optical spacing against Inter figures.
      naira(prefix, { fontSize: (style.fontSize || T.fs.base) * 1.08, marginRight: -2, color: style.color }),
      text(rest, { ...style, fontFamily: 'Inter', fontWeight: style.fontWeight ?? 700 }),
    ],
  );
}

/**
 * Two-digit month/amount rows sometimes need a smaller font than the design's default. These
 * helpers keep the type ramp honest rather than shrinking type ad hoc inside screens.
 */
const sizes = {
  amountHero: 30,
  amountLg: 26,
  amountMd: 18,
  amountSm: 13,
};

/* ------------------------------------------------------------------- icons */

/** Magnifier drawn from two divs (no font glyph, so nothing renders as tofu). */
function iconSearch(size = 14, color = T.ink4) {
  return h('div', {
    width: size,
    height: size,
    position: 'relative',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  }, [
    h('div', {
      width: size - 4,
      height: size - 4,
      border: `1.5px solid ${color}`,
      borderRadius: (size - 4) / 2,
      marginBottom: 3,
      marginRight: 3,
    }),
    h('div', {
      width: 1.5,
      height: 5,
      backgroundColor: color,
      position: 'absolute',
      right: 1,
      bottom: 0,
      transform: 'rotate(-45deg)',
    }),
  ]);
}

/** Chevron pointing down, drawn as a rotated corner. */
function iconChevron(size = 6, color = T.ink4, dir = 'down') {
  const rot = dir === 'down' ? 45 : dir === 'up' ? 225 : dir === 'right' ? -45 : 135;
  return h('div', {
    width: size,
    height: size,
    borderRight: `1.5px solid ${color}`,
    borderBottom: `1.5px solid ${color}`,
    transform: `rotate(${rot}deg)`,
    marginTop: dir === 'down' ? -3 : 0,
    flexShrink: 0,
  });
}

/** Section mark for the icon rail: a rounded tile carrying the section monogram. */
function sectionTile(letters, active, warn = false) {
  return col(
    {
      width: 44,
      height: 42,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 1,
      backgroundColor: active ? '#17553F' : 'transparent',
      flexShrink: 0,
      position: 'relative',
    },
    [
      warn
        ? h('div', {
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: T.gold400,
            position: 'absolute',
            top: 6,
            right: 8,
          })
        : null,
      text(letters, {
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: 0.6,
        color: active ? '#FFFFFF' : T.onDarkMuted,
        lineHeight: 1.1,
      }),
    ],
  );
}

module.exports = {
  T, h, row, col, text, naira, eyebrow, chip, button, card, field, notice, stat, kv,
  divider, progress, breadcrumb, avatar, proposedBadge, logomark, fonts,
  iconSearch, iconChevron, sectionTile, money, sizes,
  render: null, // injected by render.js
};
