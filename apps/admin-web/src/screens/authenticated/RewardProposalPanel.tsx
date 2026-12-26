import { lagosDateTime } from '../../utils/display-time';
import { shortReference } from '../../utils/short-reference';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { Button, StatusBadge } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';

import {
  describeMaximum,
  describeTerms,
  describeWindow,
  isOpenProposal,
  parseProposalList,
  productLabel,
  proposalStatusCopy,
  type RewardProposal,
} from './reward-proposal-contract';
import './reward-proposals.css';

interface Receipt {
  approvalId: string;
  status: string;
}

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : 'The request could not be completed.';

/** Clipboard write with a pre-clipboard fallback, because the console is also used on locked-down browsers. */
async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

const CopyReference: React.FC<{ value: string; label: string }> = ({ value, label }) => {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <span className="reward-proposal__reference">
      <code>{shortReference(value)}</code>
      <Button
        size="sm"
        onClick={() => {
          void copyText(value).then((ok) => {
            setState(ok ? 'copied' : 'failed');
            window.setTimeout(() => setState('idle'), 2500);
          });
        }}
        aria-label={`Copy ${label}`}
      >
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy reference'}
      </Button>
      <span role="status" aria-live="polite" className="reward-proposal__sr">
        {state === 'copied' ? `${label} copied` : ''}
      </span>
    </span>
  );
};

const ProposalCard: React.FC<{
  proposal: RewardProposal;
  onApply?: (proposal: RewardProposal) => void;
  busy?: boolean;
}> = ({ proposal, onApply, busy }) => {
  const status = proposalStatusCopy(proposal);
  return (
    <article
      className="reward-proposal__card"
      aria-label={`Reward request ${shortReference(proposal.approvalId)}`}
      data-lifecycle={proposal.lifecycle}
      data-proposal-id={proposal.approvalId}
    >
      <header className="reward-proposal__card-head">
        <div>
          <p className="commercial-kicker">
            REWARD RULE {proposal.change} · {productLabel(proposal.terms)}
          </p>
          <h4>{proposal.reason || 'Proposal'}</h4>
        </div>
        <StatusBadge tone={status.tone} shape="hollow">
          {status.label}
        </StatusBadge>
      </header>

      <p className="reward-proposal__detail">{status.detail}</p>

      <dl className="reward-proposal__terms">
        <div>
          <dt>What it would change</dt>
          <dd>{describeTerms(proposal.terms)}</dd>
        </div>
        {describeMaximum(proposal.terms) && (
          <div>
            <dt>Maximum per reward</dt>
            <dd>{describeMaximum(proposal.terms)}</dd>
          </div>
        )}
        <div>
          <dt>When it applies</dt>
          <dd>{describeWindow(proposal.terms)}</dd>
        </div>
        <div>
          <dt>Request number</dt>
          <dd>
            <CopyReference value={proposal.approvalId} label="request number" />
          </dd>
        </div>
        {proposal.savedRule && (
          <div>
            <dt>Saved rule</dt>
            <dd>
              <CopyReference value={proposal.savedRule.id} label="number" /> · v
              {proposal.savedRule.version}
            </dd>
          </div>
        )}
        <div>
          <dt>Requested</dt>
          <dd>{lagosDateTime(proposal.requestedAt)}</dd>
        </div>
      </dl>

      {proposal.lifecycle === 'APPLIED' && (
        <p className="reward-proposal__boundary" role="note">
          This only sets the rule. Nobody has earned or been paid a reward.
        </p>
      )}

      {proposal.lifecycle === 'APPROVED_NOT_APPLIED' && onApply && (
        <div className="reward-proposal__actions">
          {proposal.canApply ? (
            <Button size="sm" onClick={() => onApply(proposal)} disabled={busy}>
              {busy ? 'Saving…' : 'Put into use'}
            </Button>
          ) : (
            <p className="reward-proposal__hint">
              The finance controller who approved it must also put it into use. Approving alone
              saves nothing.
            </p>
          )}
        </div>
      )}
    </article>
  );
};

/**
 * Arena 15 — reward proposal tracking.
 *
 * Two question-shaped lists over one read model:
 *   - "Your requests" answers the maker's question after a reload or a new sign-in:
 *     which proposal did I raise, where is it now, and which rule did it produce?
 *   - "Reward approval queue" answers the controller's: what is waiting for a decision, what has
 *     been approved but not applied, and what is already applied (with the exact rule + version).
 *
 * The apply control posts the exact stored payload the backend approved. The backend still checks
 * the fingerprint, the approving controller and the approval buffer; a button here cannot approve,
 * skip the checker, or re-apply a consumed proposal.
 */
