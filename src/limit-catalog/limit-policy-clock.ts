/** A narrow clock seam for policy-window evaluation and deterministic boundary tests. */
export interface LimitPolicyClock {
  now(): Date;
}

export const LIMIT_POLICY_CLOCK = Symbol('LIMIT_POLICY_CLOCK');

export const systemLimitPolicyClock: LimitPolicyClock = {
  now: () => new Date(),
};
