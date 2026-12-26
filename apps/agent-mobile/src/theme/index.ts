import { colors } from './colors';
import { spacing } from './spacing';
import { typography } from './typography';
import { brand, radius } from './brand';

/**
 * `brand` and `radius` carry the approved Agent Mobile design language. They are additive: the
 * existing `colors`/`spacing`/`typography` scale is unchanged, so screens outside this slice keep
 * rendering exactly as before.
 */
export const theme = {
  colors,
  spacing,
  typography,
  brand,
  radius,
};

export type Theme = typeof theme;
export { colors, spacing, typography, brand, radius };
