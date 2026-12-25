import { plainWords } from '../utils/plain-words';
import { shortReference } from '../utils/short-reference';
import { RecordNumber } from './RecordNumber';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import './notification-workspaces.css';
import { WorkspaceFilterTabs } from '../design-system/WorkspaceDrawer';
import {
  ManagedProviderChannel,
  NotificationPermissions,
  normalizeWorkforceSmsDestination,
  ProposeProviderConfigPayload,
  ProviderChannelSnapshot,
  ProviderConfigProposal,
  ProviderConfigurationOverview,
  ProviderCredentialAction,
  ProviderLifecycleState,
  validateProviderConfigProposalDraft,
} from '../services/notification-domain';
import { NotificationManagementApi } from '../services/notification-management-api';

interface ProviderConfigurationWorkspaceProps {
  principalId: string | null;
  principalRoles: string[];
  permissions: NotificationPermissions;
  onRefreshParentStatus?: () => void;
  probeBusy?: boolean;
  probeReview?: boolean;
  beginProbe?: () => boolean;
  finishProbe?: (channel: ManagedProviderChannel, uncertain: boolean) => void;
  onGuardChange?: (guarded: boolean, busy: boolean, reviewRequired: boolean) => void;
}

function lifecycleBadgeVisual(state: ProviderLifecycleState): {
  label: string;
  bg: string;
  fg: string;
  border: string;
  summary: string;
} {
  switch (state) {
    case 'PRODUCTION_READY':
      return {
        label: 'Working · a real test message was sent',
        bg: '#dcfce7',
        fg: '#166534',
        border: '#86efac',
        summary: 'Set up, switched on and tested with a real message.',
      };
    case 'DELIVERY_TESTED':
      return {
        label: 'Tested · a real test message was sent',
        bg: '#d1fae5',
        fg: '#065f46',
        border: '#6ee7b7',
        summary: 'The test message went out. Finish the remaining checks before real use.',
      };
    case 'ENABLED':
      return {
        label: 'ENABLED · Awaiting Live Test-Send',
        bg: '#dbeafe',
        fg: '#1e40af',
        border: '#93c5fd',
        summary:
          'Provider is enabled for live dispatch, but controlled live delivery has not yet been confirmed for the active credential.',
      };
    case 'VERIFIED':
      return {
        label: 'VERIFIED · Disabled (Staged)',
        bg: '#e0e7ff',
        fg: '#3730a3',
        border: '#a5b4fc',
        summary: 'Set up correctly but switched off. Switching it on needs approval.',
      };
    case 'CONFIGURED':
      return {
        label: 'Saved · not switched on yet',
        bg: '#fef9c3',
        fg: '#854d0e',
        border: '#fde047',
        summary:
          'The key is saved. Next, check the connection, switch it on with approval, and send a test.',
      };
    case 'CONSOLE_ONLY':
      return {
        label: 'Practice only · nothing is really sent',
        bg: '#fef3c7',
        fg: '#92400e',
        border: '#fcd34d',
        summary: 'Nothing real is sent. Messages only show on this computer.',
      };
    case 'MISCONFIGURED':
      return {
        label: 'Something is wrong · nothing is sent',
        bg: '#fee2e2',
        fg: '#991b1b',
        border: '#fca5a5',
        summary: 'The key or the sender name is missing or wrong, so nothing is sent.',
      };
    case 'NOT_CONFIGURED':
    default:
      return {
        label: 'Not set up · nothing is sent',
        bg: '#f1f5f9',
        fg: 'var(--mn-text-secondary, #52655f)',
        border: '#cbd5e1',
        summary: 'No external provider credentials active on this channel.',
      };
  }
}

function describeError(err: unknown): string {
  if (!err) return 'Operation failed.';
  if (typeof err === 'object' && err !== null) {
    const rec = err as {
      status?: number;
      message?: string;
      details?: { message?: string; detail?: string };
    };
    const msg = rec.details?.detail || rec.details?.message || rec.message || 'Request failed';
    if (rec.status === 401) return `Authentication required (401): ${msg}`;
    if (rec.status === 403) return `Access or governance policy denied (403): ${msg}`;
    if (rec.status === 409) return `Concurrency or state conflict (409): ${msg}`;
    if (rec.status === 429) return `Rate limit reached (429): ${msg}`;
    return msg;
  }
  return String(err);
}

function matchesProposalReceipt(
  created: ProviderConfigProposal,
  payload: ProposeProviderConfigPayload,
  principalId: string | null,
): boolean {
  const baseUrl = payload.baseUrl ? payload.baseUrl.trim().replace(/\/+$/, '').toLowerCase() : null;
  return Boolean(
    created &&
    typeof created.id === 'string' &&
    created.id.trim() &&
    created.channel === payload.channel &&
    created.status === 'REQUESTED' &&
    created.expectedVersion === payload.expectedVersion &&
    created.proposedProvider === payload.provider &&
    created.proposedEnabled === payload.enabled &&
    created.credentialAction === payload.credentialAction &&
    created.reason === payload.reason &&
    created.proposerPrincipalId === principalId &&
    typeof created.approvalId === 'string' &&
    created.approvalId.trim() &&
    typeof created.createdAt === 'string' &&
    !Number.isNaN(Date.parse(created.createdAt)) &&
    created.proposedBaseUrl === baseUrl &&
    created.proposedRequestTimeoutMs === payload.requestTimeoutMs &&
    (payload.channel === 'SMS'
      ? created.proposedSenderId === (payload.senderId ?? null)
      : created.proposedFromEmail === (payload.fromEmail?.toLowerCase() ?? null) &&
        created.proposedFromName === (payload.fromName ?? null) &&
        created.proposedReplyToEmail === (payload.replyToEmail?.toLowerCase() ?? null) &&
        created.proposedDomainAuthentication?.spfConfigured === payload.spfConfigured &&
        created.proposedDomainAuthentication?.dkimConfigured === payload.dkimConfigured &&
        created.proposedDomainAuthentication?.dmarcConfigured === payload.dmarcConfigured),
  );
}

const GATE_LABELS: Array<{ key: keyof ProviderChannelSnapshot['gates']; label: string }> = [
  { key: 'configured', label: 'CONFIGURED' },
  { key: 'verified', label: 'VERIFIED' },
  { key: 'enabled', label: 'ENABLED' },
  { key: 'deliveryTested', label: 'DELIVERY_TESTED' },
  { key: 'productionReady', label: 'PRODUCTION_READY' },
];

/**
 * Neutral recorded-actor attribution. The raw principal identifier is kept for audit traceability
 * but only inside a labelled Diagnostics disclosure. No display name is invented and no verified
 * authority is implied: the label states only whether the record matches the current session.
 */
const RecordedActor: React.FC<{
  role: 'Requested' | 'Decided' | 'Activated';
  principalId: string;
  currentPrincipalId: string | null;
}> = ({ role, principalId, currentPrincipalId }) => {
  const isCurrent = Boolean(currentPrincipalId && currentPrincipalId === principalId);
  return (
    <div data-testid="recorded-actor" style={{ color: '#475569', fontSize: 11 }}>
      <span>
        {plainWords(role)} by: {isCurrent ? 'this was done by you' : 'recorded actor (other)'}
      </span>
      <details data-testid="recorded-actor-diagnostics" style={{ marginTop: 2 }}>
        <summary style={{ cursor: 'pointer' }}>Diagnostics</summary>
        <div style={{ fontSize: 11 }}>
          Done by: <code>{<RecordNumber value={principalId} />}</code>
        </div>
      </details>
    </div>
  );
};

/**
 * Read-only review card for a returned provider configuration proposal. Every value is a recorded
 * proposal field. "Applied" is stated only when the record carries a resulting version: approval alone
 * never implies application. "Message sent: No" is stated because provider configuration governance
 * dispatches no message. The card offers no approve, activate or replay action; those stay in the
 * queue, under their existing authorisation gates. Raw identifiers stay in a Diagnostics disclosure.
 */
