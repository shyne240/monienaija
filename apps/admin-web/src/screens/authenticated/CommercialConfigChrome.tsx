import './commercial-config.css';
import React from 'react';

/**
 * Approved frame P04 — the four-stage strip: Prepare · Independent review · Apply · Saved result.
 *
 * The frame uses it above the authoring form to make one thing unmissable: submitting a proposal is
 * stage 1 of 4, and the configuration does not change here. That is the exact misreading the pack
 * warns about elsewhere ("Prevent Approved being misread as already effective"), so the strip states
 * the stages in words rather than relying on the operator's memory of the workflow.
 *
 * `current` is derived from the real approval status, not passed as a decorative prop.
 */
export type CommercialStage = 'prepare' | 'review' | 'apply' | 'saved';

const STAGE_ORDER: CommercialStage[] = ['prepare', 'review', 'apply', 'saved'];
const STAGE_LABEL: Record<CommercialStage, string> = {
  prepare: 'Prepare',
  review: 'Independent review',
  apply: 'Apply',
  saved: 'Saved result',
};

export function CommercialStageStrip({
  current,
  savedResultLabel,
}: {
  current: CommercialStage;
  /** What was saved, once the workflow reaches its last stage. */
  savedResultLabel?: string;
}) {
  const currentIndex = STAGE_ORDER.indexOf(current);
  const savedLabel =
    typeof savedResultLabel === 'string' && savedResultLabel.trim()
      ? savedResultLabel.trim()
      : STAGE_LABEL.saved;

  return (
    <>
      {currentIndex < 0 ? <p role="note">Workflow stage could not be verified.</p> : null}
      <ol className="mn-cfg__stages" aria-label="Commercial change workflow stage">
        {STAGE_ORDER.map((stage, index) => {
          const done = index < currentIndex;
          const active = index === currentIndex;
          return (
            <li
              key={stage}
              className={`mn-cfg__stage${done ? ' mn-cfg__stage--done' : ''}${
                active ? ' mn-cfg__stage--active' : ''
              }`}
              aria-current={active ? 'step' : undefined}
            >
              <span className="mn-cfg__stage-n" aria-hidden="true">
                {done ? '✓' : index + 1}
              </span>
              <span className="mn-cfg__stage-label">
                {stage === 'saved' && active ? savedLabel : STAGE_LABEL[stage]}
              </span>
            </li>
          );
        })}
      </ol>
    </>
  );
}

/**
 * Maps the real approval status onto a stage.
 *
 * Deliberately conservative: anything unrecognised falls back to the earliest stage rather than
 * guessing that a change has been applied. Overstating progress here would let an operator believe a
 * rule is live when only a proposal exists.
 */
export function stageFromApprovalStatus(status: string | null | undefined): CommercialStage {
  switch ((typeof status === 'string' ? status.trim() : '').toUpperCase()) {
    case 'APPLIED':
    case 'EXECUTED':
    case 'CONSUMED':
      return 'saved';
    case 'APPROVED':
      return 'apply';
    case 'REQUESTED':
    case 'PENDING':
      return 'review';
    default:
      return 'prepare';
  }
}

/**
 * Approved frame P03 — the rule facts list.
 *
 * The frame's principle is stated in its own subtitle: "Read configuration in familiar units and
 * keep technical values in diagnostics." So money renders as naira in the primary list, while the
 * exact minor units stay available but demoted, and the conversion is spelled out rather than
 * implied. A reader must never have to guess whether "25.00" means naira or kobo.
 */
export interface RuleFact {
  label: string;
  value: string;
  emphasis?: boolean;
}

export function CommercialRuleFacts({
  heading,
  facts,
  diagnostics,
  conversionNote,
}: {
  heading: string;
  facts: RuleFact[];
  diagnostics?: React.ReactNode;
  conversionNote?: React.ReactNode;
}) {
  const safeHeading =
    typeof heading === 'string' && heading.trim() ? heading.trim() : 'Rule details';
  const rawFacts = Array.isArray(facts) ? facts : [];
  const verifiedFacts = rawFacts.filter(
    (fact) =>
      fact &&
      typeof fact.label === 'string' &&
      fact.label.trim() &&
      typeof fact.value === 'string' &&
      fact.value.trim(),
  );
  const unverifiedFacts = verifiedFacts.length !== rawFacts.length;
  const duplicateLabels =
    new Set(verifiedFacts.map((fact) => fact.label.trim())).size !== verifiedFacts.length;
  return (
    <div className="mn-cfg__columns">
      <div className="mn-cfg__main">
        <section className="mn-cfg__aside-card" aria-label={safeHeading}>
          <h3 className="mn-cfg__aside-title">{safeHeading}</h3>
          {unverifiedFacts || duplicateLabels ? (
            <p role="note">Some rule facts could not be verified.</p>
          ) : null}
          {verifiedFacts.length === 0 ? <p role="note">No verified rule facts recorded.</p> : null}
          <dl className="mn-cfg__facts">
            {verifiedFacts.map((fact, index) => (
              <div key={`${fact.label}-${index}`} className="mn-cfg__fact">
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
          {diagnostics ? <div className="mn-cfg__diagnostics">{diagnostics}</div> : null}
        </section>
      </div>
      {conversionNote ? (
        <aside className="mn-cfg__aside">
          <section className="mn-cfg__aside-card">
            <h3 className="mn-cfg__aside-title">Exact API conversion</h3>
            {conversionNote}
          </section>
        </aside>
      ) : null}
    </div>
  );
}

/**
 * Converts minor units to a naira string for display.
 *
 * Returns null rather than 0 for anything that is not a digit string. "Not configured" and "zero"
 * are different facts, and the pack is explicit that unconfigured is not zero or unlimited.
 */
export function minorToNaira(
  minor: string | number | null | undefined,
  currency = 'NGN',
): string | null {
  if (minor === null || minor === undefined) return null;
  if (typeof minor === 'number' && !Number.isSafeInteger(minor)) return null;
  const code = typeof currency === 'string' ? currency.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(code)) return null;
  const raw = String(minor).trim();
  if (!/^-?\d+$/.test(raw)) return null;
  const negative = raw.startsWith('-');
  const digits = (negative ? raw.slice(1) : raw).padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = code === 'NGN' ? '₦' : `${code} `;
  return `${negative ? '-' : ''}${symbol}${whole}.${digits.slice(-2)}`;
}

/**
 * Converts basis points to a percentage string. 50 bp → "0.50%" — never "50%".
 *
 * This is the conversion the pack calls out as the easiest to get wrong: "₦25.00 = 2,500 kobo.
 * 0.50% = 50 basis points. Do not treat basis points as percent."
 */
export function basisPointsToPercent(bp: string | number | null | undefined): string | null {
  if (bp === null || bp === undefined) return null;
  if (typeof bp === 'number' && !Number.isSafeInteger(bp)) return null;
  const raw = String(bp).trim();
  if (!/^-?\d+$/.test(raw)) return null;
  const negative = raw.startsWith('-');
  const digits = (negative ? raw.slice(1) : raw).replace(/^0+(?=\d)/, '').padStart(3, '0');
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative && digits !== '000' ? '-' : ''}${whole}.${digits.slice(-2)}%`;
}
