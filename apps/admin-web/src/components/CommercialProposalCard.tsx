import React from 'react';
import { Button } from '../design-system/primitives';
import { FeeTerms, isFeeAction, type FeeNames } from './FeeTerms';
import { CommissionTerms } from './CommissionTerms';
import { RewardTerms } from './RewardTerms';
import type { PrivilegedApprovalItem } from './CommercialApprovalInbox';
import {
  applyActionLabel,
  deadlineNote,
  expiredNote,
  kindNoun,
  presentState,
  proposalKind,
  proposalState,
} from './commercial-proposal-state';

/**
 * One commercial proposal, rendered the same way wherever a checker meets it.
 *
 * The card answers the same three questions in the same order in every state — what changes, who
 * acts next, what can I do right now — and always shows its deadline. That ordering is the point:
 * before this, an approved-but-unapplied proposal was a card in one inbox and "No decision
 * possible" in another, and a person had to work out which was true.
 *
 * Approve and Apply are deliberately two controls that never appear together:
 *  - Approve/Reject only exists while the proposal is awaiting a checker.
 *  - Apply only exists once the server has recorded the approval, and it is a separate request.
 * Nothing here can approve a proposal the viewer made themselves, and nothing here can skip the
 * expiry the server enforces.
 */
export interface CommercialProposalCardProps {
  item: PrivilegedApprovalItem;
  currentPrincipalId?: string;
  scopes?: string[];
  /** Names resolved for fee/commission/reward terms, when the session is allowed to read them. */
  names?: FeeNames & Record<string, string | null | undefined>;
  /** Set when an apply is in flight for this proposal. */
  applying?: boolean;
  /** Set when a decision is in flight for this proposal. */
  deciding?: boolean;
  /** Why the current operator cannot apply this item, when they cannot. */
  applyBlockedReason?: string | null;
  onApprove?: () => void;
  onReject?: () => void;
  onApply?: () => void;
  /** Server-reported message for this card, e.g. a refusal explained in place. */
  message?: React.ReactNode;
  /** Show the raw identifiers (only inside a technical disclosure). */
  showReference?: boolean;
  /**
   * Why no saved-rule link is offered for an applied proposal, when the session is not allowed to
   * resolve one. Stated rather than left blank: an absent link reads as "there is no rule".
   */
  savedRuleNote?: string | null;
}

const PILL_STYLE: Record<string, React.CSSProperties> = {
  wait: { background: '#FEF3C7', color: '#92400E' },
  apply: { background: '#DBEAFE', color: '#1E40AF' },
  live: { background: '#DCFCE7', color: '#14532D' },
  dead: { background: '#FEE2E2', color: '#991B1B' },
};

const REQUESTER_LABEL: Record<string, string> = {
  fee: 'Fee terms',
  commission: 'Commission terms',
  reward: 'Reward terms',
};

/**
 * Minor units as money, whichever shape the proposal carries them in.
 *
 * The governed request stores money as a decimal STRING (that is what the fingerprint covers),
 * while other callers pass numbers. Accepting only numbers silently dropped the single most
 * important fact on a fee proposal — the fee itself — and left a checker deciding "Flat fee: Not
 * set" for a proposal that plainly sets one.
 */
