import React, { useEffect, useRef, useState } from 'react';
import { plainWords } from '../../utils/plain-words';
import { PageHeader, ScrollRegion } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ResultReceipt,
  UncertainWriteState,
} from '../../design-system/workflow-states';
import './commercial-config.css';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import './operational-surfaces.css';
import './support-redesign.css';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { ServicingTargetPicker, contextualTarget } from '../../components/ServicingTargetPicker';
import { AgentTransactionPinSupportPanel } from '../../components/AgentTransactionPinSupportPanel';

interface Ticket {
  id: string;
  reference?: string;
  category?: string;
  status: string;
  priority?: string;
  subject?: string;
  description?: string;
  customerId?: string | null;
  /** Name on the customer's profile; absent for agents and older servers. */
  customerName?: string | null;
  agentId?: string | null;
  assignedTo?: string | null;
  assignedToName?: string | null;
  assigneeState?: 'UNASSIGNED' | 'KNOWN' | 'UNRESOLVED';
  fundingRequestId?: string | null;
  relatedTransferId?: string | null;
  createdAt: string;
  updatedAt: string;
  version?: number;
}

interface AssignableStaffMember {
  principalId: string;
  displayName: string;
  roleKeys: string[];
  scopeMode: 'PLATFORM' | 'INSTITUTIONS' | 'NONE';
  institutionIds: string[];
  scopeLabel: string;
}

interface TicketMessage {
  id: string;
  ticketId: string;
  authorType: string;
  authorId: string;
  body: string;
  isInternal: boolean;
  createdAt: string;
}

