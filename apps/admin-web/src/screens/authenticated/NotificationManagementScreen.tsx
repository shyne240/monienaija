import { shortReference } from '../../utils/short-reference';
import { RecordNumber } from '../../components/RecordNumber';
import './operational-surfaces.css';
import './notification-redesign.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NotificationTemplateWorkspace } from '../../components/NotificationTemplateWorkspace';
import { classifyTestSendError, classifyTestSendResponse } from './notification-test-send-outcome';
import { describeDeliveryOutcome } from './notification-delivery-outcome';
import {
  CHANGE_REVIEW_NOTE,
  activationAside,
  basedOnLine,
  changeResultRows,
  changeStages,
  gateComparisonRows,
  reopenTarget,
  templateComparisonRows,
} from './notification-change-review';
import type { NotificationDeliveryDetailView } from '../../services/notification-delivery-detail';
import { NotificationAudienceStatus } from './NotificationAudienceStatus';
import { ProviderConfigurationWorkspace } from '../../components/ProviderConfigurationWorkspace';
import { Alert, Button, Field, PageHeader } from '../../design-system/primitives';
import { WorkspaceDrawer } from '../../design-system/WorkspaceDrawer';
import './commercial-config.css';
import {
  BASELINE_CODE_EVENT_CATALOGUE,
  BASELINE_CODE_TEMPLATES,
  deriveNotificationPermissions,
  effectiveConfiguredChannels,
  getNotificationConfigurationSnapshot,
  isUuidString,
  ManagedNotificationChannel,
  NotificationConfigurationTarget,
  NotificationChangeRequestRecord,
  NotificationDeliveryPage,
  NotificationDeliveryRecord,
  NotificationEventCatalogueItem,
  NotificationOutboxReceiptPage,
  NotificationProviderStatus,
  NotificationTemplateVersion,
  SECURITY_LOCKED_EVENT_TYPES,
  validateTestSendRequest,
  validateTriggerConfigurationChange,
} from '../../services/notification-domain';
import {
  ControlledTestSendOutcome,
  LiveDiagnosticsSummary,
  NotificationManagementApi,
  SafeRuntimeConfiguration,
} from '../../services/notification-management-api';
import { ApiError } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { lagosDateTime } from '../../utils/display-time';
import { RecordPicker } from '../../components/RecordPicker';
import { plainWords } from '../../utils/plain-words';

export type NotificationAdminTab =
  | 'overview'
  | 'events'
  | 'smsTemplates'
  | 'emailTemplates'
  | 'approvals'
  | 'providers'
  | 'deliveries'
  | 'testSend'
  | 'providerConfig'
  | 'audiences';

interface TabDefinition {
  key: NotificationAdminTab;
  label: string;
}

function RecordedRequester({
  principalId,
  currentPrincipalId,
}: {
  principalId: string;
  currentPrincipalId: string;
}): React.ReactElement {
  const isCurrent = Boolean(currentPrincipalId && currentPrincipalId === principalId);
  return (
    <span data-testid="recorded-requester" style={{ display: 'block', fontSize: 12 }}>
      {isCurrent ? 'By you' : 'By another member of staff'}
      {principalId && (
        <details data-testid="recorded-requester-diagnostics" style={{ marginTop: 2 }}>
          <summary style={{ cursor: 'pointer' }}>More details</summary>
          <div style={{ fontSize: 11 }}>
            Done by: <code>{<RecordNumber value={principalId} />}</code>
          </div>
        </details>
      )}
    </span>
  );
}

function canEditConfigurationTarget(
  event: NotificationEventCatalogueItem,
  target: NotificationConfigurationTarget,
): boolean {
  const snapshot = getNotificationConfigurationSnapshot(event, target);
  return Boolean(snapshot && !snapshot.locked);
}

function describePendingConfigurationChange(record: NotificationChangeRequestRecord): string {
  const desired =
    record.channel === 'EVENT'
      ? record.proposedEventEnabled
      : record.channel === 'SMS'
        ? record.proposedSmsEnabled
        : record.channel === 'EMAIL'
          ? record.proposedEmailEnabled
          : undefined;
  const target =
    typeof desired === 'boolean'
      ? `${record.channel}: ${desired ? 'enable' : 'disable'}`
      : record.channel;
  const status =
    record.status === 'APPROVED'
      ? 'Approved, but we could not confirm it is in use'
      : 'Waiting for approval';
  return `${target} — ${status}`;
}

const TABS: readonly TabDefinition[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'events', label: 'When we send' },
  { key: 'smsTemplates', label: 'SMS wording' },
  { key: 'emailTemplates', label: 'Email wording' },
  { key: 'approvals', label: 'Changes to approve' },
  { key: 'providers', label: 'Senders' },
  { key: 'deliveries', label: 'Sent messages' },
  { key: 'audiences', label: 'Who gets it' },
  { key: 'testSend', label: 'Send a test' },
  { key: 'providerConfig', label: 'Change the sender' },
];

/**
 * Top-level navigation follows the approved N01 hierarchy (8 sections). Grouped sections keep
 * every existing internal tab key, panel and permission gate; they open through a sub-navigation.
 */
interface TopTabDefinition {
  key: string;
  label: string;
  members: readonly NotificationAdminTab[];
}
const TOP_TABS: readonly TopTabDefinition[] = [
  { key: 'overview', label: 'Overview', members: ['overview'] },
  { key: 'events', label: 'When we send', members: ['events'] },
  { key: 'smsTemplates', label: 'SMS', members: ['smsTemplates'] },
  { key: 'emailTemplates', label: 'Email', members: ['emailTemplates'] },
  { key: 'approvals', label: 'Approvals', members: ['approvals'] },
  { key: 'providers', label: 'Senders', members: ['providers', 'providerConfig'] },
  { key: 'deliveries', label: 'Sent messages', members: ['deliveries'] },
  { key: 'sendMessage', label: 'Send message', members: ['audiences', 'testSend'] },
];
const SUB_TAB_LABELS: Partial<Record<NotificationAdminTab, string>> = {
  providers: 'Is it working?',
  providerConfig: 'Change the sender',
  audiences: 'Who gets it',
  testSend: 'Send a test',
};

