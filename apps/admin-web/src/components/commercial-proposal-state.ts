/**
 * The single state model for a commercial rule proposal, shared by every surface that renders one.
 *
 * Why this exists: the same proposal used to be described differently depending on where staff met
 * it. The commercial queue called an unapplied approval "Awaiting review · proposal v1" while the
 * evaluation inbox beside it said "No decision possible", and an expiry was only visible once it
 * had already happened. Staff had to reconcile two vocabularies for one record before they could
 * decide, and a rule that was approved but not applied had no single name.
 *
 * This module names each state once. It decides nothing about expiry policy — the server owns the
 * deadline and refuses late decisions itself. It only gives the UI one honest word and one
 * authorized action per state, so a person never has to work out which surface is the real one.
 */
import type { PrivilegedApprovalItem } from './CommercialApprovalInbox';

export type ProposalKind = 'fee' | 'commission' | 'reward' | 'other';

/** The four states a commercial proposal can be in, from the operator's point of view. */
export type ProposalState =
  | 'awaiting_checker'
  | 'awaiting_apply'
  | 'applied'
  | 'expired'
  | 'rejected'
  | 'cancelled';

export const isFeeProposal = (actionType: string): boolean =>
  actionType === 'FEE_RULE_CREATE' || actionType === 'FEE_RULE_MODIFY';

export const isCommissionProposal = (actionType: string): boolean =>
  actionType === 'COMMISSION_RULE_CREATE' || actionType === 'COMMISSION_RULE_MODIFY';

export const isRewardProposal = (actionType: string): boolean =>
  actionType === 'REWARD_RULE_CREATE' || actionType === 'REWARD_RULE_MODIFY';

export const isCommercialProposal = (actionType: string): boolean =>
  isFeeProposal(actionType) || isCommissionProposal(actionType) || isRewardProposal(actionType);

export const proposalKind = (actionType: string): ProposalKind => {
  if (isFeeProposal(actionType)) return 'fee';
  if (isCommissionProposal(actionType)) return 'commission';
  if (isRewardProposal(actionType)) return 'reward';
  return 'other';
};

/** The noun staff read on the card, in their words rather than the action type's. */
export const kindNoun = (kind: ProposalKind): string =>
  kind === 'fee' ? 'Fee change' : kind === 'commission' ? 'Commission change' : kind === 'reward' ? 'Reward change' : 'Rule change';

/**
 * Has the deadline already passed, as far as this browser can tell?
 *
 * This is a display decision only. The server independently refuses a decision or an execution
 * whose expiry has passed and returns reason EXPIRED; the UI must never be the thing that decides
 * whether a late action is allowed. Treating a passed deadline as expired on screen just stops us
 * offering a button that is guaranteed to be refused.
 */
export const deadlinePassed = (item: Pick<PrivilegedApprovalItem, 'expiresAt'>, now: number = Date.now()): boolean => {
  if (!item.expiresAt) return false;
  const at = new Date(item.expiresAt).getTime();
  return Number.isFinite(at) && at <= now;
};

/**
 * The one state word for a proposal.
 *
 * Order matters: an approval whose deadline passed before it was applied is expired, not
 * "approved", because nothing can now be applied from it. A consumed approval is applied even if
 * its deadline has since passed — the rule is live either way.
 */
export const proposalState = (
  item: Pick<PrivilegedApprovalItem, 'status' | 'consumedAt' | 'expiresAt'>,
  now: number = Date.now(),
): ProposalState => {
  if (item.consumedAt || item.status === 'CONSUMED') return 'applied';
  if (item.status === 'REJECTED') return 'rejected';
  if (item.status === 'CANCELLED') return 'cancelled';
  if (item.status === 'EXPIRED') return 'expired';
  if (item.status === 'APPROVED') return deadlinePassed(item, now) ? 'expired' : 'awaiting_apply';
  if (item.status === 'REQUESTED') return deadlinePassed(item, now) ? 'expired' : 'awaiting_checker';
  // An unrecognised status is never silently treated as pending.
  return 'expired';
};

export interface StatePresentation {
  state: ProposalState;
  /** Short pill on the card. */
  label: string;
  /** Who moves it next, or null when nobody does. */
  nextActor: string | null;
  /** What that person does, in one line. */
  nextAction: string | null;
  /** True when the current viewer is the person who acts next. */
  tone: 'wait' | 'apply' | 'live' | 'dead';
}

export const presentState = (state: ProposalState): StatePresentation => {
  switch (state) {
    case 'awaiting_checker':
      return {
        state,
        label: 'Awaiting checker',
        nextActor: 'The checker acts next',
        nextAction: 'Approve or reject this change',
        tone: 'wait',
      };
    case 'awaiting_apply':
      return {
        state,
        label: 'Approved · not yet applied',
        nextActor: 'An executor acts next',
        nextAction: 'Apply the approved change to make it live',
        tone: 'apply',
      };
    case 'applied':
      return {
        state,
        label: 'Live',
        nextActor: null,
        nextAction: 'No action outstanding',
        tone: 'live',
      };
    case 'expired':
      return {
        state,
        label: 'Expired',
        nextActor: 'The maker must resubmit',
        // Named as a route the reader can actually take. Nothing on this card can revive a lapsed
        // proposal, so the copy must not suggest that a button here will.
        nextAction: 'Submit a new proposal from Commercial Rule Registries',
        tone: 'dead',
      };
    case 'rejected':
      return {
        state,
        label: 'Rejected',
        nextActor: 'The maker must resubmit',
        nextAction: 'Submit a revised proposal from Commercial Rule Registries',
        tone: 'dead',
      };
    case 'cancelled':
      return {
        state,
        label: 'Withdrawn',
        nextActor: null,
        nextAction: 'No action outstanding',
        tone: 'dead',
      };
  }
};

/** The label of the button that applies an approved commercial change of this kind. */
export const applyActionLabel = (kind: ProposalKind): string =>
  kind === 'fee' ? 'Apply approved fee' : kind === 'commission' ? 'Apply approved commission' : 'Execute approved change';

/**
 * Human-readable time left before the deadline. Returns null when there is no live deadline to
 * show (applied, rejected, cancelled or already expired).
 */
export const deadlineNote = (
  item: Pick<PrivilegedApprovalItem, 'status' | 'consumedAt' | 'expiresAt'>,
  now: number = Date.now(),
): { text: string; urgent: boolean } | null => {
  const state = proposalState(item, now);
  if (state !== 'awaiting_checker' && state !== 'awaiting_apply') return null;
  const at = new Date(item.expiresAt).getTime();
  if (!Number.isFinite(at)) return null;
  const msLeft = at - now;
  const mins = Math.max(0, Math.floor(msLeft / 60000));
  const secs = Math.max(0, Math.floor((msLeft % 60000) / 1000));
  const clock = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const text =
    mins >= 1 ? `Expires in ${mins} min · ${clock}` : `Expires in ${secs} s · ${clock}`;
  return { text, urgent: msLeft <= 5 * 60 * 1000 };
};

/** "0 min 12 s"-style note for an item that has already lapsed. */
export const expiredNote = (item: Pick<PrivilegedApprovalItem, 'expiresAt'>): string | null => {
  const at = new Date(item.expiresAt).getTime();
  if (!Number.isFinite(at)) return null;
  return `Expired ${new Date(at).toLocaleString()} · the server refuses late decisions and late applies`;
};
