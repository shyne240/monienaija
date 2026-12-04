import type { EntityManager } from 'typeorm';

import { LimitFailureCode, dimensionToFailureCode } from './limit-error.codes';
import { getWindowForDimension } from './limit-window.util';

/**
 * Arena 12 — the ONE decision used for a customer-initiated outbound payment.
 *
 * WHY THIS EXISTS
 *   The Admin Web effective-configuration preview must not merely list the rules that would apply;
 *   it must answer the question an operator actually asks: *would this payment be refused, and why?*
 *   If the preview re-derived that answer it would become a second limits engine and could disagree
 *   with admission — the exact failure the mismatch report recorded (a preview that says `MISSING`
 *   while the lane admits, or `RESOLVED` for an amount that will be refused).
 *
 *   So the decision is expressed once here and called by BOTH:
 *     - `LimitEnforcementService.enforceWithManager` (admission: throws before any write), and
 *     - `EffectiveConfigurationPreviewService` (explanation: reports, never writes).
 *
 * WHAT IT IS
 *   A pure arithmetic projection over rows the caller has already selected with the shared
 *   applicability helper (`limit-rule-applicability.ts`) — no selection, no ordering, no SQL above
 *   what the caller passes in for `observeWindowed`. Thresholds are exactly the ones admission
 *   applies: `amount > limit` for per-transaction ceilings, `used + reserved + amount > limit` for a
 *   windowed ceiling, `used + reserved + 1 > count` for a windowed count.
 *
 * WHAT IT IS NOT
 *   It reserves nothing, posts nothing and never writes. `observeWindowed` is how a caller supplies
 *   the already-committed `used`/`reserved` counters (the preview reads them inside its READ ONLY
 *   transaction; admission passes its own locked rows, which is why admission does not use this for
 *   the windowed branch — it locks and increments in the same statement pair it always used).
 */

/** The subset of a selected `limit_rules` row this decision reads. */
export interface OutboundLimitRule {
  id: string;
  limit_profile_code: string;
  dimension: string;
  limit_value_minor: string | null;
  limit_value_count: number | null;
  is_unlimited?: boolean;
}

export type OutboundOutcome =
  /** No applicable limit governs the payment and this caller requires one. */
  | { kind: 'MISSING_RULE'; code: LimitFailureCode.LIMIT_PROFILE_MISSING; message: string }
  /** An applicable limit exists and the payment is inside it. */
  | { kind: 'WITHIN_LIMIT'; evaluatedDimensions: string[] }
  /** An applicable limit exists and the payment breaches it. */
  | {
      kind: 'WOULD_REFUSE';
      dimension: string;
      code: LimitFailureCode;
      limitMinor: string | null;
      limitCount: number | null;
      observedMinor: string | null;
      observedCount: number | null;
      message: string;
    };

export interface OutboundDecisionInput {
  amountMinor: string;
  /** Rules the shared applicability helper already selected for this product/direction/channel. */
  rules: readonly OutboundLimitRule[];
  /** Windowed counters for one rule; omit when the caller has none (treated as zero). */
  observeWindowed?: (rule: OutboundLimitRule) => Promise<{
    usedMinor: string;
    reservedMinor: string;
    usedCount: number;
    reservedCount: number;
  }>;
  now?: Date;
}

function dimensionOf(rule: OutboundLimitRule): string {
  return rule.dimension.trim().toUpperCase();
}

/** Dimensions this decision can decide; anything else is left to the caller's own evaluation. */
export function isDecidableOutboundDimension(dimension: string): boolean {
  const d = dimension.trim().toUpperCase();
  return (
    d === 'MIN_AMOUNT_PER_TX' ||
    d === 'MAX_AMOUNT_PER_TX' ||
    d === 'DAILY_AMOUNT' ||
    d === 'WEEKLY_AMOUNT' ||
    d === 'MONTHLY_AMOUNT' ||
    d === 'YEARLY_AMOUNT' ||
    d === 'DAILY_COUNT' ||
    d === 'WEEKLY_COUNT' ||
    d === 'MONTHLY_COUNT' ||
    d === 'YEARLY_COUNT'
  );
}

/**
 * Decide a customer-initiated OUTBOUND payment against already-selected rules.
 *
 * Callers that REQUIRE an applicable limit pass a non-empty `rules` array; a caller with an empty
 * array is told `MISSING_RULE` rather than being silently admitted — that is the whole point of the
 * Arena 12 change. (Admission converts this into the existing `LIMIT_PROFILE_MISSING` refusal before
 * any write, exactly as it does when no profile resolves at all.)
 */