export const NotificationManagementScreen: React.FC<{
  initialTab?: NotificationAdminTab;
  onNotificationGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = (props) => {
  const { principal, sessionId } = useAuthStore();
  const contextKey = JSON.stringify([
    sessionId,
    principal?.principalId,
    principal?.sessionId,
    principal?.type,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.customerAccess,
    principal?.readOnlyPrincipal,
  ]);
  return <NotificationManagementWorkspace key={contextKey} {...props} />;
};
const NotificationManagementWorkspace: React.FC<{
  initialTab?: NotificationAdminTab;
  onNotificationGuardChange?: (guarded: boolean, busy: boolean) => void;
}> = ({ initialTab = 'overview', onNotificationGuardChange }) => {
  const { principal } = useAuthStore();
  const permissions = useMemo(() => deriveNotificationPermissions(principal), [principal]);
  const currentPrincipalId = principal?.principalId ?? '';
  // Mirror the registry's existing maker policy for this control. The server remains
  // authoritative for all authorization, MFA, read-only and maker-checker decisions.
  const isWorkforcePrincipal = principal?.type === 'OPERATOR' || principal?.type === 'PRIVILEGED';
  const canProposeTriggerChange = Boolean(
    isWorkforcePrincipal &&
    principal?.roles.includes('SUPER_ADMIN') &&
    principal.scopes.includes('notification.view_deliveries') &&
    principal.customerAccess === 'NONE' &&
    !principal.readOnlyPrincipal &&
    permissions.hasMfaAssurance,
  );
  const hasNotificationCheckerIdentity = Boolean(
    isWorkforcePrincipal &&
    permissions.canUseWorkforceApprovalEndpoint &&
    principal?.customerAccess === 'NONE' &&
    !principal?.readOnlyPrincipal,
  );

  const visibleTabs = useMemo(
    () =>
      TABS.filter(
        (tabItem) => tabItem.key !== 'providerConfig' || permissions.canViewProviderConfig,
      ),
    [permissions.canViewProviderConfig],
  );

  const topTabs = useMemo(() => {
    const visibleKeys = new Set<NotificationAdminTab>(visibleTabs.map((tab) => tab.key));
    return TOP_TABS.map((top) => ({
      ...top,
      members: top.members.filter((key) => visibleKeys.has(key)),
    })).filter((top) => top.members.length > 0);
  }, [visibleTabs]);

  const [templateGuards, setTemplateGuards] = useState({
    SMS: { guarded: false, busy: false },
    EMAIL: { guarded: false, busy: false },
  });
  const reportTemplateGuard = useCallback(
    (channel: ManagedNotificationChannel, guarded: boolean, busy: boolean) => {
      setTemplateGuards((previous) =>
        previous[channel].guarded === guarded && previous[channel].busy === busy
          ? previous
          : { ...previous, [channel]: { guarded, busy } },
      );
    },
    [],
  );
  const [providerGuard, setProviderGuard] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerReviewRequired, setProviderReviewRequired] = useState(false);
  const reportProviderGuard = useCallback(
    (guarded: boolean, busy: boolean, reviewRequired: boolean) => {
      setProviderGuard(guarded);
      setProviderBusy(busy);
      setProviderReviewRequired(reviewRequired);
    },
    [],
  );
  const templateGuard = templateGuards.SMS.guarded || templateGuards.EMAIL.guarded;
  const templateBusy = templateGuards.SMS.busy || templateGuards.EMAIL.busy;

  const [activeTab, setActiveTab] = useState<NotificationAdminTab>(
    initialTab === 'providerConfig' && !permissions.canViewProviderConfig ? 'overview' : initialTab,
  );
  const activeTabRef = useRef<NotificationAdminTab>(activeTab);
  activeTabRef.current = activeTab;
  const activeTopTab = topTabs.find((top) => top.members.includes(activeTab)) ?? topTabs[0];
  const activeSubTabs = activeTopTab && activeTopTab.members.length > 1 ? activeTopTab.members : [];
  const activeSendMessageTarget: NotificationAdminTab =
    (topTabs.find((t) => t.key === 'sendMessage')?.members[0] as
      NotificationAdminTab | undefined) ?? 'audiences';
  const [templateJump, setTemplateJump] = useState<{
    channel: ManagedNotificationChannel;
    eventType: string;
    sequence: number;
  } | null>(null);
  const templateJumpSequence = useRef(0);
  const [visitedProvider, setVisitedProvider] = useState(initialTab === 'providerConfig');
  const [visitedTemplates, setVisitedTemplates] = useState({
    SMS: initialTab === 'smsTemplates',
    EMAIL: initialTab === 'emailTemplates',
  });
  useEffect(() => {
    if (activeTab === 'providerConfig') setVisitedProvider(true);
    if (activeTab === 'smsTemplates')
      setVisitedTemplates((previous) => (previous.SMS ? previous : { ...previous, SMS: true }));
    if (activeTab === 'emailTemplates')
      setVisitedTemplates((previous) => (previous.EMAIL ? previous : { ...previous, EMAIL: true }));
  }, [activeTab]);

  // Core data & boundary state
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [events, setEvents] = useState<NotificationEventCatalogueItem[]>(
    BASELINE_CODE_EVENT_CATALOGUE,
  );
  const [eventsSource, setEventsSource] = useState<'LOADING' | 'LIVE' | 'OFFLINE_REFERENCE'>(
    'LOADING',
  );
  const [eventsBlockedMsg, setEventsBlockedMsg] = useState<string>('');
  const [templates, setTemplates] =
    useState<NotificationTemplateVersion[]>(BASELINE_CODE_TEMPLATES);
  const [loadedTemplateChannels, setLoadedTemplateChannels] = useState<{
    SMS: boolean;
    EMAIL: boolean;
  }>({ SMS: false, EMAIL: false });
  const loadedTemplateChannelsRef = useRef<{ SMS: boolean; EMAIL: boolean }>({
    SMS: false,
    EMAIL: false,
  });
  const [templateBlocked, setTemplateBlocked] = useState({ SMS: '', EMAIL: '' });
  const [templateErrors, setTemplateErrors] = useState({ SMS: '', EMAIL: '' });
  const templateGenerations = useRef({ SMS: 0, EMAIL: 0 });
  const refreshGeneration = useRef(0);
  useEffect(
    () => () => {
      templateGenerations.current.SMS++;
      templateGenerations.current.EMAIL++;
      refreshGeneration.current++;
    },
    [],
  );
  const [providerStatus, setProviderStatus] = useState<NotificationProviderStatus | null>(null);
  const [providerBlockedMsg, setProviderBlockedMsg] = useState<string>('');
  const [runtimeConfig, setRuntimeConfig] = useState<SafeRuntimeConfiguration | null>(null);
  const [diagnostics, setDiagnostics] = useState<LiveDiagnosticsSummary | null>(null);
  const [outboxRows, setOutboxRows] = useState<Array<Record<string, unknown>> | null>(null);
  const [changeRequests, setChangeRequests] = useState<NotificationChangeRequestRecord[]>([]);
  const [sessionSubmittedChanges, setSessionSubmittedChanges] = useState<
    NotificationChangeRequestRecord[]
  >([]);
  const [changeRequestsBlockedMsg, setChangeRequestsBlockedMsg] = useState<string>('');
  const [auditRows, setAuditRows] = useState<Array<Record<string, unknown>>>([]);
  const [auditFailedCategories, setAuditFailedCategories] = useState<string[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditUnavailable, setAuditUnavailable] = useState(false);
  const [globalLoadErrors, setGlobalLoadErrors] = useState<Record<string, string>>({});

  // Event Catalogue & Trigger Edit State (Capability 2)
  const [eventSearch, setEventSearch] = useState<string>('');
  const [eventClassFilter, setEventClassFilter] = useState<string>('ALL');
  const [eventGovernanceFilter, setEventGovernanceFilter] = useState<string>('ALL');
  const [inspectedEvent, setInspectedEvent] = useState<NotificationEventCatalogueItem | null>(null);
  useEffect(() => {
    if (activeTab !== 'events') setInspectedEvent(null);
  }, [activeTab]);
  const [editingTriggerEvent, setEditingTriggerEvent] =
    useState<NotificationEventCatalogueItem | null>(null);
  const triggerDrawerRef = useRef<HTMLElement>(null);
  const triggerOriginRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (editingTriggerEvent) triggerDrawerRef.current?.focus();
  }, [editingTriggerEvent]);
  const [draftEventEnabled, setDraftEventEnabled] = useState<boolean>(false);
  const [draftSmsEnabled, setDraftSmsEnabled] = useState<boolean>(true);
  const [draftEmailEnabled, setDraftEmailEnabled] = useState<boolean>(false);
  const [triggerReason, setTriggerReason] = useState<string>('');
  const [triggerValidationErrors, setTriggerValidationErrors] = useState<string[]>([]);
  const [triggerFeedback, setTriggerFeedback] = useState<{
    kind: 'success' | 'blocked' | 'error';
    message: string;
  } | null>(null);
  const [isSavingTrigger, setIsSavingTrigger] = useState<boolean>(false);
  const triggerInFlight = useRef(false);
  const [triggerReview, setTriggerReview] = useState<{
    eventType: string;
    channel: NotificationConfigurationTarget;
  } | null>(null);
  const triggerDirty = Boolean(
    editingTriggerEvent &&
    (triggerReason.trim() ||
      draftEventEnabled !== (editingTriggerEvent.eventEnabled ?? false) ||
      draftSmsEnabled !== (editingTriggerEvent.smsEnabled ?? false) ||
      draftEmailEnabled !== (editingTriggerEvent.emailEnabled ?? false)),
  );

  // Approvals & Governance State (Capability 8)
  const [checkerApprovalId, setCheckerApprovalId] = useState<string>('');
  const [checkerComment, setCheckerComment] = useState<string>('');
  const [checkerFeedback, setCheckerFeedback] = useState<{
    kind: 'success' | 'blocked' | 'error';
    message: string;
  } | null>(null);
  const [isSubmittingChecker, setIsSubmittingChecker] = useState<boolean>(false);
  const [decidingChangeId, setDecidingChangeId] = useState<string | null>(null);
  const [executingApprovalId, setExecutingApprovalId] = useState<string | null>(null);
  const [queueDecisionComment, setQueueDecisionComment] = useState<string>('');
  const [queueSearch, setQueueSearch] = useState('');
  const [queueStatus, setQueueStatus] = useState('ALL');
  const [reviewedChange, setReviewedChange] = useState<NotificationChangeRequestRecord | null>(
    null,
  );
  const [queueNeedsRefresh, setQueueNeedsRefresh] = useState(false);
  const [queueReviewLoaded, setQueueReviewLoaded] = useState(false);
  const reviewRef = useRef<HTMLElement | null>(null);
  const reviewOrigin = useRef<HTMLButtonElement | null>(null);
  const checkerBusyRef = useRef(false);
  const checkerUncertaintyVersion = useRef(0);

  const markCheckerUncertain = () => {
    checkerUncertaintyVersion.current++;
    setQueueReviewLoaded(false);
    setQueueNeedsRefresh(true);
  };

  // Deliveries, Retries & Outbox Receipts State (Capability 10)
  const [deliveryPageData, setDeliveryPageData] = useState<NotificationDeliveryPage | null>(null);
  const [deliveryLoading, setDeliveryLoading] = useState<boolean>(false);
  const [deliveryError, setDeliveryError] = useState<string>('');
  const [deliveryFilterError, setDeliveryFilterError] = useState<string>('');
  const deliveryReadGeneration = useRef(0);
  const outboxReadGeneration = useRef(0);
  const [deliveryChannelBlockedMsg, setDeliveryChannelBlockedMsg] = useState<string>('');
  const [deliveryPage, setDeliveryPage] = useState<number>(1);
  const [deliveryLimit, setDeliveryLimit] = useState<number>(20);
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterChannel, setFilterChannel] = useState<string>('');
  const [filterRecipientType, setFilterRecipientType] = useState<string>('');
  const [filterEventType, setFilterEventType] = useState<string>('');
  const [filterRecipientId, setFilterRecipientId] = useState<string>('');
  const [appliedFilters, setAppliedFilters] = useState<{
    status: string;
    channel: string;
    recipientType: string;
    eventType: string;
    recipientId: string;
  }>({ status: '', channel: '', recipientType: '', eventType: '', recipientId: '' });
  const [selectedDelivery, setSelectedDelivery] = useState<NotificationDeliveryRecord | null>(null);
  const [deliveryDetail, setDeliveryDetail] = useState<
    | { id: string; state: 'loading' }
    | { id: string; state: 'live'; data: NotificationDeliveryDetailView }
    | { id: string; state: 'unavailable'; message: string }
    | null
  >(null);

  // Attempt history is read from the authorised detail endpoint for the selected delivery.
  // A response for an earlier selection is discarded.
  useEffect(() => {
    const id = selectedDelivery?.id;
    if (!id) {
      setDeliveryDetail(null);
      return;
    }
    let cancelled = false;
    setDeliveryDetail({ id, state: 'loading' });
    NotificationManagementApi.getDeliveryDetail(id).then((result) => {
      if (cancelled) return;
      if (result.status === 'LIVE') {
        setDeliveryDetail({ id, state: 'live', data: result.data });
      } else {
        setDeliveryDetail({ id, state: 'unavailable', message: result.message });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [selectedDelivery?.id]);
  const [outboxReceiptPageData, setOutboxReceiptPageData] =
    useState<NotificationOutboxReceiptPage | null>(null);
  const [outboxReceiptLoading, setOutboxReceiptLoading] = useState<boolean>(false);
  const [outboxReceiptError, setOutboxReceiptError] = useState<string>('');
  const [outboxReceiptBlockedMsg, setOutboxReceiptBlockedMsg] = useState<string>('');
  const [outboxReceiptPage, setOutboxReceiptPage] = useState<number>(1);
  const [outboxReceiptStatusFilter, setOutboxReceiptStatusFilter] = useState<string>('');

  // Controlled Test-Send State (Capability 11 — fixed connectivity probe contract)
  const [testChannel, setTestChannel] = useState<ManagedNotificationChannel>('SMS');
  const [testDestination, setTestDestination] = useState<string>('');
  const [testWorkforceConfirmed, setTestWorkforceConfirmed] = useState<boolean>(false);
  const [testValidationErrors, setTestValidationErrors] = useState<string[]>([]);
  const [testOutcome, setTestOutcome] = useState<ControlledTestSendOutcome | null>(null);
  const [testBlockedMsg, setTestBlockedMsg] = useState<string>('');
  const [testError, setTestError] = useState<string>('');
  const [isSendingTest, setIsSendingTest] = useState<boolean>(false);

  const [probeReview, setProbeReview] = useState<ManagedNotificationChannel | null>(null);
  const probeReviewRef = useRef<ManagedNotificationChannel | null>(null);
  const probeInFlight = useRef(false);
  const [probeBusy, setProbeBusy] = useState(false);
  const beginProbe = useCallback(() => {
    if (
      !permissions.canTestSend ||
      providerBusy ||
      providerReviewRequired ||
      probeInFlight.current ||
      probeReviewRef.current
    )
      return false;
    probeInFlight.current = true;
    setProbeBusy(true);
    return true;
  }, [permissions.canTestSend, providerBusy, providerReviewRequired]);
  const finishProbe = useCallback((channel: ManagedNotificationChannel, uncertain: boolean) => {
    if (uncertain) {
      probeReviewRef.current = channel;
      setProbeReview(channel);
    }
    probeInFlight.current = false;
    setProbeBusy(false);
  }, []);
  const checkerBusy = isSubmittingChecker || Boolean(decidingChangeId || executingApprovalId);
  const notificationGuard =
    templateGuard ||
    providerGuard ||
    Boolean(testDestination.trim() || testWorkforceConfirmed || probeReview || probeBusy) ||
    triggerDirty ||
    Boolean(triggerReview) ||
    isSavingTrigger ||
    Boolean(
      checkerApprovalId.trim() ||
      checkerComment.trim() ||
      queueDecisionComment.trim() ||
      queueNeedsRefresh ||
      checkerBusy,
    );
  const notificationBusy =
    templateBusy || providerBusy || checkerBusy || isSavingTrigger || probeBusy;
  useEffect(() => {
    onNotificationGuardChange?.(notificationGuard, notificationBusy);
  }, [onNotificationGuardChange, notificationGuard, notificationBusy]);
  useEffect(() => {
    if (!notificationGuard) return;
    const guard = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [notificationGuard]);

  const fetchDeliveries = useCallback(
    async (preserveInspector = false) => {
      if (!permissions.canViewDeliveries) return;
      const generation = ++deliveryReadGeneration.current;
      setDeliveryLoading(true);
      setDeliveryPageData(null);
      if (!preserveInspector) setSelectedDelivery(null);
      setDeliveryError('');
      setDeliveryChannelBlockedMsg('');
      try {
        const res = await NotificationManagementApi.listDeliveries({
          page: deliveryPage,
          limit: deliveryLimit,
          status: appliedFilters.status || undefined,
          channel: appliedFilters.channel || undefined,
          recipientType: appliedFilters.recipientType || undefined,
          eventType: appliedFilters.eventType || undefined,
          recipientId: appliedFilters.recipientId || undefined,
        });
        if (generation !== deliveryReadGeneration.current) return;
        if (res.status === 'BLOCKED') {
          setDeliveryChannelBlockedMsg(res.message);
          setDeliveryPageData(null);
        } else {
          setDeliveryPageData(res.data);
        }
      } catch (err: any) {
        if (generation !== deliveryReadGeneration.current) return;
        setDeliveryPageData(null);
        setDeliveryError(err?.message || 'The sent messages could not be loaded.');
      } finally {
        if (generation === deliveryReadGeneration.current) setDeliveryLoading(false);
      }
    },
    [permissions.canViewDeliveries, deliveryPage, deliveryLimit, appliedFilters],
  );

  const fetchOutboxReceipts = useCallback(async () => {
    if (!permissions.canViewDeliveries) return;
    const generation = ++outboxReadGeneration.current;
    setOutboxReceiptLoading(true);
    setOutboxReceiptPageData(null);
    setOutboxReceiptError('');
    setOutboxReceiptBlockedMsg('');
    try {
      const res = await NotificationManagementApi.listOutboxReceipts({
        page: outboxReceiptPage,
        limit: 20,
        status: outboxReceiptStatusFilter ? (outboxReceiptStatusFilter as any) : undefined,
      });
      if (generation !== outboxReadGeneration.current) return;
      if (res.status === 'BLOCKED') {
        setOutboxReceiptBlockedMsg(res.message);
        setOutboxReceiptPageData(null);
      } else {
        setOutboxReceiptPageData(res.data);
      }
    } catch (err: any) {
      if (generation !== outboxReadGeneration.current) return;
      setOutboxReceiptPageData(null);
      setOutboxReceiptError(err?.message || 'The list of messages could not be loaded.');
    } finally {
      if (generation === outboxReadGeneration.current) setOutboxReceiptLoading(false);
    }
  }, [permissions.canViewDeliveries, outboxReceiptPage, outboxReceiptStatusFilter]);

  const fetchTemplatesForChannel = useCallback(
    async (
      channel: ManagedNotificationChannel,
      catalogueEvents: NotificationEventCatalogueItem[],
      force = false,
    ) => {
      if (!permissions.canViewCatalogue) return;
      if (!force && loadedTemplateChannelsRef.current[channel]) return;

      const generation = ++templateGenerations.current[channel];
      setTemplateErrors((prev) => ({ ...prev, [channel]: '' }));
      setTemplateBlocked((prev) => ({ ...prev, [channel]: '' }));
      const editableEventTypes = catalogueEvents
        .filter(
          (item) =>
            item.templateEditable &&
            item.deliveryClass !== 'SECURITY' &&
            !SECURITY_LOCKED_EVENT_TYPES.has(item.eventType) &&
            // Only ask for a channel's templates when the event actually has that channel.
            // customer.staff_message is SMS-only; an EMAIL request for it is refused by the API.
            (channel === 'SMS' ? item.smsEnabled !== undefined : item.emailEnabled !== undefined),
        )
        .map((item) => item.eventType);

      try {
        if (editableEventTypes.length === 0)
          throw new Error('There are no messages here that you can change.');
        const res = await NotificationManagementApi.listTemplates({
          channel,
          includeHistory: true,
          editableEventTypes,
        });
        if (generation !== templateGenerations.current[channel]) return;
        if (res.status === 'BLOCKED') {
          setTemplateBlocked((prev) => ({ ...prev, [channel]: res.message }));
          loadedTemplateChannelsRef.current = {
            ...loadedTemplateChannelsRef.current,
            [channel]: true,
          };
          setLoadedTemplateChannels((prev) => ({ ...prev, [channel]: true }));
        } else {
          const normalized = res.data.map((row) => ({
            ...row,
            sourceOrigin: row.sourceOrigin ?? ('DATABASE' as const),
          }));
          setTemplates((prev) => [
            ...prev.filter((item) => item.channel !== channel),
            ...(normalized.length > 0
              ? normalized
              : BASELINE_CODE_TEMPLATES.filter((item) => item.channel === channel)),
          ]);
          loadedTemplateChannelsRef.current = {
            ...loadedTemplateChannelsRef.current,
            [channel]: true,
          };
          setLoadedTemplateChannels((prev) => ({ ...prev, [channel]: true }));
        }
      } catch (err: any) {
        if (generation !== templateGenerations.current[channel]) return;
        setTemplateErrors((prev) => ({
          ...prev,
          [channel]: err?.message || `The ${plainWords(channel)} wording could not be loaded`,
        }));
        loadedTemplateChannelsRef.current = {
          ...loadedTemplateChannelsRef.current,
          [channel]: true,
        };
        setLoadedTemplateChannels((prev) => ({ ...prev, [channel]: true }));
      }
    },
    [permissions.canViewCatalogue],
  );

  const fetchAllReadSurfaces = useCallback(async () => {
    if (!permissions.canAccessModule) {
      setLoadingInitial(false);
      return;
    }

    const generation = ++refreshGeneration.current;
    const uncertaintyAtStart = checkerUncertaintyVersion.current;
    templateGenerations.current.SMS++;
    templateGenerations.current.EMAIL++;
    setTemplateErrors({ SMS: '', EMAIL: '' });
    setTemplateBlocked({ SMS: '', EMAIL: '' });
    setLoadingInitial(true);
    setInspectedEvent(null);
    if (permissions.canViewCatalogue) {
      setEventsSource('LOADING');
      setEventsBlockedMsg('');
    }
    if (permissions.canViewProviderStatus) {
      setProviderStatus(null);
      setProviderBlockedMsg('');
    }
    setDiagnostics(null);
    setRuntimeConfig(null);
    setOutboxRows(null);
    if (permissions.canViewAudit) {
      setAuditLoading(true);
      setAuditRows([]);
      setAuditFailedCategories([]);
      setAuditUnavailable(false);
    }
    if (reviewRef.current?.contains(document.activeElement))
      document.getElementById('notification-approval-queue')?.focus();
    setReviewedChange(null);
    setGlobalLoadErrors({});
    loadedTemplateChannelsRef.current = { SMS: false, EMAIL: false };
    setLoadedTemplateChannels({ SMS: false, EMAIL: false });

    const tasks: Promise<void>[] = [];
    let resolvedEvents: NotificationEventCatalogueItem[] = BASELINE_CODE_EVENT_CATALOGUE;

    if (permissions.canViewCatalogue) {
      tasks.push(
        NotificationManagementApi.listEvents()
          .then((res) => {
            if (generation !== refreshGeneration.current) return;
            if (res.status === 'BLOCKED') {
              setEventsBlockedMsg(res.message);
              setEventsSource('OFFLINE_REFERENCE');
              setEvents(BASELINE_CODE_EVENT_CATALOGUE);
              resolvedEvents = BASELINE_CODE_EVENT_CATALOGUE;
            } else {
              setEventsBlockedMsg('');
              if (res.data.length > 0) {
                setEventsSource('LIVE');
                setEvents(res.data);
                resolvedEvents = res.data;
              } else {
                setEventsSource('OFFLINE_REFERENCE');
                setEvents(BASELINE_CODE_EVENT_CATALOGUE);
                resolvedEvents = BASELINE_CODE_EVENT_CATALOGUE;
              }
            }
          })
          .catch((err: any) => {
            if (generation !== refreshGeneration.current) return;
            setEventsSource('OFFLINE_REFERENCE');
            setEvents(BASELINE_CODE_EVENT_CATALOGUE);
            setGlobalLoadErrors((prev) => ({
              ...prev,
              events: err?.message || 'The messages could not be loaded',
            }));
          }),
      );
    }

    if (permissions.canViewProviderStatus) {
      tasks.push(
        NotificationManagementApi.getProviderStatus()
          .then((res) => {
            if (generation !== refreshGeneration.current) return;
            if (res.status === 'BLOCKED') {
              setProviderBlockedMsg(res.message);
              setProviderStatus(null);
            } else {
              setProviderBlockedMsg('');
              setProviderStatus(res.data);
            }
          })
          .catch((err: any) => {
            if (generation !== refreshGeneration.current) return;
            setProviderStatus(null);
            setGlobalLoadErrors((prev) => ({
              ...prev,
              providerStatus: err?.message || 'The SMS and email settings could not be loaded',
            }));
          }),
      );
    }

    if (permissions.canViewDiagnostics) {
      tasks.push(
        NotificationManagementApi.getDiagnostics()
          .then((value) => {
            if (generation === refreshGeneration.current) setDiagnostics(value);
          })
          .catch((err: any) => {
            if (generation !== refreshGeneration.current) return;
            setDiagnostics(null);
            setGlobalLoadErrors((prev) => ({
              ...prev,
              diagnostics: err?.message || 'Not available',
            }));
          }),
      );

      tasks.push(
        NotificationManagementApi.getSafeRuntimeConfig()
          .then((value) => {
            if (generation === refreshGeneration.current) setRuntimeConfig(value);
          })
          .catch(() => {
            // Non-fatal auxiliary metadata gated strictly by diagnostics.view
          }),
      );
    }

    if (permissions.canViewOutbox) {
      tasks.push(
        NotificationManagementApi.getOutboxEvents(25)
          .then((value) => {
            if (generation === refreshGeneration.current) setOutboxRows(value);
          })
          .catch((err: any) => {
            if (generation !== refreshGeneration.current) return;
            setOutboxRows(null);
            setGlobalLoadErrors((prev) => ({
              ...prev,
              outbox: err?.message || 'Queue not available',
            }));
          }),
      );
    }

    if (
      permissions.canViewCatalogue ||
      permissions.canApproveTemplates ||
      permissions.canApproveConfiguration
    ) {
      tasks.push(
        NotificationManagementApi.listChangeRequests()
          .then((res) => {
            if (generation !== refreshGeneration.current) return;
            if (res.status === 'BLOCKED') {
              setChangeRequestsBlockedMsg(res.message);
              setChangeRequests([]);
            } else {
              setChangeRequestsBlockedMsg('');
              setChangeRequests(res.data);
              if (uncertaintyAtStart === checkerUncertaintyVersion.current)
                setQueueReviewLoaded(true);
              // Configuration receipts bridge submission to the next authoritative
              // queue load; don't continue presenting omitted/old statuses as current.
              setSessionSubmittedChanges((prev) =>
                prev.filter((item) => item.changeType !== 'EVENT_TRIGGER_CONFIG'),
              );
            }
          })
          .catch((err: any) => {
            if (generation !== refreshGeneration.current) return;
            setGlobalLoadErrors((prev) => ({
              ...prev,
              changeRequests: err?.message || 'The changes could not be loaded',
            }));
          }),
      );
    }

    if (permissions.canViewAudit) {
      tasks.push(
        NotificationManagementApi.listNotificationGovernanceAudit(20)
          .then((value) => {
            if (generation !== refreshGeneration.current) return;
            setAuditRows(value.rows);
            setAuditFailedCategories(value.failedCategories);
            setAuditUnavailable(value.failedCategories.length === 4);
            setAuditLoading(false);
          })
          .catch(() => {
            if (generation !== refreshGeneration.current) return;
            setAuditRows([]);
            setAuditUnavailable(true);
            setAuditLoading(false);
          }),
      );
    }

    await Promise.all(tasks);
    if (generation !== refreshGeneration.current) return;
    if (
      permissions.canViewCatalogue &&
      (activeTabRef.current === 'smsTemplates' || activeTabRef.current === 'emailTemplates')
    ) {
      await fetchTemplatesForChannel(
        activeTabRef.current === 'smsTemplates' ? 'SMS' : 'EMAIL',
        resolvedEvents,
        true,
      );
    }
    if (generation === refreshGeneration.current) setLoadingInitial(false);
  }, [permissions, fetchTemplatesForChannel]);

  useEffect(() => {
    void fetchAllReadSurfaces();
  }, [fetchAllReadSurfaces]);

  useEffect(() => {
    if (!permissions.canAccessModule || !permissions.canViewCatalogue || loadingInitial) return;
    if (activeTab === 'smsTemplates' && !loadedTemplateChannels.SMS) {
      void fetchTemplatesForChannel('SMS', events);
    } else if (activeTab === 'emailTemplates' && !loadedTemplateChannels.EMAIL) {
      void fetchTemplatesForChannel('EMAIL', events);
    }
  }, [
    activeTab,
    events,
    loadingInitial,
    loadedTemplateChannels.SMS,
    loadedTemplateChannels.EMAIL,
    permissions.canAccessModule,
    permissions.canViewCatalogue,
    fetchTemplatesForChannel,
  ]);

  useEffect(() => {
    if (permissions.canAccessModule && permissions.canViewDeliveries) {
      void fetchDeliveries();
    }
    return () => {
      deliveryReadGeneration.current += 1;
    };
  }, [permissions.canAccessModule, permissions.canViewDeliveries, fetchDeliveries]);

  useEffect(() => {
    if (
      permissions.canAccessModule &&
      permissions.canViewDeliveries &&
      (activeTab === 'deliveries' || activeTab === 'overview')
    ) {
      void fetchOutboxReceipts();
    }
    return () => {
      outboxReadGeneration.current += 1;
    };
  }, [permissions.canAccessModule, permissions.canViewDeliveries, activeTab, fetchOutboxReceipts]);

  // Derived Overview Metrics (explicitly scoped to the loaded page slice vs total matching count)
  const deliveryRows = deliveryPageData?.data ?? [];
  const deliverySummary = useMemo(() => {
    let sent = 0;
    let failed = 0;
    let dead = 0;
    let unknown = 0;
    let skipped = 0;
    let pending = 0;
    let retried = 0;
    for (const row of deliveryRows) {
      if (row.status === 'SENT') sent += 1;
      else if (row.status === 'FAILED') failed += 1;
      else if (row.status === 'DEAD') dead += 1;
      else if (row.status === 'UNKNOWN') unknown += 1;
      else if (row.status === 'SKIPPED') skipped += 1;
      else if (row.status === 'PENDING') pending += 1;
      if (Number(row.attempts) > 1) retried += 1;
    }
    return {
      totalAllPages: deliveryPageData?.total ?? 0,
      loadedPageCount: deliveryRows.length,
      sent,
      failed,
      dead,
      unknown,
      skipped,
      pending,
      retried,
    };
  }, [deliveryRows, deliveryPageData?.total]);

  const eventStats = useMemo(() => {
    const security = events.filter((e) => e.deliveryClass === 'SECURITY').length;
    const transactional = events.filter((e) => e.deliveryClass === 'TRANSACTIONAL').length;
    const informational = events.filter((e) => e.deliveryClass === 'INFORMATIONAL').length;
    const eligibleToggle = events.filter(
      (event) =>
        !event.toggleLocked &&
        (['EVENT', 'SMS', 'EMAIL'] as const).some((target) =>
          canEditConfigurationTarget(event, target),
        ),
    ).length;
    const ordinary = events.filter((event) => event.deliveryClass !== 'SECURITY');
    const smsEnabledCount = ordinary.filter(
      (event) => event.eventEnabled === true && event.smsEnabled === true,
    ).length;
    const emailEnabledCount = ordinary.filter(
      (event) => event.eventEnabled === true && event.emailEnabled === true,
    ).length;
    const smsKnownCount = ordinary.filter(
      (event) =>
        event.eventEnabled === false ||
        (event.eventEnabled === true && typeof event.smsEnabled === 'boolean'),
    ).length;
    const emailKnownCount = ordinary.filter(
      (event) =>
        event.eventEnabled === false ||
        (event.eventEnabled === true && typeof event.emailEnabled === 'boolean'),
    ).length;
    return {
      total: events.length,
      security,
      transactional,
      informational,
      eligibleToggle,
      smsEnabledCount,
      emailEnabledCount,
      smsKnownCount,
      emailKnownCount,
    };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    return events.filter((item) => {
      if (
        q &&
        !item.eventType.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (eventClassFilter !== 'ALL' && item.deliveryClass !== eventClassFilter) {
        return false;
      }
      if (
        eventGovernanceFilter === 'ELIGIBLE' &&
        (eventsSource !== 'LIVE' ||
          item.toggleLocked ||
          !(['EVENT', 'SMS', 'EMAIL'] as const).some((target) =>
            canEditConfigurationTarget(item, target),
          ))
      ) {
        return false;
      }
      if (eventGovernanceFilter === 'LOCKED' && !item.toggleLocked) return false;
      return true;
    });
  }, [events, eventsSource, eventSearch, eventClassFilter, eventGovernanceFilter]);

  const combinedChangeRequests = useMemo(() => {
    const seen = new Set(changeRequests.map((item) => item.id));
    const extras = sessionSubmittedChanges.filter((item) => !seen.has(item.id));
    return [...extras, ...changeRequests];
  }, [changeRequests, sessionSubmittedChanges]);
  const filteredChangeRequests = useMemo(() => {
    const search = queueSearch.trim().toLowerCase();
    return combinedChangeRequests.filter(
      (item) =>
        (queueStatus === 'ALL' || item.status === queueStatus) &&
        (!search ||
          [
            item.approvalId,
            item.id,
            item.eventType,
            item.channel,
            item.requestedBy,
            item.summary,
          ].some((value) => value?.toLowerCase().includes(search))),
    );
  }, [combinedChangeRequests, queueSearch, queueStatus]);
  useEffect(() => {
    if (reviewedChange) reviewRef.current?.focus();
  }, [reviewedChange]);
  const closeChangeInspection = () => {
    setReviewedChange(null);
    if (reviewOrigin.current?.isConnected) reviewOrigin.current.focus();
    else document.getElementById('notification-approval-queue')?.focus();
  };
  const pendingConfigurationByEvent = useMemo(() => {
    const grouped = new Map<string, NotificationChangeRequestRecord[]>();
    for (const request of combinedChangeRequests) {
      if (
        request.changeType !== 'EVENT_TRIGGER_CONFIG' ||
        (request.status !== 'PENDING_APPROVAL' && request.status !== 'APPROVED')
      )
        continue;
      const pending = grouped.get(request.eventType) ?? [];
      pending.push(request);
      grouped.set(request.eventType, pending);
    }
    return grouped;
  }, [combinedChangeRequests]);
  const pendingStatusWarning = loadingInitial
    ? 'Refreshing. What you see may be old.'
    : changeRequestsBlockedMsg || globalLoadErrors.changeRequests
      ? 'We could not refresh. What you see may be old.'
      : '';

  const emailChannelBlocked = Boolean(
    providerBlockedMsg || (providerStatus !== null && !providerStatus.email.channelEnabledInSchema),
  );

  // Handlers — Event Trigger Configuration (Capability 2)
  const openTriggerConfigDrawer = (eventItem: NotificationEventCatalogueItem) => {
    if (
      !canProposeTriggerChange ||
      eventsSource !== 'LIVE' ||
      loadingInitial ||
      triggerInFlight.current
    )
      return;
    if (
      editingTriggerEvent &&
      triggerDirty &&
      !window.confirm('Leave this message? What you changed will be lost.')
    )
      return;
    setEditingTriggerEvent(eventItem);
    setDraftEventEnabled(eventItem.eventEnabled ?? false);
    setDraftSmsEnabled(eventItem.smsEnabled ?? false);
    setDraftEmailEnabled(eventItem.emailEnabled ?? false);
    setTriggerReason('');
    setTriggerValidationErrors([]);
    setTriggerFeedback(null);
  };

  const handleSubmitTriggerConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !canProposeTriggerChange ||
      !editingTriggerEvent ||
      eventsSource !== 'LIVE' ||
      loadingInitial ||
      isSavingTrigger ||
      triggerInFlight.current ||
      triggerReview
    )
      return;

    setTriggerValidationErrors([]);
    setTriggerFeedback(null);
    const errors = validateTriggerConfigurationChange({
      event: editingTriggerEvent,
      eventEnabled: draftEventEnabled,
      smsEnabled: draftSmsEnabled,
      emailEnabled: draftEmailEnabled,
      reason: triggerReason,
    });
    if (errors.length > 0) {
      setTriggerValidationErrors(errors);
      return;
    }

    const desired: Array<{ channel: NotificationConfigurationTarget; enabled: boolean }> = [
      { channel: 'EVENT', enabled: draftEventEnabled },
      { channel: 'SMS', enabled: draftSmsEnabled },
      { channel: 'EMAIL', enabled: draftEmailEnabled },
    ];
    // Never submit untouched targets, and never replace the maker's snapshot version
    // with a later fetch: that could silently overwrite another administrator's work.
    const changes = desired.flatMap((target) => {
      const snapshot = getNotificationConfigurationSnapshot(editingTriggerEvent, target.channel);
      return snapshot && !snapshot.locked && snapshot.enabled !== target.enabled
        ? [{ ...target, expectedVersion: snapshot.version, previous: snapshot.enabled }]
        : [];
    });
    const created: Array<{ channel: NotificationConfigurationTarget; approvalId: string }> = [];
    let failure: { kind: 'blocked' | 'error'; message: string } | null = null;
    triggerInFlight.current = true;
    setIsSavingTrigger(true);
    try {
      for (const change of changes) {
        try {
          const result = await NotificationManagementApi.submitEventConfigurationChange(
            editingTriggerEvent.eventType,
            {
              channel: change.channel,
              enabled: change.enabled,
              expectedVersion: change.expectedVersion,
              reason: triggerReason.trim(),
            },
          );
          if (result.status === 'BLOCKED') {
            setTriggerReview({ eventType: editingTriggerEvent.eventType, channel: change.channel });
            failure = { kind: 'blocked', message: `${change.channel}: ${result.message}` };
            break;
          }
          const approvalId = result.data.approvalId;
          if (!approvalId || result.data.status !== 'PENDING_APPROVAL' || !result.data.updatedAt) {
            setTriggerReview({ eventType: editingTriggerEvent.eventType, channel: change.channel });
            failure = {
              kind: 'error',
              message: `We could not confirm ${plainWords(change.channel)} was sent. Look under Approvals before you try again.`,
            };
            break;
          }
          created.push({ channel: change.channel, approvalId });
          setSessionSubmittedChanges((prev) => [
            {
              id: approvalId,
              approvalId,
              changeType: 'EVENT_TRIGGER_CONFIG',
              eventType: editingTriggerEvent.eventType,
              channel: change.channel,
              summary: triggerReason.trim(),
              status: 'PENDING_APPROVAL',
              requestedBy: result.data.requestedBy ?? currentPrincipalId,
              requestedAt: result.data.updatedAt ?? new Date().toISOString(),
              proposedEventEnabled: change.channel === 'EVENT' ? change.enabled : undefined,
              proposedSmsEnabled: change.channel === 'SMS' ? change.enabled : undefined,
              proposedEmailEnabled: change.channel === 'EMAIL' ? change.enabled : undefined,
            },
            ...prev,
          ]);
          // A later target can fail independently. Reset only successful drafts so a
          // retry does not automatically create duplicate proposals for those targets.
          if (change.channel === 'EVENT') setDraftEventEnabled(change.previous);
          else if (change.channel === 'SMS') setDraftSmsEnabled(change.previous);
          else setDraftEmailEnabled(change.previous);
        } catch (err: unknown) {
          const status = err instanceof ApiError ? err.status : undefined;
          const detail = err instanceof Error ? err.message : '';
          if (status !== 400 && status !== 403 && status !== 422)
            setTriggerReview({ eventType: editingTriggerEvent.eventType, channel: change.channel });
          const message =
            status === 409
              ? `${plainWords(change.channel)} was changed by someone else while you had it open. Close it, press Refresh and look again.`
              : status === 403
                ? `Your role cannot do this for ${plainWords(change.channel)}: ${detail || 'Your role cannot ask for this change.'}`
                : status === 400 || status === 422
                  ? `${plainWords(change.channel)} was refused: ${detail || 'That is not correct.'}`
                  : `We could not confirm ${plainWords(change.channel)} was sent${detail ? `: ${detail}` : '.'} Look under Approvals before you try again.`;
          failure = { kind: 'error', message };
          break;
        }
      }

      const receipts =
        created.length > 0
          ? `Sent ${created.length} change${created.length === 1 ? '' : 's'} for approval: ${created.map((item) => `${item.channel}=${item.approvalId}`).join(', ')}.`
          : '';
      if (failure) {
        setTriggerFeedback({
          kind: failure.kind,
          message: `${receipts}${failure.message} The rest were not sent. Nothing changes until it is approved and put into use.`,
        });
      } else {
        setTriggerFeedback({
          kind: 'success',
          message: `${receipts}Nothing changes until each one is approved and put into use.`,
        });
        setTriggerReason('');
      }
    } finally {
      triggerInFlight.current = false;
      setIsSavingTrigger(false);
    }
  };

  // Handlers — Approvals & Governance (Capability 8)
  const handleQueueDecision = async (
    record: NotificationChangeRequestRecord,
    decision: 'approve' | 'reject',
  ) => {
    const canDecide =
      record.changeType === 'EVENT_TRIGGER_CONFIG'
        ? permissions.canApproveConfiguration
        : permissions.canApproveTemplates;
    if (
      !canDecide ||
      !hasNotificationCheckerIdentity ||
      !permissions.hasMfaAssurance ||
      checkerBusyRef.current ||
      record.status !== 'PENDING_APPROVAL' ||
      loadingInitial ||
      queueNeedsRefresh ||
      changeRequestsBlockedMsg ||
      globalLoadErrors.changeRequests ||
      !changeRequests.some((item) => item.id === record.id && item.status === 'PENDING_APPROVAL')
    )
      return;

    if (record.requestedBy === currentPrincipalId) {
      setCheckerFeedback({
        kind: 'error',
        message: 'You cannot approve your own request.',
      });
      return;
    }
    if (decision === 'reject' && queueDecisionComment.trim().length < 5) {
      setCheckerFeedback({
        kind: 'error',
        message: 'Say why you refuse, in at least 5 letters.',
      });
      return;
    }

    const targetApprovalId = record.approvalId ?? record.id;
    checkerBusyRef.current = true;
    setDecidingChangeId(record.id);
    setCheckerFeedback(null);
    try {
      const res = await NotificationManagementApi.decideNotificationChangeRequest(
        targetApprovalId,
        decision,
        queueDecisionComment.trim(),
      );
      if (res.status === 'BLOCKED') {
        markCheckerUncertain();
        setCheckerFeedback({
          kind: 'blocked',
          message: `${res.message} We could not confirm it. Check before you try again.`,
        });
      } else {
        const status = res.data.status;
        if (status === 'APPROVED') markCheckerUncertain();
        setCheckerFeedback({
          kind: status === 'APPROVED' ? 'error' : 'success',
          message:
            res.data.message ?? `${shortReference(targetApprovalId)}: ${plainWords(status)}.`,
        });
        const updateReceipt = (
          item: NotificationChangeRequestRecord,
        ): NotificationChangeRequestRecord =>
          item.id === record.id ? { ...item, status, decidedBy: currentPrincipalId } : item;
        setSessionSubmittedChanges((prev) => prev.map(updateReceipt));
        setChangeRequests((prev) => prev.map(updateReceipt));
        setQueueDecisionComment('');
        await fetchAllReadSurfaces();
      }
    } catch (err: any) {
      markCheckerUncertain();
      setCheckerFeedback({
        kind: 'error',
        message: err?.message || `That did not work: ${plainWords(decision)}.`,
      });
    } finally {
      checkerBusyRef.current = false;
      setDecidingChangeId(null);
    }
  };

  const handleExecuteApprovedChange = async (
    approvalId: string,
    requestedBy?: string,
    rowId?: string,
  ) => {
    if (
      (!permissions.canApproveTemplates && !permissions.canApproveConfiguration) ||
      !hasNotificationCheckerIdentity ||
      !permissions.hasMfaAssurance
    ) {
      return;
    }
    if (!isUuidString(approvalId)) {
      setCheckerFeedback({
        kind: 'error',
        message: 'Choose an approved change first.',
      });
      return;
    }
    if (requestedBy && requestedBy === currentPrincipalId) {
      setCheckerFeedback({
        kind: 'error',
        message: 'The person who asked cannot put it into use.',
      });
      return;
    }
    if (
      checkerBusyRef.current ||
      queueNeedsRefresh ||
      (rowId &&
        (loadingInitial ||
          queueNeedsRefresh ||
          changeRequestsBlockedMsg ||
          globalLoadErrors.changeRequests ||
          !changeRequests.some((item) => item.id === rowId && item.status === 'APPROVED')))
    )
      return;

    checkerBusyRef.current = true;
    const trackingKey = rowId ?? approvalId.trim();
    setExecutingApprovalId(trackingKey);
    setCheckerFeedback(null);
    try {
      const res = await NotificationManagementApi.executeApprovedNotificationChange(
        approvalId.trim(),
      );
      if (res.status === 'BLOCKED') {
        markCheckerUncertain();
        setCheckerFeedback({
          kind: 'blocked',
          message: `${res.message} We could not confirm it. Check before you try again.`,
        });
      } else {
        setCheckerFeedback({
          kind: 'success',
          message: res.data.message ?? `The change to ${approvalId.trim()} is now in use.`,
        });
        setCheckerApprovalId('');
        await fetchAllReadSurfaces();
      }
    } catch (err: any) {
      markCheckerUncertain();
      setCheckerFeedback({
        kind: 'error',
        message: err?.message || 'The approved change could not be put into use.',
      });
    } finally {
      checkerBusyRef.current = false;
      setExecutingApprovalId(null);
    }
  };

  const handleWorkforceApprovalSubmit = async (decision: 'approve' | 'reject') => {
    if (
      !permissions.canUseWorkforceApprovalEndpoint ||
      !hasNotificationCheckerIdentity ||
      !permissions.hasMfaAssurance ||
      checkerBusyRef.current ||
      queueNeedsRefresh
    )
      return;
    if (!isUuidString(checkerApprovalId)) {
      setCheckerFeedback({
        kind: 'error',
        message: 'Choose a request first.',
      });
      return;
    }
    if (decision === 'reject' && checkerComment.trim().length < 5) {
      setCheckerFeedback({
        kind: 'error',
        message: 'Say why you refuse, in at least 5 letters.',
      });
      return;
    }

    const trimmedApprovalId = checkerApprovalId.trim();
    checkerBusyRef.current = true;
    setIsSubmittingChecker(true);
    setCheckerFeedback(null);
    try {
      await NotificationManagementApi.decideWorkforceApproval(
        trimmedApprovalId,
        decision,
        checkerComment,
      );
      setCheckerFeedback({
        kind: 'success',
        message:
          decision === 'approve' ? `Approved. Now press “Put into use” to apply it.` : `Refused.`,
      });
      if (decision === 'reject') {
        setCheckerApprovalId('');
      }
      setCheckerComment('');
      await fetchAllReadSurfaces();
    } catch (err: any) {
      markCheckerUncertain();
      setCheckerFeedback({
        kind: 'error',
        message: err?.message || `That could not be done: ${plainWords(decision)}.`,
      });
    } finally {
      checkerBusyRef.current = false;
      setIsSubmittingChecker(false);
    }
  };

  // Handlers — Deliveries Filtering & Retry (Capability 10)
  const handleApplyDeliveryFilters = (e: React.FormEvent) => {
    e.preventDefault();
    setDeliveryFilterError('');
    if (filterRecipientId.trim() && !isUuidString(filterRecipientId)) {
      setDeliveryFilterError('Choose a person from the list.');
      return;
    }
    if (filterEventType.trim().length > 180) {
      setDeliveryFilterError('That is too long.');
      return;
    }
    setDeliveryPage(1);
    setAppliedFilters({
      status: filterStatus,
      channel: filterChannel,
      recipientType: filterRecipientType,
      eventType: filterEventType.trim(),
      recipientId: filterRecipientId.trim(),
    });
  };

  // Handlers — Controlled Test-Send (Capability 11 — fixed connectivity probe)
  const handleTestSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permissions.canTestSend || probeInFlight.current || probeReviewRef.current) return;

    setTestValidationErrors([]);
    setTestError('');
    setTestBlockedMsg('');
    setTestOutcome(null);

    const { errors, normalizedDestination } = validateTestSendRequest({
      channel: testChannel,
      destination: testDestination,
      workforceDestinationConfirmed: testWorkforceConfirmed,
    });

    if (errors.length > 0 || !normalizedDestination) {
      setTestValidationErrors(errors);
      return;
    }

    if (!beginProbe()) return;
    let uncertain = false;
    setIsSendingTest(true);
    try {
      const res = await NotificationManagementApi.submitTestSend({
        channel: testChannel,
        destination: normalizedDestination,
        workforceDestinationConfirmed: true,
      });

      if (res.status === 'BLOCKED') {
        uncertain = true;
        setTestBlockedMsg(res.message);
        return;
      }

      // Post-dispatch FAILED does not prove non-delivery; only SENT is a confirmed dispatch.
      if (classifyTestSendResponse(res.data).kind !== 'SENT') uncertain = true;
      setTestOutcome(res.data);
    } catch (err: any) {
      if (err?.status === 429) {
        setTestError(
          `Too many tries. Wait a while. ${err.message || 'You have sent the most test messages allowed for now. Wait a while.'}`,
        );
      } else if (err?.status === 403) {
        setTestError(
          `Your role cannot do this. ${err.message || 'Your role cannot send test messages.'}`,
        );
      } else {
        // Structured classification: refusal only when the backend code proves no dispatch.
        const cls = classifyTestSendError(err);
        if (cls.kind === 'REFUSED_BEFORE_DISPATCH') {
          uncertain = false;
          setTestError(`Nothing was sent (${plainWords(cls.code)}). ${err?.message || ''}`.trim());
        } else {
          uncertain = true;
          setTestError(
            `We could not confirm the test message. Check before you send another. ${err?.message || 'The server did not answer.'}`,
          );
        }
      }
    } finally {
      finishProbe(testChannel, uncertain);
      setIsSendingTest(false);
    }
  };

  // Capability 12: Top-level fail-closed guard when principal holds zero notification.* scopes
  if (!principal || !permissions.canAccessModule) {
    return (
      <div
        className="mn-operational"
        style={styles.container}
        role="alert"
        data-testid="notification-module-access-denied"
      >
        <div style={styles.deniedBox}>
          <strong>Your role does not include Messages</strong>
          <p style={{ margin: '6px 0 0 0', fontSize: 13 }}>
            You need one of these to open this page: <code>See message delivery</code>,{' '}
            <code>See when messages are sent</code>,{' '}
            <code>“Change message wording” on your role</code>,{' '}
            <code>Change when messages are sent</code>, or <code>Send a test message</code>).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className="mn-operational notification-redesign"
      style={styles.container}
      data-testid="notification-management-screen"
    >
      <div className="notification-redesign__header">
        {/*
          Approved frame N01 — crumb, title, and the frame's framing sentence.
          Grouped into one flex child: `.notification-redesign__header` is
          `justify-content:space-between`, so three loose children were laid out side by side and
          the title floated to the far right.
        */}
        <div className="notification-redesign__intro">
          <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
            <span>Settings</span>
            <span className="mn-cfg__crumb-sep" aria-hidden="true">
              /
            </span>
            <span>Messages</span>
            {activeTab !== 'overview' && (
              <>
                <span className="mn-cfg__crumb-sep" aria-hidden="true">
                  /
                </span>
                <span data-testid="notif-breadcrumb-tab">
                  {TABS.find((tab) => tab.key === activeTab)?.label.replace(/^\d+\.\s*/, '') ??
                    activeTab}
                </span>
              </>
            )}
          </nav>
          <h1 className="mn-cfg__title" data-testid="notif-page-title">
            {activeTab === 'overview'
              ? 'Messages'
              : (TABS.find((tab) => tab.key === activeTab)?.label.replace(/^\d+\.\s*/, '') ??
                'Messages')}
          </h1>
          <p className="mn-cfg__lede">
            The SMS, email and app messages customers get, and what they say.
          </p>
        </div>
        <Button
          data-testid="refresh-notifications-console-btn"
          disabled={loadingInitial || isSavingTrigger}
          onClick={() => {
            void fetchAllReadSurfaces();
            if (permissions.canViewDeliveries) {
              void fetchDeliveries();
              void fetchOutboxReceipts();
            }
          }}
        >
          {loadingInitial ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {/* Global partial-failure alerts */}
      {Object.keys(globalLoadErrors).length > 0 && (
        <div style={styles.errorAlert} role="alert" data-testid="notification-global-load-errors">
          {Object.entries(globalLoadErrors).map(([surface, msg]) => (
            <div key={surface}>
              <strong>{surface}:</strong> {msg}
            </div>
          ))}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="notification-redesign__tab-scroll">
        <div className="notification-redesign__tabs" role="tablist" aria-label="Parts of this page">
          {topTabs.map((tabItem, index) => {
            const selected = activeTopTab?.key === tabItem.key;
            const target = tabItem.members.includes(activeTab) ? activeTab : tabItem.members[0];
            return (
              <button
                key={tabItem.key}
                id={`notification-tab-${tabItem.key}`}
                type="button"
                role="tab"
                data-testid={`notif-tab-${tabItem.key}`}
                aria-selected={selected}
                aria-controls={`notification-panel-${target}`}
                tabIndex={selected ? 0 : -1}
                onKeyDown={(event) => {
                  let next = index;
                  if (event.key === 'ArrowRight') next = (index + 1) % topTabs.length;
                  else if (event.key === 'ArrowLeft')
                    next = (index + topTabs.length - 1) % topTabs.length;
                  else if (event.key === 'Home') next = 0;
                  else if (event.key === 'End') next = topTabs.length - 1;
                  else return;
                  event.preventDefault();
                  document.getElementById(`notification-tab-${topTabs[next].key}`)?.focus();
                }}
                onClick={() => setActiveTab(target)}
              >
                {tabItem.label}
              </button>
            );
          })}
        </div>
      </div>
      {activeSubTabs.length > 0 && (
        <div
          className="notification-redesign__tabs notification-redesign__subtabs"
          role="tablist"
          aria-label={`${activeTopTab?.label ?? ''} sections`}
          data-testid="notif-subtabs"
          style={{ marginTop: 8 }}
        >
          {activeSubTabs.map((key) => (
            <button
              key={key}
              id={`notification-tab-${key}`}
              type="button"
              role="tab"
              data-testid={`notif-tab-${key}`}
              aria-selected={activeTab === key}
              aria-controls={`notification-panel-${key}`}
              tabIndex={activeTab === key ? 0 : -1}
              onClick={() => setActiveTab(key)}
            >
              {SUB_TAB_LABELS[key] ?? key}
            </button>
          ))}
        </div>
      )}
      {probeReview && (
        <div role="alert" data-testid="notification-probe-review-lock">
          {probeReview} We could not confirm the test message. Check with the SMS or email company
          before you send another.{' '}
          <button
            type="button"
            disabled={probeBusy}
            onClick={() => {
              if (
                window.confirm(
                  'Have you checked whether the test message went out? It may still arrive late.',
                )
              ) {
                probeReviewRef.current = null;
                setProbeReview(null);
                setTestWorkforceConfirmed(false);
              }
            }}
          >
            I have checked the test message
          </button>
        </div>
      )}
      {visibleTabs
        .filter(
          (tabItem) =>
            tabItem.key !== activeTab &&
            tabItem.key !== 'smsTemplates' &&
            tabItem.key !== 'emailTemplates' &&
            tabItem.key !== 'providerConfig',
        )
        .map((tabItem) => (
          <div
            key={tabItem.key}
            id={`notification-panel-${tabItem.key}`}
            role="tabpanel"
            aria-labelledby={`notification-tab-${tabItem.key}`}
            hidden
          />
        ))}
      {(['SMS', 'EMAIL'] as const).map((channel) => {
        const tab = channel === 'SMS' ? 'smsTemplates' : 'emailTemplates';
        return (
          <div
            key={channel}
            className="notification-redesign__panel"
            role="tabpanel"
            tabIndex={activeTab === tab ? 0 : -1}
            id={`notification-panel-${tab}`}
            aria-labelledby={`notification-tab-${tab}`}
            hidden={activeTab !== tab}
          >
            {(visitedTemplates[channel] || activeTab === tab) && (
              <NotificationTemplateWorkspace
                channel={channel}
                events={events}
                templates={templates}
                templatesRegistryBlocked={Boolean(templateBlocked[channel])}
                templatesReadPending={!loadedTemplateChannels[channel] && !templateErrors[channel]}
                templatesReadError={templateErrors[channel]}
                emailChannelBlocked={emailChannelBlocked}
                permissions={permissions}
                currentPrincipalId={currentPrincipalId}
                initialEventType={
                  templateJump?.channel === channel ? templateJump.eventType : undefined
                }
                eventJump={templateJump?.channel === channel ? templateJump : null}
                onTemplateSubmitted={(_outcome, record) =>
                  setSessionSubmittedChanges((previous) => [record, ...previous])
                }
                onRefreshRequested={fetchAllReadSurfaces}
                onGuardChange={reportTemplateGuard}
              />
            )}
          </div>
        );
      })}
      {permissions.canViewProviderConfig && (
        <div
          className="notification-redesign__panel"
          role="tabpanel"
          tabIndex={activeTab === 'providerConfig' ? 0 : -1}
          id="notification-panel-providerConfig"
          aria-labelledby="notification-tab-providerConfig"
          hidden={activeTab !== 'providerConfig'}
        >
          {(visitedProvider || activeTab === 'providerConfig') && (
            <div style={styles.sectionStack} data-testid="notif-panel-providerConfig">
              <aside aria-label="Steps" data-testid="provider-stage-card" style={styles.card}>
                <h3 style={styles.cardTitle}>Steps</h3>
                <ol style={styles.cardDesc}>
                  <li>
                    <strong>Ask for:</strong> you ask for the change. Nothing happens yet.
                  </li>
                  <li>
                    <strong>Approve:</strong> someone else approves it.
                  </li>
                  <li>
                    <strong>Use:</strong> it is put into use.
                  </li>
                  <li>
                    <strong>Check:</strong> check the result below.
                  </li>
                </ol>
                <div data-testid="provider-saved-result-contract">
                  <h4 style={styles.cardTitle}>Saved result</h4>
                  <p style={styles.cardDesc}>Putting it into use does not send any message.</p>
                  <p style={styles.cardDesc} data-testid="provider-credential-handling">
                    For safety, the key is never shown again after you save it. You will only see
                    whether there is one.
                  </p>
                </div>
              </aside>
              <ProviderConfigurationWorkspace
                principalId={currentPrincipalId || null}
                principalRoles={principal?.roles ?? []}
                permissions={permissions}
                onRefreshParentStatus={() => void fetchAllReadSurfaces()}
                onGuardChange={reportProviderGuard}
                probeBusy={probeBusy}
                probeReview={Boolean(probeReview)}
                beginProbe={beginProbe}
                finishProbe={finishProbe}
              />
            </div>
          )}
        </div>
      )}
      {activeTab !== 'smsTemplates' &&
        activeTab !== 'emailTemplates' &&
        activeTab !== 'providerConfig' && (
          <div
            className="notification-redesign__panel"
            role="tabpanel"
            tabIndex={0}
            id={`notification-panel-${activeTab}`}
            aria-labelledby={`notification-tab-${activeTab}`}
          >
            {/* TAB 1: OVERVIEW (Capability 1) */}
            {activeTab === 'overview' && (
              <div style={styles.sectionStack} data-testid="notif-panel-overview">
                {/* Approved N01 overview composition: channel summary row, then Manage messages and Operational work. Navigation only; no new functions. */}
                <div
                  data-testid="notif-overview-composition"
                  className="notification-redesign__overview"
                >
                  <div
                    data-testid="notif-overview-channel-row"
                    className="notification-redesign__channel-row"
                  >
                    <section style={styles.card} aria-label="SMS summary">
                      <p style={{ margin: 0, fontSize: 11, letterSpacing: 0.6, color: '#52655f' }}>
                        SMS
                      </p>
                      <h3 style={{ ...styles.cardTitle, margin: '4px 0' }}>
                        {!providerStatus
                          ? !permissions.canViewProviderStatus
                            ? 'Hidden for your role'
                            : loadingInitial
                              ? 'Checking…'
                              : 'Not known'
                          : providerStatus.sms.provider === 'CONSOLE'
                            ? 'Testing only'
                            : providerStatus.sms.operationalStatus === 'READY'
                              ? 'Ready'
                              : providerStatus.sms.operationalStatus === 'DEGRADED'
                                ? 'Having problems'
                                : providerStatus.sms.operationalStatus === 'MISCONFIGURED'
                                  ? 'Not set up correctly'
                                  : plainWords(providerStatus.sms.operationalStatus)}
                      </h3>
                      <small style={{ color: '#52655f' }}>
                        {providerStatus?.sms.provider === 'CONSOLE'
                          ? 'Messages are not really sent.'
                          : 'Codes and alerts by text message.'}
                      </small>
                    </section>
                    <section style={styles.card} aria-label="Email summary">
                      <p style={{ margin: 0, fontSize: 11, letterSpacing: 0.6, color: '#52655f' }}>
                        EMAIL
                      </p>
                      <h3 style={{ ...styles.cardTitle, margin: '4px 0' }}>
                        {emailChannelBlocked
                          ? 'Not set up'
                          : !providerStatus
                            ? !permissions.canViewProviderStatus
                              ? 'Hidden for your role'
                              : loadingInitial
                                ? 'Checking…'
                                : 'Not known'
                            : providerStatus.email.operationalStatus === 'NOT_CONFIGURED'
                              ? 'Not set up'
                              : providerStatus.email.operationalStatus === 'READY'
                                ? 'Ready'
                                : providerStatus.email.operationalStatus === 'DEGRADED'
                                  ? 'Having problems'
                                  : providerStatus.email.operationalStatus}
                      </h3>
                      <small style={{ color: '#52655f' }}>
                        Nothing is sent by email until this is set up.
                      </small>
                    </section>
                    <section style={styles.card} aria-label="Push summary">
                      <p style={{ margin: 0, fontSize: 11, letterSpacing: 0.6, color: '#52655f' }}>
                        PUSH
                      </p>
                      <h3 style={{ ...styles.cardTitle, margin: '4px 0' }}>Not set up</h3>
                      <small style={{ color: '#52655f' }}>Needs a Firebase project first.</small>
                    </section>
                  </div>
                  <div
                    data-testid="notif-overview-work-row"
                    className="notification-redesign__work-row"
                  >
                    <section style={styles.card} aria-labelledby="notif-manage-messages-heading">
                      <h3 id="notif-manage-messages-heading" style={styles.cardTitle}>
                        What we say
                      </h3>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
                        {visibleTabs.some((t) => t.key === 'events') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('events')}
                          >
                            When we send
                          </button>
                        )}
                        {visibleTabs.some((t) => t.key === 'smsTemplates') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('smsTemplates')}
                          >
                            SMS wording
                          </button>
                        )}
                        {visibleTabs.some((t) => t.key === 'emailTemplates') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('emailTemplates')}
                          >
                            Email wording
                          </button>
                        )}
                      </div>
                      <div
                        style={{
                          borderLeft: '3px solid #6c9881',
                          padding: '8px 12px',
                          background: '#f0f6f2',
                          fontSize: 12,
                        }}
                      >
                        <strong>Changing a message</strong>
                        <div>
                          A second person approves every change. Editing never sends anything.
                        </div>
                      </div>
                    </section>
                    <section style={styles.card} aria-labelledby="notif-operational-work-heading">
                      <h3 id="notif-operational-work-heading" style={styles.cardTitle}>
                        Sending
                      </h3>
                      <div style={{ display: 'grid', gap: 8, margin: '10px 0' }}>
                        {visibleTabs.some((t) => t.key === 'deliveries') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('deliveries')}
                          >
                            Sent messages
                          </button>
                        )}
                        {visibleTabs.some((t) => t.key === 'providers') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('providers')}
                          >
                            Senders
                          </button>
                        )}
                        {topTabs.some((t) => t.key === 'sendMessage') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab(activeSendMessageTarget)}
                          >
                            Send a message
                          </button>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
                <details
                  className="notification-redesign__signals"
                  data-testid="notif-overview-signals"
                >
                  <summary>For the technical team</summary>
                  <p role="note">
                    <strong>Changes need approval.</strong> Nothing is sent by opening this page.
                  </p>
                  <div className="notification-redesign__section-heading">
                    <h2>SMS and email now</h2>
                    <span>
                      A message can be switched on and still fail to arrive. Look at Message
                      delivery to be sure.
                    </span>
                  </div>
                  <nav className="notification-redesign__overview-links" aria-label="Quick links">
                    {(
                      [
                        ['events', 'See all messages', 'When we send'],
                        ['providers', 'Senders', 'See what is connected'],
                        ['deliveries', 'See deliveries', 'Sent messages'],
                      ] as const
                    )
                      .filter(([key]) => visibleTabs.some((tab) => tab.key === key))
                      .map(([key, label, description]) => (
                        <button
                          type="button"
                          key={key}
                          onClick={() => {
                            setActiveTab(key);
                            document.getElementById(`notification-tab-${key}`)?.focus();
                          }}
                        >
                          <strong>
                            {label} <span aria-hidden="true">→</span>
                          </strong>
                          <small>{description}</small>
                        </button>
                      ))}
                  </nav>
                  {/* Channel Status Cards */}
                  <div style={styles.cardGrid3}>
                    <section style={styles.card} aria-label="SMS">
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>SMS</h3>
                        <span
                          style={
                            providerStatus?.sms?.operationalStatus === 'READY'
                              ? styles.liveBadge
                              : providerStatus?.sms?.operationalStatus === 'DEGRADED' ||
                                  providerStatus?.sms?.operationalStatus === 'MISCONFIGURED'
                                ? styles.blockedBadge
                                : styles.mutedBadge
                          }
                        >
                          {providerStatus?.projectionScope === 'MINIMAL'
                            ? providerStatus.sms.operationalStatus === 'READY'
                              ? 'WORKING'
                              : 'NOT WORKING'
                            : (plainWords(providerStatus?.sms?.operationalStatus) ??
                              (!permissions.canViewProviderStatus
                                ? 'HIDDEN FOR YOUR ROLE'
                                : loadingInitial
                                  ? 'LOADING…'
                                  : 'NOT KNOWN'))}
                        </span>
                      </div>
                      <p style={styles.cardDesc}>
                        Outbox-driven transactional SMS via{' '}
                        <code>NotificationDispatcherService</code> &{' '}
                        <code>NotificationWorkerService</code> (Robase / Console provider seam).
                      </p>
                      <div style={styles.kvList}>
                        <div>
                          <strong>Ordinary events with SMS gate enabled:</strong>{' '}
                          {eventsSource === 'LIVE'
                            ? `${eventStats.smsEnabledCount} / ${eventStats.smsKnownCount} with known state`
                            : 'Could not be loaded'}
                        </div>
                        <div>
                          <strong>Security messages:</strong> {eventStats.security} (direct-send
                          flows are managed separately)
                        </div>
                        <div>
                          <strong>Agents:</strong> Agents do not get this message yet
                        </div>
                      </div>
                    </section>

                    <section style={styles.card} aria-label="Email">
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>Email</h3>
                        {emailChannelBlocked ? (
                          <span
                            style={styles.blockedBadge}
                            data-testid="overview-email-blocked-badge"
                          >
                            NOT AVAILABLE
                          </span>
                        ) : !permissions.canViewProviderStatus ? (
                          <span
                            style={styles.mutedBadge}
                            data-testid="overview-email-restricted-badge"
                          >
                            HIDDEN FOR YOUR ROLE
                          </span>
                        ) : loadingInitial && !providerStatus ? (
                          <span
                            style={styles.mutedBadge}
                            data-testid="overview-email-loading-badge"
                          >
                            LOADING…
                          </span>
                        ) : !providerStatus ? (
                          <span
                            style={styles.blockedBadge}
                            data-testid="overview-email-unavailable-badge"
                          >
                            NOT KNOWN
                          </span>
                        ) : providerStatus.projectionScope === 'MINIMAL' ? (
                          <span style={styles.mutedBadge} data-testid="overview-email-coarse-badge">
                            {providerStatus.email.operationalStatus === 'READY'
                              ? 'WORKING'
                              : 'NOT WORKING'}
                          </span>
                        ) : providerStatus.email.operationalStatus === 'NOT_CONFIGURED' ||
                          String(providerStatus.email.provider).toUpperCase() === 'NONE' ? (
                          <span
                            style={styles.mutedBadge}
                            data-testid="overview-email-disabled-badge"
                          >
                            NOT SET UP
                          </span>
                        ) : (
                          <span
                            style={
                              providerStatus.email.operationalStatus === 'READY'
                                ? styles.liveBadge
                                : providerStatus.email.operationalStatus === 'DEGRADED'
                                  ? styles.blockedBadge
                                  : styles.mutedBadge
                            }
                            data-testid="overview-email-live-badge"
                          >
                            {providerStatus.email.operationalStatus}
                          </span>
                        )}
                      </div>
                      <p style={styles.cardDesc}>
                        Email with a subject and a message, and a confirmed{' '}
                        <code>the customer’s phone or email</code> EMAIL resolution.
                      </p>
                      <div style={styles.kvList}>
                        <div>
                          <strong>Ordinary events with Email gate enabled:</strong>{' '}
                          {eventsSource === 'LIVE'
                            ? `${eventStats.emailEnabledCount} / ${eventStats.emailKnownCount} with known state`
                            : 'Could not be loaded'}
                        </div>
                        <div>
                          <strong>Customer Preference Column:</strong>{' '}
                          <code>email switched on</code>
                        </div>
                        <div>
                          <strong>Status:</strong>{' '}
                          {emailChannelBlocked
                            ? providerBlockedMsg
                              ? 'Not known'
                              : 'Email is not listed as available on this server'
                            : !permissions.canViewProviderStatus
                              ? 'Your role cannot see this'
                              : !providerStatus
                                ? loadingInitial
                                  ? 'Loading…'
                                  : 'Not loaded'
                                : providerStatus.projectionScope === 'MINIMAL'
                                  ? providerStatus.email.operationalStatus === 'READY'
                                    ? 'Working'
                                    : 'Not working'
                                  : providerStatus.email.operationalStatus === 'NOT_CONFIGURED' ||
                                      String(providerStatus.email.provider).toUpperCase() === 'NONE'
                                    ? `Switched off (${providerStatus.email.provider || 'NONE'})`
                                    : `Provider: ${providerStatus.email.provider}`}
                        </div>
                      </div>
                    </section>

                    <section style={styles.card} aria-label="Messages at a glance">
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>Messages</h3>
                        <span
                          style={eventsSource === 'LIVE' ? styles.liveBadge : styles.mutedBadge}
                        >
                          {!permissions.canViewCatalogue
                            ? 'HIDDEN FOR YOUR ROLE'
                            : eventsSource === 'LOADING'
                              ? 'CHECKING'
                              : eventsSource === 'LIVE'
                                ? 'LOADED'
                                : 'FOR INFORMATION'}
                        </span>
                      </div>
                      <div style={styles.kvList}>
                        <div>
                          <strong>Messages:</strong>{' '}
                          {permissions.canViewCatalogue && eventsSource === 'LOADING' ? (
                            'Checking…'
                          ) : (
                            <>
                              {eventStats.total} ({eventStats.security} Security ·{' '}
                              {eventStats.transactional} Transactional · {eventStats.informational}{' '}
                              Informational)
                            </>
                          )}
                        </div>
                        <div>
                          <strong>Messages you can change:</strong>{' '}
                          {eventsSource === 'LIVE'
                            ? `${eventStats.eligibleToggle} events`
                            : 'Could not be loaded'}
                        </div>
                        <div>
                          <strong>Message sender:</strong>{' '}
                          {providerStatus ? (
                            providerStatus.projectionScope === 'MINIMAL' ||
                            providerStatus.worker.redacted ? (
                              <span data-testid="overview-worker-redacted-badge">HIDDEN</span>
                            ) : providerStatus.worker.enabled ? (
                              'On'
                            ) : (
                              'OFF'
                            )
                          ) : permissions.canViewProviderStatus ? (
                            'Unloaded'
                          ) : (
                            'Your role cannot see this'
                          )}
                        </div>
                        <div>
                          <strong>Waiting to go out:</strong>{' '}
                          {diagnostics?.pendingOutbox !== undefined
                            ? diagnostics.pendingOutbox
                            : outboxRows
                              ? `Not known; ${outboxRows.filter((r) => r.status === 'PENDING' || r.status === 'FAILED').length} waiting or failed in the part we loaded`
                              : permissions.canViewDiagnostics || permissions.canViewOutbox
                                ? 'Unavailable'
                                : 'Your role cannot see this'}
                        </div>
                        <div>
                          <strong>Messages sent so far:</strong>{' '}
                          {permissions.canViewDeliveries
                            ? deliveryPageData &&
                              !deliveryError &&
                              !deliveryChannelBlockedMsg &&
                              !deliveryLoading
                              ? `${deliverySummary.totalAllPages} match what you chose`
                              : deliveryLoading
                                ? 'Loading…'
                                : 'Unavailable'
                            : 'Your role cannot see this'}
                        </div>
                      </div>
                    </section>
                  </div>

                  {/* Backend Coordination & Readiness Matrix (F-13 reconciled contracts) */}
                  <section
                    style={styles.card}
                    aria-label="What is connected"
                    data-testid="backend-readiness-matrix"
                  >
                    <h3 style={styles.cardTitle}>What is connected</h3>
                    <p style={styles.cardDesc}>For information only.</p>
                    <div
                      style={{ overflowX: 'auto' }}
                      role="region"
                      aria-label="Notification records table"
                      tabIndex={0}
                    >
                      <table style={styles.table}>
                        <thead>
                          <tr>
                            <th style={styles.th}>What it does</th>
                            <th style={styles.th}>Details</th>
                            <th style={styles.th}>Who</th>
                            <th style={styles.th}>Where it is seen</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td style={styles.td}>Delivery checks</td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/deliveries</code> ·{' '}
                            </td>
                            <td style={styles.td}>
                              <code>See message delivery</code>
                            </td>
                            <td style={styles.td}>
                              <span style={styles.mutedBadge}>LISTED</span>
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>Waiting messages and settings</td>
                            <td style={styles.td}>
                              <code>GET /internal/outbox</code> · <code>System checks</code> ·{' '}
                            </td>
                            <td style={styles.td}>· </td>
                            <td style={styles.td}>
                              <span style={styles.mutedBadge}>LISTED</span>
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>Approving a change and putting it into use</td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/changes</code> · ·{' '}
                            </td>
                            <td style={styles.td}>
                              <code>privileged:approve</code> (two different people)
                            </td>
                            <td style={styles.td}>
                              {changeRequestsBlockedMsg ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : globalLoadErrors.changeRequests ? (
                                <span style={styles.blockedBadge}>UNAVAILABLE</span>
                              ) : loadingInitial ? (
                                <span style={styles.mutedBadge}>CHECKING</span>
                              ) : permissions.canViewCatalogue ||
                                permissions.canApproveTemplates ||
                                permissions.canApproveConfiguration ? (
                                <span style={styles.mutedBadge}>QUEUE READ</span>
                              ) : (
                                <span style={styles.mutedBadge}>NOT CHECKED</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>When messages are sent</td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/events</code> ·{' '}
                              <code>POST /internal/notifications/changes</code>
                            </td>
                            <td style={styles.td}>
                              <code>the owner</code> · <code>See message delivery</code>
                            </td>
                            <td style={styles.td}>
                              {eventsBlockedMsg ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : !permissions.canViewCatalogue ? (
                                <span style={styles.mutedBadge}>NOT CHECKED</span>
                              ) : eventsSource === 'LOADING' ? (
                                <span style={styles.mutedBadge}>CHECKING</span>
                              ) : eventsSource === 'LIVE' ? (
                                <span style={styles.mutedBadge}>LOADED</span>
                              ) : (
                                <span style={styles.mutedBadge}>FOR INFORMATION</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>SMS and email wording, with a sample</td>
                            <td style={styles.td}>
                              <code>Message wording</code> ·{' '}
                              <code>POST /internal/notifications/changes</code> ·{' '}
                              <code>Sample message</code>
                            </td>
                            <td style={styles.td}>
                              <code>See when messages are sent</code> ·{' '}
                              <code>“Change message wording” on your role</code>
                            </td>
                            <td style={styles.td}>
                              {templateBlocked.SMS || templateBlocked.EMAIL ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : templateErrors.SMS || templateErrors.EMAIL ? (
                                <span style={styles.blockedBadge}>UNAVAILABLE</span>
                              ) : loadedTemplateChannels.SMS && loadedTemplateChannels.EMAIL ? (
                                <span style={styles.mutedBadge}>LOADED</span>
                              ) : (
                                <span>NOT FULLY CHECKED</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>SMS and email companies</td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/provider-status</code> ·{' '}
                              <code>GET /internal/notifications/provider-config</code> ·{' '}
                              <code>Request to change a sender</code>
                            </td>
                            <td style={styles.td}>· </td>
                            <td style={styles.td}>
                              {providerBlockedMsg ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : providerStatus ? (
                                <span style={styles.mutedBadge}>READ</span>
                              ) : loadingInitial && permissions.canViewProviderStatus ? (
                                <span style={styles.mutedBadge}>CHECKING</span>
                              ) : (
                                <span style={styles.mutedBadge}>NOT CHECKED</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>Send a test message</td>
                            <td style={styles.td}>
                              <code>POST /internal/notifications/test-send</code> (
                              <code>channel</code> + <code>destination</code>)
                            </td>
                            <td style={styles.td}>
                              <code>Send a test message</code> (staff only)
                            </td>
                            <td style={styles.td}>
                              <span style={styles.mutedBadge}>LISTED</span>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </section>
                </details>
              </div>
            )}

            {activeTab === 'audiences' && <NotificationAudienceStatus />}

            {/* TAB 2: EVENT CATALOGUE & ELIGIBLE TRIGGERS (Capability 2) */}
            {activeTab === 'events' && (
              <div style={styles.sectionStack} data-testid="notif-panel-events">
                <div className="notification-redesign__section-heading">
                  <h2>When we send a message</h2>
                  <span>
                    Every message MonieNaija can send, and whether it goes by SMS or email.
                  </span>
                </div>
                {eventsBlockedMsg && (
                  <div
                    style={styles.blockedBanner}
                    role="status"
                    data-testid="events-catalogue-blocked-banner"
                  >
                    <span style={styles.blockedBadge}>BLOCKED</span>{' '}
                    <strong>Not available yet:</strong> {eventsBlockedMsg} These are the standard
                    settings.
                  </div>
                )}

                {!eventsBlockedMsg && eventsSource === 'OFFLINE_REFERENCE' && !loadingInitial && (
                  <div
                    style={styles.infoBanner}
                    role="status"
                    data-testid="catalogue-offline-reference-banner"
                  >
                    <strong>Standard settings:</strong> The live settings could not be loaded. These
                    are the standard settings, matching <code>NOTIFICATION_DEFAULTS_V1</code>.
                  </div>
                )}

                {!canProposeTriggerChange && (
                  <div data-testid="events-readonly-scope-notice">
                    <Alert tone="info">
                      You can look here, but only the owner can ask for a change. Security messages
                      cannot be changed.
                    </Alert>
                  </div>
                )}

                {/* Filter Bar */}
                <section
                  className="notification-redesign__event-filters"
                  aria-label="Find a message"
                >
                  <div className="notification-redesign__event-filter-heading">
                    <div>
                      <h3>Find a message</h3>
                      <p></p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        setEventSearch('');
                        setEventClassFilter('ALL');
                        setEventGovernanceFilter('ALL');
                      }}
                    >
                      Clear
                    </Button>
                  </div>
                  <div style={styles.filterGrid}>
                    <div>
                      <label htmlFor="event-search-input" style={styles.label}>
                        Message
                      </label>
                      <input
                        id="event-search-input"
                        aria-label="Message or description"
                        type="text"
                        style={styles.input}
                        placeholder="For example transfer or support"
                        value={eventSearch}
                        onChange={(e) => setEventSearch(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="event-class-filter" style={styles.label}>
                        Kind
                      </label>
                      <select
                        id="event-class-filter"
                        aria-label="Kind"
                        style={styles.select}
                        value={eventClassFilter}
                        onChange={(e) => setEventClassFilter(e.target.value)}
                      >
                        <option value="ALL">All kinds</option>
                        <option value="SECURITY">Security (always sent)</option>
                        <option value="TRANSACTIONAL">Money</option>
                        <option value="INFORMATIONAL">Information</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="event-governance-filter" style={styles.label}>
                        Can it be changed?
                      </label>
                      <select
                        id="event-governance-filter"
                        aria-label="Can it be changed?"
                        style={styles.select}
                        value={eventGovernanceFilter}
                        onChange={(e) => setEventGovernanceFilter(e.target.value)}
                      >
                        <option value="ALL">All</option>
                        <option value="ELIGIBLE">Yes</option>
                        <option value="LOCKED">No, always on</option>
                      </select>
                    </div>
                  </div>
                  <p className="notification-redesign__event-count" role="status">
                    {filteredEvents.length} of {events.length} messages
                  </p>
                </section>

                {triggerReview && (
                  <div role="alert" data-testid="trigger-review-lock">
                    The request for {plainWords(triggerReview.eventType)} /{' '}
                    {plainWords(triggerReview.channel)} needs checking. Look at what is waiting in
                    Approvals before you try again.{' '}
                    <button
                      type="button"
                      disabled={isSavingTrigger}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Have you checked what is waiting in Approvals? This clears what you typed.',
                          )
                        ) {
                          setEditingTriggerEvent(null);
                          setTriggerReason('');
                          setTriggerReview(null);
                        }
                      }}
                    >
                      I have checked Approvals
                    </button>
                  </div>
                )}
                {/* Eligible Trigger Configuration Form Drawer */}
                {editingTriggerEvent && (
                  <section
                    ref={triggerDrawerRef}
                    tabIndex={-1}
                    className="notification-redesign__trigger-drawer"
                    style={styles.drawerCard}
                    aria-label="Change when it is sent"
                    data-testid="event-trigger-config-panel"
                  >
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>Switch this message on or off</h3>
                      <Button
                        size="sm"
                        disabled={isSavingTrigger}
                        onClick={() => {
                          if (
                            triggerDirty &&
                            !window.confirm(
                              'Clear this change? A request you already sent is not cancelled.',
                            )
                          )
                            return;
                          setEditingTriggerEvent(null);
                          if (triggerOriginRef.current?.isConnected)
                            triggerOriginRef.current.focus();
                        }}
                      >
                        Close
                      </Button>
                    </div>
                    <p style={styles.cardDesc}>{editingTriggerEvent.description}</p>
                    {editingTriggerEvent.eventEnabled === false && (
                      <div data-testid="event-master-disabled-notice">
                        <Alert tone="info">
                          This message is switched off. Choosing SMS or email alone will not send
                          it. Your choices are kept for when it is switched on.
                        </Alert>
                      </div>
                    )}
                    <p>A second person approves every change. Nothing is sent when you save.</p>
                    {(pendingConfigurationByEvent.get(editingTriggerEvent.eventType) ?? []).length >
                      0 && (
                      <div data-testid={`event-pending-drawer-${editingTriggerEvent.eventType}`}>
                        {pendingStatusWarning && <p>{pendingStatusWarning}</p>}
                        {(pendingConfigurationByEvent.get(editingTriggerEvent.eventType) ?? []).map(
                          (request) => (
                            <div key={request.id}>
                              {describePendingConfigurationChange(request)}
                            </div>
                          ),
                        )}
                      </div>
                    )}

                    {(loadingInitial || eventsSource !== 'LIVE') && (
                      <p role="status">
                        The settings could not be loaded. What you typed is kept. Try again when
                        they load.
                      </p>
                    )}
                    <form onSubmit={(event) => void handleSubmitTriggerConfig(event)} noValidate>
                      <div
                        style={{
                          display: 'flex',
                          gap: 'var(--mn-space-6)',
                          flexWrap: 'wrap',
                          marginBottom: 'var(--mn-space-4)',
                        }}
                      >
                        {[
                          {
                            channel: 'EVENT' as const,
                            label: 'Send this message',
                            testId: 'toggle-event-enabled-checkbox',
                            value: draftEventEnabled,
                            setValue: setDraftEventEnabled,
                          },
                          {
                            channel: 'SMS' as const,
                            label: 'By SMS',
                            testId: 'toggle-sms-enabled-checkbox',
                            value: draftSmsEnabled,
                            setValue: setDraftSmsEnabled,
                          },
                          {
                            channel: 'EMAIL' as const,
                            label: 'By email',
                            testId: 'toggle-email-enabled-checkbox',
                            value: draftEmailEnabled,
                            setValue: setDraftEmailEnabled,
                          },
                        ].map((control) => {
                          const snapshot = getNotificationConfigurationSnapshot(
                            editingTriggerEvent,
                            control.channel,
                          );
                          const id = `notification-config-${control.channel}`;
                          const hint = !snapshot
                            ? 'Not loaded. Press Refresh.'
                            : snapshot.locked
                              ? 'Cannot be changed.'
                              : `Now: ${snapshot.enabled ? 'on' : 'off'}.`;
                          return (
                            <Field
                              key={control.channel}
                              label={control.label}
                              htmlFor={id}
                              hint={hint}
                            >
                              <input
                                id={id}
                                type="checkbox"
                                aria-describedby={`${id}-hint`}
                                data-testid={control.testId}
                                checked={control.value}
                                onChange={(event) => control.setValue(event.target.checked)}
                                disabled={
                                  !canProposeTriggerChange ||
                                  !snapshot ||
                                  snapshot.locked ||
                                  isSavingTrigger
                                }
                              />
                            </Field>
                          );
                        })}
                      </div>

                      <div style={{ marginBottom: 'var(--mn-space-4)' }}>
                        <Field
                          label="Why"
                          htmlFor="trigger-audit-reason"
                          hint="At least 10 letters."
                        >
                          <input
                            id="trigger-audit-reason"
                            data-testid="trigger-reason-input"
                            type="text"
                            className="mn-input"
                            aria-describedby="trigger-audit-reason-hint"
                            placeholder="For example, customers asked for email too"
                            value={triggerReason}
                            onChange={(event) => setTriggerReason(event.target.value)}
                            disabled={!canProposeTriggerChange || isSavingTrigger}
                          />
                        </Field>
                      </div>

                      {triggerValidationErrors.length > 0 && (
                        <div data-testid="trigger-validation-errors">
                          <Alert tone="danger">
                            <ul>
                              {triggerValidationErrors.map((err, idx) => (
                                <li key={idx}>{err}</li>
                              ))}
                            </ul>
                          </Alert>
                        </div>
                      )}
                      {triggerFeedback && (
                        <div data-testid={`trigger-submit-${triggerFeedback.kind}`}>
                          <Alert
                            tone={
                              triggerFeedback.kind === 'success'
                                ? 'success'
                                : triggerFeedback.kind === 'blocked'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {triggerFeedback.message}
                          </Alert>
                        </div>
                      )}
                      <Button
                        type="submit"
                        variant="primary"
                        data-testid="submit-trigger-config-btn"
                        disabled={
                          !canProposeTriggerChange ||
                          eventsSource !== 'LIVE' ||
                          loadingInitial ||
                          isSavingTrigger ||
                          Boolean(triggerReview)
                        }
                      >
                        {isSavingTrigger ? 'Submitting…' : 'Send for approval'}
                      </Button>
                    </form>
                  </section>
                )}

                {/* Event Catalogue Table */}
                <section
                  className="notification-redesign__event-results"
                  style={styles.card}
                  aria-label="Messages"
                >
                  <h3>Messages</h3>
                  {filteredEvents.length === 0 && (
                    <div className="notification-redesign__event-empty">Nothing matches.</div>
                  )}
                  <div
                    style={{ overflowX: 'auto' }}
                    role="region"
                    aria-label="Messages"
                    tabIndex={0}
                  >
                    <table
                      style={{ ...styles.table, tableLayout: 'fixed', overflowWrap: 'anywhere' }}
                      data-testid="notification-events-table"
                    >
                      <thead>
                        <tr>
                          <th style={{ ...styles.th, width: '38%' }}>Message</th>
                          <th style={{ ...styles.th, width: '14%' }}>Goes to</th>
                          <th style={{ ...styles.th, width: '20%' }}>Sent by</th>
                          <th style={{ ...styles.th, width: '28%' }}>
                            <span className="mn-visually-hidden">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredEvents.map((row) => {
                          const isLocked =
                            row.toggleLocked ||
                            row.deliveryClass === 'SECURITY' ||
                            SECURITY_LOCKED_EVENT_TYPES.has(row.eventType);
                          const hasEditableTarget = (['EVENT', 'SMS', 'EMAIL'] as const).some(
                            (target) => canEditConfigurationTarget(row, target),
                          );
                          const configureDisabled =
                            isLocked ||
                            !hasEditableTarget ||
                            !canProposeTriggerChange ||
                            eventsSource !== 'LIVE' ||
                            loadingInitial ||
                            isSavingTrigger;
                          const pending = pendingConfigurationByEvent.get(row.eventType) ?? [];

                          return (
                            <tr key={row.eventType} data-testid={`event-row-${row.eventType}`}>
                              <td style={styles.td}>
                                <strong title={row.eventType}>{row.description}</strong>
                                <div style={{ marginTop: 6 }}>
                                  <span
                                    style={
                                      row.deliveryClass === 'SECURITY'
                                        ? styles.securityChip
                                        : row.deliveryClass === 'TRANSACTIONAL'
                                          ? styles.transactionalChip
                                          : styles.infoChip
                                    }
                                  >
                                    {row.deliveryClass === 'SECURITY'
                                      ? 'Security'
                                      : row.deliveryClass === 'TRANSACTIONAL'
                                        ? 'Money'
                                        : 'Information'}
                                  </span>
                                </div>
                              </td>
                              <td style={styles.td}>{plainWords(row.recipientTarget)}</td>
                              <td style={styles.td}>
                                <strong data-testid={`effective-channels-${row.eventType}`}>
                                  {eventsSource === 'LIVE'
                                    ? row.deliveryClass === 'SECURITY'
                                      ? 'Always sent'
                                      : effectiveConfiguredChannels(row)
                                    : 'Not loaded'}
                                </strong>
                                {eventsSource === 'LIVE' && row.eventEnabled === false ? (
                                  <div>Switched off</div>
                                ) : null}
                                <span hidden>
                                  <span data-testid={`event-master-${row.eventType}`}>
                                    {row.eventEnabled ? 'on' : 'off'}
                                  </span>
                                  <span data-testid={`saved-sms-${row.eventType}`}>
                                    {row.smsEnabled ? 'on' : 'off'}
                                  </span>
                                  <span data-testid={`saved-email-${row.eventType}`}>
                                    {row.emailEnabled ? 'on' : 'off'}
                                  </span>
                                </span>
                              </td>
                              <td style={{ ...styles.td, whiteSpace: 'normal' }}>
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: 6,
                                    flexWrap: 'wrap',
                                    maxWidth: '100%',
                                    minWidth: 0,
                                  }}
                                >
                                  <Button
                                    size="sm"
                                    disabled={loadingInitial || eventsSource === 'LOADING'}
                                    aria-label={`See ${plainWords(row.eventType)}`}
                                    onClick={() => setInspectedEvent(row)}
                                  >
                                    Details
                                  </Button>
                                  <Button
                                    size="sm"
                                    data-testid={`configure-trigger-${row.eventType}`}
                                    disabled={configureDisabled}
                                    title={
                                      isLocked
                                        ? (row.lockReason ?? 'The rules lock this one')
                                        : !canProposeTriggerChange
                                          ? 'Your role cannot change this'
                                          : eventsSource !== 'LIVE' || !hasEditableTarget
                                            ? 'This cannot be changed right now'
                                            : undefined
                                    }
                                    aria-label={`${isLocked ? 'Locked' : 'Change'} for ${row.eventType}`}
                                    onClick={(event) => {
                                      triggerOriginRef.current = event.currentTarget;
                                      openTriggerConfigDrawer(row);
                                    }}
                                  >
                                    {isLocked ? 'Always on' : 'Switch on or off'}
                                  </Button>
                                  {row.templateEditable && (
                                    <>
                                      <button
                                        type="button"
                                        style={styles.secondarySmallBtn}
                                        aria-label={`SMS wording for ${plainWords(row.eventType)}`}
                                        onClick={() => {
                                          setTemplateJump({
                                            channel: 'SMS',
                                            eventType: row.eventType,
                                            sequence: ++templateJumpSequence.current,
                                          });
                                          setActiveTab('smsTemplates');
                                        }}
                                      >
                                        SMS wording
                                      </button>
                                      <button
                                        type="button"
                                        style={styles.secondarySmallBtn}
                                        aria-label={`Email wording for ${plainWords(row.eventType)}`}
                                        onClick={() => {
                                          setTemplateJump({
                                            channel: 'EMAIL',
                                            eventType: row.eventType,
                                            sequence: ++templateJumpSequence.current,
                                          });
                                          setActiveTab('emailTemplates');
                                        }}
                                      >
                                        Email wording
                                      </button>
                                    </>
                                  )}
                                </div>
                                <div style={{ fontSize: 12, marginTop: 8 }}>
                                  <div
                                    data-testid={`event-pending-${row.eventType}`}
                                    style={{ marginTop: 4 }}
                                  >
                                    {pending.length > 0 ? (
                                      <>
                                        {pendingStatusWarning && <div>{pendingStatusWarning}</div>}
                                        {pending.map((request) => (
                                          <div
                                            key={request.id}
                                            title={request.approvalId ?? undefined}
                                          >
                                            {describePendingConfigurationChange(request)}
                                          </div>
                                        ))}
                                      </>
                                    ) : loadingInitial ? (
                                      'Loading'
                                    ) : changeRequestsBlockedMsg ||
                                      globalLoadErrors.changeRequests ? (
                                      'Approval status not known'
                                    ) : (
                                      ''
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
                {inspectedEvent && (
                  <WorkspaceDrawer
                    label="Message details"
                    className="notification-redesign__event-drawer"
                    onDismiss={() => setInspectedEvent(null)}
                  >
                    <div className="notification-redesign__event-detail">
                      <div className="notification-redesign__event-detail-heading">
                        <h3>{inspectedEvent.description}</h3>
                        <Button size="sm" onClick={() => setInspectedEvent(null)}>
                          Close
                        </Button>
                      </div>
                      <p>{inspectedEvent.description}</p>
                      <p>
                        {eventsSource === 'LIVE'
                          ? 'How it is set now.'
                          : 'The standard setting. The live one could not be loaded.'}
                      </p>
                      <dl>
                        <div>
                          <dt>Kind</dt>
                          <dd>{inspectedEvent.deliveryClass}</dd>
                        </div>
                        <div>
                          <dt>Goes to</dt>
                          <dd>{inspectedEvent.recipientTarget}</dd>
                        </div>
                        <div>
                          <dt>How it is sent</dt>
                          <dd>{plainWords(inspectedEvent.runtimeTriggerState)}</dd>
                        </div>
                        <div>
                          <dt>This message</dt>
                          <dd>
                            {eventsSource !== 'LIVE'
                              ? 'Unavailable'
                              : inspectedEvent.eventEnabled === undefined
                                ? inspectedEvent.deliveryClass === 'SECURITY'
                                  ? 'Does not apply'
                                  : 'Unavailable'
                                : inspectedEvent.eventEnabled
                                  ? 'Enabled'
                                  : 'Disabled'}
                          </dd>
                        </div>
                        <div>
                          <dt>SMS saved</dt>
                          <dd>
                            {eventsSource !== 'LIVE' || inspectedEvent.smsEnabled === undefined
                              ? 'Unavailable'
                              : inspectedEvent.smsEnabled
                                ? 'Enabled'
                                : 'Disabled'}
                          </dd>
                        </div>
                        <div>
                          <dt>Email saved</dt>
                          <dd>
                            {eventsSource !== 'LIVE' || inspectedEvent.emailEnabled === undefined
                              ? 'Unavailable'
                              : inspectedEvent.emailEnabled
                                ? 'Enabled'
                                : 'Disabled'}
                          </dd>
                        </div>
                        <div>
                          <dt>Sent by</dt>
                          <dd>
                            {eventsSource === 'LIVE'
                              ? effectiveConfiguredChannels(inspectedEvent)
                              : 'Unavailable'}
                          </dd>
                        </div>
                        <div>
                          <dt>Rules</dt>
                          <dd>
                            {inspectedEvent.toggleLocked ||
                            inspectedEvent.deliveryClass === 'SECURITY' ||
                            SECURITY_LOCKED_EVENT_TYPES.has(inspectedEvent.eventType)
                              ? 'Locked'
                              : eventsSource !== 'LIVE' ||
                                  !(['EVENT', 'SMS', 'EMAIL'] as const).some((target) =>
                                    canEditConfigurationTarget(inspectedEvent, target),
                                  )
                                ? 'Unavailable'
                                : 'Eligible'}
                          </dd>
                        </div>
                      </dl>
                      {inspectedEvent.lockReason && (
                        <p>
                          <strong>Rule:</strong> {inspectedEvent.lockReason}
                        </p>
                      )}
                    </div>
                  </WorkspaceDrawer>
                )}
              </div>
            )}

            {/* TAB 5: APPROVALS & GOVERNANCE (Capability 8) */}
            {activeTab === 'approvals' && (
              <div style={styles.sectionStack} data-testid="notif-panel-approvals">
                <div className="notification-redesign__section-heading">
                  <h2>Changes to approve</h2>
                  <span>Approve a change, then put it into use. You cannot approve your own.</span>
                </div>
                {/* Operator Governance Posture */}
                <details className="mn-more">
                  <summary>What your login can do here</summary>
                  <section
                    style={styles.card}
                    className="notification-redesign__approval-posture"
                    aria-label="How messages are controlled"
                  >
                    <h3 style={styles.cardTitle}>What your login can do here</h3>
                    <div style={styles.kvList}>
                      <div>
                        <strong>Signed in as:</strong>{' '}
                        <RecordedRequester
                          principalId={currentPrincipalId}
                          currentPrincipalId={currentPrincipalId}
                        />{' '}
                        · Roles: <code>{principal.roles.join(', ') || 'NONE'}</code> · Signed in
                        with:{' '}
                        <strong
                          style={{ color: permissions.hasMfaAssurance ? '#166534' : '#B45309' }}
                        >
                          {plainWords(principal.assuranceLevel)}
                        </strong>
                      </div>
                      <div>
                        <strong>Can ask for changes:</strong> Wording (
                        {permissions.canManageTemplates ? 'Granted' : 'Not allowed'}) · When it is
                        sent ({canProposeTriggerChange ? 'Granted' : 'Not allowed'})
                      </div>
                      <div>
                        <strong>Can approve:</strong> Wording (
                        {hasNotificationCheckerIdentity &&
                        permissions.hasMfaAssurance &&
                        permissions.canApproveTemplates
                          ? 'Available'
                          : 'Not available'}
                        ) · When it is sent (
                        {hasNotificationCheckerIdentity &&
                        permissions.hasMfaAssurance &&
                        permissions.canApproveConfiguration
                          ? 'Available'
                          : 'Not available'}
                        ) · <strong>Two different people are always needed</strong>
                      </div>
                    </div>
                    {!permissions.hasMfaAssurance &&
                      (permissions.canApproveTemplates || permissions.canApproveConfiguration) && (
                        <div
                          style={{ ...styles.blockedBanner, marginTop: 10 }}
                          role="alert"
                          data-testid="approvals-mfa-required-banner"
                        >
                          Your login cannot approve message changes.
                        </div>
                      )}
                  </section>
                </details>

                {checkerFeedback && (
                  <div
                    style={
                      checkerFeedback.kind === 'success'
                        ? styles.successAlert
                        : checkerFeedback.kind === 'blocked'
                          ? styles.blockedBanner
                          : styles.errorAlert
                    }
                    role={checkerFeedback.kind === 'error' ? 'alert' : 'status'}
                    data-testid={`checker-feedback-${checkerFeedback.kind}`}
                  >
                    {checkerFeedback.message}
                  </div>
                )}

                {/* Notification Change Requests Queue */}
                <section
                  id="notification-approval-queue"
                  tabIndex={-1}
                  className="notification-redesign__approval-section"
                  style={styles.card}
                  aria-label="Changes waiting"
                >
                  <div style={styles.cardTitleRow}>
                    <h3 style={styles.cardTitle}>Changes ({combinedChangeRequests.length})</h3>
                    {changeRequestsBlockedMsg && (
                      <span style={styles.blockedBadge} data-testid="change-requests-blocked-badge">
                        NOT AVAILABLE
                      </span>
                    )}
                  </div>
                  {changeRequestsBlockedMsg && (
                    <p style={{ ...styles.cardDesc, color: '#92400E' }}>
                      {changeRequestsBlockedMsg}
                    </p>
                  )}

                  {queueNeedsRefresh && (
                    <div role="alert" data-testid="notification-checker-review-lock">
                      We could not confirm the last change. Press Refresh, then check what is in use
                      before you try again.{' '}
                      <button
                        type="button"
                        disabled={
                          loadingInitial ||
                          (!queueReviewLoaded &&
                            !changeRequestsBlockedMsg &&
                            !globalLoadErrors.changeRequests &&
                            permissions.canViewCatalogue)
                        }
                        onClick={() => {
                          if (window.confirm('Have you checked what is in use now?'))
                            setQueueNeedsRefresh(false);
                        }}
                      >
                        I have checked what is in use
                      </button>
                    </div>
                  )}
                  {loadingInitial ? (
                    <p role="status">Refreshing. You can decide when it is done.</p>
                  ) : changeRequestsBlockedMsg || globalLoadErrors.changeRequests ? (
                    <p role="status">
                      The list could not be loaded, so you cannot decide now. Press Refresh.
                    </p>
                  ) : queueNeedsRefresh ? (
                    <p role="status">You cannot decide until you have checked.</p>
                  ) : !(
                      permissions.canViewCatalogue ||
                      permissions.canApproveTemplates ||
                      permissions.canApproveConfiguration
                    ) ? (
                    <p role="status">Your role cannot see this list.</p>
                  ) : (
                    <p></p>
                  )}
                  <div className="notification-redesign__approval-filters">
                    <label>
                      Find a change
                      <input
                        aria-label="Find a change"
                        value={queueSearch}
                        onChange={(e) => setQueueSearch(e.target.value)}
                        placeholder="Message or person"
                        style={styles.input}
                      />
                    </label>
                    <label>
                      Status
                      <select
                        aria-label="Status"
                        value={queueStatus}
                        onChange={(e) => setQueueStatus(e.target.value)}
                        style={styles.select}
                      >
                        <option value="ALL">All statuses</option>
                        <option value="PENDING_APPROVAL">Waiting for approval</option>
                        <option value="APPROVED">Approved</option>
                        <option value="APPLIED">In use</option>
                        <option value="REJECTED">Refused</option>
                        <option value="CANCELLED">Cancelled</option>
                        <option value="EXPIRED">Expired</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      style={styles.secondarySmallBtn}
                      onClick={() => {
                        setQueueSearch('');
                        setQueueStatus('ALL');
                      }}
                    >
                      Clear
                    </button>
                  </div>
                  <p role="status" className="notification-redesign__approval-count">
                    {filteredChangeRequests.length} shown
                  </p>
                  {(permissions.canApproveTemplates || permissions.canApproveConfiguration) && (
                    <div style={{ marginBottom: 12 }}>
                      <label htmlFor="queue-decision-comment" style={styles.label}>
                        Your note (needed if you refuse)
                      </label>
                      <input
                        id="queue-decision-comment"
                        aria-label="Comment"
                        data-testid="queue-decision-comment-input"
                        type="text"
                        style={styles.input}
                        placeholder="Say why if you refuse (at least 5 letters). Optional if you approve."
                        value={queueDecisionComment}
                        onChange={(e) => setQueueDecisionComment(e.target.value)}
                      />
                    </div>
                  )}

                  {filteredChangeRequests.length === 0 ? (
                    <div style={styles.emptyBox}>
                      {loadingInitial
                        ? 'Loading notification changes…'
                        : changeRequestsBlockedMsg || globalLoadErrors.changeRequests
                          ? 'The changes could not be loaded.'
                          : !(
                                permissions.canViewCatalogue ||
                                permissions.canApproveTemplates ||
                                permissions.canApproveConfiguration
                              )
                            ? 'Your role cannot see the changes.'
                            : combinedChangeRequests.length === 0
                              ? 'Nothing is waiting.'
                              : 'Nothing matches.'}
                    </div>
                  ) : (
                    <div
                      style={{ overflowX: 'auto' }}
                      role="region"
                      aria-label="Changes"
                      tabIndex={0}
                    >
                      <table style={styles.table} data-testid="notification-change-requests-table">
                        <thead>
                          <tr>
                            <th style={styles.th}>Type</th>
                            <th style={styles.th}>Message</th>
                            <th style={styles.th}>What changes</th>
                            <th style={styles.th}>Asked by</th>
                            <th style={styles.th}>Status</th>
                            <th style={styles.th}>What to do</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredChangeRequests.map((reqRow) => {
                            const isSelf = reqRow.requestedBy === currentPrincipalId;
                            const hasCheckerScope =
                              hasNotificationCheckerIdentity &&
                              (reqRow.changeType === 'EVENT_TRIGGER_CONFIG'
                                ? permissions.canApproveConfiguration
                                : permissions.canApproveTemplates);
                            const canAct =
                              reqRow.status === 'PENDING_APPROVAL' &&
                              hasCheckerScope &&
                              permissions.hasMfaAssurance &&
                              !isSelf &&
                              !loadingInitial &&
                              !queueNeedsRefresh &&
                              !changeRequestsBlockedMsg &&
                              !globalLoadErrors.changeRequests &&
                              changeRequests.some(
                                (item) =>
                                  item.id === reqRow.id && item.status === 'PENDING_APPROVAL',
                              ) &&
                              decidingChangeId === null &&
                              executingApprovalId === null &&
                              !isSubmittingChecker;

                            return (
                              <tr key={reqRow.id} data-testid={`change-request-row-${reqRow.id}`}>
                                <td style={styles.td}>
                                  {reqRow.changeType === 'EVENT_TRIGGER_CONFIG'
                                    ? 'When it is sent'
                                    : 'New wording'}
                                </td>
                                <td style={styles.td}>
                                  {events.find((item) => item.eventType === reqRow.eventType)
                                    ?.description ?? plainWords(reqRow.eventType)}{' '}
                                  ({plainWords(reqRow.channel)})
                                </td>
                                <td style={styles.td}>
                                  {reqRow.summary?.split(' — ').slice(1).join(' — ') ||
                                    reqRow.summary}
                                </td>
                                <td style={styles.td}>
                                  <RecordedRequester
                                    principalId={reqRow.requestedBy ?? ''}
                                    currentPrincipalId={currentPrincipalId}
                                  />
                                </td>
                                <td style={styles.td}>
                                  <span
                                    style={
                                      reqRow.status === 'APPROVED' || reqRow.status === 'APPLIED'
                                        ? styles.liveBadge
                                        : reqRow.status === 'PENDING_APPROVAL'
                                          ? styles.blockedBadge
                                          : styles.mutedBadge
                                    }
                                  >
                                    {plainWords(reqRow.status)}
                                  </span>
                                  {reqRow.status === 'APPLIED' && (
                                    <div
                                      data-testid={`change-applied-receipt-${reqRow.id}`}
                                      style={{ ...styles.cardDesc, marginTop: 4 }}
                                    >
                                      In use now.
                                    </div>
                                  )}
                                </td>
                                <td style={styles.td}>
                                  <button
                                    type="button"
                                    style={styles.secondarySmallBtn}
                                    aria-label={`See change ${shortReference(reqRow.approvalId) || shortReference(reqRow.id)}`}
                                    onClick={(event) => {
                                      reviewOrigin.current = event.currentTarget;
                                      setReviewedChange(reqRow);
                                    }}
                                  >
                                    Open
                                  </button>
                                  {reqRow.status === 'PENDING_APPROVAL' && hasCheckerScope ? (
                                    <div
                                      style={{
                                        display: 'flex',
                                        gap: 6,
                                        flexWrap: 'wrap',
                                        marginTop: 6,
                                      }}
                                    >
                                      <button
                                        type="button"
                                        data-testid={`approve-change-${reqRow.id}`}
                                        aria-label={`Approve change ${shortReference(reqRow.approvalId) || shortReference(reqRow.id)}`}
                                        disabled={!canAct}
                                        title={
                                          isSelf
                                            ? 'You cannot approve your own request'
                                            : !permissions.hasMfaAssurance
                                              ? 'Your login cannot do this'
                                              : undefined
                                        }
                                        style={
                                          canAct ? styles.approveSmallBtn : styles.disabledSmallBtn
                                        }
                                        onClick={() => void handleQueueDecision(reqRow, 'approve')}
                                      >
                                        {isSelf ? 'Someone else must approve' : 'Approve'}
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`reject-change-${reqRow.id}`}
                                        aria-label={`Refuse change ${shortReference(reqRow.approvalId) || shortReference(reqRow.id)}`}
                                        disabled={!canAct}
                                        style={
                                          canAct ? styles.rejectSmallBtn : styles.disabledSmallBtn
                                        }
                                        onClick={() => void handleQueueDecision(reqRow, 'reject')}
                                      >
                                        Refuse
                                      </button>
                                    </div>
                                  ) : reqRow.status === 'APPROVED' && hasCheckerScope ? (
                                    <button
                                      type="button"
                                      data-testid={`execute-change-${reqRow.id}`}
                                      aria-label={`Put ${shortReference(reqRow.approvalId) || shortReference(reqRow.id)} into use`}
                                      disabled={
                                        isSelf ||
                                        !permissions.hasMfaAssurance ||
                                        executingApprovalId !== null ||
                                        decidingChangeId !== null ||
                                        isSubmittingChecker ||
                                        loadingInitial ||
                                        queueNeedsRefresh ||
                                        Boolean(
                                          changeRequestsBlockedMsg ||
                                          globalLoadErrors.changeRequests,
                                        ) ||
                                        !changeRequests.some(
                                          (item) =>
                                            item.id === reqRow.id && item.status === 'APPROVED',
                                        )
                                      }
                                      title={
                                        isSelf
                                          ? 'The person who asked cannot do this'
                                          : !permissions.hasMfaAssurance
                                            ? 'Your login cannot do this'
                                            : 'Put this change into use'
                                      }
                                      style={
                                        !isSelf &&
                                        permissions.hasMfaAssurance &&
                                        executingApprovalId === null
                                          ? styles.approveSmallBtn
                                          : styles.disabledSmallBtn
                                      }
                                      onClick={() =>
                                        void handleExecuteApprovedChange(
                                          reqRow.approvalId ?? reqRow.id,
                                          reqRow.requestedBy,
                                          reqRow.id,
                                        )
                                      }
                                    >
                                      {isSelf
                                        ? 'Someone else must do this'
                                        : executingApprovalId === reqRow.id
                                          ? 'Executing…'
                                          : 'Put into use'}
                                    </button>
                                  ) : (
                                    <span
                                      style={{
                                        fontSize: 12,
                                        color: 'var(--mn-text-secondary, #52655f)',
                                      }}
                                    >
                                      —
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
                {reviewedChange && (
                  <div
                    data-testid="notification-review-focused"
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(0, 1fr) minmax(220px, 280px)',
                      gap: 16,
                      alignItems: 'start',
                    }}
                  >
                    <section
                      ref={reviewRef}
                      tabIndex={-1}
                      className="notification-redesign__change-review"
                      style={styles.drawerCard}
                      aria-label="Change details"
                      data-testid="notification-change-inspector"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          closeChangeInspection();
                        }
                      }}
                    >
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>Change details</h3>
                        <button
                          type="button"
                          style={styles.secondarySmallBtn}
                          onClick={closeChangeInspection}
                        >
                          Close
                        </button>
                      </div>
                      <p>
                        This is how it looked when the list was loaded. Press Refresh before you
                        decide.
                      </p>
                      <details
                        data-testid="change-inspection-diagnostics"
                        style={{ margin: '4px 0 8px' }}
                      >
                        <summary style={styles.cardDesc}>More details</summary>
                        <p style={styles.cardDesc}>
                          Number:{' '}
                          <code>
                            {shortReference(reviewedChange.approvalId) || (
                              <RecordNumber value={reviewedChange.id} />
                            )}
                          </code>
                        </p>
                      </details>
                      <dl className="notification-redesign__review-facts">
                        <div>
                          <dt>Message and how it goes</dt>
                          <dd>
                            {plainWords(reviewedChange.eventType)} ·{' '}
                            {plainWords(reviewedChange.channel)}
                          </dd>
                        </div>
                        <div>
                          <dt>Kind and status</dt>
                          <dd>
                            {plainWords(reviewedChange.changeType)} ·{' '}
                            {plainWords(reviewedChange.status)}
                          </dd>
                        </div>
                        <div>
                          <dt>Asked by</dt>
                          <dd>
                            <RecordedRequester
                              principalId={reviewedChange.requestedBy ?? ''}
                              currentPrincipalId={currentPrincipalId}
                            />
                          </dd>
                        </div>
                        <div>
                          <dt>Summary</dt>
                          <dd>{reviewedChange.summary || 'Unavailable'}</dd>
                        </div>
                      </dl>
                      {reviewedChange.proposedSubject && (
                        <div>
                          <strong>New subject:</strong> {reviewedChange.proposedSubject}
                        </div>
                      )}
                      {reviewedChange.proposedBody && (
                        <div className="notification-redesign__review-body">
                          <strong>New message:</strong>
                          <p>{reviewedChange.proposedBody}</p>
                        </div>
                      )}
                      {(
                        [
                          'proposedEventEnabled',
                          'proposedSmsEnabled',
                          'proposedEmailEnabled',
                        ] as const
                      ).map((key) =>
                        typeof reviewedChange[key] === 'boolean' ? (
                          <div key={key}>
                            {key === 'proposedEventEnabled'
                              ? 'Event'
                              : key === 'proposedSmsEnabled'
                                ? 'SMS'
                                : 'Email'}{' '}
                            new: {reviewedChange[key] ? 'enabled' : 'disabled'}
                          </div>
                        ) : null,
                      )}
                      {(() => {
                        const line = basedOnLine(
                          reviewedChange,
                          templates,
                          reviewedChange.channel === 'SMS' || reviewedChange.channel === 'EMAIL'
                            ? loadedTemplateChannels[reviewedChange.channel]
                            : false,
                        );
                        return line ? (
                          <p
                            data-testid="change-based-on"
                            style={{ ...styles.cardDesc, marginTop: 12 }}
                          >
                            {line}
                          </p>
                        ) : null;
                      })()}
                      {(() => {
                        const rows = [
                          ...gateComparisonRows(reviewedChange, events, eventsSource === 'LIVE'),
                          ...templateComparisonRows(
                            reviewedChange,
                            templates,
                            reviewedChange.channel === 'SMS' || reviewedChange.channel === 'EMAIL'
                              ? loadedTemplateChannels[reviewedChange.channel]
                              : false,
                          ),
                        ];
                        return rows.length > 0 ? (
                          <div data-testid="change-current-proposed" style={{ marginTop: 12 }}>
                            <h4 style={styles.cardTitle}>Now | New</h4>
                            <p style={styles.cardDesc}>{CHANGE_REVIEW_NOTE}</p>
                            <table style={styles.table} aria-label="Now and new">
                              <thead>
                                <tr>
                                  <th style={styles.th}>Item</th>
                                  <th style={styles.th}>Now</th>
                                  <th style={styles.th}>New</th>
                                </tr>
                              </thead>
                              <tbody>
                                {rows.map((row) => (
                                  <tr
                                    key={row.label}
                                    data-testid={`change-compare-${row.label.replace(/\s+/g, '-').toLowerCase()}`}
                                  >
                                    <td style={styles.td}>{row.label}</td>
                                    <td style={styles.td}>
                                      {row.current}
                                      {row.changed === true ? ' · differs' : ''}
                                    </td>
                                    <td style={styles.td}>{row.proposed}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : null;
                      })()}
                      <div data-testid="change-result-card" role="note" style={{ marginTop: 12 }}>
                        <h4 style={styles.cardTitle}>Result</h4>
                        <dl
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'minmax(180px, 240px) 1fr',
                            gap: '8px 16px',
                            margin: 0,
                            fontSize: 14,
                          }}
                        >
                          {changeResultRows(
                            reviewedChange,
                            templates,
                            reviewedChange.channel === 'SMS' || reviewedChange.channel === 'EMAIL'
                              ? loadedTemplateChannels[reviewedChange.channel]
                              : false,
                          ).map((row) => (
                            <React.Fragment key={row.label}>
                              <dt style={{ fontWeight: 600 }}>{row.label}</dt>
                              <dd
                                style={{ margin: 0 }}
                                data-testid={`change-result-${row.label.replace(/\s+/g, '-').toLowerCase()}`}
                              >
                                {row.value}
                              </dd>
                            </React.Fragment>
                          ))}
                        </dl>
                      </div>
                      <div data-testid="change-stage-card" role="note" style={{ marginTop: 12 }}>
                        <h4 style={styles.cardTitle}>Stages</h4>
                        <ol style={styles.cardDesc}>
                          {changeStages(reviewedChange).map((stage) => (
                            <li
                              key={stage.stage}
                              data-testid={`change-stage-${stage.stage.toLowerCase()}`}
                            >
                              <strong>{plainWords(stage.stage)}:</strong> {plainWords(stage.state)}.{' '}
                              {stage.detail}
                            </li>
                          ))}
                        </ol>
                      </div>
                    </section>
                    <div style={{ display: 'grid', gap: 12, alignItems: 'start' }}>
                      {(() => {
                        const act = activationAside(reviewedChange);
                        if (!act) return null;
                        const target = reopenTarget(reviewedChange);
                        const canReopen =
                          target !== null && visibleTabs.some((tab) => tab.key === target.tab);
                        return (
                          <aside
                            data-testid="notification-review-activation"
                            aria-label={act.title}
                            style={{ ...styles.drawerCard, marginTop: 0 }}
                          >
                            <h3 style={styles.cardTitle}>{act.title}</h3>
                            {act.lines.map((line) => (
                              <p key={line} style={styles.cardDesc}>
                                {line}
                              </p>
                            ))}
                            {reviewedChange.status === 'APPLIED' && canReopen && target && (
                              <button
                                type="button"
                                data-testid="notification-review-reopen-btn"
                                style={styles.secondarySmallBtn}
                                onClick={() => setActiveTab(target.tab)}
                              >
                                {`Reopen ${target.label}`}
                              </button>
                            )}
                          </aside>
                        );
                      })()}
                      <aside
                        data-testid="notification-review-decision-checks"
                        aria-label="Before you decide"
                        style={{ ...styles.drawerCard, marginTop: 0 }}
                      >
                        <h3 style={styles.cardTitle}>Before you decide</h3>
                        <ul style={styles.cardDesc}>
                          <li>
                            <strong>Someone else decides.</strong> The person who approves cannot be
                            the person who asked.
                          </li>
                          <li>
                            <strong>Approving is the first step.</strong> After that, someone puts
                            it into use.
                          </li>
                          <li>
                            <strong>Nothing is sent.</strong> No message is sent by doing this.
                          </li>
                          <li>
                            <strong>SMS and email stay as they are.</strong> This does not switch
                            SMS or email on or off.
                          </li>
                        </ul>
                      </aside>
                    </div>
                  </div>
                )}

                {/* LIVE Generic Workforce Approval Decision & Approved Proposal Execution Form */}
                <details className="mn-more">
                  <summary>For the technical team: approve by number</summary>
                  <section
                    id="notification-direct-approval"
                    tabIndex={-1}
                    className="notification-redesign__approval-section"
                    style={styles.card}
                    aria-label="Decide on a request"
                    data-testid="live-workforce-approval-section"
                  >
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>Approve by number</h3>
                      <span style={styles.mutedBadge}>WAITING</span>
                    </div>
                    <p style={styles.cardDesc}>
                      A <code>finance controller</code> A finance controller{' '}
                      <code>privileged:approve</code> can approve or refuse a request here, or put
                      into use one that is already <code>APPROVED</code> approved.
                    </p>
                    <ul data-testid="approval-decision-checks" style={styles.cardDesc}>
                      <li>You cannot approve your own request.</li>
                      <li>Approving does not start it. It is put into use afterwards.</li>
                      <li>No message is sent by doing this.</li>
                    </ul>
                    <div style={styles.filterGrid}>
                      <div>
                        <label htmlFor="direct-approval-id" style={styles.label}>
                          Request number
                        </label>
                        <input
                          id="direct-approval-id"
                          aria-label="Request number"
                          data-testid="direct-workforce-approval-id-input"
                          type="text"
                          style={styles.input}
                          placeholder="e.g. 550e8400-e29b-41d4-a716-446655440000"
                          value={checkerApprovalId}
                          onChange={(e) => setCheckerApprovalId(e.target.value)}
                          disabled={
                            !permissions.canUseWorkforceApprovalEndpoint ||
                            !hasNotificationCheckerIdentity ||
                            !permissions.hasMfaAssurance ||
                            isSubmittingChecker ||
                            decidingChangeId !== null ||
                            executingApprovalId !== null
                          }
                        />
                      </div>
                      <div>
                        <label htmlFor="direct-approval-comment" style={styles.label}>
                          Comment, or reason for refusing
                        </label>
                        <input
                          id="direct-approval-comment"
                          aria-label="Your comment"
                          data-testid="direct-workforce-approval-comment-input"
                          type="text"
                          style={styles.input}
                          placeholder="Why you approve or refuse"
                          value={checkerComment}
                          onChange={(e) => setCheckerComment(e.target.value)}
                          disabled={
                            !permissions.canUseWorkforceApprovalEndpoint ||
                            !hasNotificationCheckerIdentity ||
                            !permissions.hasMfaAssurance ||
                            queueNeedsRefresh ||
                            isSubmittingChecker ||
                            decidingChangeId !== null ||
                            executingApprovalId !== null
                          }
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        data-testid="direct-workforce-approve-btn"
                        disabled={
                          !permissions.canUseWorkforceApprovalEndpoint ||
                          !hasNotificationCheckerIdentity ||
                          !permissions.hasMfaAssurance ||
                          queueNeedsRefresh ||
                          isSubmittingChecker ||
                          decidingChangeId !== null ||
                          executingApprovalId !== null
                        }
                        style={
                          permissions.canUseWorkforceApprovalEndpoint && permissions.hasMfaAssurance
                            ? styles.primaryBtn
                            : styles.primaryBtnDisabled
                        }
                        onClick={() => void handleWorkforceApprovalSubmit('approve')}
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        data-testid="direct-execute-approved-btn"
                        disabled={
                          (!permissions.canApproveTemplates &&
                            !permissions.canApproveConfiguration) ||
                          !hasNotificationCheckerIdentity ||
                          !permissions.hasMfaAssurance ||
                          queueNeedsRefresh ||
                          isSubmittingChecker ||
                          decidingChangeId !== null ||
                          executingApprovalId !== null
                        }
                        style={
                          (permissions.canApproveTemplates ||
                            permissions.canApproveConfiguration) &&
                          permissions.hasMfaAssurance &&
                          executingApprovalId === null
                            ? styles.secondaryBtn
                            : styles.primaryBtnDisabled
                        }
                        onClick={() => void handleExecuteApprovedChange(checkerApprovalId)}
                      >
                        {executingApprovalId !== null ? 'Executing…' : 'Put into use'}
                      </button>
                      <button
                        type="button"
                        data-testid="direct-workforce-reject-btn"
                        disabled={
                          !permissions.canUseWorkforceApprovalEndpoint ||
                          !hasNotificationCheckerIdentity ||
                          !permissions.hasMfaAssurance ||
                          queueNeedsRefresh ||
                          isSubmittingChecker ||
                          decidingChangeId !== null ||
                          executingApprovalId !== null
                        }
                        style={
                          permissions.canUseWorkforceApprovalEndpoint && permissions.hasMfaAssurance
                            ? styles.rejectBtn
                            : styles.primaryBtnDisabled
                        }
                        onClick={() => void handleWorkforceApprovalSubmit('reject')}
                      >
                        Refuse
                      </button>
                    </div>
                  </section>
                </details>

                {/* Governance Audit Trail (F-02 — normalized actor + full non-provider notification governance entity coverage) */}
                {permissions.canViewAudit && (
                  <section
                    id="notification-approval-audit"
                    tabIndex={-1}
                    className="notification-redesign__approval-section"
                    style={styles.card}
                    aria-label="History of message changes"
                    data-testid="notification-governance-audit-section"
                  >
                    <h3 style={styles.cardTitle}>Latest changes to messages</h3>

                    {auditFailedCategories.length > 0 && !auditUnavailable && (
                      <p role="status">
                        Some of the history could not be read: {auditFailedCategories.join(', ')}.
                        Results are partial.
                      </p>
                    )}
                    {auditLoading ? (
                      <div style={styles.emptyBox}>Loading history…</div>
                    ) : auditUnavailable ? (
                      <div style={styles.emptyBox} role="alert">
                        The history could not be loaded.
                      </div>
                    ) : auditRows.length === 0 ? (
                      <div style={styles.emptyBox}>No changes yet.</div>
                    ) : (
                      <div
                        style={{ overflowX: 'auto' }}
                        role="region"
                        aria-label="History of message changes"
                        tabIndex={0}
                      >
                        <table
                          style={styles.table}
                          data-testid="notification-governance-audit-table"
                        >
                          <thead>
                            <tr>
                              <th style={styles.th}>What happened</th>
                              <th style={styles.th}>Number</th>
                              <th style={styles.th}>Who</th>
                              <th style={styles.th}>When</th>
                            </tr>
                          </thead>
                          <tbody>
                            {auditRows.map((row, idx) => (
                              <tr key={String(row.id ?? idx)}>
                                <td style={styles.td}>
                                  {plainWords(String(row.action ?? 'Not known')).replace(
                                    /^Notification /u,
                                    'Message ',
                                  )}
                                </td>
                                <td style={styles.td}>
                                  {row.entityId ? (
                                    <RecordNumber value={String(row.entityId)} />
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td style={styles.td}>
                                  {(() => {
                                    const actorText = String(row.actor ?? row.actorId ?? 'Unknown');
                                    const isPrincipal =
                                      actorText.includes(':') || actorText === currentPrincipalId;
                                    return isPrincipal ? (
                                      <span data-testid={`governance-audit-actor-${idx}`}>
                                        <RecordedRequester
                                          principalId={actorText}
                                          currentPrincipalId={currentPrincipalId}
                                        />
                                      </span>
                                    ) : (
                                      <code data-testid={`governance-audit-actor-${idx}`}>
                                        {actorText}
                                      </code>
                                    );
                                  })()}
                                </td>
                                <td style={styles.td}>
                                  {lagosDateTime(String(row.occurredAt ?? row.createdAt ?? ''))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {/* TAB 6: PROVIDER STATUS WITHOUT EXPOSING SECRETS (Capability 9) */}
            {activeTab === 'providers' && (
              <div style={styles.sectionStack} data-testid="notif-panel-providers">
                <div className="notification-redesign__section-heading">
                  <h2>Senders</h2>
                  <span>The companies that carry our SMS and email.</span>
                </div>
                <div style={styles.infoBanner} data-testid="provider-secret-free-banner">
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>Keys are kept secret and are never shown here.</div>
                    {permissions.canViewProviderConfig && (
                      <button
                        type="button"
                        data-testid="jump-to-provider-config-btn"
                        onClick={() => setActiveTab('providerConfig')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 6,
                          border: '1px solid var(--mn-action-primary, #0b624a)',
                          background: 'var(--mn-action-primary, #0b624a)',
                          color: '#ffffff',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Change the sender
                      </button>
                    )}
                  </div>
                </div>

                {providerBlockedMsg && (
                  <div
                    style={styles.blockedBanner}
                    role="status"
                    data-testid="provider-status-blocked-banner"
                  >
                    <span style={styles.blockedBadge}>BLOCKED</span>{' '}
                    <strong>The settings could not be loaded:</strong> {providerBlockedMsg} Some
                    details may be hidden for your role.
                  </div>
                )}

                <div style={styles.cardGrid3}>
                  {/* SMS Provider Card */}
                  <section style={styles.card} aria-label="SMS company">
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>SMS sender</h3>
                      <span
                        style={
                          providerStatus
                            ? providerStatus.sms.operationalStatus === 'READY'
                              ? styles.liveBadge
                              : styles.mutedBadge
                            : styles.blockedBadge
                        }
                      >
                        {providerStatus
                          ? providerStatus.projectionScope === 'MINIMAL'
                            ? providerStatus.sms.operationalStatus === 'READY'
                              ? 'AVAILABLE'
                              : 'UNAVAILABLE'
                            : plainWords(providerStatus.sms.operationalStatus)
                          : !permissions.canViewProviderStatus
                            ? 'HIDDEN FOR YOUR ROLE'
                            : loadingInitial
                              ? 'LOADING'
                              : 'NOT KNOWN'}
                      </span>
                    </div>
                    {providerStatus?.projectionScope === 'MINIMAL' ? (
                      <p className="notification-redesign__provider-note">
                        Your role sees only whether it is working.
                      </p>
                    ) : providerStatus ? (
                      <div style={styles.kvList} data-testid="sms-provider-status-details">
                        <div>
                          <strong>Company:</strong> <code>{providerStatus.sms.provider}</code>
                        </div>
                        <div>
                          <strong>Address:</strong>{' '}
                          <code>{providerStatus.sms.baseUrl || 'Not reported'}</code>
                        </div>
                        <div>
                          <strong>Set up:</strong>{' '}
                          {providerStatus.sms.apiKeyConfigured ? 'Yes' : 'No'}
                        </div>
                        <div>
                          <strong>Key:</strong>{' '}
                          <code>
                            {providerStatus.sms.apiKeyLast4Fingerprint
                              ? `••••${providerStatus.sms.apiKeyLast4Fingerprint}`
                              : 'Not set'}
                          </code>
                        </div>
                        <div>
                          <strong>Time to wait for an answer:</strong>{' '}
                          {providerStatus.sms.requestTimeoutMs == null
                            ? 'Unavailable'
                            : `${providerStatus.sms.requestTimeoutMs} ms`}
                        </div>
                        <div></div>
                        <div>
                          <strong>Sender name:</strong>{' '}
                          {providerStatus.sms.senderIdentitySummary || 'Set on your Robase account'}
                        </div>
                        <div>
                          <strong>Delivery proof:</strong>{' '}
                          {String(providerStatus.sms.deliveryReceiptTracking) ===
                          'ACCEPTED_BY_PROVIDER_ONLY'
                            ? 'We only know that the company accepted it'
                            : plainWords(String(providerStatus.sms.deliveryReceiptTracking))}
                        </div>
                      </div>
                    ) : (
                      <p className="notification-redesign__provider-note">
                        Nothing known about the SMS company now.
                      </p>
                    )}
                  </section>

                  {/* Email Provider Card */}
                  <section style={styles.card} aria-label="Email company">
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>Email sender</h3>
                      <span
                        style={
                          providerStatus
                            ? providerStatus.email.operationalStatus === 'READY'
                              ? styles.liveBadge
                              : styles.mutedBadge
                            : styles.blockedBadge
                        }
                      >
                        {providerStatus?.email
                          ? providerStatus.projectionScope === 'MINIMAL'
                            ? providerStatus.email.operationalStatus === 'READY'
                              ? 'AVAILABLE'
                              : 'UNAVAILABLE'
                            : providerStatus.email.operationalStatus
                          : !permissions.canViewProviderStatus
                            ? 'HIDDEN FOR YOUR ROLE'
                            : loadingInitial
                              ? 'LOADING'
                              : 'NOT KNOWN'}
                      </span>
                    </div>
                    {providerStatus?.projectionScope === 'MINIMAL' ? (
                      <p className="notification-redesign__provider-note">
                        Your role sees only whether it is working.
                      </p>
                    ) : providerStatus ? (
                      <div style={styles.kvList} data-testid="email-provider-status-details">
                        <div>
                          <strong>Email available on this server:</strong>{' '}
                          {providerStatus.email.channelEnabledInSchema ? 'Yes' : 'No'}
                        </div>
                        <div>
                          <strong>Company:</strong>{' '}
                          <code>{providerStatus.email.provider || 'Not set up'}</code>
                        </div>
                        <div>
                          <strong>Set up:</strong>{' '}
                          {providerStatus.email.credentialsConfigured ? 'Yes' : 'No'}
                        </div>
                        <div>
                          <strong>Key:</strong>{' '}
                          <code>
                            {providerStatus.email.credentialFingerprint
                              ? `••••${providerStatus.email.credentialFingerprint}`
                              : 'None'}
                          </code>
                        </div>
                        <div>
                          <strong>Sends from:</strong>{' '}
                          {providerStatus.email.fromName
                            ? `${providerStatus.email.fromName} <${providerStatus.email.fromAddress ?? ''}>`
                            : providerStatus.email.fromAddress || 'Not set up'}
                        </div>
                        <div>
                          <strong>Email domain checks:</strong>{' '}
                          {plainWords(providerStatus.email.domainVerificationStatus)}
                        </div>
                        <div>
                          Customers can switch off emails that are not about security; security
                          messages are always sent.
                        </div>
                      </div>
                    ) : (
                      <p className="notification-redesign__provider-note">
                        Nothing known about the email company now.
                      </p>
                    )}
                  </section>

                  {/* Worker & Live Runtime Config Card (F-12 MINIMAL projection honest display) */}
                  <section style={styles.card} aria-label="Sending and trying again">
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>Sending queue</h3>
                      {providerStatus &&
                      (providerStatus.projectionScope === 'MINIMAL' ||
                        providerStatus.worker.redacted) ? (
                        <span
                          style={styles.mutedBadge}
                          data-testid="provider-worker-redacted-badge"
                        >
                          SOME DETAILS HIDDEN
                        </span>
                      ) : providerStatus ? (
                        <span style={styles.mutedBadge}>READ</span>
                      ) : (
                        <span style={styles.mutedBadge}>NOT KNOWN</span>
                      )}
                    </div>
                    <div style={styles.kvList} data-testid="worker-runtime-status-details">
                      <div>
                        <strong>Shown:</strong>{' '}
                        <code>{plainWords(providerStatus?.projectionScope) ?? 'UNLOADED'}</code>
                      </div>
                      <div>
                        <strong>Running as:</strong>{' '}
                        <code>
                          {runtimeConfig?.environment ??
                            providerStatus?.environment ??
                            (permissions.canViewDiagnostics
                              ? 'Unavailable'
                              : providerStatus?.projectionScope === 'MINIMAL'
                                ? 'Some details hidden'
                                : 'Unavailable')}
                        </code>
                      </div>
                      <div>
                        <strong>Version:</strong>{' '}
                        <code>
                          {permissions.canViewDiagnostics
                            ? `${runtimeConfig?.version ?? diagnostics?.version ?? 'Unavailable'} (${runtimeConfig?.apiVersion ?? 'Version not known'})`
                            : 'Your role cannot see this'}
                        </code>
                      </div>
                      <div>
                        <strong>Sending switched on:</strong>{' '}
                        {providerStatus ? (
                          providerStatus.projectionScope === 'MINIMAL' ||
                          providerStatus.worker.redacted ? (
                            <span data-testid="provider-worker-redacted-value">
                              Hidden for your role
                            </span>
                          ) : providerStatus.worker.enabled ? (
                            'On'
                          ) : (
                            'Off'
                          )
                        ) : (
                          'Unloaded'
                        )}
                      </div>
                      <div>
                        <strong>If an SMS fails:</strong>{' '}
                        {providerStatus
                          ? providerStatus.projectionScope === 'MINIMAL' ||
                            providerStatus.worker.redacted
                            ? 'Hidden for your role'
                            : `We try up to ${providerStatus.worker.smsRetryMaxAttempts} times`
                          : 'Unavailable'}
                      </div>
                      <div>
                        <strong>Wait before trying again:</strong>{' '}
                        {runtimeConfig?.outboxRetryDelaySeconds !== undefined
                          ? `${runtimeConfig.outboxRetryDelaySeconds}s`
                          : permissions.canViewDiagnostics
                            ? 'Unavailable'
                            : 'Your role cannot see this'}
                      </div>
                      <div>
                        <strong>Waiting now:</strong>{' '}
                        {diagnostics?.pendingOutbox !== undefined
                          ? diagnostics.pendingOutbox
                          : permissions.canViewDiagnostics
                            ? 'Unavailable'
                            : 'Your role cannot see this'}
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            )}

            {/* TAB 7: DELIVERIES, FAILURES & RETRIES (Capability 10) */}
            {activeTab === 'deliveries' && (
              <div style={styles.sectionStack} data-testid="notif-panel-deliveries">
                <div className="notification-redesign__section-heading">
                  <h2>Sent messages</h2>
                  <span>Every message we tried to send, and what happened to it.</span>
                </div>
                {!permissions.canViewDeliveries ? (
                  <div style={styles.deniedBox} role="alert" data-testid="deliveries-scope-denied">
                    To see sent messages, your role needs <code>See message delivery</code>.
                  </div>
                ) : (
                  <>
                    {/* Summary Strip — explicitly distinguishes total matching count across all pages from current loaded page sample */}
                    {deliveryPageData &&
                      !deliveryError &&
                      !deliveryChannelBlockedMsg &&
                      !deliveryLoading && (
                        <>
                          <div
                            style={{
                              fontSize: 12,
                              color: 'var(--mn-text-secondary, #52655f)',
                              marginBottom: -4,
                            }}
                            data-testid="delivery-summary-scope-note"
                          >
                            These numbers are for the messages on this page.
                          </div>
                          <div style={styles.kpiRow} data-testid="delivery-summary-cards">
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>All messages found</div>
                              <div
                                style={styles.kpiValue}
                                data-testid="delivery-total-matching-count"
                              >
                                {deliverySummary.totalAllPages}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>Sent</div>
                              <div style={{ ...styles.kpiValue, color: '#166534' }}>
                                {deliverySummary.sent}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>Failed</div>
                              <div style={{ ...styles.kpiValue, color: '#DC2626' }}>
                                {deliverySummary.failed + deliverySummary.dead}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>Not confirmed</div>
                              <div style={{ ...styles.kpiValue, color: '#92400E' }}>
                                {deliverySummary.unknown + deliverySummary.pending}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>Tried more than once</div>
                              <div style={{ ...styles.kpiValue, color: '#D97706' }}>
                                {deliverySummary.retried}
                              </div>
                            </div>
                          </div>
                        </>
                      )}
                    {/* Filter Form */}
                    <form
                      onSubmit={handleApplyDeliveryFilters}
                      className="notification-redesign__delivery-filters"
                      style={styles.card}
                      aria-label="Find a sent message"
                    >
                      <h3>Find a message</h3>
                      <p></p>
                      <div style={styles.filterGrid}>
                        <div>
                          <label htmlFor="deliv-status-filter" style={styles.label}>
                            Status
                          </label>
                          <select
                            id="deliv-status-filter"
                            aria-label="Status"
                            style={styles.select}
                            value={filterStatus}
                            onChange={(e) => setFilterStatus(e.target.value)}
                          >
                            <option value="">All statuses</option>
                            <option value="PENDING">Waiting</option>
                            <option value="SENT">Sent</option>
                            <option value="FAILED">Failed</option>
                            <option value="DEAD">Gave up</option>
                            <option value="UNKNOWN">Not known</option>
                            <option value="SKIPPED">Skipped</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deliv-channel-filter" style={styles.label}>
                            Channel
                          </label>
                          <select
                            id="deliv-channel-filter"
                            aria-label="How it was sent"
                            style={styles.select}
                            value={filterChannel}
                            onChange={(e) => setFilterChannel(e.target.value)}
                          >
                            <option value="">All channels</option>
                            <option value="SMS">SMS</option>
                            <option value="EMAIL">Email</option>
                            <option value="PUSH">App notification</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deliv-recipient-type" style={styles.label}>
                            Who got it
                          </label>
                          <select
                            id="deliv-recipient-type"
                            aria-label="Who got it"
                            style={styles.select}
                            value={filterRecipientType}
                            onChange={(e) => setFilterRecipientType(e.target.value)}
                          >
                            <option value="">All recipients</option>
                            <option value="CUSTOMER">Customer</option>
                            <option value="AGENT">Agent</option>
                            <option value="PHONE">A phone with no account</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deliv-event-type" style={styles.label}>
                            Message
                          </label>
                          <input
                            id="deliv-event-type"
                            aria-label="Message"
                            type="text"
                            style={styles.input}
                            placeholder="For example: money added"
                            value={filterEventType}
                            onChange={(e) => setFilterEventType(e.target.value)}
                          />
                        </div>
                        <div>
                          <RecordPicker
                            kind="customer"
                            label="Sent to customer"
                            id="deliv-recipient-id"
                            value={filterRecipientId}
                            onChange={(id) => setFilterRecipientId(id)}
                          />
                        </div>
                      </div>
                      <div
                        className="notification-redesign__delivery-actions"
                        style={{
                          display: 'flex',
                          gap: 10,
                          marginTop: 12,
                          alignItems: 'center',
                          flexWrap: 'wrap',
                        }}
                      >
                        <button
                          type="submit"
                          style={styles.primaryBtn}
                          data-testid="apply-delivery-filters-btn"
                        >
                          Search
                        </button>
                        <button
                          type="button"
                          style={styles.secondaryBtn}
                          onClick={() => {
                            setFilterStatus('');
                            setFilterChannel('');
                            setFilterRecipientType('');
                            setFilterEventType('');
                            setFilterRecipientId('');
                            setDeliveryFilterError('');
                            setDeliveryPage(1);
                            setAppliedFilters({
                              status: '',
                              channel: '',
                              recipientType: '',
                              eventType: '',
                              recipientId: '',
                            });
                          }}
                        >
                          Clear
                        </button>
                        <label htmlFor="deliveries-page-size" style={styles.label}>
                          Rows per page
                        </label>
                        <select
                          id="deliveries-page-size"
                          aria-label="How many on a page"
                          style={{ ...styles.select, width: 120 }}
                          value={String(deliveryLimit)}
                          onChange={(e) => {
                            setDeliveryPage(1);
                            setDeliveryLimit(Number(e.target.value));
                          }}
                        >
                          <option value="10">10 / page</option>
                          <option value="20">20 / page</option>
                          <option value="50">50 / page</option>
                        </select>
                      </div>
                    </form>

                    {deliveryChannelBlockedMsg && (
                      <div
                        style={styles.blockedBanner}
                        role="status"
                        data-testid="delivery-email-filter-blocked"
                      >
                        <span style={styles.blockedBadge}>BLOCKED</span> {deliveryChannelBlockedMsg}
                      </div>
                    )}

                    {(deliveryFilterError || deliveryError) && (
                      <div
                        style={styles.errorAlert}
                        role="alert"
                        data-testid="delivery-filter-error"
                      >
                        {deliveryFilterError || deliveryError}
                      </div>
                    )}

                    {/* Delivery Inspector Drawer */}
                    {selectedDelivery && (
                      <WorkspaceDrawer
                        label="Message details"
                        className="notification-redesign__delivery-drawer"
                        onDismiss={() => setSelectedDelivery(null)}
                      >
                        {(() => {
                          const view = describeDeliveryOutcome(selectedDelivery.status);
                          const simulated =
                            selectedDelivery.providerRef?.startsWith('console-') ?? false;
                          return (
                            <section
                              className="notification-redesign__delivery-inspector"
                              aria-label="Message details"
                              data-testid="delivery-inspector-panel"
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
                                gap: 16,
                              }}
                            >
                              <div style={styles.card} data-testid="delivery-inspection-main">
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 12,
                                  }}
                                >
                                  <h3 style={styles.cardTitle}>
                                    <code>{<RecordNumber value={selectedDelivery.id} />}</code>
                                  </h3>
                                  <span
                                    data-testid="delivery-state-badge"
                                    data-classification={view.classification}
                                    style={{
                                      border: '1px solid #CBD5E1',
                                      borderRadius: 6,
                                      padding: '2px 10px',
                                      fontWeight: 600,
                                    }}
                                  >
                                    {view.label}
                                  </span>
                                </div>
                                <p data-testid="delivery-meaning" style={{ margin: '8px 0' }}>
                                  {view.meaning}
                                </p>
                                <dl
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'max-content 1fr',
                                    gap: '6px 16px',
                                    margin: 0,
                                  }}
                                >
                                  <dt>Message</dt>
                                  <dd>
                                    <code>{plainWords(selectedDelivery.eventType)}</code> ·{' '}
                                    <code>{selectedDelivery.eventKey}</code>
                                  </dd>
                                  <dt>Channel</dt>
                                  <dd>{plainWords(selectedDelivery.channel)}</dd>
                                  <dt>Sent to</dt>
                                  <dd>Hidden</dd>
                                  <dt>Who</dt>
                                  <dd>
                                    {plainWords(selectedDelivery.recipientType)}
                                    <details data-testid="delivery-inspector-recipient-diagnostics">
                                      <summary>More details</summary>
                                      <code>
                                        {<RecordNumber value={selectedDelivery.recipientId} />}
                                      </code>
                                    </details>
                                  </dd>
                                  <dt>Every try</dt>
                                  <dd>{selectedDelivery.attempts} tries</dd>
                                  <dt>Linked number</dt>
                                  <dd>
                                    <code>
                                      {shortReference(selectedDelivery.correlationId) || 'None'}
                                    </code>
                                  </dd>
                                  <dt>Times</dt>
                                  <dd>
                                    Created {lagosDateTime(selectedDelivery.createdAt)}
                                    {selectedDelivery.sentAt
                                      ? ` · Sent ${lagosDateTime(selectedDelivery.sentAt)}`
                                      : ''}
                                    {selectedDelivery.failedAt
                                      ? ` · Failed ${lagosDateTime(selectedDelivery.failedAt)}`
                                      : ''}
                                  </dd>
                                  {selectedDelivery.errorCode && (
                                    <>
                                      <dt>Error</dt>
                                      <dd>
                                        <code>{plainWords(selectedDelivery.errorCode)}</code>
                                      </dd>
                                    </>
                                  )}
                                </dl>
                                {simulated && (
                                  <div
                                    data-testid="delivery-simulated-label"
                                    style={{ marginTop: 12 }}
                                  >
                                    <strong>Practice only:</strong> this was a test on the computer.
                                    No phone received it.
                                  </div>
                                )}
                                <div
                                  role="note"
                                  data-testid="delivery-recovery-callout"
                                  style={{
                                    marginTop: 12,
                                    padding: 12,
                                    borderLeft: '4px solid #D97706',
                                    background: '#FFFBEB',
                                  }}
                                >
                                  <strong>Do not send another</strong>
                                  <div>{view.recoveryNote}</div>
                                </div>
                                {selectedDelivery.status === 'FAILED' && (
                                  <div
                                    data-testid="manual-retry-policy"
                                    role="note"
                                    style={{ marginTop: 12 }}
                                  >
                                    You cannot resend from here. The system tries again by itself.
                                    <button
                                      type="button"
                                      data-testid="request-manual-retry-btn"
                                      disabled
                                      style={{ marginLeft: 8 }}
                                    >
                                      You cannot resend
                                    </button>
                                  </div>
                                )}
                                <div
                                  style={{
                                    marginTop: 16,
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 12,
                                  }}
                                >
                                  <span>You can only look here</span>
                                  <div style={{ display: 'flex', gap: 8 }}>
                                    <button
                                      type="button"
                                      style={styles.secondarySmallBtn}
                                      onClick={() => setSelectedDelivery(null)}
                                    >
                                      Close
                                    </button>
                                    <button
                                      type="button"
                                      data-testid="return-to-delivery-history-btn"
                                      style={styles.secondarySmallBtn}
                                      onClick={() => setSelectedDelivery(null)}
                                    >
                                      Back to the list
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
                                <aside
                                  style={styles.card}
                                  aria-label="What “sent” means"
                                  data-testid="delivery-receipt-boundary"
                                >
                                  <h3 style={styles.cardTitle}>What “sent” means</h3>
                                  <dl
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: '1fr',
                                      gap: 10,
                                      margin: 0,
                                    }}
                                  >
                                    <div>
                                      <dt>Company’s answer</dt>
                                      <dd>
                                        {simulated
                                          ? 'Practice only'
                                          : `The company said: ${view.label}`}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt>Reached the phone</dt>
                                      <dd data-testid="delivery-device-receipt">Not known</dd>
                                    </div>
                                    <div>
                                      <dt>Phone key</dt>
                                      <dd>Never shown</dd>
                                    </div>
                                  </dl>
                                </aside>
                                <section
                                  style={styles.card}
                                  aria-label="Every try"
                                  data-testid="delivery-attempt-history"
                                >
                                  <h3 style={styles.cardTitle}>Every try</h3>
                                  {(() => {
                                    const current =
                                      deliveryDetail && deliveryDetail.id === selectedDelivery.id
                                        ? deliveryDetail
                                        : null;
                                    if (!current || current.state === 'loading') {
                                      return (
                                        <p data-testid="delivery-attempts-loading">Loading…</p>
                                      );
                                    }
                                    if (current.state === 'unavailable') {
                                      return (
                                        <p
                                          role="status"
                                          data-testid="delivery-attempts-unavailable"
                                        >
                                          The tries could not be loaded. {current.message}
                                        </p>
                                      );
                                    }
                                    const detail = current.data;
                                    return (
                                      <>
                                        {detail.attempts.length === 0 ? (
                                          <p data-testid="delivery-attempts-empty">No tries yet.</p>
                                        ) : (
                                          <ol
                                            data-testid="delivery-attempts-list"
                                            style={{ margin: 0, paddingLeft: 18 }}
                                          >
                                            {detail.attempts.map((attempt) => (
                                              <li
                                                key={attempt.attemptNumber}
                                                style={{ marginBottom: 8 }}
                                              >
                                                <strong>Try {attempt.attemptNumber}</strong> ·{' '}
                                                {plainWords(attempt.status)}
                                                {attempt.reason ? (
                                                  <>
                                                    {' '}
                                                    · <code>{attempt.reason}</code>
                                                  </>
                                                ) : null}
                                                <div style={{ fontSize: 12 }}>
                                                  {attempt.startedAt
                                                    ? `Started ${lagosDateTime(attempt.startedAt)}`
                                                    : 'Not started'}
                                                  {attempt.finishedAt
                                                    ? ` · Finished ${lagosDateTime(attempt.finishedAt)}`
                                                    : ''}
                                                </div>
                                              </li>
                                            ))}
                                          </ol>
                                        )}
                                        <dl
                                          style={{
                                            display: 'grid',
                                            gridTemplateColumns: '1fr',
                                            gap: 8,
                                            margin: '12px 0 0',
                                          }}
                                        >
                                          <div>
                                            <dt>Company</dt>
                                            <dd data-testid="delivery-provider-identity">
                                              {detail.provider.provider ?? 'Not known'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Company</dt>
                                            <dd>
                                              {plainWords(detail.provider.projectionScope) ??
                                                'Not known'}
                                              {detail.provider.available === null
                                                ? ''
                                                : detail.provider.available
                                                  ? ' · channel available'
                                                  : ' · channel not available'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Sending again yourself</dt>
                                            <dd data-testid="delivery-manual-retry-state">
                                              {detail.retry.manualRetrySupported
                                                ? 'Supported'
                                                : 'Not available here'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Sending again by the system</dt>
                                            <dd>
                                              {plainWords(detail.retry.automaticRetryState) ??
                                                'Not known'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Not known</dt>
                                            <dd>
                                              The phone number, the words and the company’s raw
                                              answer are
                                            </dd>
                                          </div>
                                        </dl>
                                      </>
                                    );
                                  })()}
                                </section>
                              </div>
                            </section>
                          );
                        })()}
                      </WorkspaceDrawer>
                    )}

                    {/* Deliveries Table */}
                    <section
                      style={styles.card}
                      className="notification-redesign__delivery-results"
                      aria-label="Sent messages"
                    >
                      <h3>Messages</h3>
                      <p>
                        Showing: {plainWords(appliedFilters.status) || 'All statuses'} ·{' '}
                        {plainWords(appliedFilters.channel) || 'All channels'} ·{' '}
                        {plainWords(appliedFilters.recipientType) || 'Everyone'}
                        {appliedFilters.eventType
                          ? ` · ${plainWords(appliedFilters.eventType)}`
                          : ''}
                        {appliedFilters.recipientId ? ` · ${appliedFilters.recipientId}` : ''}
                      </p>
                      {deliveryLoading ? (
                        <div style={styles.emptyBox}>Loading messages…</div>
                      ) : deliveryError || deliveryChannelBlockedMsg || !deliveryPageData ? (
                        <div style={styles.emptyBox}>The sent messages could not be loaded.</div>
                      ) : deliveryRows.length === 0 ? (
                        <div style={styles.emptyBox}>No messages found.</div>
                      ) : (
                        <div
                          style={{ overflowX: 'auto' }}
                          role="region"
                          aria-label="Sent messages"
                          tabIndex={0}
                        >
                          <table style={styles.table} data-testid="notification-deliveries-table">
                            <thead>
                              <tr>
                                <th style={styles.th}>Message</th>
                                <th style={styles.th}>Channel</th>
                                <th style={styles.th}>Who</th>
                                <th style={styles.th}>Status</th>
                                <th style={styles.th}>Open</th>
                              </tr>
                            </thead>
                            <tbody>
                              {deliveryRows.map((row) => (
                                <tr key={row.id} data-testid={`delivery-row-${row.id}`}>
                                  <td style={styles.td}>
                                    <code>{plainWords(row.eventType)}</code>
                                    <div style={{ fontSize: 12 }}>
                                      <code>{row.eventKey}</code>
                                    </div>
                                    <div
                                      style={{
                                        fontSize: 12,
                                        color: 'var(--mn-text-secondary, #52655f)',
                                      }}
                                    >
                                      Created {row.createdAt ? lagosDateTime(row.createdAt) : '—'}
                                    </div>
                                  </td>
                                  <td style={styles.td}>{plainWords(row.channel)}</td>
                                  <td style={styles.td}>
                                    <span data-testid={`delivery-recipient-type-${row.id}`}>
                                      {plainWords(row.recipientType)}
                                    </span>
                                    <details
                                      data-testid={`delivery-recipient-diagnostics-${row.id}`}
                                    >
                                      <summary>More details</summary>
                                      <div style={{ fontSize: 11 }}>
                                        Sent to:{' '}
                                        <code>{<RecordNumber value={row.recipientId} />}</code>
                                      </div>
                                    </details>
                                  </td>
                                  <td style={styles.td} data-testid={`delivery-state-${row.id}`}>
                                    <span
                                      style={
                                        row.status === 'SENT'
                                          ? styles.liveBadge
                                          : row.status === 'FAILED' || row.status === 'DEAD'
                                            ? styles.securityChip
                                            : row.status === 'UNKNOWN'
                                              ? styles.blockedBadge
                                              : styles.mutedBadge
                                      }
                                    >
                                      {describeDeliveryOutcome(row.status).label}
                                    </span>
                                    <div style={{ fontSize: 12, marginTop: 4 }}>
                                      Recorded: <code>{plainWords(row.status)}</code> · attempts{' '}
                                      {row.attempts}
                                      {row.errorCode ? (
                                        <>
                                          {' '}
                                          · error <code>{plainWords(row.errorCode)}</code>
                                        </>
                                      ) : null}
                                    </div>
                                  </td>
                                  <td style={styles.td}>
                                    <button
                                      type="button"
                                      data-testid={`inspect-delivery-${row.id}`}
                                      aria-label={`See message ${shortReference(row.id)}`}
                                      style={styles.secondarySmallBtn}
                                      onClick={() => setSelectedDelivery(row)}
                                    >
                                      Open
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <div
                            role="note"
                            data-testid="delivery-recorded-state-boundary"
                            style={{
                              marginTop: 12,
                              padding: 12,
                              borderLeft: '4px solid #2563EB',
                              background: '#EFF6FF',
                            }}
                          >
                            <strong>“Sent” does not mean “received”</strong>
                            <div>
                              “Sent” means the company accepted it. It does not prove that the phone
                              received it.
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Pagination */}
                      {deliveryPageData && !deliveryError && !deliveryChannelBlockedMsg && (
                        <div style={styles.pagerRow} data-testid="notification-deliveries-pager">
                          <button
                            type="button"
                            style={
                              deliveryPage <= 1 ? styles.disabledSmallBtn : styles.secondarySmallBtn
                            }
                            disabled={deliveryPage <= 1 || deliveryLoading}
                            onClick={() => setDeliveryPage((p) => Math.max(1, p - 1))}
                          >
                            Previous
                          </button>
                          <span
                            style={{ fontSize: 13, color: 'var(--mn-text-secondary, #52655f)' }}
                          >
                            Page {deliveryPageData?.page ?? deliveryPage} of{' '}
                            {Math.max(1, deliveryPageData?.totalPages ?? 1)} · Total{' '}
                            {deliveryPageData?.total ?? 0}
                          </span>
                          <button
                            type="button"
                            style={
                              !deliveryPageData?.hasNextPage
                                ? styles.disabledSmallBtn
                                : styles.secondarySmallBtn
                            }
                            disabled={!deliveryPageData?.hasNextPage || deliveryLoading}
                            onClick={() => setDeliveryPage((p) => p + 1)}
                          >
                            Next
                          </button>
                        </div>
                      )}
                    </section>

                    {/* Outbox Materialization Receipts Section (F-04 — QUARANTINED / FAILED / SUPPRESSED / MATERIALIZED / UNSUPPORTED) */}
                    <details className="mn-more">
                      <summary>For the technical team</summary>
                      <section
                        style={styles.card}
                        className="notification-redesign__outbox-results"
                        aria-label="Messages that never went out"
                        data-testid="outbox-receipts-section"
                      >
                        <div style={styles.cardTitleRow}>
                          <div>
                            <h3 style={styles.cardTitle}>Messages that never went out</h3>
                            <p style={styles.cardDesc}>
                              What happened to each message waiting to go out, including{' '}
                              <code>HELD BACK</code> and <code>FAILED</code> messages that never
                              went out.
                            </p>
                          </div>
                          <div
                            style={{
                              display: 'flex',
                              gap: 8,
                              alignItems: 'center',
                              flexWrap: 'wrap',
                            }}
                          >
                            <label htmlFor="outbox-receipt-status-filter" style={styles.label}>
                              Status
                            </label>
                            <select
                              id="outbox-receipt-status-filter"
                              aria-label="Status"
                              data-testid="outbox-receipt-status-select"
                              style={{ ...styles.select, width: 190 }}
                              value={outboxReceiptStatusFilter}
                              onChange={(e) => {
                                setOutboxReceiptPage(1);
                                setOutboxReceiptStatusFilter(e.target.value);
                              }}
                            >
                              <option value="">All</option>
                              <option value="QUARANTINED">Held back</option>
                              <option value="FAILED">Failed</option>
                              <option value="SUPPRESSED">Not sent on purpose</option>
                              <option value="UNSUPPORTED">Not supported</option>
                              <option value="MATERIALIZED">Message made</option>
                            </select>
                          </div>
                        </div>

                        {outboxReceiptBlockedMsg && (
                          <div
                            style={styles.blockedBanner}
                            role="status"
                            data-testid="outbox-receipts-blocked"
                          >
                            <span style={styles.blockedBadge}>BLOCKED</span>{' '}
                            {outboxReceiptBlockedMsg}
                          </div>
                        )}

                        {outboxReceiptError && (
                          <div
                            style={styles.errorAlert}
                            role="alert"
                            data-testid="outbox-receipts-error"
                          >
                            {outboxReceiptError}
                          </div>
                        )}

                        {outboxReceiptLoading ? (
                          <div style={styles.emptyBox}>Loading…</div>
                        ) : outboxReceiptError ||
                          outboxReceiptBlockedMsg ||
                          !outboxReceiptPageData ? (
                          <div style={styles.emptyBox}>Could not be loaded.</div>
                        ) : outboxReceiptPageData.data.length === 0 ? (
                          <div style={styles.emptyBox}>Nothing matches what you chose.</div>
                        ) : (
                          <div
                            style={{ overflowX: 'auto' }}
                            role="region"
                            aria-label="Messages that never went out"
                            tabIndex={0}
                          >
                            <table style={styles.table} data-testid="outbox-receipts-table">
                              <thead>
                                <tr>
                                  <th style={styles.th}>Number</th>
                                  <th style={styles.th}>Status</th>
                                  <th style={styles.th}>Reason</th>
                                  <th style={styles.th}>Tries</th>
                                  <th style={styles.th}>Next try</th>
                                  <th style={styles.th}>Changed</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(outboxReceiptPageData?.data ?? []).map((receipt) => (
                                  <tr
                                    key={receipt.outboxEventId}
                                    data-testid={`outbox-receipt-row-${receipt.outboxEventId}`}
                                  >
                                    <td style={styles.td}>
                                      <code>{<RecordNumber value={receipt.outboxEventId} />}</code>
                                    </td>
                                    <td style={styles.td}>
                                      <span
                                        style={
                                          receipt.status === 'MATERIALIZED'
                                            ? styles.liveBadge
                                            : receipt.status === 'QUARANTINED' ||
                                                receipt.status === 'FAILED'
                                              ? styles.securityChip
                                              : styles.mutedBadge
                                        }
                                      >
                                        {plainWords(receipt.status)}
                                      </span>
                                    </td>
                                    <td style={styles.td}>
                                      <code>{receipt.reason || '—'}</code>
                                    </td>
                                    <td style={styles.td}>{receipt.attempts}</td>
                                    <td style={styles.td}>
                                      {receipt.nextAttemptAt
                                        ? lagosDateTime(receipt.nextAttemptAt)
                                        : '—'}
                                    </td>
                                    <td style={styles.td}>
                                      {receipt.updatedAt ? lagosDateTime(receipt.updatedAt) : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        {outboxReceiptPageData &&
                          !outboxReceiptError &&
                          !outboxReceiptBlockedMsg &&
                          !outboxReceiptLoading && (
                            <div style={styles.pagerRow} data-testid="outbox-receipts-pager">
                              <button
                                type="button"
                                style={
                                  outboxReceiptPage <= 1
                                    ? styles.disabledSmallBtn
                                    : styles.secondarySmallBtn
                                }
                                disabled={outboxReceiptPage <= 1 || outboxReceiptLoading}
                                onClick={() => setOutboxReceiptPage((p) => Math.max(1, p - 1))}
                              >
                                Previous
                              </button>
                              <span
                                style={{ fontSize: 13, color: 'var(--mn-text-secondary, #52655f)' }}
                              >
                                Page {outboxReceiptPageData?.page ?? outboxReceiptPage} of{' '}
                                {Math.max(1, outboxReceiptPageData?.totalPages ?? 1)} · Total{' '}
                                {outboxReceiptPageData?.total ?? 0}
                              </span>
                              <button
                                type="button"
                                style={
                                  !outboxReceiptPageData?.hasNextPage
                                    ? styles.disabledSmallBtn
                                    : styles.secondarySmallBtn
                                }
                                disabled={
                                  !outboxReceiptPageData?.hasNextPage || outboxReceiptLoading
                                }
                                onClick={() => setOutboxReceiptPage((p) => p + 1)}
                              >
                                Next
                              </button>
                            </div>
                          )}
                      </section>
                    </details>
                  </>
                )}
              </div>
            )}

            {/* TAB 8: CONTROLLED TEST-SEND (Capability 11 — Fixed Connectivity Probe Contract) */}
            {activeTab === 'testSend' && (
              <div style={styles.sectionStack} data-testid="notif-panel-test-send">
                <div className="notification-redesign__section-heading">
                  <h2>Test message</h2>
                  <span>
                    Send a test to a staff member’s phone or email. Nothing is sent until you press
                    Send.
                  </span>
                </div>
                {!permissions.canTestSend && (
                  <div
                    style={styles.infoBanner}
                    role="status"
                    data-testid="test-send-scope-restricted-banner"
                  >
                    <strong>Your role needs:</strong> Sending a test needs{' '}
                    <code>Send a test message</code> is needed for this. Your role does not have it.
                  </div>
                )}

                <section
                  style={styles.card}
                  className="notification-redesign__test-send"
                  aria-label="Send a test message"
                >
                  <h3 style={styles.cardTitle}>Send a test message</h3>
                  <p style={styles.cardDesc} data-testid="test-send-contract-notice">
                    Sends a fixed test text. You choose{' '}
                    <code>POST /internal/notifications/test-send</code> only{' '}
                    <code>{'SMS or email, and who gets it.'}</code> To see how a message reads, use
                    the sample under SMS or Email. Tests go only to staff phones or emails.
                  </p>

                  <div className="notification-redesign__probe-guide" aria-label="Before you send">
                    <div>
                      <span>01</span>
                      <strong>Choose SMS or email</strong>
                      <p>Pick the one you want to test.</p>
                    </div>
                    <div>
                      <span>02</span>
                      <strong>Choose who gets it</strong>
                      <p>Only a staff member’s phone or email is allowed.</p>
                    </div>
                    <div>
                      <span>03</span>
                      <strong>Check before you send</strong>
                      <p>
                        Accepted does not mean it was received. If you are not sure, check before
                        you send another test.
                      </p>
                    </div>
                  </div>
                  <aside
                    aria-label="What the answer means"
                    data-testid="test-send-result-rules"
                    style={{ ...styles.card, margin: '12px 0' }}
                  >
                    <h3 style={styles.cardTitle}>What the answer means</h3>
                    <dl
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(180px, 240px) 1fr',
                        gap: '8px 16px',
                        margin: 0,
                        fontSize: 14,
                      }}
                    >
                      <dt style={{ fontWeight: 600 }}>Accepted by the company</dt>
                      <dd style={{ margin: 0 }}>This does not prove that the phone received it</dd>
                      <dt style={{ fontWeight: 600 }}>Practice</dt>
                      <dd style={{ margin: 0 }}>Marked as practice when nothing really goes out</dd>
                      <dt style={{ fontWeight: 600 }}>Refused</dt>
                      <dd style={{ margin: 0 }}>Nothing was sent</dd>
                    </dl>
                  </aside>
                  <form onSubmit={handleTestSendSubmit} noValidate>
                    <div style={styles.filterGrid}>
                      <div>
                        <label htmlFor="test-send-channel" style={styles.label}>
                          Channel <span style={{ color: '#DC2626' }}>*</span>
                        </label>
                        <select
                          id="test-send-channel"
                          aria-label="SMS or email"
                          data-testid="test-send-channel-select"
                          style={styles.select}
                          value={testChannel}
                          onChange={(e) => {
                            setTestChannel(e.target.value as ManagedNotificationChannel);
                            setTestWorkforceConfirmed(false);
                            setTestOutcome(null);
                            setTestError('');
                            setTestBlockedMsg('');
                            setTestValidationErrors([]);
                          }}
                          disabled={
                            !permissions.canTestSend ||
                            isSendingTest ||
                            probeBusy ||
                            Boolean(probeReview) ||
                            providerBusy ||
                            providerReviewRequired
                          }
                        >
                          <option value="SMS">SMS</option>
                          <option value="EMAIL">Email</option>
                        </select>
                      </div>

                      <div>
                        <label htmlFor="test-send-destination" style={styles.label}>
                          Staff phone or email (
                          {testChannel === 'SMS' ? 'Nigerian mobile' : 'Email'}){' '}
                          <span style={{ color: '#DC2626' }}>*</span>
                        </label>
                        <input
                          id="test-send-destination"
                          aria-label="Staff phone or email"
                          data-testid="test-send-destination-input"
                          type="text"
                          style={styles.input}
                          placeholder={
                            testChannel === 'SMS'
                              ? '+2348030000100 or 08030000100'
                              : 'ops.tester@monienaija.internal'
                          }
                          value={testDestination}
                          onChange={(e) => {
                            setTestDestination(e.target.value);
                            setTestWorkforceConfirmed(false);
                            setTestOutcome(null);
                            setTestError('');
                            setTestBlockedMsg('');
                            setTestValidationErrors([]);
                          }}
                          disabled={
                            !permissions.canTestSend ||
                            isSendingTest ||
                            probeBusy ||
                            Boolean(probeReview) ||
                            providerBusy ||
                            providerReviewRequired
                          }
                        />
                      </div>
                    </div>

                    <div
                      className="notification-redesign__attestation"
                      style={{ marginTop: 12, marginBottom: 14 }}
                    >
                      <label style={styles.checkboxLabel}>
                        <input
                          type="checkbox"
                          aria-label="Confirm it belongs to staff"
                          data-testid="test-send-workforce-attestation"
                          checked={testWorkforceConfirmed}
                          onChange={(e) => setTestWorkforceConfirmed(e.target.checked)}
                          disabled={
                            !permissions.canTestSend ||
                            isSendingTest ||
                            probeBusy ||
                            Boolean(probeReview) ||
                            providerBusy ||
                            providerReviewRequired
                          }
                        />
                        <span>
                          I confirm this belongs to a MonieNaija staff member and is{' '}
                          <strong>not</strong> a customer’s phone or email. If you change it, tick
                          this again.
                        </span>
                      </label>
                    </div>

                    {testValidationErrors.length > 0 && (
                      <div
                        style={styles.errorAlert}
                        role="alert"
                        data-testid="test-send-validation-errors"
                      >
                        <ul style={{ margin: 0, paddingLeft: 18 }}>
                          {testValidationErrors.map((err, idx) => (
                            <li key={idx}>{err}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {testBlockedMsg && (
                      <div
                        style={styles.blockedBanner}
                        role="alert"
                        data-testid="test-send-blocked-banner"
                      >
                        <strong>Test messages are not available now</strong>
                        <p style={{ margin: '4px 0 0 0' }}>{testBlockedMsg}</p>
                      </div>
                    )}

                    {testError && (
                      <div
                        style={styles.errorAlert}
                        role="alert"
                        data-testid="test-send-error-banner"
                      >
                        {testError}
                      </div>
                    )}

                    {testOutcome && (
                      <div
                        style={
                          testOutcome.status === 'FAILED' ? styles.errorAlert : styles.successAlert
                        }
                        role="status"
                        data-testid="test-send-outcome-banner"
                      >
                        <strong>Result: {plainWords(testOutcome.status)}</strong>
                        {testOutcome.status === 'SENT' && testOutcome.provider === 'console' && (
                          <p>Practice only. Nothing really went out.</p>
                        )}
                        {testOutcome.status === 'SENT' && testOutcome.provider !== 'console' && (
                          <p>The company accepted it. This does not prove that it arrived.</p>
                        )}
                        {testOutcome.status === 'FAILED' && (
                          <p>
                            The company said it failed, but it may still arrive. Check before you
                            send another.
                          </p>
                        )}
                        <div style={{ marginTop: 4, fontSize: 12 }}>
                          {testOutcome.deliveryId && (
                            <span>
                              Message number:{' '}
                              <code>{<RecordNumber value={testOutcome.deliveryId} />}</code> ·{' '}
                            </span>
                          )}
                          {testOutcome.approvalId && (
                            <span>
                              Number: <code>{<RecordNumber value={testOutcome.approvalId} />}</code>{' '}
                              ·{' '}
                            </span>
                          )}
                          {testOutcome.providerRef && (
                            <span>
                              Company’s number: <code>{testOutcome.providerRef}</code> ·{' '}
                            </span>
                          )}
                          {testOutcome.correlationId && (
                            <span>
                              Number:{' '}
                              <code>{<RecordNumber value={testOutcome.correlationId} />}</code>
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="notification-redesign__probe-actions">
                      <button
                        type="submit"
                        data-testid="submit-test-send-btn"
                        disabled={
                          !permissions.canTestSend ||
                          isSendingTest ||
                          probeBusy ||
                          Boolean(probeReview) ||
                          providerBusy ||
                          providerReviewRequired
                        }
                        style={
                          !permissions.canTestSend || isSendingTest
                            ? styles.primaryBtnDisabled
                            : styles.primaryBtn
                        }
                      >
                        {isSendingTest ? 'Sending…' : `Send the ${plainWords(testChannel)} test`}
                      </button>
                      <Button
                        size="sm"
                        disabled={
                          !permissions.canTestSend ||
                          isSendingTest ||
                          probeBusy ||
                          Boolean(probeReview) ||
                          providerBusy ||
                          providerReviewRequired ||
                          (!testDestination &&
                            !testWorkforceConfirmed &&
                            !testValidationErrors.length &&
                            !testError &&
                            !testBlockedMsg &&
                            !testOutcome)
                        }
                        onClick={() => {
                          setTestDestination('');
                          setTestWorkforceConfirmed(false);
                          setTestValidationErrors([]);
                          setTestError('');
                          setTestBlockedMsg('');
                          setTestOutcome(null);
                        }}
                      >
                        Clear
                      </Button>
                    </div>
                  </form>
                </section>
              </div>
            )}
          </div>
        )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: { padding: 'clamp(16px, 3vw, 32px)', maxWidth: 1440, margin: '0 auto' },
  headerRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    flexWrap: 'wrap',
    marginBottom: 16,
  },
  title: { margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--mn-text-primary, #132b25)' },
  subtitle: {
    margin: '4px 0 0 0',
    fontSize: 13,
    color: 'var(--mn-text-secondary, #52655f)',
    maxWidth: 820,
  },
  tabBar: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 18,
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    paddingBottom: 12,
  },
  tabBtn: {
    background: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
    border: '1px solid #CBD5E1',
    borderRadius: 8,
    padding: '8px 13px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  activeTabBtn: {
    background: 'var(--mn-text-primary, #132b25)',
    color: '#FFFFFF',
    border: '1px solid var(--mn-text-primary, #132b25)',
    borderRadius: 8,
    padding: '8px 13px',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
  },
  sectionStack: { display: 'flex', flexDirection: 'column', gap: 16 },
  cardGrid3: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
    gap: 16,
  },
  card: {
    background: '#FFFFFF',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 10,
    padding: 18,
  },
  drawerCard: {
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    border: '2px solid var(--mn-text-primary, #132b25)',
    borderRadius: 10,
    padding: 18,
  },
  cardTitleRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    marginBottom: 8,
  },
  cardTitle: { margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--mn-text-primary, #132b25)' },
  cardDesc: {
    margin: '0 0 12px 0',
    fontSize: 13,
    color: 'var(--mn-text-secondary, #52655f)',
    lineHeight: 1.45,
  },
  kvList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    fontSize: 13,
    color: 'var(--mn-text-primary, #132b25)',
  },
  liveBadge: {
    background: '#DCFCE7',
    color: '#166534',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
  },
  blockedBadge: {
    background: 'var(--mn-status-warning-bg, #fff3d9)',
    color: '#92400E',
    border: '1px solid var(--mn-status-warning, #8c5600)',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
  },
  mutedBadge: {
    background: 'var(--mn-surface-sunken, #eef3f0)',
    color: 'var(--mn-text-secondary, #52655f)',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 600,
  },
  securityChip: {
    background: 'var(--mn-status-danger-bg, #fdebe9)',
    color: '#991B1B',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
  },
  transactionalChip: {
    background: '#DBEAFE',
    color: '#1E40AF',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
  },
  infoChip: {
    background: 'var(--mn-surface-sunken, #eef3f0)',
    color: 'var(--mn-text-primary, #132b25)',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 600,
  },
  lockedChip: {
    background: '#FEF2F2',
    color: '#991B1B',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
  },
  eligibleChip: {
    background: '#DCFCE7',
    color: '#166534',
    padding: '2px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 700,
  },
  blockedBanner: {
    background: '#FFFBEB',
    border: '1px solid var(--mn-status-warning, #8c5600)',
    color: '#92400E',
    borderRadius: 8,
    padding: '10px 14px',
    fontSize: 13,
    marginBottom: 8,
  },
  infoBanner: {
    background: '#EFF6FF',
    border: '1px solid #93C5FD',
    color: '#1E3A8A',
    borderRadius: 8,
    padding: '10px 14px',
    fontSize: 13,
  },
  errorAlert: {
    background: '#FEF2F2',
    border: '1px solid #FECACA',
    color: '#991B1B',
    borderRadius: 8,
    padding: '10px 14px',
    fontSize: 13,
    marginBottom: 10,
  },
  successAlert: {
    background: '#F0FDF4',
    border: '1px solid #BBF7D0',
    color: '#166534',
    borderRadius: 8,
    padding: '10px 14px',
    fontSize: 13,
    marginBottom: 10,
  },
  deniedBox: {
    background: '#FEF2F2',
    border: '1px solid #FECACA',
    color: '#991B1B',
    borderRadius: 10,
    padding: 18,
  },
  filterGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
    gap: 12,
  },
  label: {
    display: 'block',
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--mn-text-primary, #132b25)',
    marginBottom: 4,
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '8px 11px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    fontSize: 13,
  },
  select: {
    width: '100%',
    padding: '8px 11px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    fontSize: 13,
    background: '#FFFFFF',
  },
  checkboxLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 13,
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
  },
  primaryBtn: {
    background: 'var(--mn-action-primary, #0b624a)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 8,
    padding: '9px 15px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  primaryBtnDisabled: {
    background: 'var(--mn-text-muted, #5b6b66)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 8,
    padding: '9px 15px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'not-allowed',
  },
  rejectBtn: {
    background: '#B91C1C',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 8,
    padding: '9px 15px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryBtn: {
    background: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
    border: '1px solid #CBD5E1',
    borderRadius: 8,
    padding: '8px 14px',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondarySmallBtn: {
    background: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
    border: '1px solid #CBD5E1',
    borderRadius: 6,
    padding: '4px 9px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  approveSmallBtn: {
    background: '#047857',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 6,
    padding: '4px 9px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  rejectSmallBtn: {
    background: '#B91C1C',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 6,
    padding: '4px 9px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'pointer',
  },
  disabledSmallBtn: {
    background: 'var(--mn-surface-sunken, #eef3f0)',
    color: 'var(--mn-text-muted, #5b6b66)',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 6,
    padding: '4px 9px',
    fontSize: 12,
    fontWeight: 600,
    cursor: 'not-allowed',
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: {
    textAlign: 'left',
    padding: '9px 10px',
    borderBottom: '2px solid var(--mn-border-subtle, #dde7e2)',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 12,
    fontWeight: 700,
  },
  td: {
    padding: '9px 10px',
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    verticalAlign: 'top',
  },
  emptyBox: {
    padding: 14,
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    border: '1px dashed #CBD5E1',
    borderRadius: 8,
    fontSize: 13,
    color: 'var(--mn-text-secondary, #52655f)',
  },
  kpiRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))',
    gap: 12,
  },
  kpiCard: {
    background: '#FFFFFF',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 10,
    padding: '12px 16px',
  },
  kpiLabel: { fontSize: 12, color: 'var(--mn-text-secondary, #52655f)', fontWeight: 600 },
  kpiValue: {
    fontSize: 22,
    fontWeight: 700,
    color: 'var(--mn-text-primary, #132b25)',
    marginTop: 4,
  },
  pagerRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 14,
    paddingTop: 12,
    borderTop: '1px solid var(--mn-border-subtle, #dde7e2)',
  },
};
