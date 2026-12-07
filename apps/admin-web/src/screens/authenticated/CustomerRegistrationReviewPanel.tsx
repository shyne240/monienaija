import React from 'react';
import './customer-registration-review.css';

/**
 * `GET /api/v1/internal/customers/:id/registration-review` payload.
 *
 * Imported rather than redeclared in the screen so a backend field rename is a type error, not a
 * silently blank panel. Every field is read-only; this surface has no mutation path.
 */
export type RegistrationReviewRequirementState = 'MET' | 'OUTSTANDING' | 'UNAVAILABLE' | 'BLOCKED';

export interface RegistrationReviewRequirement {
  code: string;
  label: string;
  state: RegistrationReviewRequirementState;
  detail?: string;
}

export interface EffectiveLimitValue {
  dimension: string;
  status: 'RESOLVED' | 'UNLIMITED' | 'MISSING';
  limitValueMinor: string | null;
  limitValueCount: number | null;
  ruleId: string | null;
  profileCode: string | null;
  source: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  isUnlimited: boolean;
}

export interface EffectiveFeeValue {
  status: 'RESOLVED' | 'ZERO' | 'NOT_CONFIGURED' | 'AMBIGUOUS';
  ruleId: string | null;
  ruleVersion: number | null;
  flatFeeMinor: string | null;
  percentageBps: number | null;
  minimumFeeMinor: string | null;
  maximumFeeMinor: string | null;
  vatBps: number | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  priority: number | null;
  quote?: {
    amountMinor: string;
    feeMinor: string;
    vatMinor: string;
    totalMinor: string;
  } | null;
  ambiguousRuleIds?: string[];
}

export interface EffectiveProductConfiguration {
  productCode: string;
  productName: string;
  currency: string;
  fee: EffectiveFeeValue;
  limits: EffectiveLimitValue[];
}

export interface RegistrationReview {
  customerId: string;
  reference: string;
  customerType: string;
  customerStatus: string;
  isSynthetic: boolean;
  verifiedTier?: string | null;
  assignedClass?: {
    configured: boolean;
    classCode: string | null;
    className: string | null;
    source: string | null;
    effectiveFrom: string | null;
  } | null;
  defaults: {
    customerClass: {
      configured: boolean;
      classCode: string | null;
      className: string | null;
      source: string | null;
      effectiveFrom: string | null;
    };
    kyc: {
      level: string;
      status: string;
      assessment: {
        level: string;
        status: string;
        expiresAt: string | null;
        reason: string | null;
      } | null;
    };
  };
  onboardingWorkflow: { status: string | null; eligibility: string | null; completed: boolean };
  financialEligibility: string;
  /**
   * Why the live check answered as it did. Absent on older payloads, and absent when it passes.
   * Without it the review could only report a failure, which is not something an operator can act
   * on — the reason is what names the requirement to fix.
   */
  financialEligibilityReason?: string | null;
  financialEligibilityMessage?: string | null;
  restrictions: { active: string[] };
  identityConflicts: number;
  trustedEvidence: { state: string; verifiedKinds: string[]; detail?: string };
  wallet: { walletId: string; currency: string; status: string } | null;
  requirements: RegistrationReviewRequirement[];
  outstanding: string[];
  activatable: boolean;
  effectiveConfiguration?: {
    customerId: string;
    verifiedTier: string | null;
    assignedClass: {
      classCode: string;
      className: string;
      source: string;
      eligibleForVerifiedTier?: boolean | null;
      classId?: string | null;
    } | null;
    products: EffectiveProductConfiguration[];
    evaluatedAt: string;
  } | null;
  activationRoute: string;
  evaluatedAt: string;
}

const STATE_LABEL: Record<RegistrationReviewRequirementState, string> = {
  MET: 'Met',
  OUTSTANDING: 'Outstanding',
  UNAVAILABLE: 'Cannot be determined',
  BLOCKED: 'Blocked',
};

/**
 * Requirement codes that describe what is still owed AFTER staff activation.
 *
 * They are part of the readiness list (the customer's own activation view needs them), but they
 * are not reasons the staff activation decision is incomplete:
 *
 *  - `account_active` IS that decision — once the lifecycle status is ACTIVE it is met, and while it
 *    is DRAFT it is what staff still have to do, which the "Staff activation" answer already says.
 *  - `wallet` is provisioned by the customer's own claim, which staff completion never performs.
 *
 * A review that mixed them into "outstanding" told staff an ACTIVE customer was "Not ready", or —
 * worse — put "Account activated by MonieNaija" in the customer's own to-do list, telling the
 * customer to do the one thing only staff can do, and the one thing that had already happened.
 */
const POST_ACTIVATION_CODES = new Set(['account_active', 'wallet']);

/**
 * Of those, the code that is the CUSTOMER's to do. `account_active` is deliberately not here: staff
 * activation is not a customer action, so it must never appear under "Still owed by the customer".
 */
