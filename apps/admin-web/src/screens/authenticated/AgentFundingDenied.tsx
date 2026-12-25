import './agent-funding-denied.css';
import React from 'react';

/**
 * Approved frame B5 — "This job is not yours to do".
 *
 * The frame's argument is stated in its own subtitle: the screen should say so *before* rendering a
 * form the operator could never submit. A disabled control implies the block is temporary; this
 * says instead that the job belongs to someone else.
 *
 * Two claims the frame makes that are checked against this revision rather than assumed:
 *
 *   1. "This release gives the funding maker function (agent.fund / agent.defund, INITIATE) to Agent
 *      Network Manager only." Verified: FINANCE_PREPARER's real session carries 24 scopes, none of
 *      them `agent.view`, `agent.fund`, `agent.defund` or `privileged:approve`.
 *   2. "It never renders a form you cannot submit." True by construction — `AgentNetworkScreen`
 *      gates the whole funding panel on the maker/checker role plus a funding function, so this
 *      state is only reachable through a direct link, which is exactly when it helps.
 *
 * The frame also states the product decision the owner must make. That is reproduced as the frame
 * draws it, because it is the honest thing to show an operator who has followed a link and found
 * their role excluded.
 */

export interface RoleCapabilityLine {
  label: string;
  held: boolean;
}

export function AgentFundingDenied({
  roleLabel,
  heldCapabilities,
  onGoToQueue,
}: {
  roleLabel: string;
  heldCapabilities: RoleCapabilityLine[];
  onGoToQueue?: () => void;
}) {
  return (
    <section className="mn-fdeny" aria-label="Agent funding is not available to your role">
      <div className="mn-fdeny__intro">
        <h2 className="mn-fdeny__title">This job is not yours to do</h2>
        <p className="mn-fdeny__lede">
          The screen says so before rendering a form you could never submit.
        </p>
      </div>

      <div className="mn-fdeny__columns">
        <div className="mn-fdeny__main">
          <div className="mn-fdeny__alert" role="alert" data-testid="funding-denied-alert">
            <strong>Funding requests are not available to {roleLabel}</strong>
            <p>
              This release gives the funding maker function (agent.fund / agent.defund, INITIATE) to
              Agent Network Manager only. {roleLabel} holds ledger, pricing, product and limit
              functions — and none in the Agent domain.
            </p>
          </div>

          <div className="mn-fdeny__grid">
            <div>
              <h3 className="mn-fdeny__label">Who holds it now</h3>
              <p className="mn-fdeny__owner">
                <span className="mn-fdeny__tag">INITIATE</span>
                <strong>Agent Network Manager</strong>
              </p>
              <p className="mn-fdeny__owner">
                <span className="mn-fdeny__tag">APPROVE</span>
                <strong>Finance Controller</strong>
              </p>
            </div>
            <div>
              <h3 className="mn-fdeny__label">What this screen does</h3>
              <p className="mn-fdeny__body">
                It never renders a form you cannot submit. A disabled form implies the block is
                temporary; this is a routing fact about who owns the job.
              </p>
            </div>
          </div>

          <div className="mn-fdeny__why">
            <h3 className="mn-fdeny__label">Why, and what the owner must decide</h3>
            <p className="mn-fdeny__body">
              The maker split is a recorded product decision, not a UI omission. Two honest options
              exist and the owner should choose one: grant the maker function to Finance Preparer,
              or keep the job with Agent Network Manager and stop describing the maker as “Finance”.
              Leaving the menu item reachable is the only option that is not honest.
            </p>
            <div className="mn-fdeny__actions">
              {onGoToQueue ? (
                <button type="button" className="mn-fdeny__primary" onClick={onGoToQueue}>
                  Go to my queue
                </button>
              ) : null}
              <span className="mn-fdeny__muted">
                Access is decided by the access matrix, not this screen.
              </span>
            </div>
          </div>
        </div>

        <aside className="mn-fdeny__aside" aria-label="What your role can do">
          <h3 className="mn-fdeny__label">What your role can do</h3>
          <ul className="mn-fdeny__caps">
            {heldCapabilities.map((line) => (
              <li
                key={line.label}
                className={line.held ? 'mn-fdeny__cap' : 'mn-fdeny__cap mn-fdeny__cap--no'}
              >
                <span aria-hidden="true">{line.held ? '✓' : '✕'}</span>
                <span>{line.label}</span>
              </li>
            ))}
          </ul>
          <p className="mn-fdeny__muted">
            Derived from this session's own scopes, so the list cannot claim a capability the server
            would refuse.
          </p>
        </aside>
      </div>
    </section>
  );
}

/**
 * Builds the capability list from the caller's real scopes rather than a hard-coded role table.
 *
 * A hard-coded table would keep claiming a capability after a grant changed; reading the session
 * means the panel can only ever understate, never overstate, what the operator holds.
 */
export function capabilitiesFromScopes(scopes: readonly string[]): RoleCapabilityLine[] {
  const has = (scope: string) => scopes.includes(scope);
  const hasAny = (...list: string[]) => list.some(has);
  return [
    { label: 'Ledger explorer — read journals, request reversals', held: has('ledger.view') },
    {
      label: 'Fee, commission, reward and product rules — prepare',
      held: hasAny(
        'fee_rule.manage',
        'commission_rule.manage',
        'reward_rule.manage',
        'product.manage',
      ),
    },
    {
      label: 'Limit catalogue and limit assignments',
      held: hasAny('limit.manage', 'limit.assign', 'agent.assign_limit'),
    },
    {
      label: 'Institution attribution — prepare',
      held: hasAny('institution.attribution.manage', 'institution.manage'),
    },
    { label: 'Agent funding — initiate', held: hasAny('agent.fund', 'agent.defund') },
    {
      label: 'Agent funding — approve',
      held: hasAny('privileged:approve') && hasAny('agent.fund', 'agent.defund'),
    },
    { label: 'Approve your own proposals', held: false },
  ];
}
