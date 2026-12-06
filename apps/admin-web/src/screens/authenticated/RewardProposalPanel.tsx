import React, { useCallback, useEffect, useRef, useState } from 'react';

import { Button, StatusBadge } from '../../design-system/primitives';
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
      <code>{value}</code>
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
      aria-label={`Reward proposal ${proposal.approvalId}`}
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
          <dt>What it would configure</dt>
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
          <dt>Proposal reference</dt>
          <dd>
            <CopyReference value={proposal.approvalId} label="proposal reference" />
          </dd>
        </div>
        {proposal.savedRule && (
          <div>
            <dt>Saved rule</dt>
            <dd>
              <CopyReference value={proposal.savedRule.id} label="saved rule id" /> · v
              {proposal.savedRule.version}
            </dd>
          </div>
        )}
        <div>
          <dt>Requested</dt>
          <dd>{new Date(proposal.requestedAt).toISOString().replace('T', ' ').slice(0, 19)} UTC</dd>
        </div>
      </dl>

      {proposal.lifecycle === 'APPLIED' && (
        <p className="reward-proposal__boundary" role="note">
          Applying configured this rule only. No customer has earned a reward and no reward has been
          credited or paid.
        </p>
      )}

      {proposal.lifecycle === 'APPROVED_NOT_APPLIED' && onApply && (
        <div className="reward-proposal__actions">
          {proposal.canApply ? (
            <Button size="sm" onClick={() => onApply(proposal)} disabled={busy}>
              {busy ? 'Applying…' : 'Apply approved reward rule'}
            </Button>
          ) : (
            <p className="reward-proposal__hint">
              The Finance Controller who approved this proposal applies it. Approval alone has not
              saved any rule.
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
 *   - "Your reward proposals" answers the maker's question after a reload or a new sign-in:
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
    try {
      const ownResponse = await ApiClient.get<unknown>(
        '/internal/reward-proposals?scope=own&limit=50',
      );
      const parsedOwn = parseProposalList(ownResponse);
      if (!parsedOwn) throw new Error('The proposal list was not in the expected shape.');
      let parsedQueue: ReturnType<typeof parseProposalList> = null;
      if (canApprove) {
        const queueResponse = await ApiClient.get<unknown>(
          '/internal/reward-proposals?scope=queue&limit=50',
        );
        parsedQueue = parseProposalList(queueResponse);
        if (!parsedQueue) throw new Error('The approval queue was not in the expected shape.');
      }
      if (id !== requestId.current) return;
      setOwn(parsedOwn.items);
      setQueue(parsedQueue ? parsedQueue.items : null);
    } catch (err) {
      if (id === requestId.current) {
        setError(
          err && typeof err === 'object' && 'status' in err && err.status === 403
            ? 'The API denied access to reward proposals for this session.'
            : `Reward proposals could not be loaded: ${messageOf(err)}`,
        );
      }
    } finally {
      if (id === requestId.current) setLoading(false);
    }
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
      setNotice(
        `Reward rule${version} saved. Applying configures the rule — it does not earn, credit or pay any reward.`,
      );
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
          <p className="commercial-kicker">PROPOSAL TRACKING</p>
          <h2 id="reward-proposal-heading">Reward proposals</h2>
          <p>
            Every reward rule change is a proposal until a Finance Controller approves it and an
            authorised controller applies it. This list is the record of that journey; the registry
            below only ever shows rules that have actually been saved.
          </p>
        </div>
        <Button size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? 'Refreshing…' : 'Refresh proposals'}
        </Button>
      </div>

      {receipt && (
        <div className="reward-proposal__receipt" role="status" aria-live="polite">
          <p className="commercial-kicker">PROPOSAL RECORDED</p>
          <h3>Your proposal is with an independent Finance Controller</h3>
          <p>
            Nothing has been saved as configuration. Keep this reference — it is how the checker
            finds the proposal, and how you reopen it after signing in again.
          </p>
          <CopyReference value={receipt.approvalId} label="proposal reference" />
          <p className="reward-proposal__receipt-status">
            {receiptProposal
              ? proposalStatusCopy(receiptProposal).label
              : 'Status is loading from the approval ledger…'}
          </p>
          {onReceiptDismissed && (
            <Button size="sm" onClick={onReceiptDismissed}>
              Dismiss receipt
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
        <h3>Your reward proposals</h3>
        <p className="reward-proposal__section-note">
          Scoped by the API to proposals you requested from this workforce identity. Another
          preparer&rsquo;s proposals are not readable here.
        </p>
        {loading && own === null ? (
          <p className="commercial-state">Loading your proposals…</p>
        ) : own && own.length === 0 ? (
          <p className="commercial-state">
            You have no reward proposals yet. Use <strong>New reward rule</strong> to draft one.
          </p>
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
            One queue for both jobs: proposals awaiting a decision, and approved proposals that
            still need to be applied. Approving records the decision only; applying saves the rule.
            Neither action earns, credits or pays a reward.
          </p>
          {loading && queue === null ? (
            <p className="commercial-state">Loading the reward approval queue…</p>
          ) : openQueue.length === 0 && doneQueue.length === 0 ? (
            <p className="commercial-state">
              No reward proposals are awaiting a decision or an application.
            </p>
          ) : (
            <>
              {openQueue.length > 0 ? (
                <div className="reward-proposal__list">
                  {openQueue.map((proposal) => (
                    <ProposalCard
                      key={proposal.approvalId}
                      proposal={proposal}
                      onApply={(candidate) => void apply(candidate)}
                      busy={busyId === proposal.approvalId}
                    />
                  ))}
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
          A saved reward rule is configuration. The console has no earned-reward, payout or funding
          record, and this change does not add one.
        </p>
      )}
    </section>
  );
};