const CUSTOMER_OWED_CODES = new Set(['wallet']);

export type StaffActivationState =
  /** The lifecycle status already says ACTIVE: staff activation is complete. */
  | 'ACTIVE'
  /** Every pre-activation requirement is met; the next step is the governed lifecycle change. */
  | 'READY_TO_ACTIVATE'
  /** Something is missing; `outstanding` names what. */
  | 'BLOCKED'
  /** The platform could not read evidence, so readiness cannot be asserted either way. */
  | 'UNCONFIRMED';

export interface StaffActivationReadiness {
  state: StaffActivationState;
  /** Requirement codes that are still owed and are a reason activation is not possible yet. */
  outstanding: Array<{ code: string; label: string; state: RegistrationReviewRequirementState }>;
  /**
   * What the CUSTOMER still has to do: their own claim and wallet setup. Staff activation is never
   * on this list — it is not a customer action, and once complete it is not anyone's to-do.
   */
  afterActivation: Array<{
    code: string;
    label: string;
    state: RegistrationReviewRequirementState;
  }>;
  /** True when an eligibility read said the customer may not transact even though it is ACTIVE. */
  financialActivityBlocked: boolean;
}

/**
 * Derives the three questions staff actually ask, without introducing a second source of truth.
 *
 *  1. Is staff activation complete? — the lifecycle status, nothing else.
 *  2. Is the customer eligible for financial activity? — `financialEligibility`, the same gate the
 *     money-movement services call.
 *  3. What is still owed by the customer? — the claim/wallet rows that activation never performs,
 *     put on their own list instead of being reported as an activation blocker.
 *
 * Activating a customer cannot invalidate the review: the pre-activation requirements remain met
 * while `account_active` turns from outstanding to met. That is why ACTIVE is checked first — the
 * defect being fixed was an ACTIVE customer rendered as "Ready to activate" (and as "Not ready"
 * in the readiness card beside it) simply because the wallet had not been claimed yet.
 */
export function deriveStaffActivationReadiness(
  review: RegistrationReview,
): StaffActivationReadiness {
  const outstanding = review.requirements
    .filter(
      (requirement) =>
        requirement.state !== 'MET' &&
        !POST_ACTIVATION_CODES.has(requirement.code) &&
        requirement.code !== 'account_active',
    )
    .map((requirement) => ({
      code: requirement.code,
      label: requirement.label,
      state: requirement.state,
    }));
  const afterActivation = review.requirements
    .filter((requirement) => CUSTOMER_OWED_CODES.has(requirement.code))
    .filter((requirement) => requirement.state !== 'MET')
    .map((requirement) => ({
      code: requirement.code,
      label: requirement.label,
      state: requirement.state,
    }));
  const financialActivityBlocked = /^(NOT_ELIGIBLE|BLOCKED)/.test(review.financialEligibility);
  if (review.customerStatus === 'ACTIVE') {
    return { state: 'ACTIVE', outstanding, afterActivation, financialActivityBlocked };
  }
  const unconfirmed = review.requirements.some(
    (requirement) => requirement.state === 'UNAVAILABLE',
  );
  if (review.activatable && outstanding.length === 0)
    return { state: 'READY_TO_ACTIVATE', outstanding, afterActivation, financialActivityBlocked };
  if (unconfirmed)
    return { state: 'UNCONFIRMED', outstanding, afterActivation, financialActivityBlocked };
  return { state: 'BLOCKED', outstanding, afterActivation, financialActivityBlocked };
}

const ACTIVATION_BADGE: Record<StaffActivationState, { label: string; className: string }> = {
  ACTIVE: { label: 'Activated', className: 'cm-status cm-status-active' },
  READY_TO_ACTIVATE: { label: 'Ready to activate', className: 'cm-status cm-status-ready' },
  BLOCKED: { label: 'Activation blocked', className: 'cm-status cm-status-outstanding' },
  UNCONFIRMED: { label: 'Cannot be confirmed', className: 'cm-status cm-status-outstanding' },
};

function formatMinor(minor: string | null | undefined, currency = 'NGN'): string {
  if (minor == null || minor === '') return '—';
  if (!/^-?\d+$/.test(minor)) return String(minor);
  const neg = minor.startsWith('-');
  const abs = neg ? minor.slice(1) : minor;
  const padded = abs.padStart(3, '0');
  const whole = padded.slice(0, -2);
  const frac = padded.slice(-2);
  return `${neg ? '-' : ''}${currency} ${Number(whole).toLocaleString('en-US')}.${frac}`;
}

function limitLabel(dim: string): string {
  switch (dim) {
    case 'MAX_AMOUNT_PER_TX':
      return 'Max amount per transaction';
    case 'DAILY_AMOUNT':
      return 'Daily limit';
    case 'WEEKLY_AMOUNT':
      return 'Weekly limit';
    case 'MONTHLY_AMOUNT':
      return 'Monthly limit';
    case 'WALLET_BALANCE_MAX':
      return 'Maximum wallet balance';
    default:
      return dim;
  }
}