const PAGE_SIZE = 20;
function validTicket(value: any): value is Ticket {
  return (
    value &&
    typeof value.id === 'string' &&
    !!value.id &&
    ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].includes(value.status) &&
    Number.isInteger(value.version) &&
    value.version >= 1 &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    (value.assignedTo == null || typeof value.assignedTo === 'string')
  );
}
const ALLOWED_STATUS_TRANSITIONS: Record<string, string[]> = {
  OPEN: ['IN_PROGRESS', 'RESOLVED', 'CLOSED'],
  IN_PROGRESS: ['RESOLVED', 'CLOSED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
};

interface SupportProps {
  initialCustomerId?: string;
  initialAgentId?: string;
  onBackToAgent?: () => void;
  onBackToCustomer?: () => void;
  onNavigateToCustomer?: (customerId: string) => void;
  onNavigateToAgent?: (agentId: string) => void;
  onSupportGuardChange?: (guarded: boolean, busy: boolean) => void;
}

export const SupportTicketsScreen: React.FC<SupportProps> = (props) => {
  const { principal, sessionId } = useAuthStore();
  const key = JSON.stringify([
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
    props.initialCustomerId,
    props.initialAgentId,
  ]);
  return <SupportWorkspace key={key} {...props} />;
};

const SupportWorkspace: React.FC<SupportProps> = ({
  initialCustomerId,
  initialAgentId,
  onBackToAgent,
  onBackToCustomer,
  onNavigateToCustomer,
  onNavigateToAgent,
  onSupportGuardChange,
}) => {
  const { principal } = useAuthStore();
  const canView = Boolean(
    principal &&
      ['SUPPORT', 'OPERATOR', 'SERVICE', 'PRIVILEGED'].includes(principal.type) &&
      principal.scopes.includes('customer.manage_support_case'),
  );
  const canChange = canView && !principal?.readOnlyPrincipal;
  const customerFilter = initialCustomerId || '';
  const [agentIdDraft, setAgentIdDraft] = useState(initialAgentId || '');
  const [appliedAgentFilter, setAppliedAgentFilter] = useState(initialAgentId || '');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [assignedFilter, setAssignedFilter] = useState('');
  const [sortBy, setSortBy] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [summaryCounts, setSummaryCounts] = useState<{
    total: number;
    open: number;
    inProgress: number;
    resolved: number;
    closed: number;
    unassigned: number;
    criticalOrHigh: number;
  } | null>(null);

  // Create Ticket state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSubject, setNewSubject] = useState('');
  const [newCategory, setNewCategory] = useState('FUNDING');
  const [newPriority, setNewPriority] = useState('HIGH');
  const [newDescription, setNewDescription] = useState('');
  const [newTargetCustomerId, setNewTargetCustomerId] = useState(initialCustomerId || '');
  const [linkAgent, setLinkAgent] = useState(Boolean(initialAgentId));
  const [agentTarget, setAgentTarget] = useState(() => contextualTarget(initialAgentId));
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [createTicketErr, setCreateTicketErr] = useState('');
  const [createTicketMsg, setCreateTicketMsg] = useState('');

  useEffect(() => {
    const nextAgentId = initialAgentId || '';
    setAgentIdDraft(nextAgentId);
    setAppliedAgentFilter(nextAgentId);
    setPage(1);
  }, [initialAgentId]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [detailErr, setDetailErr] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [msgRes, setMsgRes] = useState('');
  const [assignedToInput, setAssignedToInput] = useState('');
  const [assignableStaff, setAssignableStaff] = useState<AssignableStaffMember[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffErr, setStaffErr] = useState('');
  const [messages, setMessages] = useState<TicketMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const listRequestId = useRef(0);
  const detailRequestId = useRef(0);
  const activeTicketId = useRef<string | null>(null);
  const messageRequestId = useRef(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [reviewReady, setReviewReady] = useState(false);
  const [messageAttempt, setMessageAttempt] = useState<{
    ticketId: string;
    body: string;
    isInternal: boolean;
    key: string;
    createdAt: number;
  } | null>(null);
  // S03/S04/S06-S09: a reviewed snapshot is held locally and nothing is posted (and, for a
  // message, no idempotency attempt/key is created) until the operator confirms that snapshot.
  const [messageReview, setMessageReview] = useState<{
    ticketId: string;
    body: string;
    isInternal: boolean;
  } | null>(null);
  const [statusReview, setStatusReview] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    title: string;
    description: string;
    facts: Array<{ label: string; value: string }>;
  } | null>(null);
  const [pendingExit, setPendingExit] = useState<Ticket | 'close' | 'back' | null>(null);
  const [confirmAbandonMessage, setConfirmAbandonMessage] = useState(false);
  const hasDraft =
    Boolean(msgBody.trim()) ||
    isInternalNote ||
    Boolean(messageAttempt) ||
    Boolean(selected && assignedToInput.trim() !== (selected.assignedTo ?? ''));
  const supportGuard = saving || needsReload || hasDraft || Boolean(messageReview || statusReview);
  // Recipient-aware copy: an agent ticket must never be described as customer-visible. Agent
  // takes precedence, matching the Principal line below. Tickets without an agent keep the
  // existing customer wording (their customerId may simply be absent from a list payload).
  const recipientKind: 'agent' | 'customer' = selected?.agentId ? 'agent' : 'customer';
  const recipientLabel = recipientKind === 'agent' ? 'Agent' : 'Customer';
  const recipientId = recipientKind === 'agent' ? selected?.agentId : selected?.customerId;
  const recipientVisibleLabel = `${recipientLabel}-visible`;
  useEffect(() => {
    onSupportGuardChange?.(supportGuard, saving);
  }, [onSupportGuardChange, supportGuard, saving]);
  useEffect(() => () => onSupportGuardChange?.(false, false), [onSupportGuardChange]);
  useEffect(() => {
    if (!supportGuard) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [supportGuard]);

  const keepDraftRef = useRef<HTMLButtonElement>(null);
  const detailTitleRef = useRef<HTMLHeadingElement>(null);
  const detailTriggerRef = useRef<HTMLElement | null>(null);
  const focusDetailOnOpen = useRef(false);
  const focusTriggerOnClose = useRef(false);
  useEffect(() => {
    if (selected && focusDetailOnOpen.current) {
      focusDetailOnOpen.current = false;
      detailTitleRef.current?.focus();
    }
    if (!selected && focusTriggerOnClose.current) {
      focusTriggerOnClose.current = false;
      detailTriggerRef.current?.focus();
    }
  }, [selected]);
  const exitTriggerRef = useRef<HTMLElement | null>(null);
  const restoreExitFocus = useRef(false);
  useEffect(() => {
    if (pendingExit) keepDraftRef.current?.focus();
    else if (restoreExitFocus.current) {
      restoreExitFocus.current = false;
      exitTriggerRef.current?.focus();
    }
  }, [pendingExit]);
  useEffect(
    () => () => {
      detailRequestId.current += 1;
      messageRequestId.current += 1;
    },
    [],
  );
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const fetchList = async () => {
    const requestId = ++listRequestId.current;
    setLoading(true);
    setError('');
    setSummaryCounts(null);
    try {
      const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (status) query.set('status', status);
      if (priorityFilter) query.set('priority', priorityFilter);
      if (categoryFilter) query.set('category', categoryFilter);
      if (assignedFilter) {
        query.set(
          'assignedTo',
          assignedFilter === '__ME__' && principal?.principalId
            ? principal.principalId
            : assignedFilter,
        );
      }
      if (appliedSearch.trim()) query.set('search', appliedSearch.trim());
      if (sortBy) query.set('sortBy', sortBy);
      if (customerFilter) query.set('customerId', customerFilter);
      if (appliedAgentFilter.trim()) query.set('agentId', appliedAgentFilter.trim());
      const response: any = await ApiClient.get(`/internal/support/tickets?${query.toString()}`);
      const rows = Array.isArray(response) ? response : (response?.items ?? response?.data);
      const count = response?.pagination?.total ?? response?.total ?? rows?.length;
      if (
        !Array.isArray(rows) ||
        !rows.every(
          (row: any) =>
            row &&
            typeof row.id === 'string' &&
            !!row.id &&
            typeof row.status === 'string' &&
            typeof row.createdAt === 'string',
        ) ||
        !Number.isSafeInteger(count) ||
        count < rows.length
      )
        throw new Error('Ticket search returned an invalid response.');
      if (requestId !== listRequestId.current) return;
      setTickets(rows);
      setTotal(count);
      if (response?.counts && typeof response.counts === 'object') {
        setSummaryCounts(response.counts);
      }
    } catch (err: any) {
      if (requestId === listRequestId.current) setError(err?.message || 'Failed to load tickets');
    } finally {
      if (requestId === listRequestId.current) setLoading(false);
    }
  };

  const latestFetchList = useRef(fetchList);
  latestFetchList.current = fetchList;

  useEffect(() => {
    if (canView) void fetchList();
    else setLoading(false);
    return () => {
      listRequestId.current += 1;
    };
  }, [
    page,
    status,
    priorityFilter,
    categoryFilter,
    assignedFilter,
    appliedSearch,
    sortBy,
    customerFilter,
    appliedAgentFilter,
    canView,
  ]);

  const handleCreateSupportTicket = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canChange || creatingTicket || (linkAgent && !agentTarget)) return;
    const subj = newSubject.trim();
    const desc = newDescription.trim();
    if (subj.length < 3 || desc.length < 3) {
      setCreateTicketErr('Subject and description must each be at least 3 characters.');
      return;
    }
    setCreatingTicket(true);
    setCreateTicketErr('');
    setCreateTicketMsg('');
    try {
      const idemKey = globalThis.crypto?.getRandomValues
        ? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (v) =>
            v.toString(16).padStart(2, '0'),
          ).join('')
        : `sup-${Date.now()}`;
      const payload: Record<string, unknown> = {
        subject: subj,
        category: newCategory,
        priority: newPriority,
        description: desc,
      };
      if (newTargetCustomerId.trim()) payload.targetCustomerId = newTargetCustomerId.trim();
      if (linkAgent && agentTarget) payload.targetAgentId = agentTarget.id;
      const created = await ApiClient.post<Ticket>('/internal/support/tickets', payload, {
        idempotencyKey: idemKey,
      });
      if (
        !validTicket(created) ||
        (created.customerId ?? null) !== (payload.targetCustomerId ?? null) ||
        (created.agentId ?? null) !== (payload.targetAgentId ?? null)
      ) {
        throw new Error('Ticket creation receipt was invalid.');
      }
      setCreateTicketMsg(`Created support ticket ${created.reference || created.id}.`);
      setNewSubject('');
      setNewDescription('');
      setAgentTarget(contextualTarget(initialAgentId));
      setLinkAgent(Boolean(initialAgentId));
      setShowCreateForm(false);
      void latestFetchList.current();
      void open(created);
    } catch (err: any) {
      if (err?.status === 404 && linkAgent) {
        setAgentTarget(null);
        setCreateTicketErr(
          'A ticket target is no longer available. Check the customer link and select an authorized agent.',
        );
      } else setCreateTicketErr(err?.message || 'Failed to create support ticket.');
    } finally {
      setCreatingTicket(false);
    }
  };

  const fetchMessages = async (ticketId: string, detailId = detailRequestId.current) => {
    const requestId = ++messageRequestId.current;
    const current = () =>
      requestId === messageRequestId.current && detailId === detailRequestId.current;
    setMessagesLoading(true);
    setMessagesError('');
    try {
      const response: unknown = await ApiClient.get(
        `/internal/support/tickets/${ticketId}/messages`,
      );
      if (
        !Array.isArray(response) ||
        !response.every(
          (row: any) =>
            row &&
            typeof row.id === 'string' &&
            row.ticketId === ticketId &&
            typeof row.body === 'string' &&
            typeof row.authorType === 'string' &&
            typeof row.isInternal === 'boolean' &&
            typeof row.createdAt === 'string',
        )
      )
        throw new Error('Ticket messages returned an invalid response.');
      if (current()) {
        setMessages(response);
        return true;
      }
      return false;
    } catch (err: any) {
      if (current()) {
        setMessagesError(err?.message || 'Failed to load ticket messages');
        setMessages([]);
      }
      return false;
    } finally {
      if (current()) setMessagesLoading(false);
    }
  };

  const open = async (ticket: Ticket, preserveDraft = false) => {
    if (!canView || inFlight.current) return;
    if (!preserveDraft) setNeedsReload(false);
    setReviewReady(false);
    const requestId = ++detailRequestId.current;
    activeTicketId.current = null;
    messageRequestId.current += 1;
    if (!preserveDraft) {
      setSelected(null);
      setMessages([]);
    }
    setDetailErr('');
    setMessagesError('');
    setMsgRes('');
    setReceipt(null);
    setStatusReview(null);
    if (!preserveDraft) {
      setMsgBody('');
      setIsInternalNote(false);
      setMessageAttempt(null);
      setMessageReview(null);
    }
    if (!preserveDraft) setAssignedToInput('');
    setDetailLoading(true);
    setMessagesLoading(false);
    try {
      const detail = await ApiClient.get<Ticket>(`/internal/support/tickets/${ticket.id}`);
      if (!validTicket(detail) || detail.id !== ticket.id)
        throw new Error('Ticket detail returned an invalid response.');
      if (requestId !== detailRequestId.current) return;
      activeTicketId.current = detail.id;
      setSelected(detail);
      if (!preserveDraft) setAssignedToInput(detail.assignedTo ?? '');
      if (preserveDraft) {
        const historyLoaded = await fetchMessages(detail.id, requestId);
        if (requestId === detailRequestId.current && historyLoaded) setReviewReady(true);
      } else void fetchMessages(detail.id, requestId);
    } catch (err: any) {
      if (requestId === detailRequestId.current)
        setDetailErr(err?.message || 'Failed to load ticket');
    } finally {
      if (requestId === detailRequestId.current) setDetailLoading(false);
    }
  };

  const closeDetail = () => {
    detailRequestId.current += 1;
    messageRequestId.current += 1;
    activeTicketId.current = null;
    setSelected(null);
    setMessages([]);
    setMsgBody('');
    setIsInternalNote(false);
    setMsgRes('');
    setReceipt(null);
    setMessageReview(null);
    setStatusReview(null);
    setDetailErr('');
  };

  const requestDetailExit = (target: Ticket | 'close' | 'back') => {
    if (inFlight.current || pendingExit) return;
    const dirty = hasDraft || needsReload;
    if (typeof target !== 'string')
      detailTriggerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (selected && dirty) {
      exitTriggerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setPendingExit(target);
    } else if (target === 'close') {
      focusTriggerOnClose.current = true;
      closeDetail();
    } else if (target === 'back') onBackToAgent?.();
    else {
      focusDetailOnOpen.current = true;
      void open(target);
    }
  };

  const confirmDetailExit = () => {
    const target = pendingExit;
    setPendingExit(null);
    setMessageAttempt(null);
    setMessageReview(null);
    setStatusReview(null);
    setConfirmAbandonMessage(false);
    setNeedsReload(false);
    setReviewReady(false);
    if (target === 'close') {
      focusTriggerOnClose.current = true;
      closeDetail();
    } else if (target === 'back') onBackToAgent?.();
    else if (target) {
      focusDetailOnOpen.current = true;
      void open(target);
    }
  };

  const runMutation = async (work: (ticket: Ticket, current: () => boolean) => Promise<void>) => {
    if (
      !canChange ||
      !selected ||
      activeTicketId.current !== selected.id ||
      needsReload ||
      inFlight.current ||
      pendingExit ||
      detailLoading
    )
      return;
    const requestId = detailRequestId.current;
    const current = () => requestId === detailRequestId.current;
    inFlight.current = true;
    setSaving(true);
    setDetailErr('');
    setMsgRes('');
    setReceipt(null);
    try {
      await work(selected, current);
    } catch (err: any) {
      if (current()) {
        setNeedsReload(true);
        setReviewReady(false);
        setDetailErr(
          `${err?.message || 'Action failed'}. The outcome may be uncertain or the ticket may have changed; reload and inspect before retrying.`,
        );
      }
    } finally {
      inFlight.current = false;
      if (current()) setSaving(false);
    }
  };

  const doStatus = async (newStatus: string) => {
    if (
      !selected ||
      messageAttempt ||
      messageReview ||
      !ALLOWED_STATUS_TRANSITIONS[selected.status]?.includes(newStatus)
    )
      return;
    // Resolution/closure is reviewed before anything is posted. Marking In progress is not a
    // resolution, so it keeps its existing one-step behaviour. No reason field is collected:
    // the existing status endpoint accepts only { status, version }.
    if ((newStatus === 'RESOLVED' || newStatus === 'CLOSED') && statusReview !== newStatus) {
      setStatusReview(newStatus);
      setMsgRes('');
      setReceipt(null);
      return;
    }
    setStatusReview(null);
    await runMutation(async (ticket, current) => {
      if (!Number.isInteger(ticket.version)) throw new Error('Ticket version is unavailable');
      const updated = await ApiClient.post<Ticket>(
        `/internal/support/tickets/${ticket.id}/status`,
        { status: newStatus, version: ticket.version },
      );
      if (
        !validTicket(updated) ||
        updated.id !== ticket.id ||
        updated.status !== newStatus ||
        updated.version! <= ticket.version!
      )
        throw new Error('Status receipt did not match the requested update');
      if (!current()) return;
      setSelected(updated);
      setReceipt({
        title: `Status → ${newStatus}`,
        description:
          newStatus === 'RESOLVED'
            ? 'The ticket is now resolved. No message was sent by this action and no resolution reason was recorded.'
            : newStatus === 'CLOSED'
              ? 'The ticket is now closed and cannot receive new messages. No message was sent by this action and no closure reason was recorded.'
              : 'The ticket status has been updated. No message was sent by this action.',
        facts: [
          { label: 'Ticket', value: updated.reference || updated.id },
          { label: 'Previous status', value: ticket.status },
          { label: 'New status', value: updated.status },
          { label: 'Version', value: String(updated.version) },
          {
            label: 'Principal',
            value: recipientId ? `${recipientLabel} ${recipientId}` : recipientLabel,
          },
        ],
      });
      void latestFetchList.current();
    });
  };

  const staffRequestId = useRef(0);
  const loadAssignableStaff = async () => {
    const requestId = ++staffRequestId.current;
    setStaffLoading(true);
    setStaffErr('');
    try {
      const response: any = await ApiClient.get('/internal/support/assignable-staff?limit=50');
      const rows = Array.isArray(response) ? response : (response?.data ?? []);
      if (requestId !== staffRequestId.current) return;
      if (!Array.isArray(rows)) throw new Error('Staff picker returned an invalid response.');
      setAssignableStaff(
        rows.filter(
          (row: any) =>
            row && typeof row.principalId === 'string' && typeof row.displayName === 'string',
        ) as AssignableStaffMember[],
      );
    } catch (err: any) {
      if (requestId !== staffRequestId.current) return;
      setAssignableStaff([]);
      setStaffErr(err?.message || 'Eligible staff could not be loaded.');
    } finally {
      if (requestId === staffRequestId.current) setStaffLoading(false);
    }
  };

  useEffect(() => {
    if (!selected?.id) return;
    void loadAssignableStaff();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  const assignTicket = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !selected ||
      messageAttempt ||
      selected.status === 'RESOLVED' ||
      selected.status === 'CLOSED'
    )
      return;
    const assignedTo = assignedToInput.trim();
    if (!assignedTo) {
      setDetailErr('Choose an eligible operator before assigning.');
      return;
    }
    await runMutation(async (ticket, current) => {
      if (!Number.isInteger(ticket.version)) throw new Error('Ticket version is unavailable');
      const previousStatus = ticket.status;
      const updated = await ApiClient.post<Ticket>(
        `/internal/support/tickets/${ticket.id}/assign`,
        { assignedTo, version: ticket.version },
      );
      if (
        !validTicket(updated) ||
        updated.id !== ticket.id ||
        updated.assignedTo !== assignedTo ||
        updated.version! < ticket.version! ||
        (updated.version === ticket.version && ticket.assignedTo !== assignedTo)
      )
        throw new Error('Assignment receipt did not match the requested update');
      if (!current()) return;
      setSelected(updated);
      setAssignedToInput(updated.assignedTo ?? '');
      const assigneeLabel =
        updated.assignedToName ||
        assignableStaff.find((member) => member.principalId === assignedTo)?.displayName ||
        (assignedTo === principal?.principalId ? 'you' : assignedTo);
      // The existing workflow moves an OPEN ticket to IN_PROGRESS on first assignment.
      // Say so in the confirmation instead of letting the status change appear silently.
      setMsgRes(
        previousStatus === 'OPEN' && updated.status === 'IN_PROGRESS'
          ? `Ticket assigned to ${assigneeLabel}. Status moved to In progress.`
          : `Ticket assigned to ${assigneeLabel}.`,
      );
      void latestFetchList.current();
    });
  };

  const addMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (
      !canChange ||
      !selected ||
      selected.status === 'CLOSED' ||
      !msgBody.trim() ||
      needsReload ||
      inFlight.current ||
      pendingExit ||
      confirmAbandonMessage ||
      Boolean(statusReview) ||
      detailLoading ||
      messagesLoading ||
      Boolean(messagesError)
    )
      return;
    const body = msgBody.trim();
    const isInternal = isInternalNote;
    // Pre-send review (first attempt only): show the exact snapshot and stop. No POST is made
    // and no idempotency attempt/key exists until Confirm send below. Retrying an existing
    // locked attempt reuses its original key and does not create a second review/attempt.
    if (!messageAttempt && !messageReview) {
      setMessageReview({ ticketId: selected.id, body, isInternal });
      setMsgRes('');
      setReceipt(null);
      return;
    }
    if (
      messageReview &&
      (messageReview.ticketId !== selected.id ||
        messageReview.body !== body ||
        messageReview.isInternal !== isInternal)
    ) {
      setDetailErr('The reviewed message no longer matches the draft. Review it again.');
      setMessageReview(null);
      return;
    }
    setMessageReview(null);
    let attempt = messageAttempt;
    if (
      attempt &&
      (attempt.ticketId !== selected.id ||
        attempt.body !== body ||
        attempt.isInternal !== isInternal ||
        Date.now() - attempt.createdAt >= 24 * 60 * 60 * 1000)
    ) {
      setDetailErr(
        'The previous message attempt cannot be safely retried. Inspect history before abandoning it.',
      );
      return;
    }
    if (!attempt) {
      if (!globalThis.crypto?.getRandomValues) {
        setDetailErr('Secure message request key generation is unavailable.');
        return;
      }
      let key: string;
      try {
        key = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (value) =>
          value.toString(16).padStart(2, '0'),
        ).join('');
      } catch {
        setDetailErr('Secure message request key generation is unavailable.');
        return;
      }
      attempt = { ticketId: selected.id, body, isInternal, key, createdAt: Date.now() };
      setMessageAttempt(attempt);
    }
    const key = attempt.key;
    await runMutation(async (ticket, current) => {
      const receipt = await ApiClient.post<TicketMessage>(
        `/internal/support/tickets/${ticket.id}/messages`,
        { body, isInternal },
        { idempotencyKey: key },
      );
      if (
        !receipt ||
        typeof receipt.id !== 'string' ||
        !receipt.id ||
        receipt.ticketId !== ticket.id ||
        receipt.body !== body ||
        receipt.isInternal !== isInternal ||
        receipt.authorId !== principal?.principalId ||
        receipt.authorType !== principal?.type
      )
        throw new Error('Message receipt did not match the submitted message');
      if (!current()) return;
      setMessageAttempt(null);
      setMsgBody('');
      setReceipt({
        title: isInternal ? 'Internal note added.' : `${recipientVisibleLabel} message added.`,
        description: isInternal
          ? `Visible to operators only — it was not sent to the ${recipientKind} and did not change the ticket status.`
          : `The ${recipientKind} can now read this message in the ticket history. The ticket status was not changed by sending it.`,
        facts: [
          { label: 'Ticket', value: ticket.reference || ticket.id },
          { label: 'Message', value: receipt.id },
          {
            label: 'Visibility',
            value: isInternal ? 'Internal operator note' : recipientVisibleLabel,
          },
          {
            label: 'Recipient',
            value: isInternal
              ? 'Operators only'
              : recipientId
                ? `${recipientLabel} ${recipientId}`
                : recipientLabel,
          },
          { label: 'Request reference', value: key },
        ],
      });
      setIsInternalNote(false);
      void fetchMessages(ticket.id);
    });
  };

  if (!canView) {
    return (
      <div style={wrap}>
        <DeniedState
          title="Support inbox is not available"
          description={`Your current access does not include the function this workspace requires, so no support tickets are shown. Nothing has been changed. Roles: ${
            principal?.roles.join(', ') || 'none recorded'
          }`}
          requiredFunction="customer.manage_support_case"
        />
      </div>
    );
  }

  return (
    <div className="mn-operational mn-support-redesign" style={wrap}>
      {/* S01 framing sentence: lead with the complaint and its customer context. */}
      <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
        <span>Support</span>
        <span className="mn-cfg__crumb-sep" aria-hidden="true">
          /
        </span>
        <span>Support inbox</span>
      </nav>
      <h1 className="mn-cfg__title">Support inbox</h1>
      <p className="mn-cfg__lede">
        Resolve a complaint from its subject and customer context — not from a raw ticket
        identifier.
      </p>
      {initialCustomerId && (
        <div style={contextNote}>
          <span>
            🔗 Customer context: <code>{initialCustomerId}</code> — results are filtered by the
            backend <code>customerId</code> query.
          </span>
          {onBackToCustomer && (
            <button
              type="button"
              onClick={onBackToCustomer}
              disabled={saving || Boolean(pendingExit)}
              style={smallBtn}
            >
              Back to Customer 360°
            </button>
          )}
        </div>
      )}
      {appliedAgentFilter && (
        <div style={contextNote} data-testid="support-agent-filter-banner">
          <span>
            🏪 Agent filter active: <code>{appliedAgentFilter}</code> — results are filtered by
            backend <code>agentId</code>.
          </span>
          {onBackToAgent && (
            <>
              {' '}
              <button
                type="button"
                onClick={() => requestDetailExit('back')}
                disabled={saving || Boolean(pendingExit)}
                style={smallBtn}
              >
                Back to Agent Network
              </button>
            </>
          )}
        </div>
      )}
      <section className="mn-support-redesign__queue" aria-label="Support ticket queue">
        <header
          className="mn-support-redesign__section-head"
          style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}
        >
          <div>
            <p>SUPPORT OPERATIONS</p>
            <h2>Customer &amp; Agent requests</h2>
            <span>
              Review the complaint, permitted owner and status before opening its history.
            </span>
          </div>
          {canChange && (
            <button
              type="button"
              style={btn}
              onClick={() => {
                setShowCreateForm((openState) => !openState);
                setCreateTicketErr('');
                setCreateTicketMsg('');
              }}
            >
              {showCreateForm ? 'Close new ticket form' : '+ New support ticket'}
            </button>
          )}
        </header>

        {createTicketMsg && (
          <div style={successBox} role="status">
            {createTicketMsg}
          </div>
        )}

        {showCreateForm && canChange && (
          <form
            onSubmit={handleCreateSupportTicket}
            aria-label="Create support ticket"
            style={{
              background: '#F8FAFC',
              border: '1px solid #DDE7E2',
              borderRadius: 8,
              padding: 14,
              marginBottom: 14,
              display: 'grid',
              gap: 10,
            }}
          >
            <strong style={{ fontSize: 14 }}>Open workforce support ticket</strong>
            {createTicketErr && (
              <div style={errBox} role="alert">
                {createTicketErr}
              </div>
            )}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: 10,
              }}
            >
              <label style={fieldLabel}>
                Subject
                <input
                  aria-label="Ticket subject"
                  value={newSubject}
                  onChange={(e) => setNewSubject(e.target.value)}
                  placeholder="Concise issue summary"
                  style={input}
                />
              </label>
              <label style={fieldLabel}>
                Category
                <select
                  aria-label="Ticket category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  style={statusSelect}
                >
                  <option value="FUNDING">FUNDING</option>
                  <option value="TRANSFER">TRANSFER</option>
                  <option value="WALLET">WALLET</option>
                  <option value="CASH_IN">CASH_IN</option>
                  <option value="CASH_OUT">CASH_OUT</option>
                  <option value="CASH_TO_CASH">CASH_TO_CASH</option>
                  <option value="PROFILE">PROFILE</option>
                  <option value="PIN">PIN</option>
                  <option value="AUTHENTICATION">AUTHENTICATION</option>
                  <option value="AGENT_FUNDING">AGENT_FUNDING</option>
                  <option value="OUTLET">OUTLET</option>
                  <option value="TERMINAL">TERMINAL</option>
                  <option value="OTHER">OTHER</option>
                </select>
              </label>
              <label style={fieldLabel}>
                Priority
                <select
                  aria-label="Ticket priority"
                  value={newPriority}
                  onChange={(e) => setNewPriority(e.target.value)}
                  style={statusSelect}
                >
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </select>
              </label>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 10,
              }}
            >
              <label style={fieldLabel}>
                Customer UUID (optional)
                <input
                  aria-label="Target customer UUID"
                  value={newTargetCustomerId}
                  onChange={(e) => setNewTargetCustomerId(e.target.value)}
                  placeholder="Optional customer UUID"
                  style={input}
                />
              </label>
              <div>
                <label style={fieldLabel}>
                  Agent link
                  <select
                    value={linkAgent ? 'linked' : 'none'}
                    style={statusSelect}
                    disabled={creatingTicket}
                    onChange={(e) => {
                      setLinkAgent(e.target.value === 'linked');
                      setAgentTarget(null);
                    }}
                  >
                    <option value="none">No agent linked</option>
                    <option value="linked">Link an authorized agent</option>
                  </select>
                </label>
                {linkAgent && (
                  <ServicingTargetPicker
                    workflow="support"
                    value={agentTarget}
                    onChange={setAgentTarget}
                    disabled={creatingTicket}
                  />
                )}
              </div>
            </div>
            <label style={fieldLabel}>
              Description
              <textarea
                aria-label="Ticket description"
                rows={3}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Describe customer/agent report, references, and triage steps…"
                style={{ ...input, minHeight: 72 }}
              />
            </label>
            <div>
              <button
                type="submit"
                style={btn}
                disabled={creatingTicket || (linkAgent && !agentTarget)}
              >
                {creatingTicket ? 'Creating…' : 'Create support ticket'}
              </button>
            </div>
          </form>
        )}

        {summaryCounts && (
          <details className="mn-support-redesign__counts">
            <summary>Queue counts</summary>
            <div data-testid="support-ticket-kpis">
              <span>
                Total <strong>{summaryCounts.total}</strong>
              </span>
              <span>
                Open <strong>{summaryCounts.open}</strong>
              </span>
              <span>
                In progress <strong>{summaryCounts.inProgress}</strong>
              </span>
              <span>
                Unassigned <strong>{summaryCounts.unassigned}</strong>
              </span>
              <span>
                Critical / high <strong>{summaryCounts.criticalOrHigh}</strong>
              </span>
              <span>
                Resolved <strong>{summaryCounts.resolved}</strong>
              </span>
            </div>
          </details>
        )}

        <form
          className="mn-support-redesign__toolbar"
          role="search"
          aria-label="Support ticket queue"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedSearch(searchDraft.trim());
            setPage(1);
          }}
        >
          <label>
            Search tickets
            <input
              aria-label="Search tickets"
              placeholder="Subject, reference, or customer / Agent ID"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              style={input}
            />
          </label>
          <label>
            Status
            <select
              aria-label="Filter support queue by status"
              style={statusSelect}
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              <option value="OPEN">Open</option>
              <option value="IN_PROGRESS">In progress</option>
              <option value="RESOLVED">Resolved</option>
              <option value="CLOSED">Closed</option>
            </select>
          </label>
          <button type="submit" style={btn} disabled={loading}>
            Search
          </button>
          <button
            type="button"
            onClick={() => void fetchList()}
            style={smallBtn}
            disabled={loading}
          >
            Refresh
          </button>
          <span className="mn-support-redesign__scope" role="note">
            My permitted scope · enforced by the server
          </span>
        </form>

        <details className="mn-support-redesign__advanced">
          <summary>More queue filters</summary>
          <div className="mn-support-redesign__advanced-fields" style={filters}>
            <label>
              Priority
              <select
                aria-label="Filter by priority"
                style={statusSelect}
                value={priorityFilter}
                onChange={(event) => {
                  setPriorityFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All priorities</option>
                <option value="CRITICAL">CRITICAL</option>
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
            </label>
            <label>
              Category
              <select
                aria-label="Filter by category"
                style={statusSelect}
                value={categoryFilter}
                onChange={(event) => {
                  setCategoryFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                <option value="FUNDING">FUNDING</option>
                <option value="TRANSFER">TRANSFER</option>
                <option value="WALLET">WALLET</option>
                <option value="CASH_IN">CASH_IN</option>
                <option value="CASH_OUT">CASH_OUT</option>
                <option value="CASH_TO_CASH">CASH_TO_CASH</option>
                <option value="PROFILE">PROFILE</option>
                <option value="PIN">PIN</option>
                <option value="AUTHENTICATION">AUTHENTICATION</option>
                <option value="AGENT_FUNDING">AGENT_FUNDING</option>
                <option value="OUTLET">OUTLET</option>
                <option value="TERMINAL">TERMINAL</option>
                <option value="OTHER">OTHER</option>
              </select>
            </label>
            <label>
              Assignment
              <select
                aria-label="Filter by assignment"
                style={statusSelect}
                value={assignedFilter}
                onChange={(event) => {
                  setAssignedFilter(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All assignments</option>
                <option value="__UNASSIGNED__">Unassigned</option>
                <option value="__ME__">Assigned to me</option>
                <option value="__UNRESOLVED__">Unknown assignee</option>
              </select>
            </label>
            <label>
              Sort
              <select
                aria-label="Sort tickets"
                style={statusSelect}
                value={sortBy}
                onChange={(event) => {
                  setSortBy(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">Newest first</option>
                <option value="priority">Priority &amp; urgency</option>
                <option value="updated_at">Recently updated</option>
              </select>
            </label>
            <label>
              Agent ID
              <input
                aria-label="Filter by Agent ID"
                placeholder="Agent UUID"
                value={agentIdDraft}
                onChange={(event) => setAgentIdDraft(event.target.value)}
                style={input}
              />
            </label>
            <button
              type="button"
              style={smallBtn}
              disabled={loading}
              onClick={() => {
                setAppliedAgentFilter(agentIdDraft.trim());
                setPage(1);
              }}
            >
              Filter Agent
            </button>
            {appliedAgentFilter && (
              <button
                type="button"
                style={smallBtn}
                disabled={loading}
                onClick={() => {
                  setAgentIdDraft('');
                  setAppliedAgentFilter('');
                  setPage(1);
                }}
              >
                Clear Agent
              </button>
            )}
          </div>
        </details>
        {loading ? (
          <LoadingState
            label="Loading the authorized support queue…"
            retainedContext={
              <span>Current filters are retained while this scoped queue refreshes.</span>
            }
            rows={4}
          />
        ) : error ? (
          <ErrorState
            title="Support queue could not be loaded"
            description={error}
            onRetry={() => void fetchList()}
            retryLabel="Reload support queue"
          />
        ) : tickets.length === 0 ? (
          <EmptyState
            title="No support tickets match"
            description="The scoped queue read succeeded and returned no tickets for the current filters."
            appliedFilters={[
              ...(status ? [`Status: ${status}`] : []),
              ...(priorityFilter ? [`Priority: ${priorityFilter}`] : []),
              ...(categoryFilter ? [`Category: ${categoryFilter}`] : []),
              ...(assignedFilter ? [`Assignment: ${assignedFilter}`] : []),
              ...(appliedSearch ? ['Search term applied'] : []),
              ...(appliedAgentFilter ? ['Agent filter applied'] : []),
              ...(initialCustomerId ? ['Customer context applied'] : []),
            ]}
          />
        ) : (
          <ScrollRegion
            label="Support tickets"
            hint="Scroll horizontally to see all ticket columns."
          >
            <table className="mn-data-table" style={table}>
              <thead>
                <tr>
                  <th scope="col">Subject / reference</th>
                  <th scope="col">Customer / Agent</th>
                  <th scope="col">Priority</th>
                  <th scope="col">Status</th>
                  <th scope="col">Assigned</th>
                  <th scope="col">
                    <span className="mn-support-redesign__sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>
                      <strong className="mn-support-redesign__subject">
                        {ticket.subject?.trim() || 'Subject not recorded'}
                      </strong>
                      <span className="mn-support-redesign__reference">
                        {ticket.reference || `Ticket ${ticket.id.slice(0, 8)}…`}
                      </span>
                    </td>
                    <td>
                      {ticket.agentId ? (
                        <span className="mn-support-redesign__principal">
                          Agent <code title={ticket.agentId}>{ticket.agentId.slice(0, 8)}…</code>
                        </span>
                      ) : ticket.customerId ? (
                        <span className="mn-support-redesign__principal">
                          {ticket.customerName?.trim() ? (
                            <strong title={ticket.customerId}>{ticket.customerName.trim()}</strong>
                          ) : (
                            <>
                              Customer{' '}
                              <code title={ticket.customerId}>
                                {ticket.customerId.slice(0, 8)}…
                              </code>
                            </>
                          )}
                        </span>
                      ) : (
                        <span className="mn-support-redesign__muted">
                          No linked customer or Agent
                        </span>
                      )}
                    </td>
                    <td>
                      <span
                        className="mn-support-redesign__priority"
                        style={priorityBadge(ticket.priority)}
                      >
                        {ticket.priority || 'Not recorded'}
                      </span>
                    </td>
                    <td>
                      <span style={badge(ticket.status)}>{formatTicketStatus(ticket.status)}</span>
                    </td>
                    <td data-testid="ticket-owner">
                      {ticket.assigneeState === 'UNRESOLVED' ? (
                        <span style={badge('CLOSED')} title={ticket.assignedTo ?? undefined}>
                          Unknown assignee
                        </span>
                      ) : ticket.assignedTo ? (
                        ticket.assignedToName || 'Assigned'
                      ) : (
                        'Unassigned'
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        onClick={() => requestDetailExit(ticket)}
                        disabled={saving || Boolean(pendingExit)}
                        style={smallBtn}
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollRegion>
        )}
        {!loading && !error && (
          <div style={pager}>
            <span>
              Total {total} — Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              style={smallBtn}
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((current) => current + 1)}
              style={smallBtn}
            >
              Next
            </button>
          </div>
        )}
        <div className="mn-support-redesign__queue-note" role="note">
          <strong>Queue controls follow the API</strong>
          <span>
            Search and status are applied by the server across your permitted queue. Customer or
            Agent context filters narrow that scope; clear an active context filter to search the
            rest of the records you are allowed to see.
          </span>
        </div>
      </section>
      {detailLoading && <LoadingState label="Loading ticket…" rows={3} />}
      {!selected && detailErr && (
        <ErrorState title="Ticket could not be loaded" description={detailErr} />
      )}
      {selected && (
        <WorkspaceDrawer
          className="one-support-drawer"
          label="Support ticket detail"
          onDismiss={() => requestDetailExit('close')}
        >
          <div style={drawerHead}>
            <h2 ref={detailTitleRef} tabIndex={-1} className="mn-support-redesign__detail-title">
              Ticket {selected.reference || selected.id.slice(0, 8)}
            </h2>
            <button
              type="button"
              onClick={() => requestDetailExit('close')}
              disabled={saving || Boolean(pendingExit)}
              style={smallBtn}
            >
              Close
            </button>
          </div>
          <div style={drawerBody}>
            {pendingExit && (
              <div role="group" aria-label="Discard ticket changes" style={errBox}>
                <p>
                  Discard the local ticket draft, retry key and review lock? An unconfirmed action
                  may already have occurred. Independently inspect the ticket, message and audit
                  history before acting again.
                </p>
                <button
                  ref={keepDraftRef}
                  type="button"
                  style={smallBtn}
                  onClick={() => {
                    restoreExitFocus.current = true;
                    setPendingExit(null);
                  }}
                >
                  Keep editing
                </button>{' '}
                <button type="button" style={smallBtn} onClick={confirmDetailExit}>
                  Discard changes
                </button>
              </div>
            )}
            {!canChange && (
              <p role="note">
                This session is read-only. Ticket actions and messages are unavailable.
              </p>
            )}
            <div>
              <strong>Status:</strong> {plainWords(selected.status)}{' '}
              {selected.priority && <>· Priority {plainWords(selected.priority)}</>}{' '}
              {selected.category && <>· Category {plainWords(selected.category)}</>}
            </div>
            <div>
              <strong>Subject:</strong> {selected.subject || '—'}
            </div>
            {selected.description && (
              <div>
                <strong>Description:</strong>{' '}
                <span style={{ whiteSpace: 'pre-wrap' }}>{selected.description}</span>
              </div>
            )}
            <div>
              <strong>Principal:</strong>{' '}
              {selected.agentId ? (
                <span>
                  Agent <code>{selected.agentId}</code>{' '}
                  {onNavigateToAgent && (
                    <button
                      type="button"
                      style={smallBtn}
                      disabled={saving || Boolean(pendingExit)}
                      onClick={() => onNavigateToAgent(selected.agentId!)}
                    >
                      Open Agent Network
                    </button>
                  )}
                </span>
              ) : selected.customerId ? (
                <span>
                  {selected.customerName?.trim() ? (
                    <strong title={selected.customerId}>{selected.customerName.trim()}</strong>
                  ) : (
                    <>
                      Customer <code>{selected.customerId}</code>
                    </>
                  )}{' '}
                  {onNavigateToCustomer && (
                    <button
                      type="button"
                      style={smallBtn}
                      disabled={saving || Boolean(pendingExit)}
                      onClick={() => onNavigateToCustomer(selected.customerId!)}
                    >
                      Open Customer 360°
                    </button>
                  )}
                </span>
              ) : (
                '—'
              )}
            </div>
            <div>
              <strong>Assigned:</strong>{' '}
              {selected.assigneeState === 'UNRESOLVED' ? (
                <>
                  <span data-testid="assignee-unresolved">
                    Unknown assignee — this ticket points at a principal that no longer resolves to
                    an active operator
                  </span>{' '}
                  <code>{selected.assignedTo}</code>
                </>
              ) : selected.assignedTo ? (
                <span data-testid="assignee-name">
                  {selected.assignedToName || selected.assignedTo}
                </span>
              ) : (
                'unassigned'
              )}
            </div>
            {selected.assigneeState === 'UNRESOLVED' && (
              <div role="status" style={helpText}>
                Reassign this case to an active operator below so it stops sitting with a principal
                nobody can sign in as.
              </div>
            )}
            {selected.agentId &&
              (selected.category === 'PIN' || /pin/i.test(selected.subject ?? '')) && (
                <AgentTransactionPinSupportPanel
                  agentId={selected.agentId}
                  canManageSupport={canView}
                />
              )}
            {detailErr && (
              <div style={errBox} role="alert">
                {detailErr}
              </div>
            )}
            {msgRes && (
              <div style={successBox} role="status">
                {msgRes}
              </div>
            )}
            {receipt && (
              <div data-testid="support-result-receipt">
                <ResultReceipt
                  title={receipt.title}
                  description={receipt.description}
                  facts={receipt.facts}
                />
              </div>
            )}
            {needsReload && (
              <div role="status" style={helpText}>
                The last action may have occurred. Independently inspect the ticket, messages and
                available audit history before acting again. A fresh read or missing message cannot
                exclude a late commit; this review lock and any retry key are local and lost on
                confirmed exit or session change.
                <button
                  type="button"
                  disabled={detailLoading || messagesLoading || Boolean(pendingExit)}
                  onClick={() => void open(selected, true)}
                  style={smallBtn}
                >
                  Reload ticket and inspect
                </button>
                {reviewReady && (
                  <button
                    type="button"
                    disabled={
                      detailLoading ||
                      messagesLoading ||
                      Boolean(messagesError) ||
                      Boolean(pendingExit)
                    }
                    onClick={() => {
                      setNeedsReload(false);
                      setReviewReady(false);
                    }}
                  >
                    I reviewed the ticket and audit history
                  </button>
                )}
              </div>
            )}

            <form onSubmit={assignTicket} style={formRow} aria-label="Assign support ticket">
              <label style={fieldLabel}>
                Assign to
                <select
                  aria-label="Assign to operator"
                  disabled={
                    !canChange ||
                    saving ||
                    needsReload ||
                    Boolean(pendingExit) ||
                    Boolean(messageReview) ||
                    Boolean(statusReview) ||
                    staffLoading ||
                    assignableStaff.length === 0
                  }
                  value={assignedToInput}
                  onChange={(event) => setAssignedToInput(event.target.value)}
                  style={input}
                >
                  <option value="">
                    {staffLoading
                      ? 'Loading eligible staff…'
                      : assignableStaff.length === 0
                        ? 'No eligible staff available'
                        : 'Select an operator…'}
                  </option>
                  {principal?.principalId &&
                    !assignableStaff.some(
                      (member) => member.principalId === principal.principalId,
                    ) && <option value={principal.principalId}>You (this session)</option>}
                  {assignableStaff.map((member) => (
                    <option key={member.principalId} value={member.principalId}>
                      {member.displayName}
                      {member.roleKeys.length ? ` — ${member.roleKeys.join(', ')}` : ''}
                      {member.scopeLabel ? ` · ${member.scopeLabel}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              {canChange && principal?.principalId && (
                <button
                  type="button"
                  style={smallBtn}
                  disabled={
                    saving ||
                    needsReload ||
                    Boolean(pendingExit) ||
                    Boolean(messageAttempt) ||
                    Boolean(messageReview) ||
                    Boolean(statusReview) ||
                    selected.status === 'RESOLVED' ||
                    selected.status === 'CLOSED'
                  }
                  onClick={() => setAssignedToInput(principal.principalId)}
                >
                  Assign to me
                </button>
              )}
              <button
                type="submit"
                style={btn}
                disabled={
                  !canChange ||
                  saving ||
                  needsReload ||
                  Boolean(pendingExit) ||
                  Boolean(messageAttempt) ||
                  Boolean(messageReview) ||
                  Boolean(statusReview) ||
                  !assignedToInput.trim() ||
                  selected.status === 'RESOLVED' ||
                  selected.status === 'CLOSED'
                }
              >
                Assign Ticket
              </button>
            </form>
            <div style={helpText}>
              Choose an eligible operator — only staff with an active support-case permission inside
              your institution scope are listed. Assign to me takes the case yourself. The server
              rejects unknown, inactive or out-of-scope operators and leaves the ticket unchanged.
              Assigning an open ticket moves it to In progress. Resolved and closed tickets cannot
              be reassigned.
            </div>
            {staffErr && (
              <div role="alert" style={errBox}>
                {staffErr} Assign to me remains available.
              </div>
            )}

            <div style={actionRow}>
              <button
                type="button"
                onClick={() => void doStatus('IN_PROGRESS')}
                style={btn}
                disabled={
                  !canChange ||
                  saving ||
                  needsReload ||
                  Boolean(pendingExit) ||
                  Boolean(messageAttempt) ||
                  Boolean(messageReview) ||
                  Boolean(statusReview) ||
                  !ALLOWED_STATUS_TRANSITIONS[selected.status]?.includes('IN_PROGRESS')
                }
              >
                Mark In Progress
              </button>
              <button
                type="button"
                onClick={() => void doStatus('RESOLVED')}
                style={successBtn}
                disabled={
                  !canChange ||
                  saving ||
                  needsReload ||
                  Boolean(pendingExit) ||
                  Boolean(messageAttempt) ||
                  Boolean(messageReview) ||
                  Boolean(statusReview) ||
                  !ALLOWED_STATUS_TRANSITIONS[selected.status]?.includes('RESOLVED')
                }
              >
                Resolve
              </button>
              <button
                type="button"
                onClick={() => void doStatus('CLOSED')}
                style={dangerBtn}
                disabled={
                  !canChange ||
                  saving ||
                  needsReload ||
                  Boolean(pendingExit) ||
                  Boolean(messageAttempt) ||
                  Boolean(messageReview) ||
                  Boolean(statusReview) ||
                  !ALLOWED_STATUS_TRANSITIONS[selected.status]?.includes('CLOSED')
                }
              >
                Close
              </button>
            </div>
            {statusReview && (
              <div
                role="group"
                aria-label="Review status change before applying"
                data-testid="support-status-review"
                style={helpText}
              >
                <p>
                  <strong>
                    Review {statusReview === 'RESOLVED' ? 'resolution' : 'closure'} before applying
                  </strong>
                </p>
                <p>
                  Ticket {selected.reference || selected.id}: {selected.status} → {statusReview}.
                  Principal: {recipientLabel}
                  {recipientId ? (
                    <>
                      {' '}
                      <code>{recipientId}</code>
                    </>
                  ) : null}
                  . This changes the ticket status only — it sends no message to the {recipientKind}
                  , and no {statusReview === 'RESOLVED' ? 'resolution' : 'closure'} reason is
                  recorded by this action.
                  {statusReview === 'CLOSED' ? ' Closed tickets cannot receive new messages.' : ''}
                </p>
                <button
                  type="button"
                  style={smallBtn}
                  disabled={saving}
                  onClick={() => setStatusReview(null)}
                >
                  Cancel {statusReview === 'RESOLVED' ? 'resolution' : 'closure'}
                </button>{' '}
                <button
                  type="button"
                  style={statusReview === 'RESOLVED' ? successBtn : dangerBtn}
                  disabled={saving || needsReload || Boolean(pendingExit)}
                  onClick={() => void doStatus(statusReview)}
                >
                  Confirm {statusReview === 'RESOLVED' ? 'resolution' : 'close'}
                </button>
              </div>
            )}

            <section style={messageSection} aria-label="Ticket messages">
              <div style={messagesHeader}>
                <strong>Message history</strong>
                <button
                  type="button"
                  onClick={() => void fetchMessages(selected.id)}
                  style={smallBtn}
                  disabled={messagesLoading}
                >
                  {messagesLoading ? 'Loading…' : 'Refresh messages'}
                </button>
              </div>
              {messagesError && (
                <ErrorState
                  title="Message history could not be loaded"
                  description={messagesError}
                />
              )}
              {messagesLoading ? (
                <LoadingState label="Loading message history…" rows={2} />
              ) : messagesError ? null : messages.length === 0 ? (
                <EmptyState
                  title="No messages on this ticket."
                  description="The message-history read succeeded and returned no messages for this ticket. A failed read is shown as an error above, never as an empty history."
                />
              ) : (
                <div style={messageList}>
                  {messages.map((message) => (
                    <article key={message.id} style={messageItem}>
                      <div style={messageMeta}>
                        <strong>
                          {message.authorType === 'PRIVILEGED'
                            ? 'MonieNaija staff'
                            : plainWords(message.authorType)}
                        </strong>{' '}
                        · {message.createdAt ? new Date(message.createdAt).toLocaleString() : '—'}
                        <span style={messageVisibility(message.isInternal)}>
                          {message.isInternal ? 'Internal' : recipientVisibleLabel}
                        </span>
                      </div>
                      <p style={messageBody}>{message.body}</p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {messageAttempt && needsReload && !saving && (
              <div data-testid="support-message-uncertain">
                <UncertainWriteState
                  requestReference={messageAttempt.key}
                  attemptedAction={`${messageAttempt.isInternal ? 'Internal note' : `${recipientVisibleLabel} message`} on ticket ${selected.reference || selected.id}`}
                  onReconcile={
                    detailLoading || messagesLoading || pendingExit
                      ? undefined
                      : () => void open(selected, true)
                  }
                  reconcileLabel="Reload ticket and inspect history"
                />
              </div>
            )}
            {messageAttempt && !saving && (
              <div role="status" style={helpText}>
                Message outcome is not confirmed. Reload and inspect history. Retrying the same
                message uses the same request key for up to 24 hours; history alone cannot prove
                non-delivery, and leaving this workspace loses the key.
              </div>
            )}
            {messageAttempt && !saving && !needsReload && !detailLoading && !pendingExit && (
              <div>
                {!confirmAbandonMessage ? (
                  <button
                    type="button"
                    style={smallBtn}
                    onClick={() => setConfirmAbandonMessage(true)}
                  >
                    Abandon unconfirmed message
                  </button>
                ) : (
                  <div role="group" aria-label="Abandon unconfirmed message">
                    <p>
                      The message may already exist. Have you inspected the history? Abandoning
                      removes the retry key.
                    </p>
                    <button
                      type="button"
                      style={smallBtn}
                      onClick={() => setConfirmAbandonMessage(false)}
                    >
                      Keep retry key
                    </button>{' '}
                    <button
                      type="button"
                      style={smallBtn}
                      onClick={() => {
                        setMessageAttempt(null);
                        setMsgBody('');
                        setIsInternalNote(false);
                        setConfirmAbandonMessage(false);
                      }}
                    >
                      Abandon message
                    </button>
                  </div>
                )}
              </div>
            )}
            <form
              onSubmit={addMessage}
              style={formRow}
              aria-label={
                isInternalNote ? 'Add internal note' : `Add ${recipientKind}-visible message`
              }
            >
              <input
                disabled={
                  !canChange ||
                  saving ||
                  needsReload ||
                  Boolean(pendingExit) ||
                  Boolean(messageAttempt) ||
                  Boolean(messageReview) ||
                  Boolean(statusReview)
                }
                aria-label="Message"
                maxLength={4000}
                value={msgBody}
                onChange={(event) => setMsgBody(event.target.value)}
                placeholder={
                  isInternalNote ? 'Add internal note…' : `Add ${recipientKind}-visible message…`
                }
                style={input}
              />
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 12,
                  color: 'var(--mn-text-secondary, #52655f)',
                  whiteSpace: 'nowrap',
                }}
              >
                <input
                  type="checkbox"
                  disabled={
                    !canChange ||
                    saving ||
                    needsReload ||
                    Boolean(pendingExit) ||
                    Boolean(messageAttempt) ||
                    Boolean(messageReview) ||
                    Boolean(statusReview)
                  }
                  aria-label="Internal operator note"
                  checked={isInternalNote}
                  onChange={(event) => setIsInternalNote(event.target.checked)}
                />
                Internal note
              </label>
              {/*
                Approved frame S02. The frame's hard rule is that an internal note is "never sent
                as a reply", and the pack requires the two modes to be visually distinct rather
                than distinguished only by a small checkbox. The request already carries
                `isInternal` and the message list already styles the two differently; what was
                missing is that the operator composing the text is told, at the point of writing,
                which mode they are in and what it means for who can read it.
              */}
              {isInternalNote ? (
                <p className="mn-cfg__note" role="note" style={{ flexBasis: '100%' }}>
                  <strong>Internal note</strong>
                  <span>
                    Visible to operators only — never sent to the {recipientKind}, and not a reply.
                    Untick to write a {recipientKind}-visible message instead.
                  </span>
                </p>
              ) : (
                <p className="mn-cfg__note" role="note" style={{ flexBasis: '100%' }}>
                  <strong>{recipientVisibleLabel} reply</strong>
                  <span>
                    The {recipientKind} will be able to read this. Use an internal note for anything
                    about the investigation they should not see.
                  </span>
                </p>
              )}
              <button
                type="submit"
                style={btn}
                disabled={
                  !canChange ||
                  saving ||
                  needsReload ||
                  Boolean(pendingExit) ||
                  !msgBody.trim() ||
                  selected.status === 'CLOSED' ||
                  confirmAbandonMessage ||
                  Boolean(messageReview) ||
                  Boolean(statusReview) ||
                  detailLoading ||
                  messagesLoading ||
                  Boolean(messagesError)
                }
              >
                Send
              </button>
            </form>
            {messageReview && (
              <div
                role="group"
                aria-label="Review message before sending"
                data-testid="support-message-review"
                style={helpText}
              >
                <p>
                  <strong>Review before sending</strong>
                </p>
                <p>
                  {messageReview.isInternal ? (
                    <>
                      Internal note on ticket {selected.reference || selected.id} — visible to
                      operators only, never sent to the {recipientKind}.
                    </>
                  ) : (
                    <>
                      {recipientVisibleLabel} message to {recipientLabel}
                      {recipientId ? (
                        <>
                          {' '}
                          <code>{recipientId}</code>
                        </>
                      ) : null}{' '}
                      on ticket {selected.reference || selected.id} — the {recipientKind} will be
                      able to read it.
                    </>
                  )}{' '}
                  Nothing has been sent yet.
                </p>
                <blockquote style={{ whiteSpace: 'pre-wrap', margin: '8px 0' }}>
                  {messageReview.body}
                </blockquote>
                <button
                  type="button"
                  style={smallBtn}
                  disabled={saving}
                  onClick={() => setMessageReview(null)}
                >
                  Back to editing
                </button>{' '}
                <button
                  type="button"
                  style={btn}
                  disabled={saving || needsReload || Boolean(pendingExit)}
                  onClick={(event) => void addMessage(event as unknown as React.FormEvent)}
                >
                  Confirm send
                </button>
              </div>
            )}
            {selected.status === 'CLOSED' && (
              <div style={helpText}>Closed tickets cannot receive new messages.</div>
            )}
          </div>
        </WorkspaceDrawer>
      )}
    </div>
  );
};

const wrap: React.CSSProperties = { padding: 'clamp(16px, 3vw, 32px)', maxWidth: 1200 };
const h2: React.CSSProperties = { margin: '0 0 8px', color: 'var(--mn-nav-surface-deep, #082f23)' };
const sub: React.CSSProperties = {
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 13,
  marginBottom: 16,
};
const filters: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 12,
  marginBottom: 16,
  alignItems: 'center',
};
const statusSelect: React.CSSProperties = {
  minHeight: 40,
  padding: '7px 10px',
  border: '1px solid var(--mn-border-control, #6d817a)',
  borderRadius: 8,
  background: '#fff',
  color: 'var(--mn-text-primary, #132b25)',
};
const contextNote: React.CSSProperties = {
  ...filters,
  background: 'var(--mn-surface-canvas, #f5f8f6)',
  padding: 8,
  borderRadius: 6,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  fontSize: 12,
};
const btn: React.CSSProperties = {
  minHeight: 40,
  padding: '8px 14px',
  borderRadius: 8,
  border: '1px solid var(--mn-border-control, #6d817a)',
  background: '#fff',
  color: 'var(--mn-action-primary, #0b624a)',
  font: 'inherit',
  fontWeight: 700,
  cursor: 'pointer',
};
const smallBtn: React.CSSProperties = {
  minHeight: 40,
  padding: '8px 12px',
  borderRadius: 8,
  border: '1px solid var(--mn-border-control, #6d817a)',
  background: '#fff',
  color: 'var(--mn-action-primary, #0b624a)',
  cursor: 'pointer',
  fontSize: 13,
  fontWeight: 700,
};
const dangerBtn: React.CSSProperties = {
  ...smallBtn,
  background: '#FEF2F2',
  borderColor: '#FCA5A5',
};
const successBtn: React.CSSProperties = {
  ...smallBtn,
  background: '#ECFDF5',
  borderColor: '#6EE7B7',
};
const table: React.CSSProperties = {
  width: '100%',
  minWidth: 680,
  borderCollapse: 'collapse',
  background: '#fff',
  borderRadius: 8,
  overflow: 'hidden',
};
const badge = (value: string): React.CSSProperties => ({
  padding: '2px 8px',
  borderRadius: 12,
  fontSize: 11,
  fontWeight: 700,
  background:
    value === 'OPEN'
      ? '#FFF7ED'
      : value === 'IN_PROGRESS'
        ? '#EFF6FF'
        : value === 'RESOLVED'
          ? '#ECFDF5'
          : 'var(--mn-surface-sunken, #eef3f0)',
  color: 'var(--mn-text-primary, #132b25)',
});
const formatTicketStatus = (status: string) =>
  status
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^\w/u, (letter) => letter.toUpperCase());
const priorityBadge = (priority?: string): React.CSSProperties => {
  const tones: Record<string, { background: string; color: string }> = {
    CRITICAL: { background: '#fef2f2', color: '#991b1b' },
    HIGH: { background: '#fff7ed', color: '#92400e' },
    MEDIUM: { background: '#f1f5f9', color: '#475569' },
    LOW: { background: '#ecfdf5', color: '#166534' },
  };
  return (
    tones[priority?.toUpperCase() ?? ''] ?? {
      background: '#f1f5f9',
      color: '#475569',
    }
  );
};
const errBox: React.CSSProperties = {
  background: '#FEF2F2',
  border: '1px solid #FCA5A5',
  color: '#991B1B',
  padding: 10,
  borderRadius: 6,
  marginBottom: 12,
  fontSize: 13,
};
const successBox: React.CSSProperties = {
  background: '#ECFDF5',
  border: '1px solid #6EE7B7',
  color: '#065F46',
  padding: 10,
  borderRadius: 6,
  marginBottom: 12,
  fontSize: 13,
};
const pager: React.CSSProperties = {
  marginTop: 12,
  display: 'flex',
  gap: 8,
  alignItems: 'center',
  fontSize: 13,
  color: 'var(--mn-text-secondary, #52655f)',
};
const drawer: React.CSSProperties = {
  marginTop: 16,
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  borderRadius: 8,
  background: '#fff',
  overflow: 'hidden',
};
const drawerHead: React.CSSProperties = {
  padding: 12,
  background: 'var(--mn-surface-canvas, #f5f8f6)',
  borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
};
const drawerBody: React.CSSProperties = {
  padding: 16,
  display: 'flex',
  flexDirection: 'column',
  gap: 12,
  fontSize: 13,
};
const actionRow: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap' };
const mono: React.CSSProperties = { fontFamily: 'monospace', fontSize: 12 };
const input: React.CSSProperties = {
  flex: 1,
  minHeight: 40,
  boxSizing: 'border-box',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--mn-border-control, #6d817a)',
  minWidth: 180,
  maxWidth: '100%',
};
const formRow: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  marginTop: 8,
  alignItems: 'end',
};
const fieldLabel: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 5,
  flex: 1,
  minWidth: 220,
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 12,
};
const helpText: React.CSSProperties = {
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 11,
  marginTop: -6,
};
const messageSection: React.CSSProperties = {
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  borderRadius: 6,
  padding: 12,
  background: '#FCFCFD',
};
const messagesHeader: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: 10,
};
const messageList: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  maxHeight: 360,
  overflowY: 'auto',
};
const messageItem: React.CSSProperties = {
  padding: 10,
  background: '#fff',
  border: '1px solid var(--mn-border-subtle, #dde7e2)',
  borderRadius: 6,
};
const messageMeta: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: 5,
  color: 'var(--mn-text-secondary, #52655f)',
  fontSize: 11,
};
const messageVisibility = (internal: boolean): React.CSSProperties => ({
  marginLeft: 'auto',
  padding: '2px 6px',
  borderRadius: 8,
  background: internal ? 'var(--mn-status-warning-bg, #fff3d9)' : '#ECFDF5',
  color: internal ? '#92400E' : '#065F46',
  fontWeight: 600,
});
const messageBody: React.CSSProperties = {
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  margin: '8px 0 0',
  color: 'var(--mn-text-primary, #132b25)',
  lineHeight: 1.5,
};
