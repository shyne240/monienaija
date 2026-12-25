import { PersonName } from '../../components/PersonName';
import { formatFinancialAmount } from '../../utils/financial-display';
import { plainWords } from '../../utils/plain-words';
import { shortReference } from '../../utils/short-reference';
import { RecordNumber } from '../../components/RecordNumber';
import './agent-funding.css';
import { canStart } from '../../utils/can-start';
import React, { useEffect, useRef, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { AgentFundingEligibilitySelector } from './AgentFundingEligibilitySelector';
import { AgentFundingRequestForm, nairaToMinor } from './AgentFundingRequestForm';
import { AgentFundingReviewStep } from './AgentFundingReviewStep';
import { AgentFundingSubmittedCard } from './AgentFundingSubmittedCard';
import { lagosDateTime } from '../../utils/display-time';

interface Instruction {
  agentId: string;
  direction: 'FUND' | 'DEFUND';
  amountMinor: string;
  currency: 'NGN';
  idempotencyKey: string;
  reason: string;
  reference?: string;
  correlationId?: string;
  description?: string;
  metadata?: Record<string, unknown>;
}

interface FundingRequest {
  id: string;
  approvalId: string;
  direction: 'FUND' | 'DEFUND';
  agentId: string;
  aggregatorId: string | null;
  amountMinor: string;
  currency: string;
  idempotencyKey: string;
  reference: string;
  requestHash: string;
  approvalFingerprint: string;
  status: 'PENDING' | 'REJECTED' | 'EXECUTED';
  approvalStatus:
    'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'CONSUMED' | 'EXPIRED' | string;
  approvalExpiresAt: string;
  approvalApprovedBy: string | null;
  reason: string;
  actionType: string;
  requesterPrincipalId: string;
  checkerPrincipalId: string | null;
  journalId: string | null;
  /** Present once a Controller rejects; null while the request is open. */
  rejectionReason?: string | null;
  policy: { requestDetails?: Partial<Instruction> };
}

interface FundingResult {
  status: 'COMPLETED' | 'REPLAYED';
  journalId: string;
  agentId: string;
  amountMinor: string;
  currency: string;
  idempotencyKey: string;
  requestHash: string;
}

function validInstruction(value: unknown, agentId: string): value is Instruction {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const draft = value as Instruction;
  return (
    draft.agentId === agentId &&
    (draft.direction === 'FUND' || draft.direction === 'DEFUND') &&
    typeof draft.amountMinor === 'string' &&
    /^[1-9]\d*$/.test(draft.amountMinor) &&
    draft.currency === 'NGN' &&
    typeof draft.idempotencyKey === 'string' &&
    !!draft.idempotencyKey.trim() &&
    typeof draft.reason === 'string' &&
    !!draft.reason.trim()
  );
}

function validFundingRequest(value: unknown, agentId: string): value is FundingRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as FundingRequest;
  return (
    row.agentId === agentId &&
    typeof row.id === 'string' &&
    !!row.id.trim() &&
    typeof row.approvalId === 'string' &&
    !!row.approvalId.trim() &&
    (row.direction === 'FUND' || row.direction === 'DEFUND') &&
    typeof row.amountMinor === 'string' &&
    /^[1-9]\d*$/.test(row.amountMinor) &&
    row.currency === 'NGN' &&
    typeof row.idempotencyKey === 'string' &&
    !!row.idempotencyKey.trim() &&
    typeof row.requestHash === 'string' &&
    !!row.requestHash.trim() &&
    ['PENDING', 'REJECTED', 'EXECUTED'].includes(row.status) &&
    typeof row.approvalStatus === 'string' &&
    !!row.approvalStatus.trim() &&
    typeof row.reason === 'string' &&
    !!row.reason.trim() &&
    typeof row.requesterPrincipalId === 'string' &&
    !!row.requesterPrincipalId.trim()
  );
}

interface CheckerHandoffToken {
  agentId: string;
  requestId?: string;
  approvalId?: string;
  idempotencyKey?: string;
  direction?: 'FUND' | 'DEFUND';
  amountMinor?: string;
  currency?: string;
}

/** One plain word for where a request stands. */
function requestState(row: { status: string; approvalStatus: string }): string {
  if (row.status === 'EXECUTED') return 'Done, the money has moved';
  if (row.status === 'REJECTED' || row.approvalStatus === 'REJECTED') return 'Refused';
  if (row.approvalStatus === 'EXPIRED') return 'Expired';
  if (row.approvalStatus === 'CANCELLED') return 'Cancelled';
  if (row.approvalStatus === 'APPROVED') return 'Approved, the money has not moved yet';
  return 'Waiting for approval';
}

export interface SelectedFundingInboxTarget {
  agentId: string;
  idempotencyKey?: string;
  requestId?: string;
  /** The name the approver's list showed, so questions name the agent and not a code. */
  agentName?: string;
  revision: number;
}

export interface AgentFundingCheckerOutcome {
  action: 'APPROVED' | 'REJECTED' | 'EXECUTED';
  requestId: string;
  agentId: string;
}