/**
 * Read-only registration review for the DRAFT → ACTIVE decision.
 *
 * The panel deliberately has **no activate button**. Activation stays on the governed lifecycle
 * transition (`PATCH /customers/:id`) which is audited, maker-checked and separately authorised;
 * offering a second mutation path from a review screen is exactly the drift this panel exists to
 * prevent. Instead it surfaces the endpoint's own `activationRoute` so the reviewer knows where the
 * decision actually happens.
 *
 * `UNAVAILABLE` is never rendered as a failure of the customer: it means the platform could not read
 * the evidence, and the reviewer must not treat it as either "verified" or "rejected".
 */
/**
 * The remedy for an unmet pre-activation requirement, shown only to an operator who can act on it.
 *
 * `commercial_configuration` is the one that motivated this: without it the operator saw
 * "Outstanding" beside no instruction at all, because the only thing missing was a fee/limit rule
 * they may well be the person to configure. The action is described, never offered as a control
 * this read-only panel could perform.
 */
/**
 * The gate's own words for a refusal, when the payload carries them.
 *
 * A message such as "Customer is not eligible for financial access: approved KYC assessment
 * required" is the actionable part; a bare `NOT_ELIGIBLE` is not. The message is already
 * operator-facing text produced by the gate, so it is safe to show on an authorized read.
 */
export function gateReason(review: RegistrationReview): string | null {
  if (!/^(NOT_ELIGIBLE|BLOCKED|UNAVAILABLE|UNKNOWN)/.test(review.financialEligibility)) return null;
  const message = review.financialEligibilityMessage?.trim();
  if (message) return message;
  const reason = review.financialEligibilityReason?.trim();
  return reason ? `Reason code: ${reason}` : null;
}

/**
 * Transaction access, in three plain outcomes rather than two.
 *
 * Staff reading "Would admit / Would refuse" could not tell a real refusal from a check that never
 * ran. The gate has a genuine third answer: when the policy or the trusted evidence cannot be read
 * it throws a "service unavailable" — the platform could not decide, which is neither a pass nor a
 * block. That state is reported as "Could not check transaction access" so nobody acts on a
 * decision that was never made.
 */
export type TransactionAccessOutcome = 'ALLOWED' | 'BLOCKED' | 'UNDETERMINED';

export interface TransactionAccess {
  outcome: TransactionAccessOutcome;
  label: string;
  detail: string;
}

const TRANSACTION_ACCESS_COPY: Record<TransactionAccessOutcome, TransactionAccess> = {
  ALLOWED: {
    outcome: 'ALLOWED',
    label: 'Passes the current eligibility check',
    detail:
      'The current eligibility check passed for this customer. That is the live check, not a recorded eligibility decision, and it is not a claim that they can transact today: anything still outstanding — staff activation, or the customer\u2019s own wallet setup — can stop a transaction, and each transaction is checked again when it is attempted.',
  },
  BLOCKED: {
    outcome: 'BLOCKED',
    label: 'Transactions blocked',
    detail:
      'The current eligibility check does not pass for this customer. This is the live check, not a recorded eligibility decision — no operator has necessarily refused anything. Each transaction is checked again when attempted.',
  },
  UNDETERMINED: {
    outcome: 'UNDETERMINED',
    label: 'Could not check transaction access',
    detail:
      'The platform could not read the policy or the evidence it needs, so it has no answer either way. This is neither a pass nor a block, and it is not a recorded eligibility decision. Nothing was decided, so do not read it as a refusal.',
  },
};

/**
 * Classifies the gate's answer. `UNAVAILABLE`/`UNKNOWN` are the "could not check" states the
 * readiness projection already reports on its `financial_policy` requirement; everything else that
 * is not a pass is a block.
 */
export function transactionAccess(review: RegistrationReview): TransactionAccess {
  const value = (review.financialEligibility ?? '').toUpperCase();
  if (value === 'ELIGIBLE' || value === 'ALLOWED') return TRANSACTION_ACCESS_COPY.ALLOWED;
  if (value === 'UNAVAILABLE' || value === 'UNKNOWN' || value === 'UNDETERMINED') {
    return TRANSACTION_ACCESS_COPY.UNDETERMINED;
  }
  return TRANSACTION_ACCESS_COPY.BLOCKED;
}

/**
 * The one sentence both Customer 360 cards use for the `CONFIGURATION_REVIEW` handoff.
 *
 * The two cards used to name different owners — "risk/compliance" on the governance card and "the
 * commercial configuration owner" on this one — as if staff had two handoffs to choose from. Neither
 * was a route anyone could take: nothing in the product cleared this restriction, and it said so.
 *
 * That is no longer true. ISSUE #85 added Configuration recovery to this same page: it re-runs the
 * effective-configuration evaluation and clears the restriction — and only that restriction — once
 * every enabled product has an effective fee rule and all five limits. So the copy now names the
 * control that exists, on the page the operator is already reading, rather than a team.
 *
 * It still never claims the configuration is fixed. Whether it is complete is the server's answer,
 * read from the recovery card, which says which fee or limit is still missing.
 */