const formatMoneyMinor = (value: unknown, currency: string): string | null => {
  const minor = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof minor !== 'number' || !Number.isFinite(minor)) return null;
  return `${currency} ${(minor / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const readString = (source: Record<string, unknown> | undefined, key: string): string | null => {
  const raw = source?.[key];
  return typeof raw === 'string' && raw.length > 0 ? raw : typeof raw === 'number' ? String(raw) : null;
};

/**
 * "What changes", in the fewest facts that let a checker judge it. Terms the proposal does not
 * touch are stated as unchanged rather than omitted — an absent row reads as "unknown".
 */
export const describeChange = (item: PrivilegedApprovalItem): string[] => {
  const details = item.policy?.requestDetails;
  if (!details || Object.keys(details).length === 0) {
    return ['This proposal carries no terms this session can read.'];
  }
  const kind = proposalKind(item.actionType);
  const currency = readString(details, 'currency') ?? 'NGN';
  const out: string[] = [];

  const push = (label: string, value: string | null) => {
    if (value) out.push(`${label}: ${value}`);
  };

  if (kind === 'fee') {
    push('Flat fee', formatMoneyMinor(details.flatFeeMinor, currency));
    const rate = details.feeRateBps;
    if (typeof rate === 'number') push('Fee rate', `${(rate / 100).toFixed(2)}%`);
    const vat = details.vatBps;
    if (typeof vat === 'number') push('VAT', `${(vat / 100).toFixed(2)}%`);
    push('Customer class', readString(details, 'customerClassCode'));
    push('Agent class', readString(details, 'agentClassId'));
    push('Institution', readString(details, 'institutionId'));
    push('Effective from', readString(details, 'effectiveFrom'));
    const minFee = formatMoneyMinor(details.minimumFeeMinor, currency);
    const maxFee = formatMoneyMinor(details.maximumFeeMinor, currency);
    if (minFee) push('Minimum fee', minFee);
    if (maxFee) push('Maximum fee', maxFee);
  } else if (kind === 'commission') {
    // The governed request names its own fields; reading only a generic `rateBps`/`capMinor`
    // pair meant a fixed-amount commission showed no amount at all on the card a checker decides.
    const rate = details.rateBps ?? details.commissionRateBps ?? details.percentageBps;
    if (typeof rate === 'number') push('Rate', `${(rate / 100).toFixed(2)}%`);
    push('Amount', formatMoneyMinor(details.flatCommissionMinor, currency));
    push('Paid to', readString(details, 'recipientType'));
    push('Calculated as', readString(details, 'calculationModel'));
    push('Basis', readString(details, 'calculationBasis') ?? readString(details, 'basis'));
    push('Agent class', readString(details, 'agentClassId'));
    push('Tier', readString(details, 'tier'));
    push('Cap', formatMoneyMinor(details.capMinor, currency));
    push('Product', readString(details, 'productCode'));
    push('Effective from', readString(details, 'effectiveFrom'));
  } else if (kind === 'reward') {
    push('Reward', formatMoneyMinor(details.flatRewardMinor, currency));
    push('Paid to', readString(details, 'beneficiaryType'));
    push('Reward type', readString(details, 'rewardType'));
    push('Calculated as', readString(details, 'calculationModel'));
    push('Basis', readString(details, 'calculationBasis'));
    push('Trigger', readString(details, 'trigger') ?? readString(details, 'qualifyingEvent'));
    push('Cap per customer', formatMoneyMinor(details.capPerCustomerMinor, currency));
    push('Product', readString(details, 'productCode'));
    push('Effective from', readString(details, 'effectiveFrom'));
  } else {
    for (const [key, value] of Object.entries(details)) {
      if (key === 'reason' || value === null || value === undefined) continue;
      out.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
    }
  }

  // State the untouched dimensions rather than leaving them ambiguous.
  if (kind === 'fee') {
    if (!readString(details, 'priority')) out.push('Priority: Not set (lowest)');
    if (details.active === undefined) out.push('Active: Yes');
  }
  return out;
};

export const CommercialProposalCard: React.FC<CommercialProposalCardProps> = ({
  item,
  currentPrincipalId,
  scopes = [],
  names,
  applying = false,
  deciding = false,
  applyBlockedReason = null,
  onApprove,
  onReject,
  onApply,
  message,
  showReference = false,
  savedRuleNote = null,
}) => {
  const kind = proposalKind(item.actionType);
  const presentation = presentState(proposalState(item));
  const note = deadlineNote(item);
  const lapsed = expiredNote(item);
  const isSelf = Boolean(currentPrincipalId) && item.requesterPrincipalId === currentPrincipalId;
  const details = item.policy?.requestDetails;
  const changes = describeChange(item);

  const approving = presentation.state === 'awaiting_checker' && Boolean(onApprove);
  const applyingStage = presentation.state === 'awaiting_apply';
  const decisionBlocked = isSelf || deciding;
  const applyDisabled = applying || Boolean(applyBlockedReason);

  return (
    <article
      data-testid="commercial-proposal-card"
      data-approval-id={item.id}
      data-proposal-state={presentation.state}
      aria-label={`${kindNoun(kind)} proposal, ${presentation.label}`}
      style={{
        border: '1px solid var(--mn-border-subtle, #DDE7E2)',
        borderRadius: 10,
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        background: 'var(--mn-surface, #FFFFFF)',
      }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontSize: 11,
              letterSpacing: '.08em',
              textTransform: 'uppercase',
              color: '#64748B',
              fontWeight: 700,
            }}
            data-testid="commercial-proposal-kind"
          >
            {kindNoun(kind)}
          </div>
          <h3 style={{ margin: '2px 0 0', fontSize: 16 }}>
            {kind === 'other' ? item.actionType : `${kindNoun(kind)} · proposal v${item.version}`}
          </h3>
          <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>
            Requested {new Date(item.requestedAt).toLocaleString()}
            {item.approvedBy ? ' · approved by the independent checker' : ''}
          </div>
        </div>
        <span
          data-testid="commercial-proposal-state"
          style={{
            ...PILL_STYLE[presentation.tone],
            fontSize: 11,
            fontWeight: 700,
            padding: '4px 9px',
            borderRadius: 5,
            alignSelf: 'flex-start',
            whiteSpace: 'nowrap',
          }}
        >
          {presentation.label}
        </span>
      </header>

      {item.reason && (
        <p style={{ margin: 0, fontSize: 13, color: '#334155' }}>
          <strong>Why:</strong> {item.reason}
        </p>
      )}

      <section aria-label="What changes" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 20px' }}>
        <span
          style={{
            fontSize: 10,
            letterSpacing: '.08em',
            textTransform: 'uppercase',
            color: '#64748B',
            fontWeight: 700,
            width: '100%',
          }}
        >
          What changes
        </span>
        {changes.map((line) => (
          <span key={line} style={{ fontSize: 12.5, color: '#0F172A' }}>
            {line}
          </span>
        ))}
      </section>

      {isFeeAction(item.actionType) && details && (
        <details>
          <summary style={{ fontSize: 12, color: '#475569', cursor: 'pointer' }}>
            {REQUESTER_LABEL.fee}
          </summary>
          <FeeTerms terms={details} names={names} partial={item.actionType === 'FEE_RULE_MODIFY'} />
        </details>
      )}
      {kind === 'commission' && details && (
        <details>
          <summary style={{ fontSize: 12, color: '#475569', cursor: 'pointer' }}>
            {REQUESTER_LABEL.commission}
          </summary>
          <CommissionTerms
            terms={details}
            names={names}
            partial={item.actionType === 'COMMISSION_RULE_MODIFY'}
          />
        </details>
      )}
      {kind === 'reward' && details && (
        <details>
          <summary style={{ fontSize: 12, color: '#475569', cursor: 'pointer' }}>
            {REQUESTER_LABEL.reward}
          </summary>
          <RewardTerms
            terms={details}
            productName={
              typeof details.productCode === 'string'
                ? (names?.[details.productCode] ?? undefined)
                : undefined
            }
            partial={item.actionType === 'REWARD_RULE_MODIFY'}
          />
        </details>
      )}

      {message && (
        <p role="status" style={{ margin: 0, fontSize: 12.5 }}>
          {message}
        </p>
      )}

      {kind === 'other' && (
        <p style={{ margin: 0, fontSize: 12, color: '#475569' }}>
          This action carries no commercial parameters. Its own workflow decides how it is applied.
        </p>
      )}

      <footer
        style={{
          borderTop: '1px dashed var(--mn-border-subtle, #E2E8F0)',
          paddingTop: 10,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ flex: '1 1 240px', minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 650 }} data-testid="commercial-proposal-next-actor">
            {presentation.nextActor ?? 'No action outstanding'}
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>{presentation.nextAction}</div>
        </div>

        {approving && (
          <>
            <Button
              type="button"
              disabled={decisionBlocked}
              onClick={onApprove}
            >
              Approve
            </Button>
            <Button type="button" disabled={decisionBlocked} onClick={onReject}>
              Reject
            </Button>
          </>
        )}
        {isSelf && approving && (
          <span style={{ fontSize: 12, color: '#991B1B' }} data-testid="self-approval-note">
            You proposed this — a second person must decide it.
          </span>
        )}

        {applyingStage && onApply && (
          <Button type="button" disabled={applyDisabled} onClick={onApply}>
            {applying ? 'Applying…' : applyActionLabel(kind)}
          </Button>
        )}
        {applyingStage && applyBlockedReason && (
          <span style={{ fontSize: 12, color: '#475569', flex: '1 1 220px' }}>
            {applyBlockedReason}
          </span>
        )}
      </footer>

      {note && (
        <p
          data-testid="commercial-proposal-deadline"
          style={{
            margin: 0,
            fontSize: 11.5,
            fontWeight: note.urgent ? 650 : 500,
            color: note.urgent ? '#991B1B' : '#92400E',
          }}
        >
          {note.text}
          {note.urgent ? ' — decide now or it expires' : ''}
        </p>
      )}
      {presentation.state === 'expired' && lapsed && (
        <p
          data-testid="commercial-proposal-expired-note"
          style={{ margin: 0, fontSize: 11.5, color: '#991B1B' }}
        >
          {lapsed}
        </p>
      )}

      {showReference && savedRuleNote && (
        <p data-testid="commercial-proposal-saved-rule-note" style={{ margin: 0, fontSize: 11.5, color: '#64748B' }}>
          {savedRuleNote}
        </p>
      )}

      {showReference && (
        <details>
          <summary style={{ fontSize: 11.5, color: '#64748B', cursor: 'pointer' }}>Reference</summary>
          <p style={{ fontSize: 11.5, margin: '4px 0 0' }}>
            Approval <code>{item.id}</code> · {item.actionType}
            {item.resourceId && (
              <>
                {' '}
                · Rule <code>{item.resourceId}</code>
              </>
            )}
            {item.approvedAt && <> · approved {new Date(item.approvedAt).toLocaleString()}</>}
            {item.consumedAt && <> · applied {new Date(item.consumedAt).toLocaleString()}</>}
            {scopes.length === 0 && null}
          </p>
        </details>
      )}
    </article>
  );
};