export const RewardProposalPanel: React.FC<{
  /** Freshly created proposal from the authoring drawer; shown once as a receipt. */
  receipt?: Receipt | null;
  onReceiptDismissed?: () => void;
  /**
   * Called after an approval has been applied and the rule committed, so the registry below this
   * panel can reload. Without it the panel would report "Applied — rule saved" while the registry
   * still showed the pre-application (possibly empty) page.
   */
  onApplied?: () => void;
}> = ({ receipt, onReceiptDismissed, onApplied }) => {
  const principal = useAuthStore((state) => state.principal);
  const [own, setOwn] = useState<RewardProposal[] | null>(null);
  const [queue, setQueue] = useState<RewardProposal[] | null>(null);
  const [ownError, setOwnError] = useState('');
  const [ownDenied, setOwnDenied] = useState(false);
  const [queueError, setQueueError] = useState('');
  const [queueDenied, setQueueDenied] = useState(false);
  const [appliedAwaitingReload, setAppliedAwaitingReload] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);

  // Checker entitlement comes from the session's existing scopes — no new grant is introduced for
  // this panel. A preparer never sees the queue section at all.
  const canApprove = Boolean(
    principal?.scopes.includes('privileged:approve') &&
    principal?.roles?.includes('FINANCE_CONTROLLER'),
  );

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    // Own and queue are independent reads: one failing must not discard
    // the other, and neither failure may render as an empty list.
    const readList = async (scope: 'own' | 'queue') => {
      const response = await ApiClient.get<unknown>(
        `/internal/reward-proposals?scope=${scope}&limit=50`,
      );
      const parsed = parseProposalList(response);
      if (!parsed) {
        throw new Error(
          scope === 'own'
            ? 'The requests could not be read.'
            : 'The approval queue was not in the expected shape.',
        );
      }
      return parsed.items;
    };
    const describe = (err: unknown) => ({
      denied: Boolean(err && typeof err === 'object' && 'status' in err && err.status === 403),
      message:
        err && typeof err === 'object' && 'status' in err && err.status === 403
          ? 'Your role cannot see reward requests.'
          : `Reward requests could not be loaded: ${messageOf(err)}`,
    });
    const [ownResult, queueResult] = await Promise.allSettled([
      readList('own'),
      canApprove ? readList('queue') : Promise.resolve(null),
    ]);
    if (id !== requestId.current) return;
    if (ownResult.status === 'fulfilled') {
      setOwn(ownResult.value);
      setOwnError('');
      setOwnDenied(false);
    } else {
      setOwn(null);
      const failure = describe(ownResult.reason);
      setOwnError(failure.message);
      setOwnDenied(failure.denied);
    }
    if (queueResult.status === 'fulfilled') {
      setQueue(queueResult.value);
      setQueueError('');
      setQueueDenied(false);
      if (queueResult.value) setAppliedAwaitingReload(new Set());
    } else {
      setQueue(null);
      const failure = describe(queueResult.reason);
      setQueueError(failure.message);
      setQueueDenied(failure.denied);
    }
    setLoading(false);
  }, [canApprove]);

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  // The drawer reports a new proposal while this panel is already mounted, so its own list would
  // otherwise still say "no proposals yet" next to the receipt. Reload on each new receipt so the
  // receipt can name the proposal's live status instead of "loading from the approval ledger".
  const receiptId = receipt?.approvalId;
  useEffect(() => {
    if (receiptId) void load();
  }, [receiptId, load]);

  const apply = async (proposal: RewardProposal) => {
    if (!proposal.execution) return;
    setBusyId(proposal.approvalId);
    setError('');
    setNotice('');
    try {
      const saved = await ApiClient.post<{ id?: unknown; version?: unknown }>(
        proposal.execution.path,
        proposal.execution.payload,
      );
      const version =
        saved && typeof saved.version === 'number' && Number.isSafeInteger(saved.version)
          ? ` v${saved.version}`
          : '';
      setNotice(`Reward rule${version} saved. Nobody has been paid a reward yet.`);
      // Until a reload verifies the queue, the stale card must not offer
      // Apply again for a proposal that has already been applied.
      setAppliedAwaitingReload((current) => new Set(current).add(proposal.approvalId));
      await load();
      onApplied?.();
    } catch (err) {
      setError(`The approved change could not be applied: ${messageOf(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const openQueue = queue?.filter(isOpenProposal) ?? [];
  const doneQueue = queue?.filter((proposal) => !isOpenProposal(proposal)) ?? [];
  const receiptProposal =
    receipt && own ? own.find((proposal) => proposal.approvalId === receipt.approvalId) : undefined;

  return (
    <section className="reward-proposal" aria-labelledby="reward-proposal-heading">
      <div className="commercial-registry__heading">
        <div>
          <h2 id="reward-proposal-heading">Changes waiting for approval</h2>
          <p>Reward changes you asked for, and whether they were approved. </p>
        </div>
        <Button size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {receipt && (
        <div className="reward-proposal__receipt" role="status" aria-live="polite">
          <p className="commercial-kicker">REQUEST SENT</p>
          <h3>A finance controller has your request</h3>
          <p>
            Nothing has changed yet. Keep this number so you and the approver can find the request.
          </p>
          <CopyReference value={receipt.approvalId} label="request number" />
          <p className="reward-proposal__receipt-status">
            {receiptProposal
              ? proposalStatusCopy(receiptProposal).label
              : ownError
                ? 'The status could not be loaded. Press Refresh.'
                : own
                  ? 'This is not in your latest list. Press Refresh.'
                  : 'Loading the status…'}
          </p>
          {onReceiptDismissed && (
            <Button size="sm" onClick={onReceiptDismissed}>
              Close
            </Button>
          )}
        </div>
      )}

      {error && (
        <div className="commercial-state commercial-state--error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="commercial-state" role="status">
          {notice}
        </div>
      )}

      <div className="reward-proposal__section">
        <h3>Your reward requests</h3>
        <p className="reward-proposal__section-note">Only your own requests show here.</p>
        {loading && own === null && !ownError ? (
          <LoadingState label="Loading your requests…" rows={3} />
        ) : ownError ? (
          ownDenied ? (
            <DeniedState title={ownError} description="" />
          ) : (
            <ErrorState
              title="Your reward requests could not be loaded"
              description={ownError}
              onRetry={() => void load()}
              retryLabel="Refresh"
            />
          )
        ) : own && own.length === 0 ? (
          <EmptyState title="No requests yet" description="Press New reward rule to make one." />
        ) : (
          <div className="reward-proposal__list">
            {(own ?? []).map((proposal) => (
              <ProposalCard key={proposal.approvalId} proposal={proposal} />
            ))}
          </div>
        )}
      </div>

      {canApprove && (
        <div className="reward-proposal__section">
          <h3>Reward approval queue</h3>
          <p className="reward-proposal__section-note">
            Requests waiting for a decision, and approved ones waiting to be put into use. Neither
            step pays anyone.
          </p>
          {loading && queue === null && !queueError ? (
            <LoadingState label="Loading the reward approval queue…" rows={3} />
          ) : queueError ? (
            queueDenied ? (
              <DeniedState title={queueError} description="" />
            ) : (
              <ErrorState
                title="The reward approval queue could not be loaded"
                description={queueError}
                onRetry={() => void load()}
                retryLabel="Reload reward approval queue"
              />
            )
          ) : queue && openQueue.length === 0 && doneQueue.length === 0 ? (
            <EmptyState title="No reward requests are waiting" description="Nothing is waiting." />
          ) : (
            <>
              {openQueue.length > 0 ? (
                <div className="reward-proposal__list">
                  {openQueue.map((proposal) =>
                    appliedAwaitingReload.has(proposal.approvalId) ? (
                      <div key={proposal.approvalId}>
                        <ProposalCard proposal={proposal} />
                        <p className="commercial-state" role="status">
                          Saved. Refresh the list before you do anything else with this one.
                        </p>
                      </div>
                    ) : (
                      <ProposalCard
                        key={proposal.approvalId}
                        proposal={proposal}
                        onApply={(candidate) => void apply(candidate)}
                        busy={busyId === proposal.approvalId}
                      />
                    ),
                  )}
                </div>
              ) : (
                <p className="commercial-state">
                  Nothing is awaiting a decision or an application right now.
                </p>
              )}
              {doneQueue.length > 0 && (
                <details className="reward-proposal__history">
                  <summary>Recently completed ({doneQueue.length})</summary>
                  <div className="reward-proposal__list">
                    {doneQueue.map((proposal) => (
                      <ProposalCard key={proposal.approvalId} proposal={proposal} />
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </div>
      )}

      {own && own.some((proposal) => proposal.lifecycle === 'APPLIED') && (
        <p className="reward-proposal__boundary" role="note">
          This is only a rule. Rewards are not being paid yet.
        </p>
      )}
    </section>
  );
};