export const CONFIGURATION_REVIEW_REMEDY =
  'Configuration recovery below on this page re-runs the same configuration check and clears this restriction once every enabled product has an effective fee rule and all five limits. It clears nothing else, and transactions stay blocked while it is in force.';

/**
 * What this operator can actually do about a block, or an explicit statement that the product
 * offers them nothing. The remedy is never invented: the codes below are the ones the readiness
 * projection can put in `financial_policy`/`account_restriction` detail.
 */
export function blockNextAction(
  review: RegistrationReview,
  canGovernActivation: boolean,
  canRecoverConfiguration = false,
): string {
  const detail = (gateReason(review) ?? '').toLowerCase();
  const restricted = review.restrictions.active.map((item) => item.toUpperCase());
  // Staff activation and transaction access are different questions. Once the customer is ACTIVE,
  // a restriction blocks transactions only, and saying activation is "still blocked" beside
  // "Staff activation: Complete" was the contradiction this run exists to remove.
  const activationAlreadyDone = review.customerStatus === 'ACTIVE';
  // `customer.activate` governs the DRAFT -> ACTIVE transition. For a customer who is already
  // ACTIVE that permission does nothing here, so sending the operator to find someone who holds it
  // is a dead end dressed up as guidance. It is only named while activation is genuinely still
  // outstanding.
  if (!canGovernActivation && !activationAlreadyDone) {
    return 'Next action: none available to you. Resolving this needs the customer.activate permission, which your role does not hold — ask an operator who has it.';
  }
  if (restricted.includes('CONFIGURATION_REVIEW')) {
    const state = activationAlreadyDone
      ? 'A CONFIGURATION_REVIEW restriction is set on this customer and blocks their transactions. Staff activation is already complete, so this is not an activation problem.'
      : 'A CONFIGURATION_REVIEW restriction is set on this customer, and staff activation cannot complete until it is cleared.';
    // The remedy is the recovery card on this page, and it exists for everyone to see; only the
    // operator who holds the write permission can run it. Which of those two is true is stated,
    // never guessed: the recovery card itself reports what is still missing.
    if (canRecoverConfiguration) {
      return `Next action: open Configuration recovery below. If it reports a missing fee or limit, configure it there, then run the recheck. ${state} ${CONFIGURATION_REVIEW_REMEDY}`;
    }
    return `Next action: none available to you. ${state} ${CONFIGURATION_REVIEW_REMEDY} Running that recheck needs the customer.manage_classes permission, which your role does not hold — ask an operator who has it.`;
  }
  if (restricted.includes('BLACKLISTED') || restricted.includes('FROZEN')) {
    return `Next action: none here. The active ${restricted.join(' and ')} restriction must be lifted by risk/compliance, and this screen has no control to lift it. That team runs risk and fraud decisions; this page cannot hand the case to them.`;
  }
  if (/commercial configuration/.test(detail)) {
    return 'Next action: none here. Commercial configuration must be corrected by the owner of that configuration; this review cannot change it.';
  }
  if (/kyc assessment|financial access/.test(detail)) {
    // Re-opening only re-reads the state: the requirement itself is completed elsewhere, so the
    // card must not suggest that reloading is what lifts the block.
    return 'Next action: complete the unmet KYC requirement named below. Reloading this page only re-reads the result; it does not lift the block by itself.';
  }
  return 'Next action: none available on this screen. Resolve the unmet requirement named below with the team that owns it; reloading this page only re-reads the result.';
}

function nextActionFor(
  code: string,
  canGovernActivation: boolean,
  canRecoverConfiguration: boolean,
  activationAlreadyDone: boolean,
): string | null {
  if (code !== 'commercial_configuration') return null;
  // The configuration is incomplete, and the control that resolves this class of hold is the
  // Configuration recovery card on this same page — not activation, and not a different team.
  // The permission named is the one the recheck actually checks (`customer.manage_classes`).
  const control = activationAlreadyDone
    ? 'then run the recheck in Configuration recovery below. Staff activation is already complete, so this is not an activation problem.'
    : 'then run the recheck in Configuration recovery below.';
  if (canRecoverConfiguration) {
    return `Next action: configure the missing fee or limit rule for this product and class, ${control}`;
  }
  return `Next action: configure the missing fee or limit rule, ${control} Running that recheck needs the customer.manage_classes permission, which your role does not hold — ask an operator who has it.`;
}