const ProviderProposalReviewCard: React.FC<{
  proposals: ProviderConfigProposal[];
  currentPrincipalId: string | null;
}> = ({ proposals, currentPrincipalId }) => {
  const ordered = [...proposals].sort((a, b) =>
    String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = ordered.find((item) => item.id === selectedId) ?? ordered[0];
  if (!selected) return null;
  const applied = selected.status === 'ACTIVATED' && selected.resultingVersion !== null;
  const when = (value: string | null | undefined): string | null => {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? value
      : `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`;
  };
  const statusLabel =
    selected.status === 'REQUESTED'
      ? 'Awaiting decision'
      : selected.status === 'APPROVED'
        ? 'Approved, not activated'
        : selected.status === 'REJECTED'
          ? 'Rejected'
          : 'Activated';
  const rowStyle = { padding: '6px 0', borderBottom: '1px solid #f1f5f9', fontSize: 12 } as const;
  const labelStyle = {
    display: 'inline-block',
    width: 170,
    fontWeight: 700,
    color: '#334155',
  } as const;
  return (
    <section
      data-testid="provider-proposal-review-card"
      aria-label="Provider proposal review"
      style={{
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: 12,
        padding: 20,
        marginBottom: 16,
      }}
    >
      <p style={{ fontSize: 11, letterSpacing: '0.08em', color: '#475569', margin: 0 }}>
        WAITING FOR APPROVAL
      </p>
      <h3 style={{ margin: '4px 0 8px', fontSize: 16 }}>
        {plainWords(selected.channel)} proposal ·{' '}
        <span data-testid="provider-review-status">{statusLabel}</span>
      </h3>
      <label htmlFor="provider-review-select" style={{ fontSize: 12, color: '#475569' }}>
        Request{' '}
      </label>
      <select
        id="provider-review-select"
        data-testid="provider-review-select"
        value={selected.id}
        onChange={(event) => setSelectedId(event.target.value)}
        style={{ fontSize: 12, marginBottom: 8 }}
      >
        {ordered.map((item) => (
          <option key={item.id} value={item.id}>
            {plainWords(item.channel)} · {plainWords(item.status)} · {when(item.createdAt)}
          </option>
        ))}
      </select>
      <div style={{ marginTop: 8 }}>
        <div style={rowStyle}>
          <span style={labelStyle}>Proposed change</span>
          {selected.proposedProvider} · {selected.proposedEnabled ? 'ENABLED' : 'DISABLED'} · base
          version {selected.expectedVersion}
        </div>
        <div style={rowStyle}>
          <span style={labelStyle}>Sender / from</span>
          {selected.channel === 'SMS'
            ? shortReference(selected.proposedSenderId) || 'Workspace default'
            : selected.proposedFromEmail || '—'}
        </div>
        <div style={rowStyle}>
          <span style={labelStyle}>Credential</span>
          {plainWords(selected.credentialAction)}
          {selected.proposedKeyFingerprint ? (
            <span>
              {' '}
              · key <code>{<RecordNumber value={selected.proposedKeyFingerprint} />}</code>
            </span>
          ) : null}
        </div>
        <div style={rowStyle}>
          <span style={labelStyle}>Requested</span>
          {when(selected.createdAt)}
          <RecordedActor
            role="Requested"
            principalId={selected.proposerPrincipalId}
            currentPrincipalId={currentPrincipalId}
          />
        </div>
        <div style={rowStyle}>
          <span style={labelStyle}>Decision</span>
          {selected.decidedAt ? (
            <>
              {selected.status === 'REJECTED' ? 'Rejected' : 'Approved'} at{' '}
              {when(selected.decidedAt)}
              {selected.decidedBy ? (
                <RecordedActor
                  role="Decided"
                  principalId={selected.decidedBy}
                  currentPrincipalId={currentPrincipalId}
                />
              ) : null}
            </>
          ) : (
            'Not decided'
          )}
        </div>
        <div style={rowStyle}>
          <span style={labelStyle}>Activation</span>
          {selected.activatedAt ? (
            <>
              Activated at {when(selected.activatedAt)}
              {selected.activatedBy ? (
                <RecordedActor
                  role="Activated"
                  principalId={selected.activatedBy}
                  currentPrincipalId={currentPrincipalId}
                />
              ) : null}
            </>
          ) : (
            'Not activated. Approval does not activate the provider.'
          )}
        </div>
        <div style={rowStyle} data-testid="provider-review-applied">
          <span style={labelStyle}>In use</span>
          {applied ? `Yes, version ${selected.resultingVersion}` : 'No'}
        </div>
        <div style={rowStyle} data-testid="provider-review-message-sent">
          <span style={labelStyle}>Message sent</span>
          No. This does not send any message.
        </div>
        <div style={{ ...rowStyle, borderBottom: 'none' }}>
          <span style={labelStyle}>Reason</span>
          {selected.reason}
          {selected.decisionReason ? (
            <div>Approver’s comment: {selected.decisionReason}</div>
          ) : null}
        </div>
      </div>
      <p style={{ fontSize: 12, marginTop: 8 }}>
        <a href="#provider-proposals" data-testid="provider-review-reopen">
          Open in proposal queue
        </a>
      </p>
      <details data-testid="provider-review-diagnostics" style={{ fontSize: 11, color: '#475569' }}>
        <summary style={{ cursor: 'pointer' }}>Diagnostics</summary>
        <div>
          Proposal reference: <code>{<RecordNumber value={selected.id} />}</code>
        </div>
        <div>
          Approval reference: <code>{<RecordNumber value={selected.approvalId} />}</code>
        </div>
        <div>
          Internal check code: <code>{<RecordNumber value={selected.actionFingerprint} />}</code>
        </div>
      </details>
    </section>
  );
};

export const ProviderConfigurationWorkspace: React.FC<ProviderConfigurationWorkspaceProps> = ({
  principalId,
  permissions,
  onRefreshParentStatus,
  probeBusy = false,
  probeReview = false,
  beginProbe,
  finishProbe,
  onGuardChange,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [overview, setOverview] = useState<ProviderConfigurationOverview | null>(null);
  const [proposals, setProposals] = useState<ProviderConfigProposal[]>([]);
  const [proposalsError, setProposalsError] = useState<string | null>(null);
  const requestGeneration = useRef(0);
  const mounted = useRef(true);
  const queueInFlight = useRef(false);
  const providerInFlight = useRef(false);
  const [providerActionBusy, setProviderActionBusy] = useState(false);
  const [providerReview, setProviderReview] = useState<string | null>(null);
  const [providerDirty, setProviderDirty] = useState(false);
  useEffect(() => {
    onGuardChange?.(
      providerDirty || Boolean(providerReview) || providerActionBusy,
      providerActionBusy,
      Boolean(providerReview),
    );
  }, [onGuardChange, providerDirty, providerReview, providerActionBusy]);
  const beginProviderAction = () => {
    if (providerInFlight.current || providerReview || probeBusy || probeReview) return false;
    providerInFlight.current = true;
    setProviderActionBusy(true);
    return true;
  };
  const endProviderAction = () => {
    providerInFlight.current = false;
    if (mounted.current) setProviderActionBusy(false);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const currentAccess = useRef({ principalId, canView: permissions.canViewProviderConfig });
  currentAccess.current = { principalId, canView: permissions.canViewProviderConfig };

  // SMS (Robase) draft state — API key is kept strictly in ephemeral React state and wiped on submit
  const [smsDraftVersion, setSmsDraftVersion] = useState<number | null>(null);
  const [smsProvider, setSmsProvider] = useState<'robase' | 'console'>('robase');
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [smsBaseUrl, setSmsBaseUrl] = useState('https://api.robase.dev');
  const [smsSenderId, setSmsSenderId] = useState('MonieNaija');
  const [smsTimeoutMs, setSmsTimeoutMs] = useState(10000);
  const [smsCredAction, setSmsCredAction] = useState<ProviderCredentialAction>('SET_ENCRYPTED');
  const [smsApiKey, setSmsApiKey] = useState('');
  const [smsReason, setSmsReason] = useState('');
  const [smsFormErrors, setSmsFormErrors] = useState<string[]>([]);
  const [smsFeedback, setSmsFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [smsBusy, setSmsBusy] = useState(false);

  // SMS quick test-send state
  const [smsTestDest, setSmsTestDest] = useState('');
  const [smsTestConfirmed, setSmsTestConfirmed] = useState(false);
  const [smsTestBusy, setSmsTestBusy] = useState(false);
  const [smsTestMsg, setSmsTestMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Email (Brevo) draft state — API key is kept strictly in ephemeral React state and wiped on submit
  const [emailDraftVersion, setEmailDraftVersion] = useState<number | null>(null);
  const [emailProvider, setEmailProvider] = useState<'brevo' | 'resend' | 'none' | 'console'>(
    'brevo',
  );
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [emailBaseUrl, setEmailBaseUrl] = useState('https://api.brevo.com');
  const [emailFromAddress, setEmailFromAddress] = useState('');
  const [emailFromName, setEmailFromName] = useState('MonieNaija');
  const [emailReplyTo, setEmailReplyTo] = useState('');
  const [emailTimeoutMs, setEmailTimeoutMs] = useState(10000);
  const [emailCredAction, setEmailCredAction] = useState<ProviderCredentialAction>('SET_ENCRYPTED');
  const [emailApiKey, setEmailApiKey] = useState('');
  const [emailSpf, setEmailSpf] = useState(false);
  const [emailDkim, setEmailDkim] = useState(false);
  const [emailDmarc, setEmailDmarc] = useState(false);
  const [emailReason, setEmailReason] = useState('');
  const [emailFormErrors, setEmailFormErrors] = useState<string[]>([]);
  const [emailFeedback, setEmailFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [emailBusy, setEmailBusy] = useState(false);

  // Email quick test-send state
  const [emailTestDest, setEmailTestDest] = useState('');
  const [emailTestConfirmed, setEmailTestConfirmed] = useState(false);
  const [emailTestBusy, setEmailTestBusy] = useState(false);
  const [emailTestMsg, setEmailTestMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Governance queue state
  const [decisionComments, setDecisionComments] = useState<Record<string, string>>({});
  const [queueBusyId, setQueueBusyId] = useState<string | null>(null);
  const [queueBanner, setQueueBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [queueChannel, setQueueChannel] = useState('ALL');
  const queueFilteringLocked = Boolean(
    providerReview ||
    probeReview ||
    providerActionBusy ||
    probeBusy ||
    queueBusyId ||
    loading ||
    Object.values(decisionComments).some((comment) => comment.trim()),
  );
  useEffect(() => {
    if (queueFilteringLocked) setQueueChannel('ALL');
  }, [queueFilteringLocked]);
  const visibleProposals =
    queueFilteringLocked || queueChannel === 'ALL'
      ? proposals
      : proposals.filter((proposal) => proposal.channel === queueChannel);

  useEffect(() => {
    // Drafts and write-only credentials must never cross principals or a revoked view scope.
    setSmsApiKey('');
    setEmailApiKey('');
    setSmsSenderId('');
    setSmsReason('');
    setEmailFromAddress('');
    setEmailFromName('');
    setEmailReplyTo('');
    setEmailReason('');
    setSmsTestDest('');
    setEmailTestDest('');
    setSmsFeedback(null);
    setEmailFeedback(null);
    setSmsTestMsg(null);
    setEmailTestMsg(null);
    setQueueBanner(null);
  }, [principalId, permissions.canViewProviderConfig]);

  const hydrateSms = useCallback((sms: ProviderChannelSnapshot) => {
    setSmsDraftVersion(sms.version);
    setSmsApiKey('');
    setSmsReason('');
    setSmsProvider(sms.provider === 'console' ? 'console' : 'robase');
    setSmsEnabled(sms.source === 'DATABASE' ? sms.enabled : false);
    setSmsBaseUrl(sms.baseUrl || 'https://api.robase.dev');
    setSmsSenderId(sms.senderId || 'MonieNaija');
    setSmsTimeoutMs(sms.requestTimeoutMs || 10000);
    setSmsCredAction(sms.hasStoredCredential ? 'KEEP_EXISTING' : 'SET_ENCRYPTED');
  }, []);

  const hydrateEmail = useCallback((email: ProviderChannelSnapshot) => {
    setEmailDraftVersion(email.version);
    setEmailApiKey('');
    setEmailReason('');
    setEmailProvider(
      email.provider === 'resend' || email.provider === 'console' || email.provider === 'none'
        ? email.provider
        : 'brevo',
    );
    setEmailEnabled(email.source === 'DATABASE' ? email.enabled : false);
    setEmailBaseUrl(
      email.baseUrl ||
        (email.provider === 'resend' ? 'https://api.resend.com' : 'https://api.brevo.com'),
    );
    setEmailFromAddress(email.fromEmail || '');
    setEmailFromName(email.fromName || 'MonieNaija');
    setEmailReplyTo(email.replyToEmail || '');
    setEmailTimeoutMs(email.requestTimeoutMs || 10000);
    setEmailCredAction(email.hasStoredCredential ? 'KEEP_EXISTING' : 'SET_ENCRYPTED');
    setEmailSpf(Boolean(email.domainAuthentication?.spfConfigured));
    setEmailDkim(Boolean(email.domainAuthentication?.dkimConfigured));
    setEmailDmarc(Boolean(email.domainAuthentication?.dmarcConfigured));
  }, []);

  const hydrateFormsFromSnapshot = useCallback(
    (data: ProviderConfigurationOverview) => {
      hydrateSms(data.sms);
      hydrateEmail(data.email);
    },
    [hydrateSms, hydrateEmail],
  );

  const loadWorkspace = useCallback(
    async (rehydrateDrafts = false) => {
      if (!permissions.canViewProviderConfig) {
        setLoading(false);
        return;
      }
      const request = ++requestGeneration.current;
      const valid = () =>
        request === requestGeneration.current &&
        currentAccess.current.canView &&
        currentAccess.current.principalId === principalId;
      setLoading(true);
      setLoadError(null);
      setProposalsError(null);
      try {
        const [cfgResult, propResult] = await Promise.allSettled([
          NotificationManagementApi.getProviderConfiguration(),
          NotificationManagementApi.listProviderConfigProposals({ limit: 25 }),
        ]);
        if (!valid()) return;
        if (propResult.status === 'rejected') {
          setProposals([]);
          setProposalsError(describeError(propResult.reason));
        } else if (propResult.value.status === 'LIVE' && Array.isArray(propResult.value.data)) {
          setProposals(propResult.value.data);
        } else {
          setProposals([]);
          setProposalsError(
            propResult.value.status === 'BLOCKED'
              ? propResult.value.message
              : 'Invalid provider proposals response.',
          );
        }
        if (cfgResult.status === 'rejected') throw cfgResult.reason;
        const cfgRes = cfgResult.value;
        if (cfgRes.status === 'BLOCKED') {
          setLoadError(cfgRes.message);
          setOverview(null);
        } else {
          const validSnapshot = (
            snapshot: ProviderChannelSnapshot | undefined,
            channel: ManagedProviderChannel,
          ) =>
            snapshot &&
            snapshot.channel === channel &&
            Number.isSafeInteger(snapshot.version) &&
            snapshot.version >= 0 &&
            typeof snapshot.provider === 'string' &&
            typeof snapshot.enabled === 'boolean' &&
            snapshot.gates &&
            ['configured', 'verified', 'enabled', 'deliveryTested', 'productionReady'].every(
              (gate) =>
                typeof snapshot.gates[gate as keyof ProviderChannelSnapshot['gates']] === 'boolean',
            );
          if (
            !validSnapshot(cfgRes.data?.sms, 'SMS') ||
            !validSnapshot(cfgRes.data?.email, 'EMAIL') ||
            !cfgRes.data?.encryption ||
            typeof cfgRes.data.encryption.available !== 'boolean' ||
            !cfgRes.data?.contracts ||
            !cfgRes.data?.worker
          )
            throw new Error('The settings could not be read.');
          setOverview(cfgRes.data);
          if (rehydrateDrafts) {
            hydrateFormsFromSnapshot(cfgRes.data);
          }
        }
      } catch (err) {
        if (valid()) setLoadError(describeError(err));
      } finally {
        if (valid()) setLoading(false);
      }
    },
    [permissions.canViewProviderConfig, principalId, hydrateFormsFromSnapshot],
  );

  useEffect(() => {
    void loadWorkspace(true);
    return () => {
      requestGeneration.current += 1;
    };
  }, [loadWorkspace]);

  const handleSubmitSmsProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !overview ||
      !permissions.canProposeProviderConfig ||
      !permissions.hasMfaAssurance ||
      smsBusy ||
      providerReview ||
      providerInFlight.current ||
      probeBusy ||
      smsDraftVersion !== overview.sms.version
    )
      return;
    setSmsFeedback(null);

    const payload: ProposeProviderConfigPayload = {
      channel: 'SMS',
      expectedVersion: overview.sms.version,
      provider: smsProvider,
      enabled: smsEnabled,
      baseUrl: smsProvider === 'robase' ? smsBaseUrl.trim() : null,
      requestTimeoutMs: Number(smsTimeoutMs),
      senderId: smsSenderId.trim() || null,
      credentialAction: smsProvider === 'console' ? 'CLEAR' : smsCredAction,
      ...(smsProvider !== 'console' && smsCredAction === 'SET_ENCRYPTED'
        ? { apiKey: smsApiKey.trim() }
        : {}),
      reason: smsReason.trim(),
    };

    const validationErrors = validateProviderConfigProposalDraft(
      payload,
      overview.sms.hasStoredCredential,
    );
    if (payload.credentialAction === 'SET_ENCRYPTED' && !overview.encryption.available) {
      validationErrors.push(
        'Keys cannot be saved safely on this server yet. Ask your developer to finish the setup.',
      );
    }
    setSmsFormErrors(validationErrors);
    if (validationErrors.length > 0) return;

    if (
      !window.confirm(
        `Submit the SMS provider proposal for ${payload.provider} (${payload.enabled ? 'enabled' : 'disabled'}), based on version ${payload.expectedVersion}? The proposal requires independent approval before activation.`,
      )
    )
      return;
    if (!beginProviderAction()) return;
    setSmsBusy(true);
    try {
      const created = await NotificationManagementApi.proposeProviderConfig(payload);
      if (!mounted.current) return;
      if (!matchesProposalReceipt(created, payload, principalId))
        throw new Error('We could not confirm that request');
      setSmsApiKey('');
      setSmsReason('');
      setSmsFeedback({
        kind: 'ok',
        text: `SMS change sent (${plainWords(created.status)}). A finance controller must approve it.`,
      });
      await loadWorkspace(false);
    } catch (err) {
      if (mounted.current) {
        setProviderReview('SMS proposal');
        setSmsFeedback({
          kind: 'err',
          text: 'Proposal outcome not confirmed. Check the proposal queue and audit record before retrying.',
        });
      }
    } finally {
      endProviderAction();
      if (mounted.current) {
        setSmsApiKey('');
        setSmsBusy(false);
      }
    }
  };

  const handleSubmitEmailProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !overview ||
      !permissions.canProposeProviderConfig ||
      !permissions.hasMfaAssurance ||
      emailBusy ||
      providerReview ||
      providerInFlight.current ||
      probeBusy ||
      emailDraftVersion !== overview.email.version
    )
      return;
    setEmailFeedback(null);

    const isExternal = emailProvider === 'brevo' || emailProvider === 'resend';
    const payload: ProposeProviderConfigPayload = {
      channel: 'EMAIL',
      expectedVersion: overview.email.version,
      provider: emailProvider,
      enabled: emailProvider === 'none' ? false : emailEnabled,
      baseUrl: isExternal ? emailBaseUrl.trim() : null,
      requestTimeoutMs: Number(emailTimeoutMs),
      fromEmail: isExternal ? emailFromAddress.trim() : null,
      fromName: isExternal ? emailFromName.trim() || null : null,
      replyToEmail: isExternal && emailReplyTo.trim() ? emailReplyTo.trim() : null,
      credentialAction: isExternal ? emailCredAction : 'CLEAR',
      ...(isExternal && emailCredAction === 'SET_ENCRYPTED' ? { apiKey: emailApiKey.trim() } : {}),
      spfConfigured: Boolean(emailSpf),
      dkimConfigured: Boolean(emailDkim),
      dmarcConfigured: Boolean(emailDmarc),
      reason: emailReason.trim(),
    };

    const validationErrors = validateProviderConfigProposalDraft(
      payload,
      overview.email.hasStoredCredential,
    );
    if (payload.credentialAction === 'SET_ENCRYPTED' && !overview.encryption.available) {
      validationErrors.push(
        'Keys cannot be saved safely on this server yet. Ask your developer to finish the setup.',
      );
    }
    setEmailFormErrors(validationErrors);
    if (validationErrors.length > 0) return;

    if (
      !window.confirm(
        `Submit the EMAIL provider proposal for ${payload.provider} (${payload.enabled ? 'enabled' : 'disabled'}), based on version ${payload.expectedVersion}? The proposal requires independent approval before activation.`,
      )
    )
      return;
    if (!beginProviderAction()) return;
    setEmailBusy(true);
    try {
      const created = await NotificationManagementApi.proposeProviderConfig(payload);
      if (!mounted.current) return;
      if (!matchesProposalReceipt(created, payload, principalId))
        throw new Error('We could not confirm that request');
      setEmailApiKey('');
      setEmailReason('');
      setEmailFeedback({
        kind: 'ok',
        text: `Email change sent (${plainWords(created.status)}). A finance controller must approve it.`,
      });
      await loadWorkspace(false);
    } catch (err) {
      if (mounted.current) {
        setProviderReview('Email proposal');
        setEmailFeedback({
          kind: 'err',
          text: 'Proposal outcome not confirmed. Check the proposal queue and audit record before retrying.',
        });
      }
    } finally {
      endProviderAction();
      if (mounted.current) {
        setEmailApiKey('');
        setEmailBusy(false);
      }
    }
  };

  const handleVerifyChannel = async (channel: ManagedProviderChannel) => {
    if (
      !permissions.canTestSend ||
      !overview ||
      providerReview ||
      providerInFlight.current ||
      probeBusy ||
      probeReview
    )
      return;
    if (
      !window.confirm(
        `Check the ${plainWords(channel)} connection now? This contacts the company.`,
      ) ||
      !beginProviderAction()
    )
      return;
    const setFeedback = channel === 'SMS' ? setSmsFeedback : setEmailFeedback;
    const setBusy = channel === 'SMS' ? setSmsBusy : setEmailBusy;
    setFeedback(null);
    setBusy(true);
    try {
      const res = await NotificationManagementApi.verifyProviderChannel(channel);
      if (!mounted.current) return;
      if (
        !res ||
        res.channel !== channel ||
        typeof res.verified !== 'boolean' ||
        res.snapshot?.channel !== channel ||
        res.provider !== overview[channel === 'SMS' ? 'sms' : 'email'].provider ||
        res.snapshot.provider !== res.provider ||
        res.snapshot.version !== overview[channel === 'SMS' ? 'sms' : 'email'].version
      )
        throw new Error('We could not confirm the check. Press Refresh first.');
      if (res.verified) {
        setFeedback({
          kind: 'ok',
          text: `${plainWords(channel)} verification succeeded (${res.verificationMethod ?? 'VERIFIED'}).${res.liveEndpointNote ? ` ${res.liveEndpointNote}` : ''}`,
        });
      } else {
        setFeedback({
          kind: 'err',
          text: `${plainWords(channel)} check failed: ${plainWords(res.errorCode) ?? 'VERIFY_FAILED'}. Check the key and the sender name.`,
        });
      }
      await loadWorkspace(false);
      if (mounted.current) onRefreshParentStatus?.();
    } catch (err) {
      if (mounted.current) {
        setProviderReview(`${channel} verification`);
        setFeedback({
          kind: 'err',
          text: `Verification outcome not confirmed. ${describeError(err)}`,
        });
      }
    } finally {
      endProviderAction();
      if (mounted.current) setBusy(false);
    }
  };

  const handleQuickTestSend = async (channel: ManagedProviderChannel) => {
    if (
      !permissions.canTestSend ||
      probeBusy ||
      probeReview ||
      providerInFlight.current ||
      providerReview
    )
      return;
    const rawDest = channel === 'SMS' ? smsTestDest : emailTestDest;
    const confirmed = channel === 'SMS' ? smsTestConfirmed : emailTestConfirmed;
    const setBusy = channel === 'SMS' ? setSmsTestBusy : setEmailTestBusy;
    const setMsg = channel === 'SMS' ? setSmsTestMsg : setEmailTestMsg;

    setMsg(null);
    if (!confirmed) {
      setMsg({
        kind: 'err',
        text: 'Confirm that this belongs to a staff member.',
      });
      return;
    }

    let destination = rawDest.trim();
    if (channel === 'SMS') {
      const normalized = normalizeWorkforceSmsDestination(destination);
      if (!normalized) {
        setMsg({
          kind: 'err',
          text: 'Enter a correct staff phone number, like 08012345678.',
        });
        return;
      }
      destination = normalized;
    } else {
      if (!/^[^@\s,;"'<>()\\]+@[^@\s,;"'<>()\\]+\.[^@\s,;"'<>()\\]{2,63}$/.test(destination)) {
        setMsg({
          kind: 'err',
          text: 'Enter a correct staff email address.',
        });
        return;
      }
      destination = destination.toLowerCase();
    }

    if (beginProbe && !beginProbe()) return;
    let uncertain = false;
    setBusy(true);
    try {
      const outcome = await NotificationManagementApi.submitTestSend({
        channel,
        destination,
        workforceDestinationConfirmed: true,
      });
      if (
        outcome.status === 'BLOCKED' ||
        (outcome.status === 'LIVE' && outcome.data.status === 'FAILED')
      )
        uncertain = true;
      if (!mounted.current) return;
      if (outcome.status === 'BLOCKED') {
        setMsg({ kind: 'err', text: outcome.message });
      } else if (outcome.data.status === 'SENT' && outcome.data.provider === 'console') {
        setMsg({
          kind: 'ok',
          text: `${plainWords(channel)} console test was simulated. No live provider delivery was confirmed.`,
        });
      } else if (outcome.data.status === 'SENT') {
        setMsg({
          kind: 'ok',
          text: `${plainWords(channel)} controlled test-send accepted by provider (ref: ${outcome.data.providerRef ?? 'n/a'}).`,
        });
      } else {
        setMsg({
          kind: 'err',
          text: `${plainWords(channel)} provider reported failure: ${outcome.data.lastError ?? 'PROVIDER_FAILURE'}. Non-delivery is not proven; independent review is required.`,
        });
      }
      await loadWorkspace(false);
      if (mounted.current) onRefreshParentStatus?.();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      uncertain = status !== 400 && status !== 403 && status !== 422 && status !== 429;
      if (mounted.current)
        setMsg({
          kind: 'err',
          text: `Test-send outcome not confirmed. Check authorized audit and provider records before retrying. ${describeError(err)}`,
        });
    } finally {
      finishProbe?.(channel, uncertain);
      if (mounted.current) setBusy(false);
    }
  };

  const handleProposalAction = async (
    proposal: ProviderConfigProposal,
    action: 'approve' | 'reject' | 'activate',
  ) => {
    if (
      queueInFlight.current ||
      providerInFlight.current ||
      providerReview ||
      probeBusy ||
      loading ||
      proposalsError ||
      !proposals.some((item) => item.id === proposal.id && item.status === proposal.status) ||
      !permissions.hasMfaAssurance ||
      (action === 'activate'
        ? !permissions.canActivateProviderConfig || proposal.status !== 'APPROVED'
        : !permissions.canApproveProviderConfig ||
          proposal.status !== 'REQUESTED' ||
          principalId === proposal.proposerPrincipalId)
    )
      return;
    if (
      !window.confirm(
        `${action.toUpperCase()} ${plainWords(proposal.channel)} provider proposal ${shortReference(proposal.id)} for ${proposal.proposedProvider} (base version ${proposal.expectedVersion})?`,
      ) ||
      !beginProviderAction()
    )
      return;
    queueInFlight.current = true;
    setQueueBanner(null);
    setQueueBusyId(proposal.id);
    try {
      const comment = decisionComments[proposal.id]?.trim();
      if (action === 'approve') {
        const receipt = await NotificationManagementApi.approveProviderConfigProposal(
          proposal.id,
          comment,
        );
        if (!mounted.current) return;
        if (
          !receipt ||
          receipt.id !== proposal.id ||
          receipt.channel !== proposal.channel ||
          receipt.status !== 'APPROVED' ||
          receipt.decidedBy !== principalId ||
          !receipt.decidedAt
        )
          throw new Error('We could not confirm that approval');
        setQueueBanner({
          kind: 'ok',
          text: `Approved (${plainWords(proposal.channel)}). It can now be put into use.`,
        });
      } else if (action === 'reject') {
        const receipt = await NotificationManagementApi.rejectProviderConfigProposal(
          proposal.id,
          comment,
        );
        if (!mounted.current) return;
        if (
          !receipt ||
          receipt.id !== proposal.id ||
          receipt.channel !== proposal.channel ||
          receipt.status !== 'REJECTED' ||
          receipt.decidedBy !== principalId ||
          !receipt.decidedAt
        )
          throw new Error('We could not confirm that refusal');
        setQueueBanner({
          kind: 'ok',
          text: `Proposal ${proposal.id.slice(0, 8)} (${plainWords(proposal.channel)}) rejected.`,
        });
      } else {
        const res = await NotificationManagementApi.activateProviderConfigProposal(proposal.id);
        if (!mounted.current) return;
        if (
          !res ||
          res.proposal?.id !== proposal.id ||
          res.proposal.channel !== proposal.channel ||
          res.proposal.status !== 'ACTIVATED' ||
          res.proposal.activatedBy !== principalId ||
          !res.proposal.activatedAt ||
          res.configuration?.channel !== proposal.channel ||
          res.configuration.provider !== proposal.proposedProvider ||
          !Number.isSafeInteger(res.configuration.version) ||
          res.proposal.resultingVersion !== res.configuration.version
        )
          throw new Error('We could not confirm that it is in use');
        setQueueBanner({
          kind: 'ok',
          text: `Activated ${plainWords(res.configuration.channel)} provider "${res.configuration.provider}" (v${res.configuration.version}, state: ${plainWords(res.configuration.lifecycleState)}).`,
        });
      }
      await loadWorkspace(false);
      if (mounted.current) onRefreshParentStatus?.();
    } catch (err) {
      if (mounted.current) {
        setProviderReview(`${proposal.channel} ${action} ${proposal.id}`);
        setQueueBanner({
          kind: 'err',
          text: `We could not confirm that. Check what is in use before you try again. ${describeError(err)}`,
        });
      }
    } finally {
      queueInFlight.current = false;
      endProviderAction();
      if (mounted.current) setQueueBusyId(null);
    }
  };

  const discardProviderDrafts = () => {
    setSmsApiKey('');
    setEmailApiKey('');
    setSmsReason('');
    setEmailReason('');
    setSmsTestDest('');
    setEmailTestDest('');
    setSmsTestConfirmed(false);
    setEmailTestConfirmed(false);
    setDecisionComments({});
    setSmsFeedback(null);
    setEmailFeedback(null);
    if (overview) hydrateFormsFromSnapshot(overview);
    else {
      setSmsDraftVersion(null);
      setSmsProvider('robase');
      setSmsEnabled(false);
      setSmsBaseUrl('https://api.robase.dev');
      setSmsSenderId('MonieNaija');
      setSmsTimeoutMs(10000);
      setSmsCredAction('SET_ENCRYPTED');
      setEmailDraftVersion(null);
      setEmailProvider('brevo');
      setEmailEnabled(false);
      setEmailBaseUrl('https://api.brevo.com');
      setEmailFromAddress('');
      setEmailFromName('MonieNaija');
      setEmailReplyTo('');
      setEmailTimeoutMs(10000);
      setEmailCredAction('SET_ENCRYPTED');
      setEmailSpf(false);
      setEmailDkim(false);
      setEmailDmarc(false);
    }
    setProviderDirty(false);
  };
  const reviewNotice = providerReview && (
    <div role="alert" data-testid="provider-review-lock">
      {providerReview} needs checking. Look at what is in use and what is waiting before you try
      again.{' '}
      <button
        type="button"
        disabled={providerActionBusy || probeBusy}
        onClick={() => {
          if (
            window.confirm(
              'Have you checked what is in use and what is waiting? This clears what you typed, including any key.',
            )
          ) {
            discardProviderDrafts();
            setProviderReview(null);
            void loadWorkspace(true);
          }
        }}
      >
        Acknowledge independent provider review
      </button>
    </div>
  );

  if (!permissions.canViewProviderConfig) {
    return (
      <div
        data-testid="provider-config-denied"
        style={{
          padding: 20,
          borderRadius: 10,
          background: '#fef2f2',
          border: '1px solid #fecaca',
          color: '#991b1b',
        }}
      >
        <strong>Access Restricted:</strong> Your role cannot see this page .
      </div>
    );
  }

  if (loading) {
    return (
      <div
        data-testid="provider-config-loading"
        style={{ padding: 20, color: 'var(--mn-text-secondary, #52655f)' }}
      >
        {reviewNotice} Loading SMS and email settings…
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        data-testid="provider-config-error"
        style={{
          padding: 20,
          borderRadius: 10,
          background: '#fffbeb',
          border: '1px solid #fde68a',
          color: '#92400e',
        }}
      >
        {reviewNotice}
        <strong>Could not be loaded:</strong> {loadError}
        {overview && <p>These settings may be old. What you typed is kept.</p>}
        <button type="button" onClick={() => void loadWorkspace(false)}>
          Try again
        </button>
      </div>
    );
  }

  if (!overview) return null;

  const smsVisual = lifecycleBadgeVisual(overview.sms.lifecycleState);
  const emailVisual = lifecycleBadgeVisual(overview.email.lifecycleState);

  return (
    <div
      className="mn-provider-workspace"
      data-testid="provider-config-workspace"
      onChange={() => setProviderDirty(true)}
      style={{ display: 'flex', flexDirection: 'column', gap: 20 }}
    >
      <header className="mn-provider-intro">
        <p className="mn-provider-kicker">PROVIDER GOVERNANCE</p>
        <h2>SMS and email companies</h2>
        <p>
          See how SMS and email are set up, ask for a change, and see what is waiting. Opening this
          page sends nothing.
        </p>
        <nav aria-label="Sections">
          <a href="#provider-sms">SMS</a>
          <a href="#provider-email">Email</a>
          <a href="#provider-proposals">Proposal queue</a>
        </nav>
      </header>
      {reviewNotice}
      {providerDirty && (
        <p>
          Provider drafts and credentials are retained across sections.{' '}
          <button
            type="button"
            disabled={providerActionBusy || probeBusy || Boolean(providerReview)}
            onClick={() => {
              if (window.confirm('Clear what you typed, including any key?'))
                discardProviderDrafts();
            }}
          >
            Discard provider drafts
          </button>
        </p>
      )}
      {/* Top Governance & Server Encryption Key Health Banner */}
      <div
        data-testid="provider-encryption-banner"
        style={{
          padding: 16,
          borderRadius: 10,
          background: overview.encryption.available ? '#f0fdf4' : '#fef2f2',
          border: `1px solid ${overview.encryption.available ? '#86efac' : '#fca5a5'}`,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 16,
          flexWrap: 'wrap',
        }}
      >
        <div>
          <div
            style={{
              fontWeight: 700,
              fontSize: 14,
              color: overview.encryption.available ? '#166534' : '#991b1b',
            }}
          >
            {overview.encryption.available
              ? `AES-256-GCM Secret Encryption Active (${plainWords(overview.encryption.mode)}, key version "${overview.encryption.activeKeyVersion}")`
              : 'Keys cannot be saved safely yet'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--mn-text-primary, #132b25)', marginTop: 4 }}>
            {overview.encryption.available
              ? 'Keys are locked away as soon as you save them and are never shown again. You will only see whether there is one.'
              : 'Ask your developer to finish the security setup on the server before you enter a key.'}
          </div>
        </div>
        <button
          type="button"
          data-testid="refresh-provider-config-btn"
          onClick={() => void loadWorkspace(false)}
          style={{
            padding: '7px 14px',
            borderRadius: 6,
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            fontWeight: 600,
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          Refresh
        </button>
      </div>

      {/* Dual-Column SMS (Robase) and Email (Brevo) Panels */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 440px), 1fr))',
          gap: 20,
        }}
      >
        {/* ==================== SMS (ROBASE) PANEL ==================== */}
        <section
          id="provider-sms"
          tabIndex={-1}
          className="mn-provider-panel"
          aria-label="SMS"
          data-testid="sms-provider-config-panel"
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 12,
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <p className="mn-provider-kicker">1 · SMS</p>
              <h3 style={{ margin: 0, fontSize: 16, color: '#0f172a' }}>SMS (Robase)</h3>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                Source: <strong>{overview.sms.source}</strong> · Version:{' '}
                <strong>v{overview.sms.version}</strong>
              </div>
            </div>
            <span
              data-testid="sms-lifecycle-badge"
              style={{
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                background: smsVisual.bg,
                color: smsVisual.fg,
                border: `1px solid ${smsVisual.border}`,
              }}
            >
              {smsVisual.label}
            </span>
          </div>

          <div style={{ fontSize: 12, color: 'var(--mn-text-secondary, #52655f)' }}>
            {smsVisual.summary}
          </div>

          {/* 5-Gate Readiness Strip */}
          <div
            data-testid="sms-readiness-gates"
            style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
          >
            {GATE_LABELS.map((g) => {
              const passed = overview.sms.gates[g.key];
              return (
                <span
                  key={g.key}
                  data-testid={`sms-gate-${g.key}`}
                  style={{
                    padding: '3px 8px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 600,
                    background: passed ? '#dcfce7' : '#f1f5f9',
                    color: passed ? '#166534' : '#64748b',
                    border: `1px solid ${passed ? '#86efac' : '#cbd5e1'}`,
                  }}
                >
                  {passed ? '✓ ' : '○ '}
                  {g.label}
                </span>
              );
            })}
          </div>

          {/* Non-Secret Active SMS Summary */}
          <div
            className="mn-provider-summary"
            style={{
              padding: 12,
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: 12,
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 8,
            }}
          >
            <div>
              <strong>Active Provider:</strong> <code>{overview.sms.provider}</code>
            </div>
            <div>
              <strong>Dispatch Enabled:</strong>{' '}
              <strong style={{ color: overview.sms.enabled ? '#166534' : '#991b1b' }}>
                {overview.sms.enabled ? 'YES' : 'NO (Fail-Closed)'}
              </strong>
            </div>
            <div>
              <strong>Address:</strong> <code>{overview.sms.baseUrl || 'n/a (console)'}</code>
            </div>
            <div>
              <strong>Key:</strong>{' '}
              <code data-testid="sms-key-fingerprint">
                {shortReference(overview.sms.keyFingerprint) || 'Not set up'}
              </code>
            </div>
            <div>
              <strong>Workspace Sender ID:</strong>{' '}
              <code>{shortReference(overview.sms.senderId) || 'Default (Robase workspace)'}</code>
            </div>
            <div>
              <strong>Background Worker:</strong>{' '}
              <span>{overview.worker.enabled ? 'ENABLED' : 'DISABLED (env)'}</span>
            </div>
          </div>

          {overview.sms.misconfigurationCode && (
            <div
              style={{
                padding: 10,
                borderRadius: 6,
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: 12,
              }}
            >
              <strong>Fail-Closed Reason:</strong>{' '}
              <code>{plainWords(overview.sms.misconfigurationCode)}</code>
            </div>
          )}

          {/* Robase Verified Contract Note */}
          <div
            style={{
              padding: 10,
              borderRadius: 6,
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1e3a8a',
              fontSize: 12,
            }}
          >
            <strong>Robase Contract Note:</strong> {overview.contracts.robase.verifiedEndpoint}.{' '}
            {overview.contracts.robase.senderIdBehaviour}
          </div>

          {/* Last Verification & Test-Send Result */}
          <div
            data-testid="sms-last-test-card"
            style={{
              padding: 10,
              borderRadius: 6,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: 12,
            }}
          >
            <div>
              <strong>Verification:</strong>{' '}
              {overview.sms.verification.verifiedAt
                ? `Verified at ${overview.sms.verification.verifiedAt} (${overview.sms.verification.verificationMethod ?? 'OK'})`
                : overview.sms.verification.lastVerificationError
                  ? `Failed (${overview.sms.verification.lastVerificationError})`
                  : 'Not yet verified'}
            </div>
            <div style={{ marginTop: 4 }}>
              <strong>Last Test-Send:</strong>{' '}
              {overview.sms.lastTest.testedAt
                ? `${plainWords(overview.sms.lastTest.status)} to ${overview.sms.lastTest.destinationMasked ?? '***'} at ${overview.sms.lastTest.testedAt}${overview.sms.lastTest.providerRef ? ` (ref: ${overview.sms.lastTest.providerRef})` : ''}${overview.sms.lastTest.errorCode ? ` [error: ${overview.sms.lastTest.errorCode}]` : ''}`
                : 'No test sent yet'}
            </div>
          </div>

          {/* Verify + Quick Test-Send Controls */}
          {permissions.canTestSend && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: '1px dashed #cbd5e1',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <strong style={{ fontSize: 12 }}>
                  Connection Check & Controlled SMS Test-Send
                </strong>
                <button
                  type="button"
                  data-testid="verify-sms-provider-btn"
                  disabled={
                    smsBusy ||
                    providerActionBusy ||
                    probeBusy ||
                    probeReview ||
                    Boolean(providerReview) ||
                    overview.sms.source !== 'DATABASE' ||
                    overview.sms.provider === 'console'
                  }
                  onClick={() => void handleVerifyChannel('SMS')}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 6,
                    border: '1px solid #2563eb',
                    background: '#eff6ff',
                    color: 'var(--mn-text-primary, #132b25)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Verify SMS Config
                </button>
              </div>
              <label htmlFor="sms-provider-test-destination" className="mn-provider-field-label">
                Staff phone for the test
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  id="sms-provider-test-destination"
                  type="text"
                  data-testid="sms-quick-test-destination"
                  disabled={probeBusy || providerActionBusy}
                  placeholder="08012345678 (staff phone)"
                  value={smsTestDest}
                  onChange={(e) => {
                    setSmsTestDest(e.target.value);
                    setSmsTestConfirmed(false);
                  }}
                  style={{
                    flex: 1,
                    minWidth: 190,
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: '1px solid #cbd5e1',
                    fontSize: 12,
                  }}
                />
                <button
                  type="button"
                  data-testid="sms-quick-test-send-btn"
                  disabled={
                    smsTestBusy ||
                    probeBusy ||
                    probeReview ||
                    providerActionBusy ||
                    Boolean(providerReview)
                  }
                  onClick={() => void handleQuickTestSend('SMS')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {smsTestBusy ? 'Sending…' : 'Send Test SMS'}
                </button>
              </div>
              <label
                style={{
                  fontSize: 11,
                  color: 'var(--mn-text-secondary, #52655f)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <input
                  type="checkbox"
                  data-testid="sms-quick-test-confirm"
                  disabled={probeBusy || providerActionBusy}
                  checked={smsTestConfirmed}
                  onChange={(e) => setSmsTestConfirmed(e.target.checked)}
                />
                This belongs to a staff member (no more than 5 tests an hour).
              </label>
              {smsTestMsg && (
                <div
                  data-testid="sms-quick-test-feedback"
                  style={{
                    fontSize: 12,
                    color: smsTestMsg.kind === 'ok' ? '#166534' : '#991b1b',
                  }}
                >
                  {smsTestMsg.text}
                </div>
              )}
            </div>
          )}

          {/* Governed SMS Proposal Form */}
          <form
            className="mn-provider-proposal-form"
            aria-label="SMS provider proposal"
            onSubmit={(e) => void handleSubmitSmsProposal(e)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              borderTop: '1px solid #e2e8f0',
              paddingTop: 12,
            }}
          >
            <fieldset
              disabled={providerActionBusy || probeBusy}
              style={{ border: 0, padding: 0, margin: 0 }}
            >
              <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                Change the SMS settings
              </div>
              <p className="mn-provider-form-hint">
                Nothing changes until it is approved. If you choose a different company, type the
                key again.
              </p>

              {!permissions.canProposeProviderConfig && (
                <div
                  style={{
                    fontSize: 12,
                    color: '#64748b',
                    background: '#f8fafc',
                    padding: 8,
                    borderRadius: 6,
                  }}
                >
                  You can only look here. Changing it needs <code>the owner</code> with to sign in.
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>SMS Provider</span>
                  <select
                    data-testid="sms-provider-select"
                    value={smsProvider}
                    disabled={!permissions.canProposeProviderConfig}
                    onChange={(e) => {
                      const val = e.target.value as 'robase' | 'console';
                      if (val !== smsProvider) setSmsApiKey('');
                      setSmsProvider(val);
                      if (val === 'robase' && !overview.sms.hasStoredCredential) {
                        setSmsCredAction('SET_ENCRYPTED');
                      }
                    }}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      fontSize: 12,
                    }}
                  >
                    <option value="robase">robase (Robase Live SMS API)</option>
                    <option value="console">console (Dev/Test Simulation Only)</option>
                  </select>
                </label>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>Workspace Sender ID</span>
                  <input
                    type="text"
                    data-testid="sms-sender-id-input"
                    value={smsSenderId}
                    maxLength={11}
                    disabled={!permissions.canProposeProviderConfig}
                    onChange={(e) => setSmsSenderId(e.target.value)}
                    placeholder="MonieNaija"
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      fontSize: 12,
                    }}
                  />
                </label>
              </div>

              {smsProvider === 'robase' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                    <label
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <span>Robase Base URL (Pinned HTTPS Origin)</span>
                      <input
                        type="url"
                        data-testid="sms-base-url-input"
                        value={smsBaseUrl}
                        readOnly
                        disabled={!permissions.canProposeProviderConfig}
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          background: '#f8fafc',
                          fontSize: 12,
                        }}
                      />
                    </label>
                    <label
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <span>Timeout (ms)</span>
                      <input
                        type="number"
                        min={1000}
                        max={60000}
                        value={smsTimeoutMs}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setSmsTimeoutMs(Number(e.target.value))}
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          fontSize: 12,
                        }}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>Credential Action</span>
                    <select
                      data-testid="sms-credential-action-select"
                      value={smsCredAction}
                      disabled={!permissions.canProposeProviderConfig}
                      onChange={(e) => {
                        setSmsApiKey('');
                        setSmsCredAction(e.target.value as ProviderCredentialAction);
                      }}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        fontSize: 12,
                      }}
                    >
                      <option value="SET_ENCRYPTED">
                        Set / Rotate Encrypted API Key (AES-256-GCM)
                      </option>
                      <option value="KEEP_EXISTING">Keep Existing Stored Credential</option>
                      <option value="USE_ENV_SECRET">Use the key already on the server</option>
                      <option value="CLEAR">Clear Stored Credential (Requires Disabled)</option>
                    </select>
                  </label>

                  {smsCredAction === 'SET_ENCRYPTED' && (
                    <label
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <span>Robase Live API Key (write-only; never echoed after save)</span>
                      <input
                        type="password"
                        autoComplete="new-password"
                        data-testid="sms-api-key-input"
                        value={smsApiKey}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setSmsApiKey(e.target.value)}
                        placeholder="Enter Robase live API key (robe_...)"
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          fontSize: 12,
                        }}
                      />
                    </label>
                  )}
                </>
              )}

              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                <input
                  type="checkbox"
                  data-testid="sms-enabled-checkbox"
                  checked={smsEnabled}
                  disabled={!permissions.canProposeProviderConfig}
                  onChange={(e) => setSmsEnabled(e.target.checked)}
                />
                <span>Switch SMS on</span>
              </label>

              <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span>Governance Audit Reason (10–500 chars)</span>
                <input
                  type="text"
                  data-testid="sms-reason-input"
                  value={smsReason}
                  disabled={!permissions.canProposeProviderConfig}
                  onChange={(e) => setSmsReason(e.target.value)}
                  placeholder="e.g. Set up the live Robase key"
                  style={{
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: '1px solid #cbd5e1',
                    fontSize: 12,
                  }}
                />
              </label>

              {smsFormErrors.length > 0 && (
                <div
                  data-testid="sms-form-errors"
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    fontSize: 12,
                  }}
                >
                  {smsFormErrors.map((err, i) => (
                    <div key={i}>• {err}</div>
                  ))}
                </div>
              )}

              {smsFeedback && (
                <div
                  data-testid="sms-proposal-feedback"
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: smsFeedback.kind === 'ok' ? '#f0fdf4' : '#fef2f2',
                    border: `1px solid ${smsFeedback.kind === 'ok' ? '#86efac' : '#fecaca'}`,
                    color: smsFeedback.kind === 'ok' ? '#166534' : '#991b1b',
                    fontSize: 12,
                  }}
                >
                  {smsFeedback.text}
                </div>
              )}

              {smsDraftVersion !== overview.sms.version && (
                <div role="alert">
                  Someone changed the SMS settings while you were typing. Your text is kept, but
                  start again from the latest settings.{' '}
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm('Discard the SMS provider draft and entered credential?'))
                        hydrateSms(overview.sms);
                    }}
                  >
                    Start again from the latest settings
                  </button>
                </div>
              )}
              <button
                type="submit"
                data-testid="submit-sms-proposal-btn"
                disabled={
                  !permissions.canProposeProviderConfig ||
                  !permissions.hasMfaAssurance ||
                  smsBusy ||
                  providerActionBusy ||
                  probeBusy ||
                  probeReview ||
                  Boolean(providerReview) ||
                  smsDraftVersion !== overview.sms.version
                }
                style={{
                  padding: '8px 14px',
                  borderRadius: 6,
                  border: 'none',
                  background:
                    permissions.canProposeProviderConfig && permissions.hasMfaAssurance
                      ? 'var(--mn-action-primary, #075b45)'
                      : '#94a3b8',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: 12,
                  cursor:
                    permissions.canProposeProviderConfig && permissions.hasMfaAssurance
                      ? 'pointer'
                      : 'not-allowed',
                }}
              >
                {smsBusy
                  ? 'Submitting SMS Proposal…'
                  : !permissions.hasMfaAssurance && permissions.canProposeProviderConfig
                    ? 'Your login cannot do this'
                    : 'Send for approval'}
              </button>
            </fieldset>
          </form>
        </section>

        {/* ==================== EMAIL (BREVO) PANEL ==================== */}
        <section
          id="provider-email"
          tabIndex={-1}
          className="mn-provider-panel"
          aria-label="Email"
          data-testid="email-provider-config-panel"
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 12,
            padding: 20,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <p className="mn-provider-kicker">2 · EMAIL</p>
              <h3 style={{ margin: 0, fontSize: 16, color: '#0f172a' }}>Email (Brevo)</h3>
              <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
                Source: <strong>{overview.email.source}</strong> · Version:{' '}
                <strong>v{overview.email.version}</strong>
              </div>
            </div>
            <span
              data-testid="email-lifecycle-badge"
              style={{
                padding: '4px 10px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 700,
                background: emailVisual.bg,
                color: emailVisual.fg,
                border: `1px solid ${emailVisual.border}`,
              }}
            >
              {emailVisual.label}
            </span>
          </div>

          <div style={{ fontSize: 12, color: 'var(--mn-text-secondary, #52655f)' }}>
            {emailVisual.summary}
          </div>

          {/* 5-Gate Readiness Strip */}
          <div
            data-testid="email-readiness-gates"
            style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}
          >
            {GATE_LABELS.map((g) => {
              const passed = overview.email.gates[g.key];
              return (
                <span
                  key={g.key}
                  data-testid={`email-gate-${g.key}`}
                  style={{
                    padding: '3px 8px',
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 600,
                    background: passed ? '#dcfce7' : '#f1f5f9',
                    color: passed ? '#166534' : '#64748b',
                    border: `1px solid ${passed ? '#86efac' : '#cbd5e1'}`,
                  }}
                >
                  {passed ? '✓ ' : '○ '}
                  {g.label}
                </span>
              );
            })}
          </div>

          {/* Non-Secret Active Email Summary */}
          <div
            className="mn-provider-summary"
            style={{
              padding: 12,
              borderRadius: 8,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: 12,
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: 8,
            }}
          >
            <div>
              <strong>Active Provider:</strong> <code>{overview.email.provider}</code>
            </div>
            <div>
              <strong>Dispatch Enabled:</strong>{' '}
              <strong style={{ color: overview.email.enabled ? '#166534' : '#991b1b' }}>
                {overview.email.enabled ? 'YES' : 'NO (Dark / Fail-Closed)'}
              </strong>
            </div>
            <div>
              <strong>Address:</strong> <code>{overview.email.baseUrl || 'n/a'}</code>
            </div>
            <div>
              <strong>Key:</strong>{' '}
              <code data-testid="email-key-fingerprint">
                {overview.email.keyFingerprint || 'Not set up'}
              </code>
            </div>
            <div>
              <strong>Verified Sender:</strong>{' '}
              <code>
                {overview.email.fromEmail
                  ? overview.email.fromName
                    ? `${overview.email.fromName} <${overview.email.fromEmail}>`
                    : overview.email.fromEmail
                  : 'Not set up'}
              </code>
            </div>
            <div>
              <strong>DNS Auth (SPF/DKIM/DMARC):</strong>{' '}
              <span>
                {overview.email.domainAuthentication?.allConfigured
                  ? '✓ All Confirmed'
                  : `SPF:${overview.email.domainAuthentication?.spfConfigured ? '✓' : '✗'} DKIM:${overview.email.domainAuthentication?.dkimConfigured ? '✓' : '✗'} DMARC:${overview.email.domainAuthentication?.dmarcConfigured ? '✓' : '✗'}`}
              </span>
            </div>
          </div>

          {overview.email.misconfigurationCode && (
            <div
              style={{
                padding: 10,
                borderRadius: 6,
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: 12,
              }}
            >
              <strong>Fail-Closed Reason:</strong>{' '}
              <code>{overview.email.misconfigurationCode}</code>
            </div>
          )}

          {/* Domain Authentication Guidance (SPF / DKIM / DMARC) */}
          <div
            data-testid="email-domain-auth-guidance"
            style={{
              padding: 10,
              borderRadius: 6,
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1e3a8a',
              fontSize: 12,
            }}
          >
            <strong>How to set up your email domain:</strong>
            <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
              {overview.contracts.brevo.domainAuthRequirements.map((item, idx) => (
                <li key={idx} style={{ marginBottom: 2 }}>
                  {item}
                </li>
              ))}
            </ul>
          </div>

          {/* Last Verification & Test-Send Result */}
          <div
            data-testid="email-last-test-card"
            style={{
              padding: 10,
              borderRadius: 6,
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: 12,
            }}
          >
            <div>
              <strong>Connection & Sender Check:</strong>{' '}
              {overview.email.verification.verifiedAt
                ? `Verified at ${overview.email.verification.verifiedAt} (${overview.email.verification.verificationMethod ?? 'OK'})`
                : overview.email.verification.lastVerificationError
                  ? `Failed (${overview.email.verification.lastVerificationError})`
                  : 'Not yet verified'}
            </div>
            <div style={{ marginTop: 4 }}>
              <strong>Last Test-Send:</strong>{' '}
              {overview.email.lastTest.testedAt
                ? `${overview.email.lastTest.status} to ${overview.email.lastTest.destinationMasked ?? '***'} at ${overview.email.lastTest.testedAt}${overview.email.lastTest.providerRef ? ` (ref: ${overview.email.lastTest.providerRef})` : ''}${overview.email.lastTest.errorCode ? ` [error: ${overview.email.lastTest.errorCode}]` : ''}`
                : 'No test sent yet'}
            </div>
          </div>

          {/* Verify + Quick Test-Send Controls */}
          {permissions.canTestSend && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                border: '1px dashed #cbd5e1',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <strong style={{ fontSize: 12 }}>
                  Brevo Connection Check & Controlled Email Test-Send
                </strong>
                <button
                  type="button"
                  data-testid="verify-email-provider-btn"
                  disabled={
                    emailBusy ||
                    providerActionBusy ||
                    probeBusy ||
                    probeReview ||
                    Boolean(providerReview) ||
                    overview.email.source !== 'DATABASE' ||
                    overview.email.provider === 'none' ||
                    overview.email.provider === 'console'
                  }
                  onClick={() => void handleVerifyChannel('EMAIL')}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 6,
                    border: '1px solid #2563eb',
                    background: '#eff6ff',
                    color: 'var(--mn-text-primary, #132b25)',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Verify Brevo Connection & Sender
                </button>
              </div>
              <label htmlFor="email-provider-test-destination" className="mn-provider-field-label">
                Staff email for the test
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  id="email-provider-test-destination"
                  type="email"
                  data-testid="email-quick-test-destination"
                  disabled={probeBusy || providerActionBusy}
                  placeholder="name@monienaija.com.ng (staff email)"
                  value={emailTestDest}
                  onChange={(e) => {
                    setEmailTestDest(e.target.value);
                    setEmailTestConfirmed(false);
                  }}
                  style={{
                    flex: 1,
                    minWidth: 190,
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: '1px solid #cbd5e1',
                    fontSize: 12,
                  }}
                />
                <button
                  type="button"
                  data-testid="email-quick-test-send-btn"
                  disabled={
                    emailTestBusy ||
                    probeBusy ||
                    probeReview ||
                    providerActionBusy ||
                    Boolean(providerReview)
                  }
                  onClick={() => void handleQuickTestSend('EMAIL')}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: 'none',
                    background: '#0f172a',
                    color: '#ffffff',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {emailTestBusy ? 'Sending…' : 'Send Test Email'}
                </button>
              </div>
              <label
                style={{
                  fontSize: 11,
                  color: 'var(--mn-text-secondary, #52655f)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <input
                  type="checkbox"
                  data-testid="email-quick-test-confirm"
                  disabled={probeBusy || providerActionBusy}
                  checked={emailTestConfirmed}
                  onChange={(e) => setEmailTestConfirmed(e.target.checked)}
                />
                This belongs to a staff member (no more than 5 tests an hour).
              </label>
              {emailTestMsg && (
                <div
                  data-testid="email-quick-test-feedback"
                  style={{
                    fontSize: 12,
                    color: emailTestMsg.kind === 'ok' ? '#166534' : '#991b1b',
                  }}
                >
                  {emailTestMsg.text}
                </div>
              )}
            </div>
          )}

          {/* Governed Email Proposal Form */}
          <form
            className="mn-provider-proposal-form"
            aria-label="Email provider proposal"
            onSubmit={(e) => void handleSubmitEmailProposal(e)}
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              borderTop: '1px solid #e2e8f0',
              paddingTop: 12,
            }}
          >
            <fieldset
              disabled={providerActionBusy || probeBusy}
              style={{ border: 0, padding: 0, margin: 0 }}
            >
              <div style={{ fontWeight: 700, fontSize: 13, color: '#0f172a' }}>
                Change the email settings
              </div>
              <p className="mn-provider-form-hint">
                Nothing changes until it is approved. If you choose a different company, type the
                key again.
              </p>

              {!permissions.canProposeProviderConfig && (
                <div
                  style={{
                    fontSize: 12,
                    color: '#64748b',
                    background: '#f8fafc',
                    padding: 8,
                    borderRadius: 6,
                  }}
                >
                  You can only look here. Changing it needs <code>the owner</code> with to sign in.
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>Email Provider</span>
                  <select
                    data-testid="email-provider-select"
                    value={emailProvider}
                    disabled={!permissions.canProposeProviderConfig}
                    onChange={(e) => {
                      const next = e.target.value as 'brevo' | 'resend' | 'none' | 'console';
                      if (next !== emailProvider) setEmailApiKey('');
                      setEmailProvider(next);
                      if (next === 'brevo') setEmailBaseUrl('https://api.brevo.com');
                      if (next === 'resend') setEmailBaseUrl('https://api.resend.com');
                      if (
                        (next === 'brevo' || next === 'resend') &&
                        !overview.email.hasStoredCredential
                      ) {
                        setEmailCredAction('SET_ENCRYPTED');
                      }
                    }}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      fontSize: 12,
                    }}
                  >
                    <option value="brevo">brevo (Brevo v3 Transactional Email API)</option>
                    <option value="resend">resend (Resend HTTP Email API)</option>
                    <option value="none">none (Email Channel Dark / Disabled)</option>
                    <option value="console">console (Dev/Test Simulation Only)</option>
                  </select>
                </label>

                <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span>Timeout (ms)</span>
                  <input
                    type="number"
                    min={1000}
                    max={60000}
                    value={emailTimeoutMs}
                    disabled={!permissions.canProposeProviderConfig}
                    onChange={(e) => setEmailTimeoutMs(Number(e.target.value))}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid #cbd5e1',
                      fontSize: 12,
                    }}
                  />
                </label>
              </div>

              {(emailProvider === 'brevo' || emailProvider === 'resend') && (
                <>
                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>API Base URL (Pinned HTTPS Origin)</span>
                    <input
                      type="url"
                      data-testid="email-base-url-input"
                      value={emailBaseUrl}
                      readOnly
                      disabled={!permissions.canProposeProviderConfig}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        background: '#f8fafc',
                        fontSize: 12,
                      }}
                    />
                  </label>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <label
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <span>Verified Sender Email</span>
                      <input
                        type="email"
                        data-testid="email-from-address-input"
                        value={emailFromAddress}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setEmailFromAddress(e.target.value)}
                        placeholder="notifications@monienaija.ng"
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          fontSize: 12,
                        }}
                      />
                    </label>
                    <label
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <span>Sender Display Name</span>
                      <input
                        type="text"
                        data-testid="email-from-name-input"
                        value={emailFromName}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setEmailFromName(e.target.value)}
                        placeholder="MonieNaija"
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          fontSize: 12,
                        }}
                      />
                    </label>
                  </div>

                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>Reply-To Email (Optional)</span>
                    <input
                      type="email"
                      data-testid="email-reply-to-input"
                      value={emailReplyTo}
                      disabled={!permissions.canProposeProviderConfig}
                      onChange={(e) => setEmailReplyTo(e.target.value)}
                      placeholder="support@monienaija.ng"
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        fontSize: 12,
                      }}
                    />
                  </label>

                  <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span>Credential Action</span>
                    <select
                      data-testid="email-credential-action-select"
                      value={emailCredAction}
                      disabled={!permissions.canProposeProviderConfig}
                      onChange={(e) => {
                        setEmailApiKey('');
                        setEmailCredAction(e.target.value as ProviderCredentialAction);
                      }}
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        border: '1px solid #cbd5e1',
                        fontSize: 12,
                      }}
                    >
                      <option value="SET_ENCRYPTED">
                        Set / Rotate Encrypted API Key (AES-256-GCM)
                      </option>
                      <option value="KEEP_EXISTING">Keep Existing Stored Credential</option>
                      <option value="USE_ENV_SECRET">Use the key already on the server</option>
                      <option value="CLEAR">Clear Stored Credential (Requires Disabled)</option>
                    </select>
                  </label>

                  {emailCredAction === 'SET_ENCRYPTED' && (
                    <label
                      style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}
                    >
                      <span>
                        {emailProvider === 'brevo'
                          ? 'Brevo v3 REST API Key (xkeysib-... — NOT xsmtpsib- SMTP password)'
                          : 'Resend API Key (re_...)'}
                      </span>
                      <input
                        type="password"
                        autoComplete="new-password"
                        data-testid="email-api-key-input"
                        value={emailApiKey}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setEmailApiKey(e.target.value)}
                        placeholder={
                          emailProvider === 'brevo'
                            ? 'Enter Brevo v3 REST API key (xkeysib-...)'
                            : 'Enter Resend API key (re_...)'
                        }
                        style={{
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid #cbd5e1',
                          fontSize: 12,
                        }}
                      />
                    </label>
                  )}

                  <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <input
                        type="checkbox"
                        data-testid="email-spf-checkbox"
                        checked={emailSpf}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setEmailSpf(e.target.checked)}
                      />
                      SPF DNS Confirmed
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <input
                        type="checkbox"
                        data-testid="email-dkim-checkbox"
                        checked={emailDkim}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setEmailDkim(e.target.checked)}
                      />
                      DKIM DNS Confirmed
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      <input
                        type="checkbox"
                        data-testid="email-dmarc-checkbox"
                        checked={emailDmarc}
                        disabled={!permissions.canProposeProviderConfig}
                        onChange={(e) => setEmailDmarc(e.target.checked)}
                      />
                      DMARC DNS Confirmed
                    </label>
                  </div>
                </>
              )}

              {emailProvider !== 'none' && (
                <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="checkbox"
                    data-testid="email-enabled-checkbox"
                    checked={emailEnabled}
                    disabled={!permissions.canProposeProviderConfig}
                    onChange={(e) => setEmailEnabled(e.target.checked)}
                  />
                  <span>Enable Email Provider for Customer Outbox & Transactional Dispatch</span>
                </label>
              )}

              <label style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span>Governance Audit Reason (10–500 chars)</span>
                <input
                  type="text"
                  data-testid="email-reason-input"
                  value={emailReason}
                  disabled={!permissions.canProposeProviderConfig}
                  onChange={(e) => setEmailReason(e.target.value)}
                  placeholder="e.g. Set up the Brevo key and sender"
                  style={{
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: '1px solid #cbd5e1',
                    fontSize: 12,
                  }}
                />
              </label>

              {emailFormErrors.length > 0 && (
                <div
                  data-testid="email-form-errors"
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    fontSize: 12,
                  }}
                >
                  {emailFormErrors.map((err, i) => (
                    <div key={i}>• {err}</div>
                  ))}
                </div>
              )}

              {emailFeedback && (
                <div
                  data-testid="email-proposal-feedback"
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: emailFeedback.kind === 'ok' ? '#f0fdf4' : '#fef2f2',
                    border: `1px solid ${emailFeedback.kind === 'ok' ? '#86efac' : '#fecaca'}`,
                    color: emailFeedback.kind === 'ok' ? '#166534' : '#991b1b',
                    fontSize: 12,
                  }}
                >
                  {emailFeedback.text}
                </div>
              )}

              {emailDraftVersion !== overview.email.version && (
                <div role="alert">
                  Someone changed the email settings while you were typing. Your text is kept, but
                  start again from the latest settings.{' '}
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm('Discard the email provider draft and entered credential?')
                      )
                        hydrateEmail(overview.email);
                    }}
                  >
                    Start again from the latest settings
                  </button>
                </div>
              )}
              <button
                type="submit"
                data-testid="submit-email-proposal-btn"
                disabled={
                  !permissions.canProposeProviderConfig ||
                  !permissions.hasMfaAssurance ||
                  emailBusy ||
                  providerActionBusy ||
                  probeBusy ||
                  probeReview ||
                  Boolean(providerReview) ||
                  emailDraftVersion !== overview.email.version
                }
                style={{
                  padding: '8px 14px',
                  borderRadius: 6,
                  border: 'none',
                  background:
                    permissions.canProposeProviderConfig && permissions.hasMfaAssurance
                      ? 'var(--mn-action-primary, #075b45)'
                      : '#94a3b8',
                  color: '#ffffff',
                  fontWeight: 600,
                  fontSize: 12,
                  cursor:
                    permissions.canProposeProviderConfig && permissions.hasMfaAssurance
                      ? 'pointer'
                      : 'not-allowed',
                }}
              >
                {emailBusy
                  ? 'Submitting Email Proposal…'
                  : !permissions.hasMfaAssurance && permissions.canProposeProviderConfig
                    ? 'Your login cannot do this'
                    : 'Send for approval'}
              </button>
            </fieldset>
          </form>
        </section>
      </div>

      {!proposalsError && proposals.length > 0 && (
        <ProviderProposalReviewCard proposals={proposals} currentPrincipalId={principalId} />
      )}

      {/* ==================== GOVERNED PROPOSALS QUEUE ==================== */}
      <section
        id="provider-proposals"
        tabIndex={-1}
        className="mn-provider-panel"
        aria-label="Provider proposal queue"
        data-testid="provider-proposals-section"
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 12,
          padding: 20,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 12,
          }}
        >
          <div>
            <p className="mn-provider-kicker">3 · APPROVALS</p>
            <h3 style={{ margin: 0, fontSize: 15, color: '#0f172a' }}>
              Changes to SMS and email settings
            </h3>
            <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
              The latest 25. You cannot approve your own request. A <code>finance controller</code>{' '}
              has to approve it first.
            </div>
          </div>
        </div>

        {queueBanner && (
          <div
            data-testid="provider-queue-banner"
            style={{
              marginBottom: 12,
              padding: 10,
              borderRadius: 6,
              background: queueBanner.kind === 'ok' ? '#f0fdf4' : '#fef2f2',
              border: `1px solid ${queueBanner.kind === 'ok' ? '#86efac' : '#fecaca'}`,
              color: queueBanner.kind === 'ok' ? '#166534' : '#991b1b',
              fontSize: 12,
            }}
          >
            {queueBanner.text}
          </div>
        )}

        {!proposalsError && proposals.length > 0 && (
          <div className="mn-provider-queue-filters">
            <WorkspaceFilterTabs
              label="Filter loaded provider proposals by channel"
              value={queueFilteringLocked ? 'ALL' : queueChannel}
              onChange={setQueueChannel}
              disabled={queueFilteringLocked}
              options={[
                { value: 'ALL', label: 'All channels' },
                { value: 'SMS', label: 'SMS' },
                { value: 'EMAIL', label: 'Email' },
              ]}
            />
            <p role="status">
              Showing {visibleProposals.length} of {proposals.length} requests.{' '}
              {queueFilteringLocked
                ? 'Filtering is unavailable while a decision comment, action or independent review is held.'
                : 'This filters only the loaded query.'}
            </p>
          </div>
        )}
        {proposalsError ? (
          <div role="alert">Provider proposals unavailable: {proposalsError}</div>
        ) : proposals.length === 0 ? (
          <div style={{ fontSize: 12, color: '#64748b', padding: 12 }}>
            Nothing has been requested yet.
          </div>
        ) : visibleProposals.length === 0 ? (
          <div className="mn-provider-queue-empty">Nothing here for this one.</div>
        ) : (
          <div style={{ overflowX: 'auto' }} role="region" aria-label="Requests" tabIndex={0}>
            <table
              data-testid="provider-proposals-table"
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}
            >
              <thead>
                <tr
                  style={{
                    background: '#f8fafc',
                    textAlign: 'left',
                    borderBottom: '1px solid #e2e8f0',
                  }}
                >
                  <th style={{ padding: 8 }}>Channel</th>
                  <th style={{ padding: 8 }}>Proposed Change</th>
                  <th style={{ padding: 8 }}>Credential</th>
                  <th style={{ padding: 8 }}>Sender / DNS</th>
                  <th style={{ padding: 8 }}>Proposer & Reason</th>
                  <th style={{ padding: 8 }}>Status</th>
                  <th style={{ padding: 8 }}>Governance Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleProposals.map((prop) => {
                  const isSelf = Boolean(principalId && principalId === prop.proposerPrincipalId);
                  const canApproveThis =
                    prop.status === 'REQUESTED' &&
                    permissions.canApproveProviderConfig &&
                    permissions.hasMfaAssurance &&
                    !isSelf;
                  const canActivateThis =
                    prop.status === 'APPROVED' &&
                    permissions.canActivateProviderConfig &&
                    permissions.hasMfaAssurance;
                  const busy =
                    queueBusyId !== null ||
                    providerActionBusy ||
                    probeBusy ||
                    probeReview ||
                    Boolean(providerReview);

                  return (
                    <tr
                      key={prop.id}
                      data-testid={`provider-proposal-row-${prop.id}`}
                      style={{ borderBottom: '1px solid #f1f5f9' }}
                    >
                      <td style={{ padding: 8, fontWeight: 700 }}>{plainWords(prop.channel)}</td>
                      <td style={{ padding: 8 }}>
                        <code>{prop.proposedProvider}</code> ·{' '}
                        {prop.proposedEnabled ? 'ENABLED' : 'DISABLED'} (base v
                        {prop.expectedVersion})
                      </td>
                      <td style={{ padding: 8 }}>
                        <div>{plainWords(prop.credentialAction)}</div>
                        {prop.proposedKeyFingerprint && (
                          <code>{<RecordNumber value={prop.proposedKeyFingerprint} />}</code>
                        )}
                      </td>
                      <td style={{ padding: 8 }}>
                        {prop.channel === 'SMS'
                          ? shortReference(prop.proposedSenderId) || 'Workspace default'
                          : prop.proposedFromEmail
                            ? `${prop.proposedFromName ? `${prop.proposedFromName} ` : ''}<${prop.proposedFromEmail}>`
                            : '—'}
                      </td>
                      <td style={{ padding: 8 }}>
                        <RecordedActor
                          role="Requested"
                          principalId={prop.proposerPrincipalId}
                          currentPrincipalId={principalId}
                        />
                        <div style={{ color: 'var(--mn-text-secondary, #52655f)' }}>
                          {prop.reason}
                        </div>
                      </td>
                      <td style={{ padding: 8 }}>
                        <span style={{ fontWeight: 700 }}>{plainWords(prop.status)}</span>
                        {prop.decidedBy && (
                          <RecordedActor
                            role="Decided"
                            principalId={prop.decidedBy}
                            currentPrincipalId={principalId}
                          />
                        )}
                        {prop.resultingVersion && (
                          <div style={{ color: '#166534', fontSize: 11 }}>
                            activated v{prop.resultingVersion}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: 8 }}>
                        {prop.status === 'REQUESTED' && isSelf && (
                          <span
                            data-testid={`self-approval-blocked-${prop.id}`}
                            style={{
                              display: 'inline-block',
                              padding: '3px 8px',
                              borderRadius: 6,
                              background: '#fef3c7',
                              color: '#92400e',
                              fontSize: 11,
                              fontWeight: 600,
                            }}
                          >
                            Self-Approval Prohibited
                          </span>
                        )}
                        {prop.status === 'REQUESTED' &&
                          !isSelf &&
                          permissions.canApproveProviderConfig && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              <label
                                htmlFor={`provider-decision-${prop.id}`}
                                className="mn-provider-field-label"
                              >
                                Comment for {<RecordNumber value={prop.id} />} (optional)
                              </label>
                              <input
                                id={`provider-decision-${prop.id}`}
                                type="text"
                                data-testid={`decision-comment-${prop.id}`}
                                disabled={providerActionBusy || probeBusy}
                                placeholder="Comment (optional)"
                                value={decisionComments[prop.id] ?? ''}
                                onChange={(e) =>
                                  setDecisionComments((prev) => ({
                                    ...prev,
                                    [prop.id]: e.target.value,
                                  }))
                                }
                                style={{
                                  padding: '4px 6px',
                                  borderRadius: 4,
                                  border: '1px solid #cbd5e1',
                                  fontSize: 11,
                                }}
                              />
                              <div style={{ display: 'flex', gap: 6 }}>
                                <button
                                  type="button"
                                  data-testid={`approve-provider-proposal-${prop.id}`}
                                  aria-label={`Approve provider proposal ${shortReference(prop.id)}`}
                                  disabled={!canApproveThis || busy}
                                  onClick={() => void handleProposalAction(prop, 'approve')}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 4,
                                    border: 'none',
                                    background: canApproveThis ? '#16a34a' : '#94a3b8',
                                    color: '#ffffff',
                                    fontWeight: 600,
                                    fontSize: 11,
                                    cursor: canApproveThis ? 'pointer' : 'not-allowed',
                                  }}
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  data-testid={`reject-provider-proposal-${prop.id}`}
                                  aria-label={`Reject provider proposal ${shortReference(prop.id)}`}
                                  disabled={!canApproveThis || busy}
                                  onClick={() => void handleProposalAction(prop, 'reject')}
                                  style={{
                                    padding: '4px 10px',
                                    borderRadius: 4,
                                    border: '1px solid #dc2626',
                                    background: '#ffffff',
                                    color: '#dc2626',
                                    fontWeight: 600,
                                    fontSize: 11,
                                    cursor: canApproveThis ? 'pointer' : 'not-allowed',
                                  }}
                                >
                                  Reject
                                </button>
                              </div>
                            </div>
                          )}
                        {prop.status === 'APPROVED' && permissions.canActivateProviderConfig && (
                          <button
                            type="button"
                            data-testid={`activate-provider-proposal-${prop.id}`}
                            aria-label={`Activate provider proposal ${shortReference(prop.id)}`}
                            disabled={!canActivateThis || busy}
                            onClick={() => void handleProposalAction(prop, 'activate')}
                            style={{
                              padding: '5px 12px',
                              borderRadius: 4,
                              border: 'none',
                              background: canActivateThis
                                ? 'var(--mn-action-primary, #075b45)'
                                : '#94a3b8',
                              color: '#ffffff',
                              fontWeight: 700,
                              fontSize: 11,
                              cursor: canActivateThis ? 'pointer' : 'not-allowed',
                            }}
                          >
                            {busy ? 'Activating…' : 'Put into use'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mn-provider-form-hint">
              Scroll horizontally to inspect all proposal and governance columns.
            </p>
          </div>
        )}
      </section>
    </div>
  );
};
