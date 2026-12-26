/**
 * Brand palette sampled from the approved Agent Mobile design review boards.
 *
 * These are additive: `colors` in ./colors.ts is the existing palette and is left untouched so
 * every screen that already renders keeps its current appearance. Only the screens redesigned in
 * this slice (Startup, Sign In, Agent Home) draw from `brand`.
 *
 * Values were sampled from the delivered boards rather than eyeballed, so the app matches the
 * approved design instead of drifting toward an approximation:
 *   - brand green  #029146  the primary action fill ("Add float", "Sign in")
 *   - wordmark     #00A35B / #FF6B1A / #FFC21A  (the official wordmark's own colours)
 *   - mint wash    #E3F5EA  the "available float" panel and the cash-in tile
 *   - peach wash   #FDEEE6  the cash-out tile
 *   - cream wash   #FEF5DA  the "send cash" tile and the amber notices
 *   - ink          #05070A  the display type on the Home header
 */
export const brand = {
  green: {
    /** Primary action fill. */
    main: '#029146',
    /** Pressed/darker step for the same action. */
    dark: '#02773A',
    /** Soft mint surface for confirmation and float panels. */
    wash: '#E3F5EA',
    /** Hairline on mint surfaces. */
    hairline: '#C7E6D4',
  },
  wordmark: {
    green: '#00A35B',
    orange: '#FF6B1A',
    amber: '#FFC21A',
  },
  surface: {
    /** Page background — the boards are near-white, not grey. */
    page: '#FFFFFF',
    /** Neutral card fill used by the Home tiles in their inactive state. */
    tile: '#F7F8F7',
    /** Tile border. */
    tileBorder: '#E8EAE8',
  },
  wash: {
    mint: '#E3F5EA',
    peach: '#FDEEE6',
    cream: '#FEF5DA',
  },
  ink: {
    /** Display headings. */
    strong: '#05070A',
    /** Body copy. */
    body: '#3D4450',
    /** Secondary/meta copy. */
    muted: '#6B7280',
  },
  alert: {
    /** Amber notice surface (e.g. "waiting for confirmation"). */
    amberWash: '#FEF5DA',
    amberInk: '#7A5B00',
    /** Ink on the peach wash (failed/expired/outbound pills and notices). */
    peachInk: '#9A3B12',
  },
  border: {
    /** Default input/outline border. */
    base: '#D6DBD6',
    strong: '#029146',
  },
} as const;

/**
 * Corner radii. The boards use a distinctly rounder language than the existing screens
 * (large 16–20px cards, pill buttons), so the values live here rather than as magic numbers.
 */
export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export type Brand = typeof brand;