export async function decideOutboundLimit(input: OutboundDecisionInput): Promise<OutboundOutcome> {
  const decidable = input.rules.filter((rule) => isDecidableOutboundDimension(dimensionOf(rule)));
  if (decidable.length === 0) {
    return {
      kind: 'MISSING_RULE',
      code: LimitFailureCode.LIMIT_PROFILE_MISSING,
      message:
        'No applicable limit rule is configured for this operation; an operator must configure a limit before it can proceed',
    };
  }

  const amount = BigInt(input.amountMinor);
  const evaluated: string[] = [];

  // Per-transaction ceilings first: they depend on nothing but the amount.
  for (const rule of decidable) {
    const dimension = dimensionOf(rule);
    if (dimension !== 'MIN_AMOUNT_PER_TX' && dimension !== 'MAX_AMOUNT_PER_TX') continue;
    evaluated.push(dimension);
    if ((rule as { is_unlimited?: boolean }).is_unlimited) continue;
    if (rule.limit_value_minor === null) continue;
    const limit = BigInt(rule.limit_value_minor);
    if (dimension === 'MIN_AMOUNT_PER_TX' && amount < limit) {
      return {
        kind: 'WOULD_REFUSE',
        dimension,
        code: LimitFailureCode.LIMIT_MIN_AMOUNT_NOT_MET,
        limitMinor: limit.toString(),
        limitCount: null,
        observedMinor: amount.toString(),
        observedCount: null,
        message: `Amount ${input.amountMinor} is below the configured minimum ${limit.toString()}`,
      };
    }
    if (dimension === 'MAX_AMOUNT_PER_TX' && amount > limit) {
      return {
        kind: 'WOULD_REFUSE',
        dimension,
        code: LimitFailureCode.LIMIT_MAX_AMOUNT_EXCEEDED,
        limitMinor: limit.toString(),
        limitCount: null,
        observedMinor: amount.toString(),
        observedCount: null,
        message: `Amount ${input.amountMinor} exceeds the configured maximum ${limit.toString()} for this transaction`,
      };
    }
  }

  // Windowed ceilings: cumulative, so the answer depends on what has already been consumed.
  for (const rule of decidable) {
    const dimension = dimensionOf(rule);
    if (dimension === 'MIN_AMOUNT_PER_TX' || dimension === 'MAX_AMOUNT_PER_TX') continue;
    evaluated.push(dimension);
    if ((rule as { is_unlimited?: boolean }).is_unlimited) continue;
    const isAmount = dimension.endsWith('_AMOUNT');
    const window = getWindowForDimension(input.now ?? new Date(), dimension);
    const counters = input.observeWindowed
      ? await input.observeWindowed(rule)
      : { usedMinor: '0', reservedMinor: '0', usedCount: 0, reservedCount: 0 };
    if (isAmount) {
      if (rule.limit_value_minor === null) continue;
      const limit = BigInt(rule.limit_value_minor);
      const total = BigInt(counters.usedMinor) + BigInt(counters.reservedMinor) + amount;
      if (total > limit) {
        return {
          kind: 'WOULD_REFUSE',
          dimension,
          code: dimensionToFailureCode(dimension, true),
          limitMinor: limit.toString(),
          limitCount: null,
          observedMinor: total.toString(),
          observedCount: null,
          message: `The ${dimension.toLowerCase().replace('_', ' ')} total of ${total.toString()} would exceed the configured limit ${limit.toString()}${window ? ` for window ${window.windowKey}` : ''}`,
        };
      }
    } else {
      if (rule.limit_value_count === null || rule.limit_value_count === undefined) continue;
      const total = counters.usedCount + counters.reservedCount + 1;
      if (total > rule.limit_value_count) {
        return {
          kind: 'WOULD_REFUSE',
          dimension,
          code: dimensionToFailureCode(dimension, true),
          limitMinor: null,
          limitCount: rule.limit_value_count,
          observedMinor: null,
          observedCount: total,
          message: `This would be transaction ${total} in the ${dimension.toLowerCase().replace('_', ' ')} window, above the configured limit of ${rule.limit_value_count}`,
        };
      }
    }
  }

  return { kind: 'WITHIN_LIMIT', evaluatedDimensions: [...new Set(evaluated)] };
}

/**
 * Read the committed windowed counters for a rule. Used by the preview's read-only transaction; it
 * reads exactly the row admission would lock, with no `FOR UPDATE` and no write.
 */
export async function readWindowedCounters(
  manager: EntityManager,
  params: {
    principalType: string;
    principalId: string;
    rule: OutboundLimitRule;
    product: string;
    currency: string;
    direction: string | null;
    channel: string | null;
    now?: Date;
  },
): Promise<{ usedMinor: string; reservedMinor: string; usedCount: number; reservedCount: number }> {
  const dimension = dimensionOf(params.rule);
  const window = getWindowForDimension(params.now ?? new Date(), dimension);
  if (!window) return { usedMinor: '0', reservedMinor: '0', usedCount: 0, reservedCount: 0 };
  const rows: Array<{
    used_amount_minor: string;
    reserved_amount_minor: string;
    used_count: number;
    reserved_count: number;
  }> = await manager.query(
    `SELECT used_amount_minor::text AS used_amount_minor, reserved_amount_minor::text AS reserved_amount_minor,
            used_count, reserved_count
       FROM limit_usages
      WHERE principal_type = $1 AND principal_id = $2 AND limit_profile_code = $3
        AND product = $4 AND COALESCE(direction,'') = COALESCE($5,'')
        AND COALESCE(channel,'') = COALESCE($6,'') AND dimension = $7 AND currency = $8
        AND window_key = $9
      LIMIT 1`,
    [
      params.principalType,
      params.principalId,
      params.rule.limit_profile_code,
      params.product.trim().toUpperCase(),
      params.direction ? params.direction.trim().toUpperCase() : null,
      params.channel ? params.channel.trim().toUpperCase() : null,
      dimension,
      params.currency.trim().toUpperCase(),
      window.windowKey,
    ],
  );
  const row = rows[0];
  if (!row) return { usedMinor: '0', reservedMinor: '0', usedCount: 0, reservedCount: 0 };
  return {
    usedMinor: row.used_amount_minor,
    reservedMinor: row.reserved_amount_minor,
    usedCount: Number(row.used_count),
    reservedCount: Number(row.reserved_count),
  };
}
