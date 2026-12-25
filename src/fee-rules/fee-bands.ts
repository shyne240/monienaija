import { BadRequestException } from '@nestjs/common';

/**
 * A fee by amount range: "up to ₦5,000 pay ₦10, up to ₦50,000 pay ₦25, above that ₦50".
 *
 * Only the upper end of each range is stored. A range starts where the one before it ended, so a gap
 * or an overlap cannot be written down, and the last range is always open. The fee is the one of the
 * range the amount falls in, for the whole amount.
 */
export interface FeeBand {
  /** Largest amount in this range, in kobo. Null only for the last range. */
  upToMinor: string | null;
  flatFeeMinor: string;
  percentageBps: number;
}

export const MAX_FEE_BANDS = 20;
const MAX_MINOR = 9223372036854775807n;

const whole = (value: unknown): bigint | null => {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d{1,19}$/.test(value) && BigInt(value) <= MAX_MINOR)
    return BigInt(value);
  return null;
};

export function parseFeeBands(value: unknown): FeeBand[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_FEE_BANDS)
    throw new BadRequestException(`amountBands must be a list of 1 to ${MAX_FEE_BANDS} ranges`);
  let previous = 0n;
  return value.map((entry: unknown, index) => {
    const row = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const last = index === value.length - 1;
    const name = `amountBands[${index}]`;
    const flat = whole(row.flatFeeMinor ?? 0);
    const rate = whole(row.percentageBps ?? 0);
    if (flat === null) throw new BadRequestException(`${name}.flatFeeMinor must be whole kobo`);
    if (rate === null || rate > 10_000n)
      throw new BadRequestException(`${name}.percentageBps must be between 0 and 10000`);
    if (last) {
      if (row.upToMinor !== null && row.upToMinor !== undefined)
        throw new BadRequestException('the last range must have no upper amount');
      return {
        upToMinor: null,
        flatFeeMinor: flat.toString(),
        percentageBps: Number(rate),
      };
    }
    const upTo = whole(row.upToMinor);
    if (upTo === null || upTo <= previous)
      throw new BadRequestException(`${name}.upToMinor must be bigger than the range before it`);
    previous = upTo;
    return {
      upToMinor: upTo.toString(),
      flatFeeMinor: flat.toString(),
      percentageBps: Number(rate),
    };
  });
}

/** The range an amount falls in. Both ends are inclusive: ₦5,000 is still "up to ₦5,000". */
export function feeBandFor(bands: readonly FeeBand[], amountMinor: bigint): FeeBand {
  const band = bands.find((row) => row.upToMinor === null || amountMinor <= BigInt(row.upToMinor));
  if (!band) throw new Error('fee ranges do not cover the amount');
  return band;
}
