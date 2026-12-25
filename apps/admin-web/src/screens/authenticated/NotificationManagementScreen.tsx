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
      {isCurrent
        ? 'Recorded actor: current session'
        : 'Recorded actor: another workforce principal'}
      {principalId && (
        <details data-testid="recorded-requester-diagnostics" style={{ marginTop: 2 }}>
          <summary style={{ cursor: 'pointer' }}>Diagnostics</summary>
          <div style={{ fontSize: 11 }}>
            Recorded principal identifier: <code>{principalId}</code>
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
    record.status === 'APPROVED' ? 'Approved, not yet confirmed effective' : 'Pending approval';
  return `${target} — ${status}`;
}

const TABS: readonly TabDefinition[] = [
  { key: 'overview', label: '1. Overview' },
  { key: 'events', label: '2. Event Catalogue & Triggers' },
  { key: 'smsTemplates', label: '3. SMS Templates' },
  { key: 'emailTemplates', label: '4. Email Templates' },
  { key: 'approvals', label: '5. Approvals & Governance' },
  { key: 'providers', label: '6. Provider Status' },
  { key: 'deliveries', label: '7. Deliveries & Retries' },
  { key: 'audiences', label: 'Customer, Agent & staff messaging' },
  { key: 'testSend', label: '8. Controlled Test-Send' },
  { key: 'providerConfig', label: '9. Provider Configuration' },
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
  { key: 'events', label: 'Events', members: ['events'] },
  { key: 'smsTemplates', label: 'SMS', members: ['smsTemplates'] },
  { key: 'emailTemplates', label: 'Email', members: ['emailTemplates'] },
  { key: 'approvals', label: 'Approvals', members: ['approvals'] },
  { key: 'providers', label: 'Providers', members: ['providers', 'providerConfig'] },
  { key: 'deliveries', label: 'Deliveries', members: ['deliveries'] },
  { key: 'sendMessage', label: 'Send message', members: ['audiences', 'testSend'] },
];
const SUB_TAB_LABELS: Partial<Record<NotificationAdminTab, string>> = {
  providers: 'Provider status',
  providerConfig: 'Provider configuration',
  audiences: 'Customer, Agent & staff messaging',
  testSend: 'Controlled test-send',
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
        setDeliveryError(err?.message || 'Failed to load notification deliveries.');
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
      setOutboxReceiptError(err?.message || 'Failed to load notification outbox receipts.');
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
          throw new Error('No editable events available to check the template registry.');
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
          [channel]: err?.message || `Failed to load ${channel} notification templates`,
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
              events: err?.message || 'Failed to load notification events',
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
              providerStatus: err?.message || 'Failed to load provider status',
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
              diagnostics: err?.message || 'Diagnostics unavailable',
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
              outbox: err?.message || 'Outbox unavailable',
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
              changeRequests: err?.message || 'Failed to load notification change requests',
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
    ? 'Refreshing approval status; shown proposals are last known.'
    : changeRequestsBlockedMsg || globalLoadErrors.changeRequests
      ? 'Current approval status is unavailable; shown proposals are last known.'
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
      !window.confirm('Discard the open trigger draft and switch events?')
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
              message: `${change.channel} submission could not be confirmed. Check the approval queue before retrying.`,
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
              ? `Version conflict for ${change.channel}: the configuration changed since this drawer was opened. Close it, refresh the registry, and review the latest state before retrying.`
              : status === 403
                ? `Access denied (403) for ${change.channel}: ${detail || 'Not authorized to propose this change.'}`
                : status === 400 || status === 422
                  ? `${change.channel} proposal was rejected: ${detail || 'Invalid request.'}`
                  : `${change.channel} submission could not be confirmed${detail ? `: ${detail}` : '.'} Check the approval queue before retrying.`;
          failure = { kind: 'error', message };
          break;
        }
      }

      const receipts =
        created.length > 0
          ? `Created ${created.length} separate proposal${created.length === 1 ? '' : 's'} for maker-checker approval: ${created.map((item) => `${item.channel}=${item.approvalId}`).join(', ')}. `
          : '';
      if (failure) {
        setTriggerFeedback({
          kind: failure.kind,
          message: `${receipts}${failure.message} Remaining targets were not attempted. Proposals are not effective until approved and executed.`,
        });
      } else {
        setTriggerFeedback({
          kind: 'success',
          message: `${receipts}The effective configuration remains the registry state until each proposal is approved and executed.`,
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
        message:
          'Self-approval prohibited: Maker and Checker must be distinct workforce principals.',
      });
      return;
    }
    if (decision === 'reject' && queueDecisionComment.trim().length < 5) {
      setCheckerFeedback({
        kind: 'error',
        message:
          'Provide a rejection reason (at least 5 characters) before rejecting a change request.',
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
          message: `${res.message} Outcome is not confirmed; independently review the approval and audit records.`,
        });
      } else {
        const status = res.data.status;
        if (status === 'APPROVED') markCheckerUncertain();
        setCheckerFeedback({
          kind: status === 'APPROVED' ? 'error' : 'success',
          message: res.data.message ?? `Change request ${targetApprovalId}: ${status}.`,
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
        message: err?.message || `Failed to ${decision} notification change request.`,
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
        message: 'Enter a valid Workforce Approval ID (UUID) before executing an approved change.',
      });
      return;
    }
    if (requestedBy && requestedBy === currentPrincipalId) {
      setCheckerFeedback({
        kind: 'error',
        message:
          'Self-execution prohibited: Maker and Checker must be distinct workforce principals.',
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
          message: `${res.message} Outcome is not confirmed; independently review the approval and audit records.`,
        });
      } else {
        setCheckerFeedback({
          kind: 'success',
          message:
            res.data.message ??
            `Approved notification change ${approvalId.trim()} executed (${res.data.status}).`,
        });
        setCheckerApprovalId('');
        await fetchAllReadSurfaces();
      }
    } catch (err: any) {
      markCheckerUncertain();
      setCheckerFeedback({
        kind: 'error',
        message: err?.message || 'Failed to execute approved notification change proposal.',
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
        message: 'Enter a valid Workforce Approval ID (UUID) to submit a checker decision.',
      });
      return;
    }
    if (decision === 'reject' && checkerComment.trim().length < 5) {
      setCheckerFeedback({
        kind: 'error',
        message: 'Enter a rejection comment (at least 5 characters) when rejecting an approval.',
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
          decision === 'approve'
            ? `Workforce approval ${trimmedApprovalId} signed and approved. If this is a notification proposal, execute it from the queue or via Execute Approved Proposal below to apply the change.`
            : `Workforce approval ${trimmedApprovalId} rejected.`,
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
        message: err?.message || `Failed to ${decision} workforce approval.`,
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
      setDeliveryFilterError('Recipient ID filter must be a valid UUID.');
      return;
    }
    if (filterEventType.trim().length > 180) {
      setDeliveryFilterError('Event type filter must be at most 180 characters.');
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
          `Rate limit exceeded (429): ${err.message || 'Controlled test-send quota reached for this workforce principal. Wait before retrying.'}`,
        );
      } else if (err?.status === 403) {
        setTestError(
          `Access denied (403): ${err.message || 'Workforce principal lacks dual-control permission for test-send.'}`,
        );
      } else {
        // Structured classification: refusal only when the backend code proves no dispatch.
        const cls = classifyTestSendError(err);
        if (cls.kind === 'REFUSED_BEFORE_DISPATCH') {
          uncertain = false;
          setTestError(
            `Test-send refused before dispatch; nothing was sent (${cls.code}). ${err?.message || ''}`.trim(),
          );
        } else {
          uncertain = true;
          setTestError(
            `Test-send outcome not confirmed. Check authorized audit and provider records before retrying. ${err?.message || 'Service unavailable.'}`,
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
          <strong>Access Denied — Notification Management Scope Required</strong>
          <p style={{ margin: '6px 0 0 0', fontSize: 13 }}>
            This console requires at least one notification authorization function (such as{' '}
            <code>notification.view_deliveries</code>, <code>notification.view_events</code>,{' '}
            <code>notification.manage_templates</code>,{' '}
            <code>notification.manage_configuration</code>, or <code>notification.test_send</code>).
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
            <span>Administration</span>
            <span className="mn-cfg__crumb-sep" aria-hidden="true">
              /
            </span>
            <span>Notification administration</span>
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
              ? 'Notification administration'
              : (TABS.find((tab) => tab.key === activeTab)?.label.replace(/^\d+\.\s*/, '') ??
                'Notification administration')}
          </h1>
          <p className="mn-cfg__lede">
            Templates, configuration, consent and delivery are different operational tasks.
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
          {loadingInitial ? 'Refreshing…' : 'Refresh Console'}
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
        <div
          className="notification-redesign__tabs"
          role="tablist"
          aria-label="Notification management sections"
        >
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
          {probeReview} test-send outcome is unconfirmed. Independently review authorized test-send
          quota and audit records and provider records before another probe. Test sends do not
          create delivery rows; absent records or a fresh read cannot prove non-delivery or exclude
          a late outcome. This local safeguard is lost on exit or session change.{' '}
          <button
            type="button"
            disabled={probeBusy}
            onClick={() => {
              if (
                window.confirm(
                  'Have you independently reviewed authorized test-send audit and provider records, including possible late delivery?',
                )
              ) {
                probeReviewRef.current = null;
                setProbeReview(null);
                setTestWorkforceConfirmed(false);
              }
            }}
          >
            Acknowledge independent test-send review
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
              <aside
                aria-label="Configuration stages"
                data-testid="provider-stage-card"
                style={styles.card}
              >
                <h3 style={styles.cardTitle}>Configuration stages</h3>
                <ol style={styles.cardDesc}>
                  <li>
                    <strong>Propose:</strong> a maker records a configuration proposal. Nothing is
                    applied yet.
                  </li>
                  <li>
                    <strong>Approve:</strong> an independent checker decides. Approval does not
                    activate the provider.
                  </li>
                  <li>
                    <strong>Activate:</strong> a separate execute step applies the approved
                    configuration.
                  </li>
                  <li>
                    <strong>Verify:</strong> confirm the server-returned state below.
                  </li>
                </ol>
                <div data-testid="provider-saved-result-contract">
                  <h4 style={styles.cardTitle}>Saved result</h4>
                  <p style={styles.cardDesc}>
                    The state shown is the server-returned state. Activation is not delivery proof,
                    and activation sends no message.
                  </p>
                  <p style={styles.cardDesc} data-testid="provider-credential-handling">
                    Credential handling: the key value is write-only and is not returned after save.
                    The status shows only whether a credential is configured and a key fingerprint.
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
                            ? 'Scope restricted'
                            : loadingInitial
                              ? 'Checking…'
                              : 'Status unavailable'
                          : providerStatus.sms.provider === 'CONSOLE'
                            ? 'Console only'
                            : providerStatus.sms.operationalStatus === 'READY'
                              ? 'Ready'
                              : providerStatus.sms.operationalStatus === 'DEGRADED'
                                ? 'Degraded'
                                : providerStatus.sms.operationalStatus === 'MISCONFIGURED'
                                  ? 'Misconfigured'
                                  : providerStatus.sms.operationalStatus}
                      </h3>
                      <small style={{ color: '#52655f' }}>
                        {providerStatus?.sms.provider === 'CONSOLE'
                          ? 'No live receipt'
                          : 'Configured, verified, enabled and delivery-tested are separate states.'}
                      </small>
                    </section>
                    <section style={styles.card} aria-label="Email summary">
                      <p style={{ margin: 0, fontSize: 11, letterSpacing: 0.6, color: '#52655f' }}>
                        EMAIL
                      </p>
                      <h3 style={{ ...styles.cardTitle, margin: '4px 0' }}>
                        {emailChannelBlocked
                          ? 'Not configured'
                          : !providerStatus
                            ? !permissions.canViewProviderStatus
                              ? 'Scope restricted'
                              : loadingInitial
                                ? 'Checking…'
                                : 'Status unavailable'
                            : providerStatus.email.operationalStatus === 'NOT_CONFIGURED'
                              ? 'Not configured'
                              : providerStatus.email.operationalStatus === 'READY'
                                ? 'Ready'
                                : providerStatus.email.operationalStatus === 'DEGRADED'
                                  ? 'Degraded'
                                  : providerStatus.email.operationalStatus}
                      </h3>
                      <small style={{ color: '#52655f' }}>
                        {emailChannelBlocked
                          ? 'Dark / fail closed'
                          : 'Dark / fail closed until enabled and verified'}
                      </small>
                    </section>
                    <section style={styles.card} aria-label="Push summary">
                      <p style={{ margin: 0, fontSize: 11, letterSpacing: 0.6, color: '#52655f' }}>
                        PUSH
                      </p>
                      <h3 style={{ ...styles.cardTitle, margin: '4px 0' }}>Inactive</h3>
                      <small style={{ color: '#52655f' }}>
                        Not supported in this release. Integration and device acceptance are not
                        open.
                      </small>
                    </section>
                  </div>
                  <div
                    data-testid="notif-overview-work-row"
                    className="notification-redesign__work-row"
                  >
                    <section style={styles.card} aria-labelledby="notif-manage-messages-heading">
                      <h3 id="notif-manage-messages-heading" style={styles.cardTitle}>
                        Manage messages
                      </h3>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '10px 0' }}>
                        {visibleTabs.some((t) => t.key === 'events') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('events')}
                          >
                            Event catalogue
                          </button>
                        )}
                        {visibleTabs.some((t) => t.key === 'smsTemplates') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('smsTemplates')}
                          >
                            SMS templates
                          </button>
                        )}
                        {visibleTabs.some((t) => t.key === 'emailTemplates') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('emailTemplates')}
                          >
                            Email templates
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
                        <strong>Configuration stages</strong>
                        <div>
                          Proposal, independent decision, then activation. No message is sent by
                          editing or previewing a template.
                        </div>
                      </div>
                    </section>
                    <section style={styles.card} aria-labelledby="notif-operational-work-heading">
                      <h3 id="notif-operational-work-heading" style={styles.cardTitle}>
                        Operational work
                      </h3>
                      <div style={{ display: 'grid', gap: 8, margin: '10px 0' }}>
                        {visibleTabs.some((t) => t.key === 'deliveries') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('deliveries')}
                          >
                            Delivery history
                          </button>
                        )}
                        {visibleTabs.some((t) => t.key === 'providers') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab('providers')}
                          >
                            Governed providers
                          </button>
                        )}
                        {topTabs.some((t) => t.key === 'sendMessage') && (
                          <button
                            type="button"
                            style={styles.secondarySmallBtn}
                            onClick={() => setActiveTab(activeSendMessageTarget)}
                          >
                            Custom messaging scope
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
                  <summary>Channel and service signals &amp; governance details</summary>
                  <p role="note">
                    <strong>Governed operations.</strong> Changes require their existing
                    authorization and approval steps. Reference data, provider configuration and
                    delivery outcomes are distinct; opening this workspace does not start workers or
                    send tests.
                  </p>
                  <div className="notification-redesign__section-heading">
                    <p>WORKSPACE OVERVIEW</p>
                    <h2>Channel and service signals</h2>
                    <span>
                      Read each source independently. A configured provider or enabled trigger does
                      not guarantee a delivery.
                    </span>
                  </div>
                  <nav
                    className="notification-redesign__overview-links"
                    aria-label="Notification overview shortcuts"
                  >
                    {(
                      [
                        ['events', 'Explore event catalogue', 'Review saved trigger gates'],
                        ['providers', 'Review provider status', 'Inspect reported channel posture'],
                        ['deliveries', 'Inspect deliveries', 'Review loaded delivery records'],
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
                    <section style={styles.card} aria-label="SMS channel status">
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>SMS Channel</h3>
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
                              ? 'AVAILABLE (COARSE)'
                              : 'UNAVAILABLE (COARSE)'
                            : (providerStatus?.sms?.operationalStatus ??
                              (!permissions.canViewProviderStatus
                                ? 'SCOPE RESTRICTED'
                                : loadingInitial
                                  ? 'LOADING…'
                                  : 'STATUS UNAVAILABLE'))}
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
                            : 'Registry unavailable'}
                        </div>
                        <div>
                          <strong>Security events in catalogue:</strong> {eventStats.security}{' '}
                          (direct-send flows are managed separately)
                        </div>
                        <div>
                          <strong>Agent SMS Note:</strong> Agent leg skipped until authoritative
                          Agent phone model (D-N6)
                        </div>
                      </div>
                    </section>

                    <section style={styles.card} aria-label="Email channel status">
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>Email Channel</h3>
                        {emailChannelBlocked ? (
                          <span
                            style={styles.blockedBadge}
                            data-testid="overview-email-blocked-badge"
                          >
                            CHANNEL SUPPORT UNAVAILABLE
                          </span>
                        ) : !permissions.canViewProviderStatus ? (
                          <span
                            style={styles.mutedBadge}
                            data-testid="overview-email-restricted-badge"
                          >
                            SCOPE RESTRICTED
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
                            STATUS UNAVAILABLE
                          </span>
                        ) : providerStatus.projectionScope === 'MINIMAL' ? (
                          <span style={styles.mutedBadge} data-testid="overview-email-coarse-badge">
                            {providerStatus.email.operationalStatus === 'READY'
                              ? 'AVAILABLE (COARSE)'
                              : 'UNAVAILABLE (COARSE)'}
                          </span>
                        ) : providerStatus.email.operationalStatus === 'NOT_CONFIGURED' ||
                          String(providerStatus.email.provider).toUpperCase() === 'NONE' ? (
                          <span
                            style={styles.mutedBadge}
                            data-testid="overview-email-disabled-badge"
                          >
                            NOT CONFIGURED (DARK)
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
                        Transactional Email with subject + body templates and verified{' '}
                        <code>customer_contact_methods</code> EMAIL resolution.
                      </p>
                      <div style={styles.kvList}>
                        <div>
                          <strong>Ordinary events with Email gate enabled:</strong>{' '}
                          {eventsSource === 'LIVE'
                            ? `${eventStats.emailEnabledCount} / ${eventStats.emailKnownCount} with known state`
                            : 'Registry unavailable'}
                        </div>
                        <div>
                          <strong>Customer Preference Column:</strong>{' '}
                          <code>notification_email_enabled</code>
                        </div>
                        <div>
                          <strong>Runtime Status:</strong>{' '}
                          {emailChannelBlocked
                            ? providerBlockedMsg
                              ? 'Provider status unavailable; channel support not established'
                              : 'EMAIL is not reported in the API channel list; database schema is not verified here'
                            : !permissions.canViewProviderStatus
                              ? 'Requires notification.provider.view or notification.view_deliveries'
                              : !providerStatus
                                ? loadingInitial
                                  ? 'Loading provider readiness…'
                                  : 'Provider status not loaded (unavailable)'
                                : providerStatus.projectionScope === 'MINIMAL'
                                  ? providerStatus.email.operationalStatus === 'READY'
                                    ? 'Available (coarse projection)'
                                    : 'Unavailable (coarse projection; cause not reported)'
                                  : providerStatus.email.operationalStatus === 'NOT_CONFIGURED' ||
                                      String(providerStatus.email.provider).toUpperCase() === 'NONE'
                                    ? `Confirmed disabled / dark (${providerStatus.email.provider || 'NONE'})`
                                    : `Provider: ${providerStatus.email.provider}`}
                        </div>
                      </div>
                    </section>

                    <section style={styles.card} aria-label="Event catalogue and outbox health">
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>Event & Outbox Health</h3>
                        <span
                          style={eventsSource === 'LIVE' ? styles.liveBadge : styles.mutedBadge}
                        >
                          {!permissions.canViewCatalogue
                            ? 'SCOPE RESTRICTED'
                            : eventsSource === 'LOADING'
                              ? 'CHECKING REGISTRY'
                              : eventsSource === 'LIVE'
                                ? 'DB REGISTRY READ'
                                : 'STATIC REFERENCE'}
                        </span>
                      </div>
                      <div style={styles.kvList}>
                        <div>
                          <strong>Catalogue Events:</strong>{' '}
                          {permissions.canViewCatalogue && eventsSource === 'LOADING' ? (
                            'Checking registry…'
                          ) : (
                            <>
                              {eventStats.total} ({eventStats.security} Security ·{' '}
                              {eventStats.transactional} Transactional · {eventStats.informational}{' '}
                              Informational)
                            </>
                          )}
                        </div>
                        <div>
                          <strong>Eligible Editable Triggers:</strong>{' '}
                          {eventsSource === 'LIVE'
                            ? `${eventStats.eligibleToggle} events`
                            : 'Registry unavailable'}
                        </div>
                        <div>
                          <strong>Outbox Worker Posture:</strong>{' '}
                          {providerStatus ? (
                            providerStatus.projectionScope === 'MINIMAL' ||
                            providerStatus.worker.redacted ? (
                              <span data-testid="overview-worker-redacted-badge">
                                REDACTED (MINIMAL PROJECTION)
                              </span>
                            ) : providerStatus.worker.enabled ? (
                              'ENABLED (reported; running activity is not confirmed)'
                            ) : (
                              'DISABLED (reported configuration)'
                            )
                          ) : permissions.canViewProviderStatus ? (
                            'Unloaded'
                          ) : (
                            'Requires provider status scope'
                          )}
                        </div>
                        <div>
                          <strong>Pending Shared Outbox:</strong>{' '}
                          {diagnostics?.pendingOutbox !== undefined
                            ? diagnostics.pendingOutbox
                            : outboxRows
                              ? `Unavailable; ${outboxRows.filter((r) => r.status === 'PENDING' || r.status === 'FAILED').length} pending or failed in loaded outbox sample (up to 25)`
                              : permissions.canViewDiagnostics || permissions.canViewOutbox
                                ? 'Unavailable'
                                : 'Requires diagnostics.view / outbox.view'}
                        </div>
                        <div>
                          <strong>Total Recorded Deliveries:</strong>{' '}
                          {permissions.canViewDeliveries
                            ? deliveryPageData &&
                              !deliveryError &&
                              !deliveryChannelBlockedMsg &&
                              !deliveryLoading
                              ? `${deliverySummary.totalAllPages} matching current filters`
                              : deliveryLoading
                                ? 'Loading…'
                                : 'Unavailable'
                            : 'Requires notification.view_deliveries'}
                        </div>
                      </div>
                    </section>
                  </div>

                  {/* Backend Coordination & Readiness Matrix (F-13 reconciled contracts) */}
                  <section
                    style={styles.card}
                    aria-label="Backend integration readiness matrix"
                    data-testid="backend-readiness-matrix"
                  >
                    <h3 style={styles.cardTitle}>Backend API Contract Reference</h3>
                    <p style={styles.cardDesc}>
                      Contract reference, not a live health check for every endpoint.
                      Policy-deferred capabilities (manual delivery retry and single-step template
                      activation without proposal) remain explicitly disabled.
                    </p>
                    <div
                      style={{ overflowX: 'auto' }}
                      role="region"
                      aria-label="Notification records table"
                      tabIndex={0}
                    >
                      <table style={styles.table}>
                        <thead>
                          <tr>
                            <th style={styles.th}>Capability / Surface</th>
                            <th style={styles.th}>Current Backend Contract</th>
                            <th style={styles.th}>Governance / Scope</th>
                            <th style={styles.th}>Evidence</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr>
                            <td style={styles.td}>
                              Delivery Diagnostics & Outbox Materialization Receipts
                            </td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/deliveries</code> ·{' '}
                              <code>GET /internal/notifications/outbox-receipts</code>
                            </td>
                            <td style={styles.td}>
                              <code>notification.view_deliveries</code>
                            </td>
                            <td style={styles.td}>
                              <span style={styles.mutedBadge}>CONTRACT LISTED</span>
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>
                              Shared Outbox, Diagnostics & Safe Runtime Config
                            </td>
                            <td style={styles.td}>
                              <code>GET /internal/outbox</code> ·{' '}
                              <code>GET /internal/diagnostics</code> ·{' '}
                              <code>GET /internal/configuration</code>
                            </td>
                            <td style={styles.td}>
                              <code>outbox.view</code> · <code>diagnostics.view</code>
                            </td>
                            <td style={styles.td}>
                              <span style={styles.mutedBadge}>CONTRACT LISTED</span>
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>
                              Two-Step Maker-Checker Approval & Proposal Execution
                            </td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/changes</code> ·{' '}
                              <code>
                                POST /internal/a2/workforce/approvals/:approvalId/approve|reject
                              </code>{' '}
                              ·{' '}
                              <code>POST /internal/notifications/changes/:approvalId/execute</code>
                            </td>
                            <td style={styles.td}>
                              <code>privileged:approve</code> (MFA, Maker ≠ Checker)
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
                            <td style={styles.td}>
                              DB Event Catalogue & Eligible Trigger Proposals
                            </td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/events</code> ·{' '}
                              <code>POST /internal/notifications/changes</code>
                            </td>
                            <td style={styles.td}>
                              <code>SUPER_ADMIN</code> · <code>notification.view_deliveries</code> ·
                              MFA
                            </td>
                            <td style={styles.td}>
                              {eventsBlockedMsg ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : !permissions.canViewCatalogue ? (
                                <span style={styles.mutedBadge}>NOT CHECKED</span>
                              ) : eventsSource === 'LOADING' ? (
                                <span style={styles.mutedBadge}>CHECKING</span>
                              ) : eventsSource === 'LIVE' ? (
                                <span style={styles.mutedBadge}>REGISTRY READ</span>
                              ) : (
                                <span style={styles.mutedBadge}>REFERENCE ONLY</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>
                              Editable SMS & Email Template Registry & Fixed-Sample Preview
                            </td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/templates</code> ·{' '}
                              <code>POST /internal/notifications/changes</code> ·{' '}
                              <code>POST /internal/notifications/templates/preview</code>
                            </td>
                            <td style={styles.td}>
                              <code>notification.view_events</code> ·{' '}
                              <code>notification.manage_templates</code>
                            </td>
                            <td style={styles.td}>
                              {templateBlocked.SMS || templateBlocked.EMAIL ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : templateErrors.SMS || templateErrors.EMAIL ? (
                                <span style={styles.blockedBadge}>UNAVAILABLE</span>
                              ) : loadedTemplateChannels.SMS && loadedTemplateChannels.EMAIL ? (
                                <span style={styles.mutedBadge}>REGISTRY READ</span>
                              ) : (
                                <span>NOT FULLY CHECKED</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>
                              Non-Secret Provider Status & Governed Provider Configs
                            </td>
                            <td style={styles.td}>
                              <code>GET /internal/notifications/provider-status</code> ·{' '}
                              <code>GET /internal/notifications/provider-config</code> ·{' '}
                              <code>POST /internal/notifications/provider-config/proposals</code>
                            </td>
                            <td style={styles.td}>
                              <code>notification.provider.view</code> ·{' '}
                              <code>notification.provider.configure</code>
                            </td>
                            <td style={styles.td}>
                              {providerBlockedMsg ? (
                                <span style={styles.blockedBadge}>BLOCKED</span>
                              ) : providerStatus ? (
                                <span style={styles.mutedBadge}>STATUS READ</span>
                              ) : loadingInitial && permissions.canViewProviderStatus ? (
                                <span style={styles.mutedBadge}>CHECKING</span>
                              ) : (
                                <span style={styles.mutedBadge}>NOT VERIFIED</span>
                              )}
                            </td>
                          </tr>
                          <tr>
                            <td style={styles.td}>Controlled Connectivity Probe Test-Send</td>
                            <td style={styles.td}>
                              <code>POST /internal/notifications/test-send</code> (
                              <code>channel</code> + <code>destination</code>)
                            </td>
                            <td style={styles.td}>
                              <code>notification.test_send</code> (workforce, no customer access)
                            </td>
                            <td style={styles.td}>
                              <span style={styles.mutedBadge}>CONTRACT LISTED</span>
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
                  <p>EVENT GOVERNANCE</p>
                  <h2>Event Catalogue &amp; Triggers</h2>
                  <span>
                    Search the loaded catalogue, review saved gates and prepare versioned changes
                    for approval.
                  </span>
                </div>
                {eventsBlockedMsg && (
                  <div
                    style={styles.blockedBanner}
                    role="status"
                    data-testid="events-catalogue-blocked-banner"
                  >
                    <span style={styles.blockedBadge}>BLOCKED</span>{' '}
                    <strong>Event Configuration Persistence Pending ARENA 1 Integration:</strong>{' '}
                    {eventsBlockedMsg} Displaying read-only code-derived catalogue reference.
                  </div>
                )}

                {!eventsBlockedMsg && eventsSource === 'OFFLINE_REFERENCE' && !loadingInitial && (
                  <div
                    style={styles.infoBanner}
                    role="status"
                    data-testid="catalogue-offline-reference-banner"
                  >
                    <strong>Static V1 Defaults Reference:</strong> Live event registry data was not
                    returned; displaying static read-only defaults aligned with{' '}
                    <code>NOTIFICATION_DEFAULTS_V1</code>.
                  </div>
                )}

                {!canProposeTriggerChange && (
                  <div data-testid="events-readonly-scope-notice">
                    <Alert tone="info">
                      Read-only catalogue view. Proposals require a non-read-only SUPER_ADMIN
                      workforce session with notification.view_deliveries and MFA; the server makes
                      the final authorization decision. SECURITY events remain locked.
                    </Alert>
                  </div>
                )}

                {/* Filter Bar */}
                <section
                  className="notification-redesign__event-filters"
                  aria-label="Event catalogue filters"
                >
                  <div className="notification-redesign__event-filter-heading">
                    <div>
                      <p className="notification-redesign__eyebrow">FIND EVENTS</p>
                      <h3>Filter catalogue</h3>
                      <p>Filters apply to the currently loaded catalogue.</p>
                    </div>
                    <Button
                      size="sm"
                      onClick={() => {
                        setEventSearch('');
                        setEventClassFilter('ALL');
                        setEventGovernanceFilter('ALL');
                      }}
                    >
                      Reset filters
                    </Button>
                  </div>
                  <div style={styles.filterGrid}>
                    <div>
                      <label htmlFor="event-search-input" style={styles.label}>
                        Search Event or Description
                      </label>
                      <input
                        id="event-search-input"
                        aria-label="Search event or description"
                        type="text"
                        style={styles.input}
                        placeholder="e.g. funding, cash_to_cash, support…"
                        value={eventSearch}
                        onChange={(e) => setEventSearch(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="event-class-filter" style={styles.label}>
                        Delivery Class
                      </label>
                      <select
                        id="event-class-filter"
                        aria-label="Delivery class filter"
                        style={styles.select}
                        value={eventClassFilter}
                        onChange={(e) => setEventClassFilter(e.target.value)}
                      >
                        <option value="ALL">All classes</option>
                        <option value="SECURITY">SECURITY (Mandatory Direct-Send)</option>
                        <option value="TRANSACTIONAL">TRANSACTIONAL</option>
                        <option value="INFORMATIONAL">INFORMATIONAL</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="event-governance-filter" style={styles.label}>
                        Trigger Governance
                      </label>
                      <select
                        id="event-governance-filter"
                        aria-label="Trigger governance filter"
                        style={styles.select}
                        value={eventGovernanceFilter}
                        onChange={(e) => setEventGovernanceFilter(e.target.value)}
                      >
                        <option value="ALL">All events</option>
                        <option value="ELIGIBLE">Eligible editable triggers only</option>
                        <option value="LOCKED">Locked triggers only</option>
                      </select>
                    </div>
                  </div>
                  <p className="notification-redesign__event-count" role="status">
                    Showing {filteredEvents.length} of {events.length} catalogue events.
                  </p>
                </section>

                {triggerReview && (
                  <div role="alert" data-testid="trigger-review-lock">
                    Proposal outcome for {triggerReview.eventType} / {triggerReview.channel}{' '}
                    requires independent review. Review the current event configuration, proposal
                    queue and audit records before acknowledging; a fresh read or absent proposal
                    cannot exclude a late commit. This local safeguard is lost on exit or session
                    change.{' '}
                    <button
                      type="button"
                      disabled={isSavingTrigger}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Have you independently reviewed event configuration, proposals and audit records, including a possible late commit? This discards the open trigger draft.',
                          )
                        ) {
                          setEditingTriggerEvent(null);
                          setTriggerReason('');
                          setTriggerReview(null);
                        }
                      }}
                    >
                      Acknowledge independent trigger review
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
                    aria-label="Configure event triggers"
                    data-testid="event-trigger-config-panel"
                  >
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>
                        Configure Eligible Triggers — <code>{editingTriggerEvent.eventType}</code>
                      </h3>
                      <Button
                        size="sm"
                        disabled={isSavingTrigger}
                        onClick={() => {
                          if (
                            triggerDirty &&
                            !window.confirm(
                              'Discard this trigger draft? Any unconfirmed proposal may still exist.',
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
                          This event is disabled. Enabling a channel alone will not send
                          notifications; saved channel choices are preserved when the event is
                          disabled or re-enabled.
                        </Alert>
                      </div>
                    )}
                    <p>
                      Disabling the event suppresses both channels without changing their saved
                      choices; re-enabling it uses those choices. These controls are drafts from the
                      effective registry snapshot. Each changed control creates a separate proposal
                      requiring approval and execution before it takes effect.
                    </p>
                    <div
                      data-testid="event-gate-application-notice"
                      role="note"
                      style={{ ...styles.card, margin: '12px 0' }}
                    >
                      <p style={styles.cardDesc}>
                        <strong>Unchanged until application.</strong> The saved gate stays in effect
                        until an approved proposal is executed.
                      </p>
                      <p style={styles.cardDesc}>
                        <strong>Gate is not delivery.</strong> Saving, approving or applying a gate
                        change sends no message. Message sent: No.
                      </p>
                    </div>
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
                        The registry is not currently available. Your draft remains open, but
                        submission is paused until a live read returns.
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
                            label: 'Event master enabled',
                            testId: 'toggle-event-enabled-checkbox',
                            value: draftEventEnabled,
                            setValue: setDraftEventEnabled,
                          },
                          {
                            channel: 'SMS' as const,
                            label: 'SMS enabled',
                            testId: 'toggle-sms-enabled-checkbox',
                            value: draftSmsEnabled,
                            setValue: setDraftSmsEnabled,
                          },
                          {
                            channel: 'EMAIL' as const,
                            label: 'Email enabled',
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
                            ? 'Versioned configuration unavailable; refresh the registry.'
                            : snapshot.locked
                              ? 'This control is locked.'
                              : `Effective when opened: ${snapshot.enabled ? 'enabled' : 'disabled'}.`;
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
                          label="Operational audit reason (required)"
                          htmlFor="trigger-audit-reason"
                          hint="10 to 500 characters; recorded with each proposal."
                        >
                          <input
                            id="trigger-audit-reason"
                            data-testid="trigger-reason-input"
                            type="text"
                            className="mn-input"
                            aria-describedby="trigger-audit-reason-hint"
                            placeholder="Explain why this configuration is changing"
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
                        {isSavingTrigger ? 'Submitting…' : 'Submit changes for approval'}
                      </Button>
                    </form>
                  </section>
                )}

                {/* Event Catalogue Table */}
                <section
                  className="notification-redesign__event-results"
                  style={styles.card}
                  aria-label="Event catalogue results"
                >
                  <p className="notification-redesign__eyebrow">LOADED CATALOGUE</p>
                  <h3>Event and channel settings</h3>
                  <p>
                    Event and saved channel settings are the last loaded registry state. Effective
                    channels show configuration gates, not a delivery guarantee: recipient
                    eligibility, preferences and provider state also apply. Proposals show only the
                    loaded approval queue (and this session's new receipts); refresh for current
                    status.
                  </p>
                  {filteredEvents.length === 0 && (
                    <div className="notification-redesign__event-empty">
                      No catalogue events match these filters.
                    </div>
                  )}
                  <div
                    style={{ overflowX: 'auto' }}
                    role="region"
                    aria-label="Event catalogue table"
                    tabIndex={0}
                  >
                    <table
                      style={{ ...styles.table, tableLayout: 'fixed', overflowWrap: 'anywhere' }}
                      data-testid="notification-events-table"
                    >
                      <thead>
                        <tr>
                          <th style={{ ...styles.th, width: '24%' }}>Event</th>
                          <th style={{ ...styles.th, width: '13%' }}>Recipient</th>
                          <th style={{ ...styles.th, width: '17%' }}>Saved gate</th>
                          <th style={{ ...styles.th, width: '17%' }}>Effective state</th>
                          <th style={{ ...styles.th, width: '29%' }}>Actions</th>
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
                                <div>
                                  <code>{row.eventType}</code>
                                </div>
                                <div
                                  style={{
                                    fontSize: 12,
                                    color: 'var(--mn-text-secondary, #52655f)',
                                    marginTop: 2,
                                  }}
                                >
                                  {row.description}
                                </div>
                                <div
                                  style={{
                                    marginTop: 6,
                                    display: 'flex',
                                    gap: 6,
                                    flexWrap: 'wrap',
                                    alignItems: 'center',
                                  }}
                                >
                                  <span
                                    style={
                                      row.deliveryClass === 'SECURITY'
                                        ? styles.securityChip
                                        : row.deliveryClass === 'TRANSACTIONAL'
                                          ? styles.transactionalChip
                                          : styles.infoChip
                                    }
                                  >
                                    {row.deliveryClass}
                                  </span>
                                  <span style={{ fontSize: 12 }} title="Runtime wiring">
                                    {row.runtimeTriggerState}
                                  </span>
                                </div>
                              </td>
                              <td style={styles.td}>{row.recipientTarget}</td>
                              <td style={styles.td}>
                                <div style={{ fontSize: 12, display: 'grid', gap: 4 }}>
                                  <div>
                                    Event:{' '}
                                    <span data-testid={`event-master-${row.eventType}`}>
                                      {eventsSource !== 'LIVE'
                                        ? 'UNAVAILABLE'
                                        : row.eventEnabled === undefined
                                          ? row.deliveryClass === 'SECURITY'
                                            ? 'NOT APPLICABLE'
                                            : 'UNAVAILABLE'
                                          : row.eventEnabled
                                            ? 'ENABLED'
                                            : 'DISABLED'}
                                    </span>
                                  </div>
                                  <div>
                                    SMS saved:{' '}
                                    <span data-testid={`saved-sms-${row.eventType}`}>
                                      {eventsSource !== 'LIVE' || row.smsEnabled === undefined
                                        ? 'UNAVAILABLE'
                                        : row.smsEnabled
                                          ? 'ENABLED'
                                          : 'DISABLED'}
                                    </span>
                                  </div>
                                  <div>
                                    Email saved:{' '}
                                    <span data-testid={`saved-email-${row.eventType}`}>
                                      {eventsSource !== 'LIVE' || row.emailEnabled === undefined
                                        ? 'UNAVAILABLE'
                                        : row.emailEnabled
                                          ? 'ENABLED'
                                          : 'DISABLED'}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td style={styles.td}>
                                <div
                                  data-testid={`effective-channels-${row.eventType}`}
                                  style={{ fontWeight: 600 }}
                                >
                                  {eventsSource === 'LIVE'
                                    ? effectiveConfiguredChannels(row)
                                    : 'Unavailable'}
                                </div>
                                <div
                                  style={{
                                    fontSize: 12,
                                    color: 'var(--mn-text-secondary, #52655f)',
                                    marginTop: 4,
                                  }}
                                >
                                  Configuration gate only. Recipient eligibility, preferences and
                                  provider state are not evaluated here, so this is not a delivery
                                  guarantee.
                                </div>
                              </td>
                              <td style={{ ...styles.td, whiteSpace: 'normal' }}>
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: 6,
                                    flexDirection: 'column',
                                    alignItems: 'flex-start',
                                    maxWidth: '100%',
                                    minWidth: 0,
                                  }}
                                >
                                  <Button
                                    size="sm"
                                    disabled={loadingInitial || eventsSource === 'LOADING'}
                                    aria-label={`Inspect event ${row.eventType}`}
                                    onClick={() => setInspectedEvent(row)}
                                  >
                                    Inspect
                                  </Button>
                                  <Button
                                    size="sm"
                                    data-testid={`configure-trigger-${row.eventType}`}
                                    disabled={configureDisabled}
                                    title={
                                      isLocked
                                        ? (row.lockReason ?? 'Trigger is locked by policy')
                                        : !canProposeTriggerChange
                                          ? 'Requires SUPER_ADMIN, notification.view_deliveries and MFA'
                                          : eventsSource !== 'LIVE' || !hasEditableTarget
                                            ? 'Live, unlocked versioned configuration is required'
                                            : undefined
                                    }
                                    aria-label={`${isLocked ? 'Locked' : 'Configure Triggers'} for ${row.eventType}`}
                                    onClick={(event) => {
                                      triggerOriginRef.current = event.currentTarget;
                                      openTriggerConfigDrawer(row);
                                    }}
                                  >
                                    {isLocked ? 'Locked' : 'Configure Triggers'}
                                  </Button>
                                  <button
                                    type="button"
                                    style={styles.secondarySmallBtn}
                                    aria-label={`Inspect provider for ${row.eventType}`}
                                    onClick={() => setActiveTab('providers')}
                                  >
                                    Inspect provider
                                  </button>
                                  {row.templateEditable && (
                                    <>
                                      <button
                                        type="button"
                                        style={styles.secondarySmallBtn}
                                        aria-label={`SMS Template for ${row.eventType}`}
                                        onClick={() => {
                                          setTemplateJump({
                                            channel: 'SMS',
                                            eventType: row.eventType,
                                            sequence: ++templateJumpSequence.current,
                                          });
                                          setActiveTab('smsTemplates');
                                        }}
                                      >
                                        SMS Template
                                      </button>
                                      <button
                                        type="button"
                                        style={styles.secondarySmallBtn}
                                        aria-label={`Email Template for ${row.eventType}`}
                                        onClick={() => {
                                          setTemplateJump({
                                            channel: 'EMAIL',
                                            eventType: row.eventType,
                                            sequence: ++templateJumpSequence.current,
                                          });
                                          setActiveTab('emailTemplates');
                                        }}
                                      >
                                        Email Template
                                      </button>
                                    </>
                                  )}
                                </div>
                                <div style={{ fontSize: 12, marginTop: 8 }}>
                                  <div>
                                    {isLocked ? (
                                      <span
                                        title={row.lockReason ?? undefined}
                                        style={styles.lockedChip}
                                      >
                                        LOCKED
                                      </span>
                                    ) : eventsSource !== 'LIVE' || !hasEditableTarget ? (
                                      'Eligibility: UNAVAILABLE'
                                    ) : (
                                      <span style={styles.eligibleChip}>ELIGIBLE</span>
                                    )}
                                  </div>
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
                                      'Approval status unavailable'
                                    ) : (
                                      'None in loaded queue'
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
                  <p className="notification-redesign__table-hint">
                    Scroll horizontally to inspect all event and action columns.
                  </p>
                </section>
                {inspectedEvent && (
                  <WorkspaceDrawer
                    label="Event catalogue inspection"
                    className="notification-redesign__event-drawer"
                    onDismiss={() => setInspectedEvent(null)}
                  >
                    <div className="notification-redesign__event-detail">
                      <p className="notification-redesign__eyebrow">READ-ONLY CATALOGUE SNAPSHOT</p>
                      <div className="notification-redesign__event-detail-heading">
                        <h3>{inspectedEvent.eventType}</h3>
                        <Button size="sm" onClick={() => setInspectedEvent(null)}>
                          Close inspection
                        </Button>
                      </div>
                      <p>{inspectedEvent.description}</p>
                      <p>
                        {eventsSource === 'LIVE'
                          ? 'Last loaded registry state. Effective configuration is not a delivery guarantee.'
                          : 'Code-derived reference only; live configuration is unavailable.'}
                      </p>
                      <dl>
                        <div>
                          <dt>Delivery class</dt>
                          <dd>{inspectedEvent.deliveryClass}</dd>
                        </div>
                        <div>
                          <dt>Recipient target</dt>
                          <dd>{inspectedEvent.recipientTarget}</dd>
                        </div>
                        <div>
                          <dt>Runtime wiring</dt>
                          <dd>{inspectedEvent.runtimeTriggerState}</dd>
                        </div>
                        <div>
                          <dt>Event master</dt>
                          <dd>
                            {eventsSource !== 'LIVE'
                              ? 'Unavailable'
                              : inspectedEvent.eventEnabled === undefined
                                ? inspectedEvent.deliveryClass === 'SECURITY'
                                  ? 'Not applicable'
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
                          <dt>Effective channels</dt>
                          <dd>
                            {eventsSource === 'LIVE'
                              ? effectiveConfiguredChannels(inspectedEvent)
                              : 'Unavailable'}
                          </dd>
                        </div>
                        <div>
                          <dt>Governance</dt>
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
                          <strong>Policy:</strong> {inspectedEvent.lockReason}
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
                  <p>GOVERNED CHANGES</p>
                  <h2>Notification approvals</h2>
                  <span>
                    Review the loaded notification queue and use the existing checker decision and
                    execution controls. Approval and execution are distinct governed steps.
                  </span>
                </div>
                <nav
                  className="notification-redesign__approval-nav"
                  aria-label="Notification approval sections"
                >
                  <a href="#notification-approval-queue">Change queue</a>
                  <a href="#notification-direct-approval">Direct decision</a>
                  {permissions.canViewAudit && (
                    <a href="#notification-approval-audit">Audit sample</a>
                  )}
                </nav>
                {/* Operator Governance Posture */}
                <section
                  style={styles.card}
                  className="notification-redesign__approval-posture"
                  aria-label="Notification governance posture"
                >
                  <p className="notification-redesign__eyebrow">YOUR SESSION</p>
                  <h3 style={styles.cardTitle}>Maker-Checker Governance Posture</h3>
                  <div style={styles.kvList}>
                    <div>
                      <strong>Authenticated principal:</strong>{' '}
                      <RecordedRequester
                        principalId={currentPrincipalId}
                        currentPrincipalId={currentPrincipalId}
                      />{' '}
                      · Roles: <code>{principal.roles.join(', ') || 'NONE'}</code> · Session
                      Assurance:{' '}
                      <strong
                        style={{ color: permissions.hasMfaAssurance ? '#166534' : '#B45309' }}
                      >
                        {principal.assuranceLevel}
                      </strong>
                    </div>
                    <div>
                      <strong>Maker Capabilities:</strong> Templates (
                      {permissions.canManageTemplates ? 'Granted' : 'Not granted'}) · Event Triggers
                      ({canProposeTriggerChange ? 'Granted' : 'Not granted'})
                    </div>
                    <div>
                      <strong>Checker Capabilities:</strong> Approve Templates (
                      {hasNotificationCheckerIdentity &&
                      permissions.hasMfaAssurance &&
                      permissions.canApproveTemplates
                        ? 'Available'
                        : 'Not available'}
                      ) · Approve Triggers (
                      {hasNotificationCheckerIdentity &&
                      permissions.hasMfaAssurance &&
                      permissions.canApproveConfiguration
                        ? 'Available'
                        : 'Not available'}
                      ) · Separation of Duties:{' '}
                      <strong>Maker ≠ Checker; server authorization applies</strong>
                    </div>
                  </div>
                  {!permissions.hasMfaAssurance &&
                    (permissions.canApproveTemplates || permissions.canApproveConfiguration) && (
                      <div
                        style={{ ...styles.blockedBanner, marginTop: 10 }}
                        role="alert"
                        data-testid="approvals-mfa-required-banner"
                      >
                        MFA session assurance is required to approve or reject governed notification
                        template or configuration changes.
                      </div>
                    )}
                </section>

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
                  aria-label="Notification change requests queue"
                >
                  <p className="notification-redesign__eyebrow">LOADED QUEUE</p>
                  <div style={styles.cardTitleRow}>
                    <h3 style={styles.cardTitle}>
                      Notification Configuration & Template Change Requests (
                      {combinedChangeRequests.length})
                    </h3>
                    {changeRequestsBlockedMsg && (
                      <span style={styles.blockedBadge} data-testid="change-requests-blocked-badge">
                        QUEUE API BLOCKED (ARENA 3)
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
                      A decision or execution was not confirmed. Refresh the queue before acting on
                      its entries, then independently review the approval, configuration and audit
                      records. If the queue is unavailable, obtain an authorized external review. A
                      fresh read cannot exclude a late commit; this local safeguard is lost on exit
                      or session change.{' '}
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
                          if (
                            window.confirm(
                              'Have you independently reviewed the approval, configuration and audit records, including the possibility of a late commit?',
                            )
                          )
                            setQueueNeedsRefresh(false);
                        }}
                      >
                        Acknowledge independent approval review
                      </button>
                    </div>
                  )}
                  {loadingInitial ? (
                    <p role="status">
                      Refreshing the queue; shown entries are last known and cannot be actioned.
                    </p>
                  ) : changeRequestsBlockedMsg || globalLoadErrors.changeRequests ? (
                    <p role="status">
                      Current queue is unavailable; any shown entries are last known and cannot be
                      actioned.
                    </p>
                  ) : queueNeedsRefresh ? (
                    <p role="status">Actions remain locked pending independent review.</p>
                  ) : !(
                      permissions.canViewCatalogue ||
                      permissions.canApproveTemplates ||
                      permissions.canApproveConfiguration
                    ) ? (
                    <p role="status">Current session cannot read the notification queue.</p>
                  ) : (
                    <p>
                      Search and status filters apply only to the loaded queue and session receipts,
                      not the full history.
                    </p>
                  )}
                  <div className="notification-redesign__approval-filters">
                    <label>
                      Search loaded changes
                      <input
                        aria-label="Search loaded notification changes"
                        value={queueSearch}
                        onChange={(e) => setQueueSearch(e.target.value)}
                        placeholder="Approval ID, event or requester"
                        style={styles.input}
                      />
                    </label>
                    <label>
                      Status
                      <select
                        aria-label="Notification change status"
                        value={queueStatus}
                        onChange={(e) => setQueueStatus(e.target.value)}
                        style={styles.select}
                      >
                        <option value="ALL">All statuses</option>
                        <option value="PENDING_APPROVAL">Pending approval</option>
                        <option value="APPROVED">Approved</option>
                        <option value="APPLIED">Applied</option>
                        <option value="REJECTED">Rejected</option>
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
                      Reset queue filters
                    </button>
                  </div>
                  <p role="status" className="notification-redesign__approval-count">
                    Showing {filteredChangeRequests.length} of {combinedChangeRequests.length}{' '}
                    loaded entries.
                  </p>
                  {(permissions.canApproveTemplates || permissions.canApproveConfiguration) && (
                    <div style={{ marginBottom: 12 }}>
                      <label htmlFor="queue-decision-comment" style={styles.label}>
                        Checker Verification / Rejection Comment
                      </label>
                      <input
                        id="queue-decision-comment"
                        aria-label="Queue checker decision comment"
                        data-testid="queue-decision-comment-input"
                        type="text"
                        style={styles.input}
                        placeholder="Required for rejection (min 5 chars); optional audit note for approval…"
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
                          ? 'Notification queue unavailable.'
                          : !(
                                permissions.canViewCatalogue ||
                                permissions.canApproveTemplates ||
                                permissions.canApproveConfiguration
                              )
                            ? 'Notification queue is restricted.'
                            : combinedChangeRequests.length === 0
                              ? 'No notification change requests returned in the loaded queue.'
                              : 'No loaded changes match these filters.'}
                    </div>
                  ) : (
                    <div
                      style={{ overflowX: 'auto' }}
                      role="region"
                      aria-label="Notification change requests table"
                      tabIndex={0}
                    >
                      <table style={styles.table} data-testid="notification-change-requests-table">
                        <thead>
                          <tr>
                            <th style={styles.th}>Request / Approval ID</th>
                            <th style={styles.th}>Type</th>
                            <th style={styles.th}>Event & Channel</th>
                            <th style={styles.th}>Summary</th>
                            <th style={styles.th}>Requested By</th>
                            <th style={styles.th}>Status</th>
                            <th style={styles.th}>Checker Actions</th>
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
                                  <code>{reqRow.approvalId ?? reqRow.id}</code>
                                </td>
                                <td style={styles.td}>{reqRow.changeType}</td>
                                <td style={styles.td}>
                                  <code>{reqRow.eventType}</code> ({reqRow.channel})
                                </td>
                                <td style={styles.td}>{reqRow.summary}</td>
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
                                    {reqRow.status}
                                  </span>
                                  {reqRow.status === 'APPLIED' && (
                                    <div
                                      data-testid={`change-applied-receipt-${reqRow.id}`}
                                      style={{ ...styles.cardDesc, marginTop: 4 }}
                                    >
                                      Applied to the saved configuration. Message sent: No.
                                    </div>
                                  )}
                                </td>
                                <td style={styles.td}>
                                  <button
                                    type="button"
                                    style={styles.secondarySmallBtn}
                                    aria-label={`Inspect change ${reqRow.approvalId ?? reqRow.id}`}
                                    onClick={(event) => {
                                      reviewOrigin.current = event.currentTarget;
                                      setReviewedChange(reqRow);
                                    }}
                                  >
                                    Inspect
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
                                        aria-label={`Approve change ${reqRow.approvalId ?? reqRow.id}`}
                                        disabled={!canAct}
                                        title={
                                          isSelf
                                            ? 'Self-approval prohibited (Maker ≠ Checker)'
                                            : !permissions.hasMfaAssurance
                                              ? 'MFA session assurance required'
                                              : undefined
                                        }
                                        style={
                                          canAct ? styles.approveSmallBtn : styles.disabledSmallBtn
                                        }
                                        onClick={() => void handleQueueDecision(reqRow, 'approve')}
                                      >
                                        {isSelf ? 'Maker ≠ Checker' : 'Approve'}
                                      </button>
                                      <button
                                        type="button"
                                        data-testid={`reject-change-${reqRow.id}`}
                                        aria-label={`Reject change ${reqRow.approvalId ?? reqRow.id}`}
                                        disabled={!canAct}
                                        style={
                                          canAct ? styles.rejectSmallBtn : styles.disabledSmallBtn
                                        }
                                        onClick={() => void handleQueueDecision(reqRow, 'reject')}
                                      >
                                        Reject
                                      </button>
                                    </div>
                                  ) : reqRow.status === 'APPROVED' && hasCheckerScope ? (
                                    <button
                                      type="button"
                                      data-testid={`execute-change-${reqRow.id}`}
                                      aria-label={`Execute approved change ${reqRow.approvalId ?? reqRow.id}`}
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
                                          ? 'Self-execution prohibited (Maker ≠ Checker)'
                                          : !permissions.hasMfaAssurance
                                            ? 'MFA session assurance required'
                                            : 'Execute approved proposal via POST /internal/notifications/changes/:approvalId/execute'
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
                                        ? 'Maker ≠ Checker'
                                        : executingApprovalId === reqRow.id
                                          ? 'Executing…'
                                          : 'Execute Approved'}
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
                  <p className="notification-redesign__table-hint">
                    Scroll horizontally to inspect all change and checker columns.
                  </p>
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
                      aria-label="Notification change inspection"
                      data-testid="notification-change-inspector"
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          closeChangeInspection();
                        }
                      }}
                    >
                      <p className="notification-redesign__eyebrow">READ-ONLY QUEUE SNAPSHOT</p>
                      <div style={styles.cardTitleRow}>
                        <h3 style={styles.cardTitle}>Change inspection</h3>
                        <button
                          type="button"
                          style={styles.secondarySmallBtn}
                          onClick={closeChangeInspection}
                        >
                          Close inspection
                        </button>
                      </div>
                      <p>
                        Snapshot from the loaded queue. Frozen details may be unavailable; confirm
                        the current proposal and policy before deciding.
                      </p>
                      <details
                        data-testid="change-inspection-diagnostics"
                        style={{ margin: '4px 0 8px' }}
                      >
                        <summary style={styles.cardDesc}>Diagnostics</summary>
                        <p style={styles.cardDesc}>
                          Approval ID: <code>{reviewedChange.approvalId ?? reviewedChange.id}</code>
                        </p>
                      </details>
                      <dl className="notification-redesign__review-facts">
                        <div>
                          <dt>Event and channel</dt>
                          <dd>
                            {reviewedChange.eventType} · {reviewedChange.channel}
                          </dd>
                        </div>
                        <div>
                          <dt>Type and status</dt>
                          <dd>
                            {reviewedChange.changeType} · {reviewedChange.status}
                          </dd>
                        </div>
                        <div>
                          <dt>Requested by</dt>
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
                          <strong>Proposed subject:</strong> {reviewedChange.proposedSubject}
                        </div>
                      )}
                      {reviewedChange.proposedBody && (
                        <div className="notification-redesign__review-body">
                          <strong>Proposed body:</strong>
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
                            proposed: {reviewedChange[key] ? 'enabled' : 'disabled'}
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
                            <h4 style={styles.cardTitle}>Current | Proposed</h4>
                            <p style={styles.cardDesc}>{CHANGE_REVIEW_NOTE}</p>
                            <table style={styles.table} aria-label="Current and proposed values">
                              <thead>
                                <tr>
                                  <th style={styles.th}>Item</th>
                                  <th style={styles.th}>Current</th>
                                  <th style={styles.th}>Proposed</th>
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
                              <strong>{stage.stage}:</strong> {stage.state}. {stage.detail}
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
                        aria-label="Decision checks"
                        style={{ ...styles.drawerCard, marginTop: 0 }}
                      >
                        <h3 style={styles.cardTitle}>Decision checks</h3>
                        <ul style={styles.cardDesc}>
                          <li>
                            <strong>Independent checker.</strong> The approver must be a different
                            authorized person from the requester. The server enforces this rule.
                          </li>
                          <li>
                            <strong>Approval is not application.</strong> Approving does not execute
                            or activate the change. Execution is a separate step.
                          </li>
                          <li>
                            <strong>No send.</strong> Approval and execution send no message.
                            Message sent: No.
                          </li>
                          <li>
                            <strong>Channel unchanged.</strong> Channel enablement is separate and
                            is not changed by this decision.
                          </li>
                        </ul>
                      </aside>
                    </div>
                  </div>
                )}

                {/* LIVE Generic Workforce Approval Decision & Approved Proposal Execution Form */}
                <section
                  id="notification-direct-approval"
                  tabIndex={-1}
                  className="notification-redesign__approval-section"
                  style={styles.card}
                  aria-label="Direct workforce approval decision"
                  data-testid="live-workforce-approval-section"
                >
                  <div style={styles.cardTitleRow}>
                    <h3 style={styles.cardTitle}>
                      Direct Workforce Approval &amp; Two-Step Execution
                    </h3>
                    <span style={styles.mutedBadge}>GOVERNED ACTIONS</span>
                  </div>
                  <p style={styles.cardDesc}>
                    Authorized <code>FINANCE_CONTROLLER</code> checkers with{' '}
                    <code>privileged:approve</code> and <code>MFA</code> assurance can approve or
                    reject governed Approval IDs directly, and execute notification proposals
                    already in <code>APPROVED</code> state (recovering proposals approved in the
                    generic Workforce Approvals queue).
                  </p>
                  <ul data-testid="approval-decision-checks" style={styles.cardDesc}>
                    <li>
                      The checker must be a different authorized person from the requester; a
                      requester cannot approve their own proposal.
                    </li>
                    <li>
                      Approve and Execute are separate actions. Approving does not execute or
                      activate the change.
                    </li>
                    <li>Approval and execution send no message. Message sent: No.</li>
                  </ul>
                  <div style={styles.filterGrid}>
                    <div>
                      <label htmlFor="direct-approval-id" style={styles.label}>
                        Pending or Approved Approval ID (UUID)
                      </label>
                      <input
                        id="direct-approval-id"
                        aria-label="Pending approval ID"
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
                        Audit Comment / Rejection Reason
                      </label>
                      <input
                        id="direct-approval-comment"
                        aria-label="Approval decision comment"
                        data-testid="direct-workforce-approval-comment-input"
                        type="text"
                        style={styles.input}
                        placeholder="Verification note or rejection reason…"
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
                      Sign & Approve Action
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
                        (permissions.canApproveTemplates || permissions.canApproveConfiguration) &&
                        permissions.hasMfaAssurance &&
                        executingApprovalId === null
                          ? styles.secondaryBtn
                          : styles.primaryBtnDisabled
                      }
                      onClick={() => void handleExecuteApprovedChange(checkerApprovalId)}
                    >
                      {executingApprovalId !== null ? 'Executing…' : 'Execute Approved Proposal'}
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
                      Reject Action
                    </button>
                  </div>
                </section>

                {/* Governance Audit Trail (F-02 — normalized actor + full non-provider notification governance entity coverage) */}
                {permissions.canViewAudit && (
                  <section
                    id="notification-approval-audit"
                    tabIndex={-1}
                    className="notification-redesign__approval-section"
                    style={styles.card}
                    aria-label="Notification governance audit records"
                    data-testid="notification-governance-audit-section"
                  >
                    <h3 style={styles.cardTitle}>Recent Notification Governance Audit Events</h3>
                    <p style={styles.cardDesc}>
                      Covers <code>NOTIFICATION_TEMPLATE</code>, <code>NOTIFICATION_CHANGE</code>,{' '}
                      <code>NOTIFICATION_EVENT_CONFIGURATION</code>, and{' '}
                      <code>NOTIFICATION_TEST_SEND</code>. Provider credential configuration audit
                      remains isolated to Tab 9 (<code>SUPER_ADMIN</code> &{' '}
                      <code>FINANCE_AUDITOR</code> only).
                    </p>
                    {auditFailedCategories.length > 0 && !auditUnavailable && (
                      <p role="status">
                        Some audit categories could not be read: {auditFailedCategories.join(', ')}.
                        Results are partial.
                      </p>
                    )}
                    {auditLoading ? (
                      <div style={styles.emptyBox}>Loading governance audit sample…</div>
                    ) : auditUnavailable ? (
                      <div style={styles.emptyBox} role="alert">
                        Governance audit sample unavailable.
                      </div>
                    ) : auditRows.length === 0 ? (
                      <div style={styles.emptyBox}>
                        No audit events returned in the loaded sample.
                      </div>
                    ) : (
                      <div
                        style={{ overflowX: 'auto' }}
                        role="region"
                        aria-label="Notification governance audit table"
                        tabIndex={0}
                      >
                        <table
                          style={styles.table}
                          data-testid="notification-governance-audit-table"
                        >
                          <thead>
                            <tr>
                              <th style={styles.th}>Entity Type</th>
                              <th style={styles.th}>Action</th>
                              <th style={styles.th}>Entity ID</th>
                              <th style={styles.th}>Actor</th>
                              <th style={styles.th}>Occurred At</th>
                            </tr>
                          </thead>
                          <tbody>
                            {auditRows.map((row, idx) => (
                              <tr key={String(row.id ?? idx)}>
                                <td style={styles.td}>
                                  <code>{String(row.entityType ?? 'NOTIFICATION_TEMPLATE')}</code>
                                </td>
                                <td style={styles.td}>{String(row.action ?? '—')}</td>
                                <td style={styles.td}>
                                  <code>{String(row.entityId ?? '—')}</code>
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
                                  {String(row.occurredAt ?? row.createdAt ?? '—')}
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
                  <p>PROVIDER OBSERVABILITY</p>
                  <h2>Provider status</h2>
                  <span>
                    Review the latest available channel and runtime observations. A limited
                    projection does not expose configuration details.
                  </span>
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
                    <div>
                      <strong>Secret-Free Provider Status &amp; Governance:</strong> Stored provider
                      API keys are encrypted at rest with AES-256-GCM and are NEVER returned in GET
                      responses, logs, or audit trails. Only truthful lifecycle states, readiness
                      gates, and masked 4-character fingerprints are displayed here.
                    </div>
                    {permissions.canViewProviderConfig && (
                      <button
                        type="button"
                        data-testid="jump-to-provider-config-btn"
                        onClick={() => setActiveTab('providerConfig')}
                        style={{
                          padding: '6px 12px',
                          borderRadius: 6,
                          border: '1px solid #0f172a',
                          background: '#0f172a',
                          color: '#ffffff',
                          fontSize: 12,
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        Configure Robase & Brevo →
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
                    <strong>Provider status unavailable:</strong> {providerBlockedMsg} Runtime and
                    outbox fields below are shown only when separately available.
                  </div>
                )}

                <div style={styles.cardGrid3}>
                  {/* SMS Provider Card */}
                  <section style={styles.card} aria-label="SMS provider configuration status">
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>SMS Provider Posture</h3>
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
                            : providerStatus.sms.operationalStatus
                          : !permissions.canViewProviderStatus
                            ? 'SCOPE RESTRICTED'
                            : loadingInitial
                              ? 'LOADING'
                              : 'STATUS UNAVAILABLE'}
                      </span>
                    </div>
                    {providerStatus?.projectionScope === 'MINIMAL' ? (
                      <p className="notification-redesign__provider-note">
                        Coarse availability only. Provider identity, configuration and credentials
                        are redacted in this projection.
                      </p>
                    ) : providerStatus ? (
                      <div style={styles.kvList} data-testid="sms-provider-status-details">
                        <div>
                          <strong>Selected Provider:</strong>{' '}
                          <code>{providerStatus.sms.provider}</code>
                        </div>
                        <div>
                          <strong>API Base URL:</strong>{' '}
                          <code>{providerStatus.sms.baseUrl || 'Not reported'}</code>
                        </div>
                        <div>
                          <strong>Provider configuration gate (reported):</strong>{' '}
                          {providerStatus.sms.apiKeyConfigured ? 'Yes' : 'No'}
                        </div>
                        <div>
                          <strong>Key Fingerprint (Masked):</strong>{' '}
                          <code>
                            {providerStatus.sms.apiKeyLast4Fingerprint
                              ? `••••${providerStatus.sms.apiKeyLast4Fingerprint}`
                              : 'Not set'}
                          </code>
                        </div>
                        <div>
                          <strong>Request Timeout:</strong>{' '}
                          {providerStatus.sms.requestTimeoutMs == null
                            ? 'Unavailable'
                            : `${providerStatus.sms.requestTimeoutMs} ms`}
                        </div>
                        <div>Production startup guard status is not reported by this endpoint.</div>
                        <div>
                          <strong>Sender Identity Mode:</strong>{' '}
                          {providerStatus.sms.senderIdentitySummary ||
                            'Workspace-level on Robase account (no per-message sender_id field)'}
                        </div>
                        <div>
                          <strong>Receipt Tracking:</strong>{' '}
                          {providerStatus.sms.deliveryReceiptTracking}
                        </div>
                      </div>
                    ) : (
                      <p className="notification-redesign__provider-note">
                        No current SMS provider observation is available.
                      </p>
                    )}
                  </section>

                  {/* Email Provider Card */}
                  <section style={styles.card} aria-label="Email provider configuration status">
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>Email Provider &amp; Sender Identity</h3>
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
                            ? 'SCOPE RESTRICTED'
                            : loadingInitial
                              ? 'LOADING'
                              : 'STATUS UNAVAILABLE'}
                      </span>
                    </div>
                    {providerStatus?.projectionScope === 'MINIMAL' ? (
                      <p className="notification-redesign__provider-note">
                        Coarse availability only. Provider identity, sender and credentials are
                        redacted in this projection.
                      </p>
                    ) : providerStatus ? (
                      <div style={styles.kvList} data-testid="email-provider-status-details">
                        <div>
                          <strong>EMAIL reported in API channels:</strong>{' '}
                          {providerStatus.email.channelEnabledInSchema ? 'Yes' : 'No'}
                        </div>
                        <div>
                          <strong>Selected Provider:</strong>{' '}
                          <code>{providerStatus.email.provider || 'Not configured'}</code>
                        </div>
                        <div>
                          <strong>Provider configuration gate (reported):</strong>{' '}
                          {providerStatus.email.credentialsConfigured ? 'Yes' : 'No'}
                        </div>
                        <div>
                          <strong>Credential Fingerprint:</strong>{' '}
                          <code>
                            {providerStatus.email.credentialFingerprint
                              ? `••••${providerStatus.email.credentialFingerprint}`
                              : 'None'}
                          </code>
                        </div>
                        <div>
                          <strong>Configured Sender Identity (not delivery verification):</strong>{' '}
                          {providerStatus.email.fromName
                            ? `${providerStatus.email.fromName} <${providerStatus.email.fromAddress ?? ''}>`
                            : providerStatus.email.fromAddress || 'Not configured'}
                        </div>
                        <div>
                          <strong>
                            Domain authentication configuration flags (not DNS verification):
                          </strong>{' '}
                          {providerStatus.email.domainVerificationStatus}
                        </div>
                        <div>
                          Customer email preferences apply to applicable non-security events;
                          security-critical events can bypass them.
                        </div>
                      </div>
                    ) : (
                      <p className="notification-redesign__provider-note">
                        No current Email provider observation is available.
                      </p>
                    )}
                  </section>

                  {/* Worker & Live Runtime Config Card (F-12 MINIMAL projection honest display) */}
                  <section style={styles.card} aria-label="Worker and retry runtime posture">
                    <div style={styles.cardTitleRow}>
                      <h3 style={styles.cardTitle}>Worker &amp; Retry Policy</h3>
                      {providerStatus &&
                      (providerStatus.projectionScope === 'MINIMAL' ||
                        providerStatus.worker.redacted) ? (
                        <span
                          style={styles.mutedBadge}
                          data-testid="provider-worker-redacted-badge"
                        >
                          MINIMAL PROJECTION
                        </span>
                      ) : providerStatus ? (
                        <span style={styles.mutedBadge}>STATUS READ</span>
                      ) : (
                        <span style={styles.mutedBadge}>NOT OBSERVED</span>
                      )}
                    </div>
                    <div style={styles.kvList} data-testid="worker-runtime-status-details">
                      <div>
                        <strong>Projection Scope:</strong>{' '}
                        <code>{providerStatus?.projectionScope ?? 'UNLOADED'}</code>
                      </div>
                      <div>
                        <strong>Environment:</strong>{' '}
                        <code>
                          {runtimeConfig?.environment ??
                            providerStatus?.environment ??
                            (permissions.canViewDiagnostics
                              ? 'Unavailable'
                              : providerStatus?.projectionScope === 'MINIMAL'
                                ? 'Redacted (MINIMAL projection)'
                                : 'Unavailable')}
                        </code>
                      </div>
                      <div>
                        <strong>App / API Version:</strong>{' '}
                        <code>
                          {permissions.canViewDiagnostics
                            ? `${runtimeConfig?.version ?? diagnostics?.version ?? 'Unavailable'} (${runtimeConfig?.apiVersion ?? 'API version unavailable'})`
                            : 'Requires diagnostics.view'}
                        </code>
                      </div>
                      <div>
                        <strong>Worker Enabled (reported configuration):</strong>{' '}
                        {providerStatus ? (
                          providerStatus.projectionScope === 'MINIMAL' ||
                          providerStatus.worker.redacted ? (
                            <span data-testid="provider-worker-redacted-value">
                              REDACTED (requires notification.provider.view — not disabled)
                            </span>
                          ) : providerStatus.worker.enabled ? (
                            'ENABLED (reported; running activity is not confirmed)'
                          ) : (
                            'DISABLED (reported)'
                          )
                        ) : (
                          'Unloaded'
                        )}
                      </div>
                      <div>
                        <strong>SMS Retry Policy:</strong>{' '}
                        {providerStatus
                          ? providerStatus.projectionScope === 'MINIMAL' ||
                            providerStatus.worker.redacted
                            ? 'REDACTED in MINIMAL projection (requires notification.provider.view)'
                            : `Max ${providerStatus.worker.smsRetryMaxAttempts} attempts · Base ${providerStatus.worker.smsRetryBaseDelaySeconds}s exponential backoff`
                          : 'Unavailable'}
                      </div>
                      <div>
                        <strong>Outbox Retry Delay:</strong>{' '}
                        {runtimeConfig?.outboxRetryDelaySeconds !== undefined
                          ? `${runtimeConfig.outboxRetryDelaySeconds}s`
                          : permissions.canViewDiagnostics
                            ? 'Unavailable'
                            : 'Requires diagnostics.view'}
                      </div>
                      <div>
                        <strong>Live Pending Outbox:</strong>{' '}
                        {diagnostics?.pendingOutbox !== undefined
                          ? diagnostics.pendingOutbox
                          : permissions.canViewDiagnostics
                            ? 'Unavailable'
                            : 'Requires diagnostics.view'}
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
                  <p>DELIVERY OPERATIONS</p>
                  <h2>Deliveries &amp; receipts</h2>
                  <span>
                    Filter recorded deliveries, inspect an individual outcome and review outbox
                    materialization receipts separately. Opening this view does not retry or send
                    notifications.
                  </span>
                </div>
                {!permissions.canViewDeliveries ? (
                  <div style={styles.deniedBox} role="alert" data-testid="deliveries-scope-denied">
                    Viewing notification delivery history requires{' '}
                    <code>notification.view_deliveries</code>.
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
                            Status counts below summarize the{' '}
                            <strong>
                              currently loaded page ({deliverySummary.loadedPageCount} of{' '}
                              {deliverySummary.totalAllPages} matching records
                            </strong>
                            , Page {deliveryPageData?.page ?? deliveryPage} of{' '}
                            {Math.max(1, deliveryPageData?.totalPages ?? 1)}). Use filters below for
                            full-dataset status queries.
                          </div>
                          <div style={styles.kpiRow} data-testid="delivery-summary-cards">
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>Total Matching Records (All Pages)</div>
                              <div
                                style={styles.kpiValue}
                                data-testid="delivery-total-matching-count"
                              >
                                {deliverySummary.totalAllPages}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>
                                Current Page ({deliverySummary.loadedPageCount} rows) · SENT
                              </div>
                              <div style={{ ...styles.kpiValue, color: '#166534' }}>
                                {deliverySummary.sent}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>
                                Current Page ({deliverySummary.loadedPageCount} rows) · FAILED /
                                DEAD
                              </div>
                              <div style={{ ...styles.kpiValue, color: '#DC2626' }}>
                                {deliverySummary.failed + deliverySummary.dead}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>
                                Current Page ({deliverySummary.loadedPageCount} rows) · UNKNOWN /
                                PENDING
                              </div>
                              <div style={{ ...styles.kpiValue, color: '#92400E' }}>
                                {deliverySummary.unknown + deliverySummary.pending}
                              </div>
                            </div>
                            <div style={styles.kpiCard}>
                              <div style={styles.kpiLabel}>
                                Current Page ({deliverySummary.loadedPageCount} rows) · Retried
                                (&gt;1)
                              </div>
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
                      aria-label="Filter notification deliveries"
                    >
                      <p className="notification-redesign__eyebrow">SEARCH RECORDED DELIVERIES</p>
                      <h3>Delivery filters</h3>
                      <p>
                        Changes apply only when you select Apply Filters. Page size applies
                        immediately.
                      </p>
                      <div style={styles.filterGrid}>
                        <div>
                          <label htmlFor="deliv-status-filter" style={styles.label}>
                            Status
                          </label>
                          <select
                            id="deliv-status-filter"
                            aria-label="Delivery status"
                            style={styles.select}
                            value={filterStatus}
                            onChange={(e) => setFilterStatus(e.target.value)}
                          >
                            <option value="">All statuses</option>
                            <option value="PENDING">PENDING</option>
                            <option value="SENT">SENT</option>
                            <option value="FAILED">FAILED</option>
                            <option value="DEAD">DEAD (Retry Exhausted)</option>
                            <option value="UNKNOWN">UNKNOWN (Ambiguous Dispatch)</option>
                            <option value="SKIPPED">SKIPPED</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deliv-channel-filter" style={styles.label}>
                            Channel
                          </label>
                          <select
                            id="deliv-channel-filter"
                            aria-label="Delivery channel"
                            style={styles.select}
                            value={filterChannel}
                            onChange={(e) => setFilterChannel(e.target.value)}
                          >
                            <option value="">All channels</option>
                            <option value="SMS">SMS</option>
                            <option value="EMAIL">EMAIL</option>
                            <option value="PUSH">PUSH</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deliv-recipient-type" style={styles.label}>
                            Recipient Type
                          </label>
                          <select
                            id="deliv-recipient-type"
                            aria-label="Recipient type"
                            style={styles.select}
                            value={filterRecipientType}
                            onChange={(e) => setFilterRecipientType(e.target.value)}
                          >
                            <option value="">All recipients</option>
                            <option value="CUSTOMER">CUSTOMER</option>
                            <option value="AGENT">AGENT</option>
                            <option value="PHONE">PHONE (Direct / Non-Account)</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="deliv-event-type" style={styles.label}>
                            Event Type
                          </label>
                          <input
                            id="deliv-event-type"
                            aria-label="Event type filter"
                            type="text"
                            style={styles.input}
                            placeholder="e.g. customer.funding.approved"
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
                          Apply Filters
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
                          Clear Filters
                        </button>
                        <label htmlFor="deliveries-page-size" style={styles.label}>
                          Rows per page
                        </label>
                        <select
                          id="deliveries-page-size"
                          aria-label="Deliveries page size"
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
                        label="Delivery diagnostic inspector"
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
                              aria-label="Delivery inspection"
                              data-testid="delivery-inspector-panel"
                              style={{
                                display: 'grid',
                                gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
                                gap: 16,
                              }}
                            >
                              <div style={styles.card} data-testid="delivery-inspection-main">
                                <p className="notification-redesign__eyebrow">
                                  DELIVERY INSPECTION
                                </p>
                                <div
                                  style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    gap: 12,
                                  }}
                                >
                                  <h3 style={styles.cardTitle}>
                                    <code>{selectedDelivery.id}</code>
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
                                  <dt>Event</dt>
                                  <dd>
                                    <code>{selectedDelivery.eventType}</code> · key{' '}
                                    <code>{selectedDelivery.eventKey}</code>
                                  </dd>
                                  <dt>Channel</dt>
                                  <dd>{selectedDelivery.channel}</dd>
                                  <dt>Destination</dt>
                                  <dd>Masked, owner-scoped (not shown here)</dd>
                                  <dt>Recipient</dt>
                                  <dd>
                                    {selectedDelivery.recipientType}
                                    <details data-testid="delivery-inspector-recipient-diagnostics">
                                      <summary>Diagnostics</summary>
                                      <code>{selectedDelivery.recipientId}</code>
                                    </details>
                                  </dd>
                                  <dt>Attempt history</dt>
                                  <dd>{selectedDelivery.attempts} attempt(s) recorded</dd>
                                  <dt>Correlation</dt>
                                  <dd>
                                    <code>{selectedDelivery.correlationId || 'None'}</code>
                                  </dd>
                                  <dt>Timestamps</dt>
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
                                      <dt>Error code</dt>
                                      <dd>
                                        <code>{selectedDelivery.errorCode}</code>
                                      </dd>
                                    </>
                                  )}
                                </dl>
                                {simulated && (
                                  <div
                                    data-testid="delivery-simulated-label"
                                    style={{ marginTop: 12 }}
                                  >
                                    <strong>Simulated delivery:</strong> the provider reference uses
                                    the console prefix. No handset received it, and handset receipt
                                    is not confirmed. (Inferred from the reference; the delivery
                                    record does not carry a provider field.)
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
                                    Manual retry is outside the approved read-only scope. No retry
                                    or worker action is started here.
                                    <button
                                      type="button"
                                      data-testid="request-manual-retry-btn"
                                      disabled
                                      style={{ marginLeft: 8 }}
                                    >
                                      Manual retry unavailable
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
                                  <span>Read-only view · no request is sent</span>
                                  <div style={{ display: 'flex', gap: 8 }}>
                                    <button
                                      type="button"
                                      style={styles.secondarySmallBtn}
                                      onClick={() => setSelectedDelivery(null)}
                                    >
                                      Close Inspector
                                    </button>
                                    <button
                                      type="button"
                                      data-testid="return-to-delivery-history-btn"
                                      style={styles.secondarySmallBtn}
                                      onClick={() => setSelectedDelivery(null)}
                                    >
                                      Return to delivery history
                                    </button>
                                  </div>
                                </div>
                              </div>
                              <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
                                <aside
                                  style={styles.card}
                                  aria-label="Receipt boundary"
                                  data-testid="delivery-receipt-boundary"
                                >
                                  <h3 style={styles.cardTitle}>Receipt boundary</h3>
                                  <dl
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: '1fr',
                                      gap: 10,
                                      margin: 0,
                                    }}
                                  >
                                    <div>
                                      <dt>Adapter response</dt>
                                      <dd>
                                        {simulated
                                          ? 'Simulated console classification only'
                                          : `Recorded provider classification: ${view.label}`}
                                      </dd>
                                    </div>
                                    <div>
                                      <dt>Device receipt</dt>
                                      <dd data-testid="delivery-device-receipt">Not verified</dd>
                                    </div>
                                    <div>
                                      <dt>Raw token / binding secret</dt>
                                      <dd>Never shown</dd>
                                    </div>
                                  </dl>
                                </aside>
                                <section
                                  style={styles.card}
                                  aria-label="Attempt history"
                                  data-testid="delivery-attempt-history"
                                >
                                  <h3 style={styles.cardTitle}>Attempt history</h3>
                                  {(() => {
                                    const current =
                                      deliveryDetail && deliveryDetail.id === selectedDelivery.id
                                        ? deliveryDetail
                                        : null;
                                    if (!current || current.state === 'loading') {
                                      return (
                                        <p data-testid="delivery-attempts-loading">
                                          Loading attempt history…
                                        </p>
                                      );
                                    }
                                    if (current.state === 'unavailable') {
                                      return (
                                        <p
                                          role="status"
                                          data-testid="delivery-attempts-unavailable"
                                        >
                                          Attempt history unavailable. {current.message}
                                        </p>
                                      );
                                    }
                                    const detail = current.data;
                                    return (
                                      <>
                                        {detail.attempts.length === 0 ? (
                                          <p data-testid="delivery-attempts-empty">
                                            No attempts recorded for this delivery.
                                          </p>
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
                                                <strong>Attempt {attempt.attemptNumber}</strong> ·{' '}
                                                {attempt.status}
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
                                            <dt>Provider</dt>
                                            <dd data-testid="delivery-provider-identity">
                                              {detail.provider.provider ??
                                                'Not returned by this view'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Provider projection</dt>
                                            <dd>
                                              {detail.provider.projectionScope ?? 'Not returned'}
                                              {detail.provider.available === null
                                                ? ''
                                                : detail.provider.available
                                                  ? ' · channel available'
                                                  : ' · channel not available'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Manual retry</dt>
                                            <dd data-testid="delivery-manual-retry-state">
                                              {detail.retry.manualRetrySupported
                                                ? 'Supported'
                                                : 'Not supported by this API'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Automatic retry</dt>
                                            <dd>
                                              {detail.retry.automaticRetryState ??
                                                'Not returned by this API'}
                                            </dd>
                                          </div>
                                          <div>
                                            <dt>Not returned</dt>
                                            <dd>
                                              Destinations, message bodies, lease tokens and raw
                                              provider errors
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
                      aria-label="Delivery results"
                    >
                      <p className="notification-redesign__eyebrow">RECORDED DELIVERIES</p>
                      <h3>Delivery results</h3>
                      <p>
                        Filters applied: {appliedFilters.status || 'All statuses'} ·{' '}
                        {appliedFilters.channel || 'All channels'} ·{' '}
                        {appliedFilters.recipientType || 'All recipient types'}
                        {appliedFilters.eventType ? ` · ${appliedFilters.eventType}` : ''}
                        {appliedFilters.recipientId ? ` · ${appliedFilters.recipientId}` : ''}
                      </p>
                      {deliveryLoading ? (
                        <div style={styles.emptyBox}>Loading notification deliveries…</div>
                      ) : deliveryError || deliveryChannelBlockedMsg || !deliveryPageData ? (
                        <div style={styles.emptyBox}>Delivery records unavailable.</div>
                      ) : deliveryRows.length === 0 ? (
                        <div style={styles.emptyBox}>
                          No notification delivery records matched the selected filters.
                        </div>
                      ) : (
                        <div
                          style={{ overflowX: 'auto' }}
                          role="region"
                          aria-label="Delivery records table"
                          tabIndex={0}
                        >
                          <table style={styles.table} data-testid="notification-deliveries-table">
                            <thead>
                              <tr>
                                <th style={styles.th}>Event / reference</th>
                                <th style={styles.th}>Channel</th>
                                <th style={styles.th}>Recipient</th>
                                <th style={styles.th}>State</th>
                                <th style={styles.th}>Inspect</th>
                              </tr>
                            </thead>
                            <tbody>
                              {deliveryRows.map((row) => (
                                <tr key={row.id} data-testid={`delivery-row-${row.id}`}>
                                  <td style={styles.td}>
                                    <code>{row.eventType}</code>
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
                                  <td style={styles.td}>{row.channel}</td>
                                  <td style={styles.td}>
                                    <span data-testid={`delivery-recipient-type-${row.id}`}>
                                      {row.recipientType}
                                    </span>
                                    <details
                                      data-testid={`delivery-recipient-diagnostics-${row.id}`}
                                    >
                                      <summary>Diagnostics</summary>
                                      <div style={{ fontSize: 11 }}>
                                        Recipient identifier: <code>{row.recipientId}</code>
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
                                      Recorded: <code>{row.status}</code> · attempts {row.attempts}
                                      {row.errorCode ? (
                                        <>
                                          {' '}
                                          · error <code>{row.errorCode}</code>
                                        </>
                                      ) : null}
                                    </div>
                                  </td>
                                  <td style={styles.td}>
                                    <button
                                      type="button"
                                      data-testid={`inspect-delivery-${row.id}`}
                                      aria-label={`Inspect delivery ${row.id}`}
                                      style={styles.secondarySmallBtn}
                                      onClick={() => setSelectedDelivery(row)}
                                    >
                                      Inspect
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
                            <strong>Recorded state, not handset proof</strong>
                            <div>
                              SENT, FAILED, SKIPPED, UNKNOWN and DEAD keep distinct meanings. A
                              recorded state is not a device receipt. No manual resend is started
                              from this table.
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
                      <p className="notification-redesign__table-hint">
                        Scroll horizontally to inspect all delivery columns.
                      </p>
                    </section>

                    {/* Outbox Materialization Receipts Section (F-04 — QUARANTINED / FAILED / SUPPRESSED / MATERIALIZED / UNSUPPORTED) */}
                    <section
                      style={styles.card}
                      className="notification-redesign__outbox-results"
                      aria-label="Notification outbox materialization receipts"
                      data-testid="outbox-receipts-section"
                    >
                      <div style={styles.cardTitleRow}>
                        <div>
                          <h3 style={styles.cardTitle}>Outbox Materialization Receipts</h3>
                          <p style={styles.cardDesc}>
                            Tracks outbox-to-notification materialization outcomes, including{' '}
                            <code>QUARANTINED</code> and <code>FAILED</code> receipts that never
                            became outbound delivery rows.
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
                            Receipt Status
                          </label>
                          <select
                            id="outbox-receipt-status-filter"
                            aria-label="Outbox receipt status"
                            data-testid="outbox-receipt-status-select"
                            style={{ ...styles.select, width: 190 }}
                            value={outboxReceiptStatusFilter}
                            onChange={(e) => {
                              setOutboxReceiptPage(1);
                              setOutboxReceiptStatusFilter(e.target.value);
                            }}
                          >
                            <option value="">All receipt statuses</option>
                            <option value="QUARANTINED">QUARANTINED</option>
                            <option value="FAILED">FAILED</option>
                            <option value="SUPPRESSED">SUPPRESSED</option>
                            <option value="UNSUPPORTED">UNSUPPORTED</option>
                            <option value="MATERIALIZED">MATERIALIZED</option>
                          </select>
                        </div>
                      </div>

                      {outboxReceiptBlockedMsg && (
                        <div
                          style={styles.blockedBanner}
                          role="status"
                          data-testid="outbox-receipts-blocked"
                        >
                          <span style={styles.blockedBadge}>BLOCKED</span> {outboxReceiptBlockedMsg}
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
                        <div style={styles.emptyBox}>Loading outbox materialization receipts…</div>
                      ) : outboxReceiptError ||
                        outboxReceiptBlockedMsg ||
                        !outboxReceiptPageData ? (
                        <div style={styles.emptyBox}>Outbox receipts unavailable.</div>
                      ) : outboxReceiptPageData.data.length === 0 ? (
                        <div style={styles.emptyBox}>
                          No notification outbox receipts matched the selected status filter.
                        </div>
                      ) : (
                        <div
                          style={{ overflowX: 'auto' }}
                          role="region"
                          aria-label="Outbox receipts table"
                          tabIndex={0}
                        >
                          <table style={styles.table} data-testid="outbox-receipts-table">
                            <thead>
                              <tr>
                                <th style={styles.th}>Outbox Event ID</th>
                                <th style={styles.th}>Status</th>
                                <th style={styles.th}>Reason</th>
                                <th style={styles.th}>Attempts</th>
                                <th style={styles.th}>Next Attempt</th>
                                <th style={styles.th}>Updated At</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(outboxReceiptPageData?.data ?? []).map((receipt) => (
                                <tr
                                  key={receipt.outboxEventId}
                                  data-testid={`outbox-receipt-row-${receipt.outboxEventId}`}
                                >
                                  <td style={styles.td}>
                                    <code>{receipt.outboxEventId}</code>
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
                                      {receipt.status}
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
                              disabled={!outboxReceiptPageData?.hasNextPage || outboxReceiptLoading}
                              onClick={() => setOutboxReceiptPage((p) => p + 1)}
                            >
                              Next
                            </button>
                          </div>
                        )}
                      <p className="notification-redesign__table-hint">
                        Scroll horizontally to inspect all receipt columns.
                      </p>
                    </section>
                  </>
                )}
              </div>
            )}

            {/* TAB 8: CONTROLLED TEST-SEND (Capability 11 — Fixed Connectivity Probe Contract) */}
            {activeTab === 'testSend' && (
              <div style={styles.sectionStack} data-testid="notif-panel-test-send">
                <div className="notification-redesign__section-heading">
                  <p>CONTROLLED OPERATION</p>
                  <h2>Connectivity probe</h2>
                  <span>
                    Prepare a fixed probe for an authorized workforce destination. Opening or
                    editing this form does not send a notification.
                  </span>
                </div>
                {!permissions.canTestSend && (
                  <div
                    style={styles.infoBanner}
                    role="status"
                    data-testid="test-send-scope-restricted-banner"
                  >
                    <strong>Permission Required:</strong> Controlled test-send requires the{' '}
                    <code>notification.test_send</code> authorization function. The server also
                    checks workforce identity, customer access and read-only status. Submission
                    controls are disabled for the current principal.
                  </div>
                )}

                <section
                  style={styles.card}
                  className="notification-redesign__test-send"
                  aria-label="Controlled test notification form"
                >
                  <p className="notification-redesign__eyebrow">WORKFORCE DESTINATION ONLY</p>
                  <h3 style={styles.cardTitle}>Controlled Connectivity Probe Test-Send</h3>
                  <p style={styles.cardDesc} data-testid="test-send-contract-notice">
                    Dispatches a fixed non-financial connectivity probe via{' '}
                    <code>POST /internal/notifications/test-send</code> accepting{' '}
                    <code>{'{ channel, destination }'}</code> only. Event-specific template
                    rendering is verified separately in Tabs 3 & 4 via non-sending Server Preview.
                    Destinations are restricted strictly to verified workforce-owned phone numbers
                    or email addresses.
                  </p>

                  <div
                    className="notification-redesign__probe-guide"
                    aria-label="Probe preparation guidance"
                  >
                    <div>
                      <span>01</span>
                      <strong>Choose a channel</strong>
                      <p>Use the channel for the intended connectivity check.</p>
                    </div>
                    <div>
                      <span>02</span>
                      <strong>Confirm the destination</strong>
                      <p>
                        Only an authorized workforce-owned destination is permitted; changing it
                        requires a new attestation.
                      </p>
                    </div>
                    <div>
                      <span>03</span>
                      <strong>Review before submitting</strong>
                      <p>
                        A provider acceptance does not confirm delivery. Uncertain outcomes require
                        independent review before another probe.
                      </p>
                    </div>
                  </div>
                  <aside
                    aria-label="Result rules"
                    data-testid="test-send-result-rules"
                    style={{ ...styles.card, margin: '12px 0' }}
                  >
                    <h3 style={styles.cardTitle}>Result rules</h3>
                    <dl
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(180px, 240px) 1fr',
                        gap: '8px 16px',
                        margin: 0,
                        fontSize: 14,
                      }}
                    >
                      <dt style={{ fontWeight: 600 }}>Provider acceptance</dt>
                      <dd style={{ margin: 0 }}>Not proof of handset receipt</dd>
                      <dt style={{ fontWeight: 600 }}>Simulation</dt>
                      <dd style={{ margin: 0 }}>
                        Labelled simulated when the provider is the console
                      </dd>
                      <dt style={{ fontWeight: 600 }}>Refused before dispatch</dt>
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
                          aria-label="Test send channel"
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
                          <option value="EMAIL">EMAIL</option>
                        </select>
                      </div>

                      <div>
                        <label htmlFor="test-send-destination" style={styles.label}>
                          Workforce-Owned Destination (
                          {testChannel === 'SMS' ? 'E.164 / NG Phone' : 'Email'}){' '}
                          <span style={{ color: '#DC2626' }}>*</span>
                        </label>
                        <input
                          id="test-send-destination"
                          aria-label="Workforce destination"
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
                          aria-label="Confirm workforce-owned destination"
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
                          I attest that this destination belongs to an authorized MonieNaija
                          workforce operator and is <strong>not</strong> a customer phone number or
                          email address. Changing the channel or destination requires a new
                          attestation.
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
                        <strong>BLOCKED — Controlled Test-Send Pending ARENA 3 Integration</strong>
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
                        <strong>Test-Send Status: {testOutcome.status}</strong>
                        {testOutcome.status === 'SENT' && testOutcome.provider === 'console' && (
                          <p>Console simulation only; no live provider delivery was confirmed.</p>
                        )}
                        {testOutcome.status === 'SENT' && testOutcome.provider !== 'console' && (
                          <p>Provider acceptance does not confirm destination delivery.</p>
                        )}
                        {testOutcome.status === 'FAILED' && (
                          <p>
                            Provider reported failure; non-delivery is not proven. Independent
                            review is required before another probe.
                          </p>
                        )}
                        <div style={{ marginTop: 4, fontSize: 12 }}>
                          {testOutcome.deliveryId && (
                            <span>
                              Delivery ID: <code>{testOutcome.deliveryId}</code> ·{' '}
                            </span>
                          )}
                          {testOutcome.approvalId && (
                            <span>
                              Approval ID: <code>{testOutcome.approvalId}</code> ·{' '}
                            </span>
                          )}
                          {testOutcome.providerRef && (
                            <span>
                              Provider Ref: <code>{testOutcome.providerRef}</code> ·{' '}
                            </span>
                          )}
                          {testOutcome.correlationId && (
                            <span>
                              Correlation ID: <code>{testOutcome.correlationId}</code>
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
                        {isSendingTest
                          ? 'Submitting Test-Send…'
                          : `Submit Controlled ${testChannel} Test-Send`}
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
                        Clear local probe draft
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
    background: 'var(--mn-text-primary, #132b25)',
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