export function parseCheckerHandoffInput(raw: string): {
  agentId: string;
  idempotencyKey?: string;
  requestId?: string;
} | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<CheckerHandoffToken>;
      if (typeof parsed.agentId === 'string' && parsed.agentId.trim()) {
        return {
          agentId: parsed.agentId.trim(),
          idempotencyKey:
            typeof parsed.idempotencyKey === 'string' && parsed.idempotencyKey.trim()
              ? parsed.idempotencyKey.trim()
              : undefined,
          requestId:
            typeof parsed.requestId === 'string' && parsed.requestId.trim()
              ? parsed.requestId.trim()
              : undefined,
        };
      }
    } catch {
      return null;
    }
    return null;
  }
  if (trimmed.toUpperCase().startsWith('MN-FUND:')) {
    const rest = trimmed.slice('MN-FUND:'.length);
    const sep = rest.indexOf(':');
    if (sep > 0) {
      const parsedAgentId = rest.slice(0, sep).trim();
      const parsedIdem = rest.slice(sep + 1).trim();
      if (parsedAgentId) {
        return {
          agentId: parsedAgentId,
          idempotencyKey: parsedIdem || undefined,
        };
      }
    }
    return null;
  }
  return { agentId: trimmed };
}

interface AgentFundingPanelProps {
  agentId?: string;
  /** The agent's own name and code, when the page already knows them. */
  agentName?: string | null;
  agentCode?: string | null;
  initialIdempotencyKey?: string;
  selectedInboxTarget?: SelectedFundingInboxTarget | null;
  onCheckerOutcome?: (outcome: AgentFundingCheckerOutcome) => void;
  onFundingGuardChange?: (guarded: boolean, busy: boolean, reviewRequired: boolean) => void;
  externalMutationBlocked?: boolean;
  /**
   * Opens the posted journal in the existing Ledger workspace. Supplied only when the ledger
   * workspace is reachable for this session; the ledger's own `ledger.view` check remains the
   * authority, so this never grants access it would not already have.
   */
  onOpenJournal?: (journalId: string) => void;
}

export function AgentFundingPanel(props: AgentFundingPanelProps) {
  const { principal, sessionId } = useAuthStore();
  const key = JSON.stringify([
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.assuranceLevel,
    principal?.roles,
    principal?.scopes,
    principal?.readOnlyPrincipal,
    props.agentId,
    props.initialIdempotencyKey,
    props.selectedInboxTarget?.revision,
  ]);
  return <AgentFundingWorkspace key={key} {...props} />;
}