export const CustomerRegistrationReviewPanel: React.FC<{
  review: RegistrationReview | null;
  loading?: boolean;
  error?: string | null;
  /** Whether the signed-in operator holds `customer.activate`; gates the remedy wording only. */
  canGovernActivation?: boolean;
  /**
   * Whether the operator holds `customer.manage_classes` and may run the configuration recheck.
   * Gates the wording of the CONFIGURATION_REVIEW remedy only, never a write.
   */
  canRecoverConfiguration?: boolean;
}> = ({
  review,
  loading = false,
  error = null,
  canGovernActivation = false,
  canRecoverConfiguration = false,
}) => {
  if (loading) {
    return (
      <article className="cm-card cm-card-wide cm-regreview" aria-busy="true">
        <p className="cm-muted">Loading registration review…</p>
      </article>
    );
  }
  if (error) {
    return (
      <article className="cm-card cm-card-wide cm-regreview">
        <p className="cm-muted">{error}</p>
      </article>
    );
  }
  if (!review) {
    return (
      <article className="cm-card cm-card-wide cm-regreview">
        <p className="cm-muted">Registration review is unavailable.</p>
      </article>
    );
  }

  const mustFix = review.requirements.filter(
    (requirement) => requirement.state === 'BLOCKED' || requirement.state === 'UNAVAILABLE',
  );
  const activation = deriveStaffActivationReadiness(review);
  const badge = ACTIVATION_BADGE[activation.state];
  // Three outcomes, not two: a check that never ran must not be shown as a pass or a block.
  const access = transactionAccess(review);
  // Keep the shared readiness list as one source of truth, but never show staff the customer's own
  // steps as if they were staff work, or vice versa. The split has to be exhaustive: the wallet was
  // excluded from the staff LIST but still counted in the staff DENOMINATOR, so the header read
  // "5 of 8" above a list of seven items while the eighth sat under "The customer's own steps".
  const staffItems = review.requirements.filter(
    (requirement) =>
      !CUSTOMER_OWED_CODES.has(requirement.code) && !POST_ACTIVATION_CODES.has(requirement.code),
  );
  const customerItems = review.requirements.filter((requirement) =>
    CUSTOMER_OWED_CODES.has(requirement.code),
  );

  return (
    <article className="cm-card cm-card-wide cm-regreview" aria-labelledby="cm-regreview-title">
      <div className="cm-card-heading cm-regreview__heading">
        <div>
          <p className="cm-eyebrow">REGISTRATION REVIEW · READ ONLY</p>
          <h2 id="cm-regreview-title">Activation readiness</h2>
        </div>
        <span className={badge.className}>{badge.label}</span>
      </div>

      <div className="cm-regreview__answers" aria-label="Staff activation questions answered">
        <div
          className={`cm-regreview__answer cm-regreview__answer--${activation.state.toLowerCase()}`}
          data-testid="b02-activation-state"
        >
          <p className="cm-regreview__answer-label">Staff activation</p>
          <p className="cm-regreview__answer-value">
            {activation.state === 'ACTIVE'
              ? 'Complete'
              : activation.state === 'READY_TO_ACTIVATE'
                ? 'Not yet done'
                : activation.state === 'BLOCKED'
                  ? 'Not possible yet'
                  : 'Cannot be confirmed'}
          </p>
          <p className="cm-regreview__answer-next">
            {activation.state === 'ACTIVE'
              ? `Activated. Lifecycle status is ${review.customerStatus}.`
              : activation.state === 'READY_TO_ACTIVATE'
                ? 'Next action: open the Overview tab above, then choose Activate under Customer lifecycle actions and confirm the change.'
                : activation.state === 'BLOCKED'
                  ? `Next action: resolve ${activation.outstanding.length === 1 ? 'the outstanding requirement' : `${activation.outstanding.length} outstanding requirements`} below.`
                  : 'Next action: restore the unavailable evidence reads, then reload this page to re-read the result.'}
          </p>
        </div>
        <div
          className={`cm-regreview__answer cm-regreview__answer--${access.outcome === 'ALLOWED' ? 'met' : 'outstanding'}`}
          data-testid="b02-financial-activity"
          data-outcome={access.outcome}
        >
          <p className="cm-regreview__answer-label">Transaction access</p>
          <p className="cm-regreview__answer-value">{access.label}</p>
          {/* Scoped to the live check on purpose. This is what the money-movement services answer
              when a transaction is attempted, NOT a recorded governance decision — reading it as
              the latter is what made it look like it contradicted a customer with no decision. */}
          <p className="cm-regreview__answer-next" data-testid="b02-financial-activity-explainer">
            {access.detail}
          </p>
          {/* The reason and the next step, where the operator is authorized to see them. The
              failure detail is the check's own operator-facing message — never reviewer identity,
              and never a customer document or provider payload. */}
          {gateReason(review) ? (
            <p className="cm-regreview__answer-next" data-testid="b02-financial-activity-reason">
              Reason: {gateReason(review)}
            </p>
          ) : null}
          {access.outcome !== 'ALLOWED' ? (
            <p className="cm-regreview__answer-next" data-testid="b02-financial-activity-next">
              {blockNextAction(review, canGovernActivation, canRecoverConfiguration)}
            </p>
          ) : null}
          {/* Support needs the raw values to act on a ticket; staff reading the screen should not
              have to parse them. Kept in a disclosure so it never competes with the plain outcome. */}
          <details
            className="cm-regreview__answer-details"
            data-testid="b02-financial-activity-details"
          >
            <summary>Technical details for support</summary>
            <dl>
              <div>
                <dt>Check result</dt>
                <dd>{review.financialEligibility}</dd>
              </div>
              <div>
                <dt>Reason code</dt>
                <dd>{review.financialEligibilityReason ?? 'none'}</dd>
              </div>
              <div>
                <dt>Message</dt>
                <dd>{review.financialEligibilityMessage ?? 'none'}</dd>
              </div>
              <div>
                <dt>Lifecycle status</dt>
                <dd>{review.customerStatus}</dd>
              </div>
              <div>
                <dt>Active restrictions</dt>
                <dd>
                  {review.restrictions.active.length
                    ? review.restrictions.active.join(', ')
                    : 'none'}
                </dd>
              </div>
              <div>
                <dt>Evaluated at</dt>
                <dd>{review.evaluatedAt}</dd>
              </div>
            </dl>
          </details>
        </div>
        <div
          className={`cm-regreview__answer cm-regreview__answer--${activation.afterActivation.length ? 'outstanding' : 'met'}`}
          data-testid="b02-customer-outstanding"
        >
          <p className="cm-regreview__answer-label">Still owed by the customer</p>
          <p className="cm-regreview__answer-value">
            {activation.afterActivation.length === 0
              ? 'Nothing recorded'
              : activation.afterActivation
                  .map((requirement) =>
                    requirement.code === 'wallet' ? 'Wallet setup' : requirement.label,
                  )
                  .join(' · ')}
          </p>
          <p className="cm-regreview__answer-next">
            {activation.afterActivation.length === 0
              ? 'No claim or wallet step is outstanding.'
              : 'The customer does this in their own app. Staff activation never creates the wallet or the customer’s sign-in.'}
          </p>
        </div>
      </div>

      <div className="cm-regreview__boundary" role="note" data-testid="b02-activation-boundary">
        <strong>Activation is handled on the customer&apos;s lifecycle</strong>
        <p>
          This page only reports what it finds — viewing it changes nothing. To activate a customer,
          use the Activate action on their Overview tab, which is recorded in the audit trail and
          needs the lifecycle permission.
        </p>
        {activation.state === 'ACTIVE' && (
          <p>
            This customer is already <strong>ACTIVE</strong>, so there is no activation left to take
            here. Claim and wallet setup are the customer&apos;s own steps.
          </p>
        )}
      </div>

      <dl className="cm-regreview__summary">
        <div>
          <dt>Reference</dt>
          <dd>{review.reference}</dd>
        </div>
        <div>
          <dt>Lifecycle status</dt>
          <dd data-testid="b02-lifecycle-status">{review.customerStatus}</dd>
        </div>
        <div>
          <dt>Customer type</dt>
          <dd>
            {review.customerType}
            {review.isSynthetic ? ' · test record' : ''}
          </dd>
        </div>
        <div>
          <dt>Transaction access</dt>
          {/* The same plain status the answer above uses. Raw codes are behind
              "Technical details for support" so the summary tiles never lead with them. */}
          <dd data-testid="b02-summary-transaction-access">
            {access.label}
            {/* Only the gate's own sentence, never a bare reason code: the codes are support
                detail and belong in the disclosure, not in a tile staff scan. */}
            {review.financialEligibilityMessage?.trim()
              ? ` — ${review.financialEligibilityMessage.trim()}`
              : ''}
          </dd>
        </div>
        <div>
          <dt>Customer class</dt>
          <dd>
            {review.defaults.customerClass.configured
              ? `${review.defaults.customerClass.classCode ?? ''} — ${review.defaults.customerClass.className ?? 'Configured'}`
              : 'No class assigned'}
            {review.defaults.customerClass.source
              ? ` (${review.defaults.customerClass.source})`
              : ''}
            {/* This flag answers one narrow question — is this class the APPROVED tier default for
                the customer's verified tier? — so it is labelled as a tier-default statement. It is
                not a restriction on the customer's class: no eligibility, activation, permission or
                admission path reads it. */}
            {review.effectiveConfiguration?.assignedClass?.eligibleForVerifiedTier === false
              ? ' · Not the approved tier default for this tier'
              : review.effectiveConfiguration?.assignedClass?.eligibleForVerifiedTier === true
                ? ' · The approved tier default for this tier'
                : ''}
          </dd>
        </div>
        <div>
          <dt>Verified tier</dt>
          <dd>{review.verifiedTier ?? review.defaults.kyc.level}</dd>
        </div>
        <div>
          <dt>KYC assessment</dt>
          <dd>
            {review.defaults.kyc.level} · {review.defaults.kyc.status}
            {review.defaults.kyc.assessment?.status
              ? ` (current: ${review.defaults.kyc.assessment.status})`
              : ' (no current assessment)'}
          </dd>
        </div>
        <div>
          <dt>Onboarding workflow</dt>
          <dd>
            {review.onboardingWorkflow.status ?? 'Not started'} ·{' '}
            {review.onboardingWorkflow.eligibility ?? 'No eligibility'}
          </dd>
        </div>
        <div>
          <dt>Wallet</dt>
          <dd>{review.wallet ? `${review.wallet.currency} · ${review.wallet.status}` : 'None'}</dd>
        </div>
      </dl>

      {/*
        Two lists, because only one of them is the customer's to-do.

        This section used to be one list headed "THE SAME LIST THE CUSTOMER SEES", which put
        "Account activated by MonieNaija" — a staff action — into the customer's own checklist,
        telling the customer to do the one thing only staff can do. The split below keeps the shared
        readiness service as the single source (nothing here is a second opinion) while separating
        what the customer must do from what staff must do.
      */}
      <section aria-labelledby="cm-regreview-requirements-title" className="cm-regreview__section">
        <div className="cm-regreview__section-heading">
          <div>
            <p className="cm-regreview__eyebrow">SHARED READINESS CHECKLIST</p>
            <h3 id="cm-regreview-requirements-title">Requirements</h3>
          </div>
          {/*
            This header used to read "5 of 8 met" while the list under it held seven items: the
            denominator counted the wallet, which is a customer step, and `account_active`, which
            is the lifecycle transition itself. Neither is staff work. Both now sit where they are
            actually reported, and the count covers exactly the list below it.
          */}
          <span data-testid="b02-staff-requirements-count">
            {staffItems.filter((requirement) => requirement.state === 'MET').length} of{' '}
            {staffItems.length} staff requirements met
          </span>
        </div>
        <p className="cm-regreview__description">
          Produced by the same readiness service as the customer&apos;s own activation view, so the
          two can never disagree. &quot;Cannot be determined&quot; means the platform could not read
          the evidence — it is neither a pass nor a rejection. Two items are deliberately not
          counted here and are listed where they belong instead:{' '}
          <em>Account activated by MonieNaija</em> is the lifecycle step, reported by Staff
          activation above, and <em>Wallet provisioned</em> is the customer&apos;s own step,
          reported below.
        </p>
        <ul className="cm-regreview__requirements" data-testid="b02-staff-requirements">
          {staffItems.map((requirement) => (
            <li
              key={requirement.code}
              className={`cm-regreview__requirement cm-regreview__requirement--${requirement.state.toLowerCase()}`}
            >
              <span className="cm-regreview__requirement-label">{requirement.label}</span>
              <span className="cm-regreview__requirement-state">
                {STATE_LABEL[requirement.state]}
              </span>
              {requirement.detail ? (
                <small className="cm-regreview__requirement-detail">{requirement.detail}</small>
              ) : null}
              {requirement.state !== 'MET' &&
              nextActionFor(
                requirement.code,
                canGovernActivation,
                canRecoverConfiguration,
                review.customerStatus === 'ACTIVE',
              ) ? (
                <small
                  className="cm-regreview__requirement-detail"
                  data-testid={`b02-next-action-${requirement.code}`}
                >
                  {nextActionFor(
                    requirement.code,
                    canGovernActivation,
                    canRecoverConfiguration,
                    review.customerStatus === 'ACTIVE',
                  )}
                </small>
              ) : null}
            </li>
          ))}
        </ul>
        {customerItems.length > 0 && (
          <>
            <div className="cm-regreview__section-heading">
              <div>
                <p className="cm-regreview__eyebrow">DONE BY THE CUSTOMER, IN THEIR OWN APP</p>
                <h3>The customer&apos;s own steps</h3>
              </div>
              <span>
                {customerItems.filter((requirement) => requirement.state === 'MET').length} of{' '}
                {customerItems.length} done
              </span>
            </div>
            <p className="cm-regreview__description">
              These are not staff tasks. Staff activation never creates the customer&apos;s wallet,
              passcode or transaction PIN.
            </p>
            <ul className="cm-regreview__requirements" data-testid="b02-customer-requirements">
              {customerItems.map((requirement) => (
                <li
                  key={requirement.code}
                  className={`cm-regreview__requirement cm-regreview__requirement--${requirement.state.toLowerCase()}`}
                >
                  <span className="cm-regreview__requirement-label">{requirement.label}</span>
                  <span className="cm-regreview__requirement-state">
                    {STATE_LABEL[requirement.state]}
                  </span>
                  {requirement.detail ? (
                    <small className="cm-regreview__requirement-detail">{requirement.detail}</small>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {review.restrictions.active.length > 0 || review.identityConflicts > 0 ? (
        <section aria-labelledby="cm-regreview-blockers-title" className="cm-regreview__section">
          <div className="cm-regreview__section-heading">
            <div>
              <p className="cm-regreview__eyebrow">MUST BE RESOLVED</p>
              <h3 id="cm-regreview-blockers-title">Blockers</h3>
            </div>
          </div>
          <ul className="cm-regreview__requirements">
            {review.restrictions.active.map((restriction) => (
              <li
                key={restriction}
                className="cm-regreview__requirement cm-regreview__requirement--blocked"
              >
                <span className="cm-regreview__requirement-label">Active restriction</span>
                <span className="cm-regreview__requirement-state">{restriction}</span>
              </li>
            ))}
            {review.identityConflicts > 0 ? (
              <li className="cm-regreview__requirement cm-regreview__requirement--blocked">
                <span className="cm-regreview__requirement-label">
                  Identity ownership conflicts
                </span>
                <span className="cm-regreview__requirement-state">{review.identityConflicts}</span>
              </li>
            ) : null}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="cm-regreview-effective-title" className="cm-regreview__section">
        <div className="cm-regreview__section-heading">
          <div>
            <p className="cm-regreview__eyebrow">RUNTIME COMMERCIAL CONFIGURATION</p>
            <h3 id="cm-regreview-effective-title">Effective fees and limits</h3>
          </div>
        </div>
        {!review.effectiveConfiguration ? (
          <p className="cm-muted">Effective commercial configuration is unavailable.</p>
        ) : review.effectiveConfiguration.products.length === 0 ? (
          <p className="cm-muted">No enabled customer products are configured.</p>
        ) : (
          <div className="cm-regreview__effective">
            {review.effectiveConfiguration.products.map((product) => (
              <div key={product.productCode} className="cm-regreview__effective-product">
                <h4>
                  {product.productName} ({product.productCode})
                </h4>
                <p>
                  <strong>Fee:</strong>{' '}
                  {product.fee.status === 'NOT_CONFIGURED'
                    ? 'Missing configuration'
                    : product.fee.status === 'AMBIGUOUS'
                      ? `Ambiguous (${(product.fee.ambiguousRuleIds ?? []).join(', ')})`
                      : product.fee.status === 'ZERO'
                        ? `Explicit zero fee (rule ${product.fee.ruleId ?? '—'})`
                        : `Resolved (rule ${product.fee.ruleId ?? '—'}, v${product.fee.ruleVersion ?? '—'}, priority ${product.fee.priority ?? '—'})`}
                  {product.fee.quote
                    ? ` · Quote on ${formatMinor(product.fee.quote.amountMinor, product.currency)}: fee ${formatMinor(product.fee.quote.feeMinor, product.currency)}, VAT ${formatMinor(product.fee.quote.vatMinor, product.currency)}, total ${formatMinor(product.fee.quote.totalMinor, product.currency)}`
                    : ''}
                </p>
                <table
                  className="cm-table"
                  aria-label={`Effective limits for ${product.productCode}`}
                >
                  <thead>
                    <tr>
                      <th>Limit</th>
                      <th>Value</th>
                      <th>Source rule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {product.limits.map((limit) => (
                      <tr key={limit.dimension}>
                        <td>{limitLabel(limit.dimension)}</td>
                        <td>
                          {limit.status === 'MISSING'
                            ? 'Missing configuration'
                            : limit.isUnlimited
                              ? 'Unlimited (explicit)'
                              : limit.limitValueMinor != null
                                ? formatMinor(limit.limitValueMinor, product.currency)
                                : limit.limitValueCount != null
                                  ? `${limit.limitValueCount} count`
                                  : '—'}
                        </td>
                        <td>
                          {limit.ruleId
                            ? `${limit.ruleId}${limit.profileCode ? ` (${limit.profileCode})` : ''}${limit.source ? ` · ${limit.source}` : ''}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>

      <p className="cm-regreview__footer">
        {activation.state === 'ACTIVE'
          ? 'Staff activation is complete. Wallet and claim setup remain the customer’s own steps on their activation surface.'
          : mustFix.length > 0
            ? `${mustFix.length} requirement(s) cannot be confirmed from authoritative records. Do not activate until they are resolved.`
            : activation.state === 'READY_TO_ACTIVATE'
              ? 'Every pre-activation requirement is confirmed. Next: Overview tab, then Activate.'
              : activation.state === 'UNCONFIRMED'
                ? 'Readiness cannot be confirmed because an authoritative read is unavailable. Do not treat this as a refusal or as a pass.'
                : 'Requirements remain outstanding; the account cannot be activated yet.'}{' '}
        Evaluated {review.evaluatedAt}.
      </p>
    </article>
  );
};