function AgentFundingWorkspace({
  agentId: suppliedAgentId,
  agentName,
  agentCode,
  initialIdempotencyKey,
  selectedInboxTarget = null,
  onCheckerOutcome,
  onFundingGuardChange,
  externalMutationBlocked = false,
  onOpenJournal,
}: AgentFundingPanelProps) {
  const { principal } = useAuthStore();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [agentId, setAgentId] = useState(suppliedAgentId ?? '');
  const [direction, setDirection] = useState<'FUND' | 'DEFUND'>('FUND');
  /**
   * Approved frame B2 introduces a naira entry field. `amount` below stays the authoritative KOBO
   * value that the API receives — it is derived from this naira text on submit, so the wire
   * contract is unchanged and every existing consumer (recovery, review lock, request hash) keeps
   * working on minor units.
   */
  const [amountNaira, setAmountNaira] = useState('');
  /**
   * Approved frame B3 inserts a review step between preparing and submitting. Submission is what
   * creates the stored, immutable instruction, so the operator gets one look at the exact values
   * first — including the amount in both naira and minor units.
   */
  const [showReview, setShowReview] = useState(false);
  /**
   * Approved frame B4. Set only from a confirmed submission receipt, and cleared when the operator
   * starts another request — the submitted card describes one specific request, not a mode.
   */
  const [submittedRequest, setSubmittedRequest] = useState<FundingRequest | null>(null);
  const [submittedAt, setSubmittedAt] = useState<number>(() => Date.now());
  /** Business name/reference of the Agent chosen in the B1 picker, for the form and preview. */
  const [selectedCandidateName, setSelectedCandidateName] = useState<string | null>(
    agentName ?? null,
  );
  const [selectedCandidateReference, setSelectedCandidateReference] = useState<string | null>(
    agentCode ?? null,
  );
  const [reference, setReference] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [handoffInput, setHandoffInput] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [draft, setDraft] = useState<Instruction | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [items, setItems] = useState<FundingRequest[]>([]);
  const [selected, setSelected] = useState<FundingRequest | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [reviewLock, setReviewLock] = useState<{
    agentId: string;
    idempotencyKey: string;
    requestId?: string;
    requestHash?: string;
    direction: 'FUND' | 'DEFUND';
    amountMinor: string;
    reason: string;
    action: string;
  } | null>(null);
  const reviewLockRef = useRef(reviewLock);
  reviewLockRef.current = reviewLock;
  const [reviewReady, setReviewReady] = useState(false);
  const attemptedWrite = useRef<typeof reviewLock>(null);
  const fundingGuard = Boolean(
    amount.trim() ||
    reason.trim() ||
    rejectionReason.trim() ||
    handoffInput.trim() ||
    reviewed ||
    draft ||
    reviewLock ||
    busy,
  );
  useEffect(() => {
    onFundingGuardChange?.(fundingGuard, busy, Boolean(reviewLock));
  }, [onFundingGuardChange, fundingGuard, busy, reviewLock]);
  useEffect(() => () => onFundingGuardChange?.(false, false, false), [onFundingGuardChange]);
  useEffect(() => {
    if (!fundingGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [fundingGuard]);

  const [message, setMessage] = useState('');
  const trimmedAgentId = agentId.trim();
  const key = `monienaija.agent-funding.v1:${principal?.principalId}:${trimmedAgentId}`;
  const isMaker = canStart(principal, 'agent.fund') || canStart(principal, 'agent.defund');
  const isChecker = principal?.roles.includes('FINANCE_CONTROLLER') === true;
  const hasFunction = (value: 'FUND' | 'DEFUND') =>
    principal?.scopes.includes(value === 'FUND' ? 'agent.fund' : 'agent.defund') === true;
  /**
   * Reading a journal is `ledger.view`, exactly as the ledger workspace and the
   * `/finance-operations/ledger/journals/:id` route already require. A funding maker
   * (AGENT_NETWORK_MANAGER) typically holds `agent.fund` without `ledger.view`, so this read must
   * never be inferred from the funding grant.
   */
  const canReadJournal = principal?.scopes.includes('ledger.view') === true;
  /** `GET /internal/agents` requires agent.view; without it the picker can only 403. */
  const canReadAgentDirectory = principal?.scopes.includes('agent.view') === true;
  const mfa = principal?.assuranceLevel === 'MFA';
  const canWrite = !principal?.readOnlyPrincipal;

  const pendingAutoLoadRef = useRef<{
    agentId: string;
    idempotencyKey?: string;
    requestId?: string;
  } | null>(null);

  useEffect(() => {
    if (suppliedAgentId !== undefined) {
      if (initialIdempotencyKey && suppliedAgentId.trim()) {
        pendingAutoLoadRef.current = {
          agentId: suppliedAgentId.trim(),
          idempotencyKey: initialIdempotencyKey,
        };
      }
      setAgentId(suppliedAgentId);
    }
  }, [suppliedAgentId, initialIdempotencyKey]);

  useEffect(() => {
    if (!selectedInboxTarget?.agentId) return;
    const targetAgent = selectedInboxTarget.agentId.trim();
    if (!targetAgent) return;
    if (targetAgent === trimmedAgentId) {
      if (mfa) {
        void guarded(() =>
          loadForAgent(
            targetAgent,
            selectedInboxTarget.idempotencyKey,
            selectedInboxTarget.requestId,
          ),
        );
      }
      return;
    }
    pendingAutoLoadRef.current = {
      agentId: targetAgent,
      idempotencyKey: selectedInboxTarget.idempotencyKey,
      requestId: selectedInboxTarget.requestId,
    };
    setAgentId(targetAgent);
  }, [selectedInboxTarget?.revision]);

  async function loadForAgent(
    targetAgentId: string,
    instructionKey?: string,
    preferredRequestId?: string,
  ) {
    if (!targetAgentId) throw new Error('Choose an agent');
    const query = instructionKey ? `?idempotencyKey=${encodeURIComponent(instructionKey)}` : '';
    setItems([]);
    setSelected(null);
    setReviewed(false);
    const rows = await ApiClient.get<FundingRequest[]>(
      `/internal/agents/${encodeURIComponent(targetAgentId)}/funding-requests${query}`,
    );
    if (!mounted.current) return;
    if (
      !Array.isArray(rows) ||
      rows.some(
        (row) =>
          !validFundingRequest(row, targetAgentId) ||
          (instructionKey && row.idempotencyKey !== instructionKey),
      )
    )
      throw new Error('The request could not be read');
    setItems(rows);
    const lock = reviewLockRef.current;
    if (lock && lock.agentId === targetAgentId)
      setReviewReady(
        rows.some(
          (row) =>
            row.idempotencyKey === lock.idempotencyKey &&
            (!lock.requestId || row.id === lock.requestId) &&
            (!lock.requestHash || row.requestHash === lock.requestHash) &&
            row.direction === lock.direction &&
            row.amountMinor === lock.amountMinor &&
            row.reason === lock.reason,
        ),
      );
    const selectedRow = preferredRequestId
      ? (rows.find((row) => row.id === preferredRequestId) ?? null)
      : (rows.find((row) => row.id === selected?.id) ?? rows[0] ?? null);
    setSelected(selectedRow);
    setReviewed(false);
    setRejectionReason('');
    if (preferredRequestId && !selectedRow)
      setMessage('That request could not be found. Refresh the list.');
    else if (!rows.length)
      setMessage('That request was not found. Keep its number until you know what happened.');
  }

  async function guarded(task: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    attemptedWrite.current = null;
    setBusy(true);
    setMessage('');
    try {
      await task();
    } catch (error) {
      if (!mounted.current) return;
      setItems([]);
      setSelected(null);
      setReviewed(false);
      if (attemptedWrite.current) {
        setReviewLock(attemptedWrite.current);
        setReviewReady(false);
      }
      setMessage(
        attemptedWrite.current
          ? `${error instanceof Error ? error.message : 'It did not work'}. It may have gone through. Refresh and open the same request. Do not send a new one.`
          : `${error instanceof Error ? error.message : 'Request failed'}. Nothing was sent.`,
      );
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  useEffect(() => {
    setItems([]);
    setSelected(null);
    setReviewed(false);
    setMessage('');
    try {
      const stored = localStorage.getItem(key);
      const candidate: unknown = stored ? JSON.parse(stored) : null;
      if (candidate !== null && !validInstruction(candidate, trimmedAgentId))
        throw new Error('The saved request could not be read');
      setStorageError(false);
      setDraft(candidate as Instruction | null);
      if (candidate) {
        const retained = candidate as Instruction;
        setDirection(retained.direction);
        setAmount(retained.amountMinor);
        setReason(retained.reason);
      } else {
        setAmount('');
        setReason('');
      }
    } catch {
      setDraft(null);
      setStorageError(true);
      setMessage('');
    }
    const autoLoad = pendingAutoLoadRef.current;
    if (autoLoad && autoLoad.agentId === trimmedAgentId && mfa) {
      pendingAutoLoadRef.current = null;
      void guarded(() => loadForAgent(trimmedAgentId, autoLoad.idempotencyKey, autoLoad.requestId));
    }
  }, [key, trimmedAgentId]);

  if ((!isMaker && !isChecker) || (!hasFunction('FUND') && !hasFunction('DEFUND'))) return null;

  async function load(instructionKey?: string) {
    return loadForAgent(trimmedAgentId, instructionKey);
  }

  function applyCheckerHandoff() {
    const parsed = parseCheckerHandoffInput(handoffInput);
    if (!parsed) {
      setMessage('That code is not right. Ask the finance preparer to copy it again.');
      return;
    }
    if (
      parsed.agentId !== trimmedAgentId &&
      (amount.trim() ||
        reason.trim() ||
        rejectionReason.trim() ||
        reviewed ||
        draft ||
        reviewLock) &&
      !window.confirm(
        'Choose another agent and clear what you typed? A request may already have gone through, so check first.',
      )
    )
      return;
    setHandoffInput('');
    if (parsed.agentId === trimmedAgentId) {
      void guarded(() => loadForAgent(parsed.agentId, parsed.idempotencyKey, parsed.requestId));
      return;
    }
    pendingAutoLoadRef.current = parsed;
    setAgentId(parsed.agentId);
  }

  async function initiate() {
    if (
      !canWrite ||
      !isMaker ||
      !mfa ||
      !hasFunction(direction) ||
      storageError ||
      reviewLock ||
      externalMutationBlocked
    )
      return;
    /**
     * A retained draft is retried on its STORED values. Re-deriving from the naira field would read
     * an empty input after a remount and either fail the operator or, worse, quietly submit a
     * different amount than the one they were shown before the response was lost. The recovery key
     * only means something if the instruction behind it is unchanged.
     */
    let instruction: Instruction;
    if (draft) {
      instruction = draft;
    } else {
      // The form collects naira; the request carries minor units. Conversion is exact and rejects
      // anything it cannot represent, so an unreadable amount can never become a plausible one.
      const derivedMinor = nairaToMinor(amountNaira);
      if (!trimmedAgentId || !derivedMinor || !/^[1-9]\d*$/.test(derivedMinor) || !reason.trim()) {
        throw new Error('Choose an agent, type an amount and give a reason');
      }
      setAmount(derivedMinor);
      instruction = {
        agentId: trimmedAgentId,
        direction,
        amountMinor: derivedMinor,
        currency: 'NGN' as const,
        idempotencyKey: crypto.randomUUID(),
        reason: reason.trim(),
        ...(reference.trim() ? { reference: reference.trim() } : {}),
      };
    }
    if (instruction.agentId !== trimmedAgentId || instruction.direction !== direction) {
      throw new Error('The saved request is for a different agent');
    }
    if (
      !window.confirm(
        `${plainWords(instruction.direction)} for ${agentLabel(instruction.agentId)}: ${formatFinancialAmount(instruction.amountMinor, instruction.currency)}? Reason: ${instruction.reason}. Someone else has to approve it.`,
      )
    )
      return;
    // Persist before sending; storage failure must stop the request rather than lose recovery data.
    localStorage.setItem(key, JSON.stringify(instruction));
    setDraft(instruction);
    const { direction: requestedDirection, agentId: target, ...body } = instruction;
    attemptedWrite.current = {
      agentId: target,
      idempotencyKey: instruction.idempotencyKey,
      direction: instruction.direction,
      amountMinor: instruction.amountMinor,
      reason: instruction.reason,
      action: 'request',
    };
    const created = await ApiClient.post<FundingRequest>(
      `/internal/agents/${encodeURIComponent(target)}/${requestedDirection.toLowerCase()}-request`,
      body,
    );
    if (!mounted.current) return;
    if (
      !validFundingRequest(created, target) ||
      created.direction !== requestedDirection ||
      created.idempotencyKey !== instruction.idempotencyKey ||
      created.amountMinor !== instruction.amountMinor ||
      created.currency !== instruction.currency ||
      created.reason !== instruction.reason ||
      created.requesterPrincipalId !== principal?.principalId
    )
      throw new Error('We could not confirm the request');
    setSelected(created);
    setSubmittedRequest(created);
    setSubmittedAt(Date.now());
    setItems((old) => [created, ...old.filter((row) => row.id !== created.id)]);
    setMessage(
      `Sent. ${created.approvalStatus === 'REQUESTED' ? 'Someone else has to approve it.' : 'Check the request before you do anything else.'}`,
    );
  }

  function agentLabel(id: string): string {
    return (
      selectedInboxTarget?.agentName ??
      agentName ??
      selectedCandidateName ??
      `agent ${shortReference(id)}`
    );
  }

  async function decide(action: 'approve' | 'reject') {
    if (
      !selected ||
      reviewLock ||
      externalMutationBlocked ||
      !canWrite ||
      !reviewed ||
      !isChecker ||
      !mfa ||
      !hasFunction(selected.direction) ||
      selected.agentId !== trimmedAgentId ||
      selected.requesterPrincipalId === principal?.principalId ||
      selected.approvalStatus !== 'REQUESTED' ||
      selected.status !== 'PENDING'
    )
      return;

    if (
      !window.confirm(
        `${action === 'reject' ? 'Refuse' : 'Approve'}: ${plainWords(selected.direction)} ${formatFinancialAmount(selected.amountMinor, selected.currency)} for ${agentLabel(selected.agentId)}? Reason: ${selected.reason}${action === 'reject' ? `. Why you refuse: ${rejectionReason.trim()}` : ''}`,
      )
    )
      return;
    let decision: 'APPROVED' | 'REJECTED';
    if (action === 'reject') {
      const rejection = rejectionReason.trim();
      if (!rejection) throw new Error('Say why you refuse');
      attemptedWrite.current = {
        agentId: selected.agentId,
        idempotencyKey: selected.idempotencyKey,
        requestId: selected.id,
        requestHash: selected.requestHash,
        direction: selected.direction,
        amountMinor: selected.amountMinor,
        reason: selected.reason,
        action: 'rejection',
      };
      const result = await ApiClient.post<FundingRequest>(
        `/internal/agents/funding-requests/${selected.id}/reject`,
        { reason: rejection },
      );
      if (!mounted.current) return;
      if (
        !validFundingRequest(result, selected.agentId) ||
        result.id !== selected.id ||
        result.approvalId !== selected.approvalId ||
        result.idempotencyKey !== selected.idempotencyKey ||
        result.requestHash !== selected.requestHash ||
        result.status !== 'REJECTED' ||
        result.approvalStatus !== 'REJECTED'
      ) {
        throw new Error('We could not confirm the refusal');
      }
      decision = 'REJECTED';
      setRejectionReason('');
    } else {
      attemptedWrite.current = {
        agentId: selected.agentId,
        idempotencyKey: selected.idempotencyKey,
        requestId: selected.id,
        requestHash: selected.requestHash,
        direction: selected.direction,
        amountMinor: selected.amountMinor,
        reason: selected.reason,
        action: 'approval',
      };
      const result = await ApiClient.post<{
        approved: boolean;
        reason: string;
        approval?: { id: string; status: string };
      }>(`/internal/a2/workforce/approvals/${selected.approvalId}/approve`, {
        comment: 'I checked the agent, the amount and the reason',
      });
      if (!mounted.current) return;
      if (
        !result ||
        result.approved !== true ||
        result.reason !== 'APPROVED' ||
        result.approval?.id !== selected.approvalId ||
        result.approval?.status !== 'APPROVED'
      ) {
        throw new Error(
          result?.reason && result.reason !== 'APPROVED'
            ? result.reason
            : 'We could not confirm it',
        );
      }
      decision = 'APPROVED';
    }

    let refreshFailed = false;
    try {
      await load(selected.idempotencyKey);
    } catch {
      refreshFailed = true;
    }
    if (!mounted.current) return;
    setMessage(
      `Done: ${plainWords(decision)}${refreshFailed ? '. Refresh failed; reload the instruction before another action' : ''}`,
    );
    onCheckerOutcome?.({
      action: decision,
      requestId: selected.id,
      agentId: selected.agentId,
    });
  }

  async function execute() {
    if (
      !selected ||
      reviewLock ||
      externalMutationBlocked ||
      !canWrite ||
      !isChecker ||
      !mfa ||
      selected.approvalApprovedBy !== principal?.principalId ||
      !(
        (selected.approvalStatus === 'APPROVED' && selected.status === 'PENDING') ||
        (selected.approvalStatus === 'CONSUMED' &&
          selected.status === 'EXECUTED' &&
          selected.checkerPrincipalId === principal?.principalId)
      ) ||
      (!reviewed && selected.status !== 'EXECUTED') ||
      !hasFunction(selected.direction)
    )
      return;
    if (selected.agentId !== trimmedAgentId)
      throw new Error('This is not the agent that was approved');

    if (
      !window.confirm(
        `Move the money now? ${plainWords(selected.direction)} ${formatFinancialAmount(selected.amountMinor, selected.currency)} for ${agentLabel(selected.agentId)}.`,
      )
    )
      return;
    // The server executes the immutable, persisted request by ID; the client cannot alter the
    // amount, target, metadata or ledger details at execution time.
    attemptedWrite.current = {
      agentId: selected.agentId,
      idempotencyKey: selected.idempotencyKey,
      requestId: selected.id,
      requestHash: selected.requestHash,
      direction: selected.direction,
      amountMinor: selected.amountMinor,
      reason: selected.reason,
      action: 'posting',
    };
    const result = await ApiClient.post<FundingResult>(
      `/internal/agents/funding-requests/${selected.id}/execute`,
      {},
    );
    if (!mounted.current) return;
    if (
      !result ||
      !['COMPLETED', 'REPLAYED'].includes(result.status) ||
      typeof result.journalId !== 'string' ||
      !result.journalId.trim() ||
      result.agentId !== selected.agentId ||
      result.amountMinor !== selected.amountMinor ||
      result.currency !== selected.currency ||
      result.idempotencyKey !== selected.idempotencyKey ||
      result.requestHash !== selected.requestHash
    ) {
      throw new Error('We could not confirm that the money moved');
    }
    let refreshFailed = false;
    try {
      await load(selected.idempotencyKey);
    } catch {
      refreshFailed = true;
    }
    if (!mounted.current) return;
    setMessage(
      `Done. The money has moved. Record ${shortReference(result.journalId)}.${refreshFailed ? 'The page could not be refreshed. Refresh before you do anything else.' : ''}`,
    );
    onCheckerOutcome?.({
      action: 'EXECUTED',
      requestId: selected.id,
      agentId: selected.agentId,
    });
  }

  const inInbox = Boolean(selectedInboxTarget);
  const selectedTerminal =
    selected &&
    (['CANCELLED', 'EXPIRED'].includes(selected.approvalStatus) ||
      (selected.status === 'REJECTED' && selected.approvalStatus === 'REJECTED') ||
      (selected.status === 'EXECUTED' && selected.approvalStatus === 'CONSUMED'));
  const canDecide =
    canWrite &&
    !reviewLock &&
    !externalMutationBlocked &&
    isChecker &&
    hasFunction(selected?.direction ?? direction) &&
    selected?.approvalStatus === 'REQUESTED' &&
    selected.status === 'PENDING' &&
    selected.requesterPrincipalId !== principal?.principalId;
  const canExecute =
    canWrite &&
    !reviewLock &&
    !externalMutationBlocked &&
    isChecker &&
    hasFunction(selected?.direction ?? direction) &&
    selected?.approvalStatus === 'APPROVED' &&
    selected.status === 'PENDING' &&
    selected.approvalApprovedBy === principal?.principalId;
  const canRecover =
    canWrite &&
    !reviewLock &&
    !externalMutationBlocked &&
    isChecker &&
    hasFunction(selected?.direction ?? direction) &&
    selected?.approvalStatus === 'CONSUMED' &&
    selected.status === 'EXECUTED' &&
    selected.checkerPrincipalId === principal?.principalId;

  const visibleItems = items.filter((row) =>
    statusFilter === 'ALL' ? true : row.approvalStatus === statusFilter,
  );

  return (
    <section className="mn-funding" aria-label="Agent money">
      <h3>{inInbox ? 'Your answer' : 'Add or take back agent money'}</h3>
      {!mfa && <p role="alert">Sign in again before you handle agent money.</p>}
      {storageError && (
        <p role="alert">
          Your last request could not be read. Check what happened to it before you make another.
        </p>
      )}
      {isChecker && !suppliedAgentId && !inInbox && (
        <div style={{ marginBottom: 10 }}>
          <label>
            Request code
            <input
              aria-label="Request code"
              placeholder="Paste the code the finance preparer sent you"
              value={handoffInput}
              onChange={(event) => setHandoffInput(event.target.value)}
              disabled={busy}
            />
          </label>
          <button
            type="button"
            disabled={busy || !handoffInput.trim() || !mfa}
            onClick={applyCheckerHandoff}
          >
            Open it
          </button>
        </div>
      )}
      {/*
        The Agent picker is the MAKER's surface: it exists to start a funding request, and it needs
        `agent.view` to search the directory. A Finance Controller reviewing requests has neither
        the maker role nor necessarily that grant, so mounting it in the checker workspace produced
        a 403 on every load and offered an action the operator cannot take. The checker reaches a
        request through the queue or a handoff token instead.
      */}
      {!suppliedAgentId && isMaker && canReadAgentDirectory && (
        <AgentFundingEligibilitySelector
          selectedAgentId={trimmedAgentId || null}
          disabled={busy || !mfa}
          onSelect={(candidate) => {
            if (
              (amount.trim() || reason.trim() || rejectionReason.trim() || reviewLock) &&
              !window.confirm(
                'Choose another agent? What you typed will be replaced. A request may already have gone through, so check first.',
              )
            )
              return;
            setAgentId(candidate.id);
            setSelectedCandidateName(candidate.businessName);
            setSelectedCandidateReference(candidate.reference);
            void guarded(() => loadForAgent(candidate.id));
          }}
        />
      )}
      {/*
        Approved frame B1 keeps the identifier behind the screen, so the Agent picker above is the
        primary path. This direct entry remains for the two cases that genuinely need it: a checker
        acting on a handoff token for an Agent they cannot browse, and integration harnesses that
        target a specific known Agent. It is disclosed rather than dominant, and it does not imply
        the design's name-based flow.
      */}
      {!suppliedAgentId && !inInbox && (
        <details className="mn-funding__direct">
          <summary>Type an agent code</summary>
          <label>
            Agent
            <input
              aria-label="Agent"
              value={agentId}
              onChange={(event) => {
                if (
                  (amount.trim() || reason.trim() || rejectionReason.trim() || reviewLock) &&
                  !window.confirm(
                    'Choose another agent? What you typed will be replaced. A request may already have gone through, so check first.',
                  )
                )
                  return;
                setAgentId(event.target.value);
              }}
              disabled={busy}
            />
          </label>
        </details>
      )}
      {/* Choosing an Agent in the picker loads its instructions immediately; this button remains as
          the recovery path after a failed read and for the direct-entry field above. */}
      <button
        hidden={inInbox && Boolean(selected)}
        disabled={busy || !trimmedAgentId || !mfa}
        onClick={() => void guarded(() => load())}
      >
        {selected ? 'Refresh requests' : 'Show requests'}
      </button>

      {reviewLock && (
        <div role="alert" data-testid="funding-review-lock">
          <strong>Money {plainWords(reviewLock.action)} needs checking first.</strong> Agent{' '}
          <code>{<RecordNumber value={reviewLock.agentId} />}</code>, request{' '}
          <code>{reviewLock.idempotencyKey}</code>
          {reviewLock.requestId && (
            <>
              {' '}
              · request <code>{<RecordNumber value={reviewLock.requestId} />}</code>
            </>
          )}
          . Check the request and the agent’s balance before you try again.
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void guarded(() =>
                loadForAgent(reviewLock.agentId, reviewLock.idempotencyKey, reviewLock.requestId),
              )
            }
          >
            Refresh this request
          </button>
          <button
            type="button"
            disabled={busy || !reviewReady}
            onClick={() => {
              if (window.confirm('Have you checked the request and the agent’s balance?')) {
                setReviewLock(null);
                setReviewReady(false);
                setReviewed(false);
              }
            }}
          >
            I have checked
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'If you cannot open the request here, have you checked it another way?',
                )
              ) {
                setReviewLock(null);
                setReviewReady(false);
                setReviewed(false);
              }
            }}
          >
            I have checked another way
          </button>
        </div>
      )}
      {draft && !submittedRequest && !selected && (
        <div>
          <p>You have a request you did not finish.</p>
          <button
            disabled={busy || !mfa}
            onClick={() => void guarded(() => load(draft.idempotencyKey))}
          >
            Open my last request
          </button>
        </div>
      )}

      {/*
        Approved frame B4 replaces the prepare form once a submission receipt is confirmed. The
        operator asked to prepare a request; the useful next thing is the state of that request and
        who acts next, not an empty form inviting a duplicate.
      */}
      {isMaker && submittedRequest && !showReview ? (
        <AgentFundingSubmittedCard
          request={{
            id: submittedRequest.id,
            approvalId: submittedRequest.approvalId,
            direction: submittedRequest.direction,
            agentId: submittedRequest.agentId,
            amountMinor: submittedRequest.amountMinor,
            currency: submittedRequest.currency,
            status: submittedRequest.status,
            approvalStatus: submittedRequest.approvalStatus,
            approvalExpiresAt: submittedRequest.approvalExpiresAt,
            reference: submittedRequest.reference,
            journalId: submittedRequest.journalId,
            rejectionReason: submittedRequest.rejectionReason,
          }}
          now={submittedAt}
          agentBusinessName={selectedCandidateName}
          agentReference={selectedCandidateReference}
          busy={busy}
          onOpenRequest={() => {
            setSubmittedRequest(null);
            void guarded(() => loadForAgent(submittedRequest.agentId));
          }}
          onPrepareAnother={() => {
            setSubmittedRequest(null);
            setAmountNaira('');
            setAmount('');
            setReason('');
            setReference('');
          }}
        />
      ) : null}
      {isMaker && !(submittedRequest && !showReview) && (
        <div>
          <AgentFundingRequestForm
            direction={direction}
            onDirectionChange={(next) => setDirection(next)}
            amount={amountNaira}
            onAmountChange={(next) => setAmountNaira(next)}
            reason={reason}
            onReasonChange={setReason}
            reference={reference}
            onReferenceChange={setReference}
            agentBusinessName={selectedCandidateName}
            agentReference={selectedCandidateReference}
            idempotencyKey={draft?.idempotencyKey ?? null}
            disabled={busy || !!draft}
            submitDisabled={
              busy ||
              Boolean(reviewLock) ||
              externalMutationBlocked ||
              !canWrite ||
              !mfa ||
              !hasFunction(direction) ||
              !!draft ||
              storageError ||
              !trimmedAgentId
              // G16: amount/reason problems are the form's reachable
              // ValidationState, not a silently disabled Review button.
              // Permission, MFA, lock, draft and storage blocks above stay.
            }
            // The form's own submit opens the review step; nothing is stored or sent until the
            // operator has seen the exact instruction and answered the three attestations.
            onSubmit={() => setShowReview(true)}
          />
          {showReview &&
          !draft &&
          /^[1-9]\d*$/.test(nairaToMinor(amountNaira) ?? '') &&
          reason.trim() ? (
            <AgentFundingReviewStep
              direction={direction}
              amountNaira={amountNaira}
              amountMinor={nairaToMinor(amountNaira) ?? ''}
              reason={reason}
              reference={reference}
              agentBusinessName={selectedCandidateName}
              agentReference={selectedCandidateReference}
              approvalTtlSeconds={86_400}
              submitterLabel={
                principal?.roles.includes('AGENT_NETWORK_MANAGER')
                  ? 'you'
                  : (principal?.roles[0] ?? 'this operator')
              }
              onBack={() => setShowReview(false)}
              onSubmit={() => {
                setShowReview(false);
                void guarded(initiate);
              }}
              busy={busy}
              disabled={
                Boolean(reviewLock) ||
                externalMutationBlocked ||
                !canWrite ||
                !mfa ||
                !!draft ||
                storageError
              }
            />
          ) : null}
          {draft && !selected && (
            <button
              disabled={
                busy ||
                Boolean(reviewLock) ||
                externalMutationBlocked ||
                !canWrite ||
                !mfa ||
                !hasFunction(draft.direction)
              }
              onClick={() => void guarded(initiate)}
            >
              Send the same request again
            </button>
          )}
          {draft && selected && selectedTerminal && (
            <button
              disabled={busy || Boolean(reviewLock)}
              onClick={() => {
                if (
                  !window.confirm(
                    'Forget this request and start another? Check what happened to it first.',
                  )
                )
                  return;
                localStorage.removeItem(key);
                setDraft(null);
                setSelected(null);
                setAmount('');
                setReason('');
              }}
            >
              Start another request
            </button>
          )}
        </div>
      )}

      {!inInbox && items.length > 1 && (
        <label>
          Show
          <select
            aria-label="Show"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            disabled={busy}
          >
            <option value="ALL">All requests</option>
            <option value="REQUESTED">Waiting for approval</option>
            <option value="APPROVED">Approved</option>
            <option value="CONSUMED">Done</option>
            <option value="REJECTED">Refused</option>
            <option value="EXPIRED">Expired</option>
          </select>
        </label>
      )}

      <ul hidden={inInbox}>
        {visibleItems.map((row) => (
          <li key={row.id}>
            <button
              disabled={busy}
              onClick={() => {
                setSelected(row);
                setReviewed(false);
                setRejectionReason('');
              }}
            >
              {plainWords(row.direction)} {formatFinancialAmount(row.amountMinor, row.currency)} ·{' '}
              {requestState(row)}
            </button>
          </li>
        ))}
      </ul>

      {selected && (
        <div>
          <p>
            {requestState(selected)}
            {['REQUESTED', 'APPROVED'].includes(selected.approvalStatus)
              ? `. Ends ${lagosDateTime(selected.approvalExpiresAt)}`
              : ''}
          </p>
          <p>
            {plainWords(selected.direction)}{' '}
            {formatFinancialAmount(selected.amountMinor, selected.currency)} for{' '}
            {agentLabel(selected.agentId)}. Asked by:{' '}
            <PersonName id={selected.requesterPrincipalId} />
          </p>
          <p>Reason: {selected.reason}</p>
          {selected.approvalStatus === 'EXPIRED' && (
            <p role="note">Too late. This request has expired.</p>
          )}
          {isChecker &&
            selected.approvalStatus === 'REQUESTED' &&
            selected.requesterPrincipalId === principal?.principalId && (
              <p role="note">You asked for this, so a finance controller has to decide.</p>
            )}
          {(canDecide || canExecute) && (
            <label className="mn-funding__review">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(event) => setReviewed(event.target.checked)}
                disabled={busy}
              />
              I have checked the agent, the amount and the reason
            </label>
          )}
          {canDecide && (
            <>
              <button
                disabled={busy || !mfa || !reviewed}
                onClick={() => void guarded(() => decide('approve'))}
              >
                Approve
              </button>
              <label>
                Why you refuse
                <input
                  aria-label="Why you refuse"
                  value={rejectionReason}
                  onChange={(event) => setRejectionReason(event.target.value)}
                  disabled={busy}
                  maxLength={500}
                />
              </label>
              <button
                disabled={busy || !mfa || !reviewed || !rejectionReason.trim()}
                onClick={() => void guarded(() => decide('reject'))}
              >
                Refuse
              </button>
            </>
          )}
          {canExecute && (
            <button disabled={busy || !mfa || !reviewed} onClick={() => void guarded(execute)}>
              Move the money now
            </button>
          )}
          {canRecover && !selected.journalId && (
            <button disabled={busy || !mfa} onClick={() => void guarded(execute)}>
              Find the result
            </button>
          )}
          {selected.journalId ? (
            <div data-testid="funding-journal-receipt">
              <p>Record number: {<RecordNumber value={selected.journalId} />}</p>
              {canReadJournal && onOpenJournal ? (
                <button
                  type="button"
                  data-testid="open-funding-journal"
                  onClick={() => onOpenJournal(selected.journalId as string)}
                >
                  Open the record
                </button>
              ) : canReadJournal ? (
                /* The session holds `ledger.view` and may open the posting in the Ledger
                   workspace; only this surface does not link it. Never tell a session that its
                   access is missing when the missing piece is the handoff, not the function. */
                <p role="note" data-testid="funding-journal-handoff-unwired">
                  Your role can <code>see accounting records</code> , so you can open this record
                  under Accounting records.
                </p>
              ) : (
                /* No journal details beyond the reference already shown, and no claim about what
                   the ledger contains: only the capability that is missing and the safe next step. */
                <p role="note">
                  To open the record, your role needs <code>see accounting records</code> , so ask
                  someone in finance to open this record for you.
                </p>
              )}
            </div>
          ) : (
            /* An executed instruction whose journal reference is not returned to this session: the
               server resolves a completed journal only for the checker recorded on the posting, so a
               maker (or any other reader) is told how to finish the trail instead of being shown an
               empty or invented reference. Nothing about the ledger is disclosed here. */
            selected.status === 'EXECUTED' &&
            selected.approvalStatus === 'CONSUMED' && (
              <p role="note" data-testid="funding-journal-not-returned">
                This is done. Only the person who completed it can see the record number. Ask them,
                or someone who can see <code>see accounting records</code> for the request above.
              </p>
            )
          )}
        </div>
      )}
      {!canWrite && <p role="note">Your role can only look here.</p>}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
