import { shortReference } from '../../utils/short-reference';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Field, PageHeader, StatusBadge } from '../../design-system/primitives';
import { PremblyCredentialSettings } from '../../components/PremblyCredentialSettings';
import { EmptyState, ErrorState, LoadingState } from '../../design-system/workflow-states';
import { useAuthStore, type WorkforcePrincipal } from '../../store/auth-store';
import {
  createKycRequestId,
  KycProviderGovernanceApi,
  PremblyCredentialApi,
  KYC_PROVIDER_CAPABILITIES,
  type KycProviderCapability,
  type KycProviderCode,
  type KycProviderConfiguration,
  type KycProviderHistory,
  type KycProviderProposal,
  type KycProviderWorkspace,
  type PremblyConnectionTestResult,
  type PremblyCredentialProposal,
  type PremblyCredentialStatus,
} from '../../services/kyc-governance-api';
import './kyc-governance.css';
import { lagosDateTime } from '../../utils/display-time';
import { plainWords } from '../../utils/plain-words';

interface Props {
  onGuardChange?: (guarded: boolean, busy: boolean) => void;
  onNavigateToKycReviews?: () => void;
  onNavigateToTierPolicies?: () => void;
}

function copyConfiguration(value: KycProviderConfiguration): KycProviderConfiguration {
  return {
    providers: {
      MONNIFY: {
        enabled: value.providers.MONNIFY.enabled,
        capabilities: [...value.providers.MONNIFY.capabilities],
      },
      DOJAH: {
        enabled: value.providers.DOJAH.enabled,
        capabilities: [...value.providers.DOJAH.capabilities],
      },
      PREMBLY: {
        enabled: value.providers.PREMBLY.enabled,
        capabilities: [...value.providers.PREMBLY.capabilities],
      },
      SYNTHETIC: {
        enabled: value.providers.SYNTHETIC.enabled,
        capabilities: [...value.providers.SYNTHETIC.capabilities],
      },
    },
    routes: Object.fromEntries(
      KYC_PROVIDER_CAPABILITIES.map((capability) => [capability, { ...value.routes[capability] }]),
    ) as KycProviderConfiguration['routes'],
  };
}

const CANDIDATE_CAPABILITIES: Record<
  'MONNIFY' | 'DOJAH' | 'PREMBLY',
  readonly KycProviderCapability[]
> = {
  MONNIFY: ['BVN', 'NIN'],
  DOJAH: ['BVN', 'NIN', 'ADDRESS_VERIFICATION', 'ENHANCED_DUE_DILIGENCE'],
  PREMBLY: ['BVN', 'NIN'],
};
const CAPABILITY_LABELS: Record<KycProviderCapability, string> = {
  BVN: 'BVN check',
  NIN: 'NIN check',
  ADDRESS_VERIFICATION: 'Address check',
  ENHANCED_DUE_DILIGENCE: 'Extra checks for high-risk customers',
};

const ROUTE_OPTIONS: readonly { value: KycProviderCode | ''; label: string }[] = [
  { value: '', label: 'No one' },
  { value: 'MONNIFY', label: 'Monnify (candidate, not dispatch-ready)' },
  { value: 'DOJAH', label: 'Dojah (not connected yet)' },
  { value: 'PREMBLY', label: 'Prembly (not connected yet)' },
  { value: 'SYNTHETIC', label: 'Test only' },
];
const CANDIDATE_PROVIDERS = [
  {
    code: 'MONNIFY',
    name: 'Monnify',
    readiness: 'No contract or key yet.',
  },
  {
    code: 'DOJAH',
    name: 'Dojah',
    readiness:
      'No contract or key yet. Its papers list BVN and NIN checks. Address checks still have to be agreed.',
  },
  {
    code: 'PREMBLY',
    name: 'Prembly',
    readiness:
      'Its papers list BVN and NIN checks. Add its keys below. Real checks stay off until your developer switches them on.',
  },
] as const;

export const KycProviderManagementScreen: React.FC<Props> = (props) => {
  const { principal } = useAuthStore();
  const key = JSON.stringify([
    principal?.principalId,
    principal?.sessionId,
    principal?.roles,
    principal?.scopes,
    principal?.assuranceLevel,
    principal?.readOnlyPrincipal,
  ]);
  return <KycProviderManagementWorkspace key={key} {...props} principal={principal} />;
};

const KycProviderManagementWorkspace: React.FC<
  Props & { principal: WorkforcePrincipal | null }
> = ({ onGuardChange, onNavigateToKycReviews, onNavigateToTierPolicies, principal }) => {
  const [workspace, setWorkspace] = useState<KycProviderWorkspace | null>(null);
  const [draft, setDraft] = useState<KycProviderConfiguration | null>(null);
  const [baseline, setBaseline] = useState<KycProviderConfiguration | null>(null);
  const [proposals, setProposals] = useState<KycProviderProposal[] | null>(null);
  const [history, setHistory] = useState<KycProviderHistory[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [proposalsError, setProposalsError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reason, setReason] = useState<'INITIAL_SETUP' | 'ROUTING_CHANGE' | 'PROVIDER_DISABLE'>(
    'ROUTING_CHANGE',
  );
  const [retryPending, setRetryPending] = useState(false);
  const [credentialGuard, setCredentialGuard] = useState(false);
  const [credentialBusy, setCredentialBusy] = useState(false);
  const draftRef = useRef<KycProviderConfiguration | null>(null);
  const baselineRef = useRef<KycProviderConfiguration | null>(null);
  const pendingProposal = useRef<{
    requestId: string;
    expectedVersion: number;
    configuration: KycProviderConfiguration;
    reason: 'INITIAL_SETUP' | 'ROUTING_CHANGE' | 'PROVIDER_DISABLE';
  } | null>(null);
  const alive = useRef(true);
  const canPropose = Boolean(
    principal &&
    principal.assuranceLevel === 'MFA' &&
    !principal.readOnlyPrincipal &&
    principal.roles.includes('SUPER_ADMIN') &&
    principal.scopes.includes('kyc.provider.propose'),
  );
  const canReview = Boolean(
    principal &&
    principal.assuranceLevel === 'MFA' &&
    !principal.readOnlyPrincipal &&
    principal.roles.includes('COMPLIANCE') &&
    principal.scopes.includes('kyc.provider.approve'),
  );
  const dirty = useMemo(
    () => Boolean(draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline)),
    [draft, baseline],
  );

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  useEffect(() => {
    baselineRef.current = baseline;
  }, [baseline]);

  const refresh = useCallback(async (resetDraft = false) => {
    const [workspaceResult, proposalsResult, historyResult] = await Promise.allSettled([
      KycProviderGovernanceApi.workspace(),
      KycProviderGovernanceApi.proposals(),
      KycProviderGovernanceApi.history(),
    ]);
    if (!alive.current) return;
    try {
      if (proposalsResult.status === 'fulfilled' && Array.isArray(proposalsResult.value)) {
        setProposals(proposalsResult.value);
        setProposalsError('');
      } else {
        setProposals(null);
        setProposalsError(
          proposalsResult.status === 'rejected' && proposalsResult.reason instanceof Error
            ? proposalsResult.reason.message
            : 'Provider proposals could not be verified.',
        );
      }
      if (historyResult.status === 'fulfilled' && Array.isArray(historyResult.value)) {
        setHistory(historyResult.value);
        setHistoryError('');
      } else {
        setHistory(null);
        setHistoryError(
          historyResult.status === 'rejected' && historyResult.reason instanceof Error
            ? historyResult.reason.message
            : 'Published provider history could not be verified.',
        );
      }
      if (workspaceResult.status === 'rejected') throw workspaceResult.reason;
      const nextWorkspace = workspaceResult.value;
      if (
        !nextWorkspace ||
        typeof nextWorkspace.version !== 'number' ||
        !Array.isArray(nextWorkspace.catalogue) ||
        !nextWorkspace.configuration?.providers?.MONNIFY ||
        !nextWorkspace.configuration?.providers?.DOJAH ||
        !nextWorkspace.configuration?.providers?.PREMBLY ||
        !nextWorkspace.configuration?.providers?.SYNTHETIC ||
        !nextWorkspace.configuration?.routes
      ) {
        throw new Error('Provider workspace could not be verified.');
      }
      // Verify the configuration is copyable before presenting any of it as current.
      copyConfiguration(nextWorkspace.configuration);
      setWorkspace(nextWorkspace);
      setLoadError('');
      const currentDraft = draftRef.current;
      const currentBaseline = baselineRef.current;
      if (
        resetDraft ||
        !currentDraft ||
        !currentBaseline ||
        JSON.stringify(currentDraft) === JSON.stringify(currentBaseline)
      ) {
        const next = copyConfiguration(nextWorkspace.configuration);
        const nextBaseline = copyConfiguration(next);
        draftRef.current = next;
        baselineRef.current = nextBaseline;
        setDraft(next);
        setBaseline(nextBaseline);
      }
    } catch (e) {
      if (alive.current) {
        // A failed refresh must not keep presenting the stale workspace or its
        // version-bound editor as current. Draft/baseline are retained for recovery.
        setWorkspace(null);
        setLoadError(e instanceof Error ? e.message : 'This could not be loaded.');
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh(true);
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  const reportCredentialGuard = useCallback((guarded: boolean, isBusy: boolean) => {
    setCredentialGuard(guarded);
    setCredentialBusy(isBusy);
  }, []);

  useEffect(() => {
    onGuardChange?.(dirty || busy || retryPending || credentialGuard, busy || credentialBusy);
  }, [dirty, busy, retryPending, credentialGuard, credentialBusy, onGuardChange]);

  const updateProvider = (
    code: KycProviderCode,
    update: (
      value: KycProviderConfiguration['providers'][KycProviderCode],
    ) => KycProviderConfiguration['providers'][KycProviderCode],
  ) => {
    setDraft((current) =>
      current
        ? {
            ...current,
            providers: { ...current.providers, [code]: update(current.providers[code]) },
          }
        : current,
    );
  };
  const updateRoute = (
    kind: KycProviderCapability,
    field: 'primary' | 'fallback',
    value: string,
  ) => {
    const selected = value ? (value as KycProviderCode) : null;
    setDraft((current) => {
      if (!current) return current;
      const route = current.routes[kind];
      if (field === 'fallback' && (!route.primary || selected === route.primary)) return current;
      const nextRoute =
        field === 'primary'
          ? {
              primary: selected,
              fallback: selected && selected !== route.fallback ? route.fallback : null,
            }
          : { ...route, fallback: selected };
      return {
        ...current,
        routes: { ...current.routes, [kind]: nextRoute },
      };
    });
  };

  const submitProposal = async () => {
    if (!workspace || !draft || !canPropose || busy) return;
    setError('');
    setNotice('');
    if (!pendingProposal.current) {
      try {
        pendingProposal.current = {
          requestId: createKycRequestId(),
          expectedVersion: workspace.version,
          configuration: copyConfiguration(draft),
          reason,
        };
      } catch (e) {
        setError(e instanceof Error ? e.message : 'A secure request id could not be created.');
        return;
      }
    }
    setBusy(true);
    try {
      const result = await KycProviderGovernanceApi.propose(pendingProposal.current);
      pendingProposal.current = null;
      setRetryPending(false);
      const nextBaseline = copyConfiguration(draft);
      baselineRef.current = nextBaseline;
      setBaseline(nextBaseline);
      setNotice(result.replay ? 'This was already sent for approval.' : 'Sent for approval.');
      await refresh(false);
    } catch (e) {
      setRetryPending(true);
      setError(e instanceof Error ? e.message : 'We could not confirm it was sent.');
      setNotice('Press Send again, or refresh and look in the list below.');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (proposal: KycProviderProposal, decision: 'approve' | 'reject') => {
    if (
      !canReview ||
      busy ||
      dirty ||
      proposal.state !== 'REQUESTED' ||
      proposal.maker_id === principal?.principalId
    )
      return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result =
        decision === 'approve'
          ? await KycProviderGovernanceApi.approve(proposal.id)
          : await KycProviderGovernanceApi.reject(proposal.id);
      setNotice(result.state === 'APPROVED' ? 'Approved.' : 'Refused.');
      await refresh(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'We could not confirm your answer.');
      setNotice('Look at the list below to see what was saved.');
      await refresh(false);
    } finally {
      setBusy(false);
    }
  };

  const resetDraft = () => {
    if (!workspace) return;
    const next = copyConfiguration(workspace.configuration);
    const nextBaseline = copyConfiguration(next);
    draftRef.current = next;
    baselineRef.current = nextBaseline;
    setDraft(next);
    setBaseline(nextBaseline);
    pendingProposal.current = null;
    setRetryPending(false);
    setError('');
    setNotice('Your changes were cleared.');
  };

  if (loading && !workspace) {
    return (
      <div className="kyc-governance-screen" aria-busy="true">
        <LoadingState label="Loading…" rows={4} />
      </div>
    );
  }

  return (
    <main className="kyc-governance-screen">
      <PageHeader
        breadcrumb={['KYC and risk', 'ID check providers']}
        title="ID check providers"
        description="The companies that check BVN, NIN and addresses for us. None is live until its contract and keys are in place."
      />
      {(onNavigateToKycReviews || onNavigateToTierPolicies) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {onNavigateToKycReviews && (
            <Button variant="secondary" onClick={onNavigateToKycReviews}>
              KYC reviews
            </Button>
          )}
          {onNavigateToTierPolicies && (
            <Button variant="secondary" onClick={onNavigateToTierPolicies}>
              KYC level rules
            </Button>
          )}
        </div>
      )}
      <div className="kyc-governance-notices">
        {error && (
          <Alert tone="danger" title="Something went wrong">
            {error}
          </Alert>
        )}
        {notice && (
          <Alert tone="info" title="Status">
            {notice}
          </Alert>
        )}
        <Alert tone="warning" title="Not connected yet">
          Choosing a provider here does not connect it. It still needs a signed contract, approved
          keys and a test.
        </Alert>
      </div>
      {!workspace || !draft ? (
        <section className="kyc-governance-card">
          <ErrorState
            title="This could not be loaded."
            description={loadError ? loadError : 'Try again.'}
            onRetry={() => {
              setLoading(true);
              void refresh(false);
            }}
            retryLabel="Retry"
          />
        </section>
      ) : (
        <>
          <section className="kyc-governance-card" aria-labelledby="kyc-provider-readiness-heading">
            <div className="kyc-governance-card__heading">
              <div>
                <h2 id="kyc-provider-readiness-heading">Providers</h2>
                <p>A provider can be used only when it shows Ready.</p>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  setLoading(true);
                  void refresh(false);
                }}
              >
                Refresh
              </Button>
            </div>
            <div className="kyc-provider-readiness-grid">
              {workspace.catalogue.map((item) => (
                <article className="kyc-provider-status" key={item.code}>
                  <div className="kyc-provider-status__title">
                    <h3>
                      {item.code === 'SYNTHETIC'
                        ? 'Test provider'
                        : item.code === 'DOJAH'
                          ? 'Dojah'
                          : item.code === 'PREMBLY'
                            ? 'Prembly'
                            : 'Monnify'}
                    </h3>
                    <StatusBadge tone={item.ready ? 'success' : 'warning'}>
                      {item.ready ? 'Ready for testing' : item.testOnly ? 'Test only' : 'Not ready'}
                    </StatusBadge>
                  </div>
                  <ul aria-label={`What ${plainWords(item.code)} can check`}>
                    {item.capabilities.map((capability) => (
                      <li key={capability.code}>
                        {CAPABILITY_LABELS[capability.code]}:{' '}
                        {capability.ready
                          ? 'ready'
                          : capability.confirmed
                            ? 'agreed, not connected'
                            : 'not agreed yet'}
                      </li>
                    ))}
                  </ul>
                  {item.testOnly && <p>For testing only. Never used for real customers.</p>}
                </article>
              ))}
            </div>
          </section>

          <section className="kyc-governance-card" aria-labelledby="kyc-provider-draft-heading">
            <div className="kyc-governance-card__heading">
              <div>
                <h2 id="kyc-provider-draft-heading">Choose who checks what</h2>
                <p>
                  Tick what each company may do, then pick the first choice and the backup. A second
                  person approves it.
                </p>
              </div>
              <StatusBadge tone={dirty ? 'warning' : 'neutral'}>
                {dirty ? 'Unsaved changes' : 'No unsaved changes'}
              </StatusBadge>
            </div>
            <div className="kyc-provider-form-grid">
              {CANDIDATE_PROVIDERS.map(({ code, name }) => (
                <fieldset className="kyc-provider-fieldset" key={code}>
                  <legend>{name}</legend>
                  <label className="kyc-governance-check">
                    <input
                      type="checkbox"
                      checked={draft.providers[code].enabled}
                      disabled={!canPropose || busy || retryPending}
                      onChange={(event) =>
                        updateProvider(code, (value) => ({
                          ...value,
                          enabled: event.target.checked,
                        }))
                      }
                    />
                    Allow this company
                  </label>
                  <div className="kyc-governance-checks">
                    {CANDIDATE_CAPABILITIES[code].map((capability) => (
                      <label className="kyc-governance-check" key={capability}>
                        <input
                          type="checkbox"
                          checked={draft.providers[code].capabilities.includes(capability)}
                          disabled={
                            !canPropose ||
                            busy ||
                            retryPending ||
                            draft.routes[capability].primary === code ||
                            draft.routes[capability].fallback === code
                          }
                          onChange={(event) =>
                            updateProvider(code, (value) => ({
                              ...value,
                              capabilities: event.target.checked
                                ? [...value.capabilities, capability]
                                : value.capabilities.filter((item) => item !== capability),
                            }))
                          }
                        />
                        {CAPABILITY_LABELS[capability]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
              <fieldset className="kyc-provider-fieldset">
                <legend>Test provider</legend>

                <p className="kyc-governance-muted">For testing only.</p>
              </fieldset>
              {KYC_PROVIDER_CAPABILITIES.map((kind) => (
                <fieldset className="kyc-provider-fieldset" key={kind}>
                  <legend>{CAPABILITY_LABELS[kind]}</legend>
                  {(['primary', 'fallback'] as const).map((field) => (
                    <Field
                      key={field}
                      label={field === 'primary' ? 'First choice' : 'Backup'}
                      htmlFor={`kyc-provider-${kind}-${field}`}
                    >
                      <select
                        id={`kyc-provider-${kind}-${field}`}
                        className="mn-select"
                        value={draft.routes[kind][field] ?? ''}
                        disabled={!canPropose || busy || retryPending}
                        onChange={(event) => updateRoute(kind, field, event.target.value)}
                      >
                        {ROUTE_OPTIONS.map((option) => {
                          const route = draft.routes[kind];
                          const capabilityAvailable =
                            option.value === '' ||
                            draft.providers[option.value].capabilities.includes(kind);
                          const unavailableFallback =
                            field === 'fallback' &&
                            Boolean(option.value) &&
                            (!route.primary || route.primary === option.value);
                          const selectedTestOnly =
                            option.value === 'SYNTHETIC' && route[field] === 'SYNTHETIC';
                          return (
                            <option
                              key={option.value || 'none'}
                              value={option.value}
                              disabled={
                                !capabilityAvailable ||
                                unavailableFallback ||
                                (option.value === 'SYNTHETIC' && !selectedTestOnly)
                              }
                            >
                              {option.label}
                            </option>
                          );
                        })}
                      </select>
                    </Field>
                  ))}
                </fieldset>
              ))}
              <Field label="Why" htmlFor="kyc-provider-reason">
                <select
                  id="kyc-provider-reason"
                  className="mn-select"
                  value={reason}
                  disabled={!canPropose || busy || retryPending}
                  onChange={(event) => setReason(event.target.value as typeof reason)}
                >
                  <option value="INITIAL_SETUP">Initial setup</option>
                  <option value="ROUTING_CHANGE">Change who checks what</option>
                  <option value="PROVIDER_DISABLE">Stop using a company</option>
                </select>
              </Field>
            </div>
            <div className="kyc-governance-actions">
              <Button
                variant="secondary"
                onClick={resetDraft}
                disabled={!dirty || busy || retryPending}
              >
                Undo changes
              </Button>
              {pendingProposal.current && (
                <Button
                  variant="secondary"
                  onClick={() => void submitProposal()}
                  disabled={!canPropose || busy}
                >
                  Send again
                </Button>
              )}
              <Button
                variant="primary"
                onClick={() => void submitProposal()}
                disabled={!canPropose || !dirty || busy || retryPending}
              >
                {busy ? 'Submitting…' : 'Send for approval'}
              </Button>
              {!canPropose && (
                <span className="kyc-governance-muted">Only the owner can change this.</span>
              )}
            </div>
          </section>

          <section className="kyc-governance-card" aria-labelledby="kyc-provider-proposals-heading">
            <div className="kyc-governance-card__heading">
              <div>
                <h2 id="kyc-provider-proposals-heading">Changes waiting for approval</h2>
                <p>The person who asked cannot approve it.</p>
              </div>
            </div>
            {proposalsError || proposals === null ? (
              <ErrorState
                title="The requests could not be loaded"
                description={proposalsError || 'Try again.'}
                onRetry={() => void refresh(false)}
                retryLabel="Try again"
              />
            ) : proposals.length === 0 ? (
              <EmptyState title="No changes waiting." description="" />
            ) : (
              <div className="kyc-governance-list">
                {proposals.map((proposal) => (
                  <article className="kyc-governance-list-item" key={proposal.id}>
                    <div className="kyc-governance-list-item__heading">
                      <strong>{plainWords(proposal.reason_code)}</strong>
                      <StatusBadge
                        tone={
                          proposal.state === 'REQUESTED'
                            ? 'warning'
                            : proposal.state === 'APPROVED'
                              ? 'success'
                              : 'neutral'
                        }
                      >
                        {plainWords(proposal.state)}
                      </StatusBadge>
                    </div>
                    <dl>
                      <dt>Request number</dt>
                      <dd>{shortReference(proposal.id)}</dd>
                      <dt>Asked by</dt>
                      <dd>
                        {' '}
                        {proposal.maker_id === principal?.principalId
                          ? 'You'
                          : 'Another staff member'}{' '}
                      </dd>
                      <dt>Expires</dt>
                      <dd>{lagosDateTime(proposal.expires_at)}</dd>
                      <dt>Who checks what</dt>
                      <dd>
                        {KYC_PROVIDER_CAPABILITIES.map((capability, index) => {
                          const route = proposal.configuration.routes[capability];
                          return (
                            <React.Fragment key={capability}>
                              {index > 0 ? ' · ' : ''}
                              {capability}: {route.primary ?? 'none'}
                              {route.fallback ? ` → ${route.fallback}` : ''}
                            </React.Fragment>
                          );
                        })}
                      </dd>
                    </dl>
                    {proposal.state === 'REQUESTED' && canReview && (
                      <div className="kyc-governance-actions">
                        {proposal.maker_id === principal?.principalId && (
                          <span className="kyc-governance-muted">
                            You asked for this, so someone else must answer.
                          </span>
                        )}
                        <Button
                          variant="primary"
                          disabled={
                            busy ||
                            dirty ||
                            proposal.maker_id === principal?.principalId ||
                            Date.parse(proposal.expires_at) <= Date.now()
                          }
                          onClick={() => void decide(proposal, 'approve')}
                        >
                          Approve
                        </Button>
                        <Button
                          variant="danger"
                          disabled={
                            busy ||
                            dirty ||
                            proposal.maker_id === principal?.principalId ||
                            Date.parse(proposal.expires_at) <= Date.now()
                          }
                          onClick={() => void decide(proposal, 'reject')}
                        >
                          {' '}
                          Refuse{' '}
                        </Button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
            {!canReview && (
              <p className="kyc-governance-muted">Someone from compliance approves or refuses.</p>
            )}
          </section>

          <section className="kyc-governance-card" aria-labelledby="kyc-provider-history-heading">
            <div className="kyc-governance-card__heading">
              <div>
                <h2 id="kyc-provider-history-heading">Earlier settings</h2>
                <p>What was approved before.</p>
              </div>
            </div>
            {historyError || history === null ? (
              <ErrorState
                title="The earlier settings could not be loaded"
                description={historyError || 'Try again.'}
                onRetry={() => void refresh(false)}
                retryLabel="Try again"
              />
            ) : history.length === 0 ? (
              <EmptyState title="Nothing approved yet." description="" />
            ) : (
              <div className="kyc-governance-list">
                {history.map((entry) => (
                  <article className="kyc-governance-list-item" key={entry.version}>
                    <div className="kyc-governance-list-item__heading">
                      <strong>Version {entry.version}</strong>
                      <StatusBadge tone="success">Approved</StatusBadge>
                    </div>
                    <p>
                      Maker {entry.maker_id} · checker {entry.checker_id} · {entry.reason_code} ·{' '}
                      {lagosDateTime(entry.applied_at)}
                    </p>
                    <p>
                      {KYC_PROVIDER_CAPABILITIES.map((capability, index) => {
                        const route = entry.configuration.routes[capability];
                        return (
                          <React.Fragment key={capability}>
                            {index > 0 ? ' · ' : ''}
                            {capability}: {route.primary ?? 'none'}
                            {route.fallback ? ` → ${route.fallback}` : ''}
                          </React.Fragment>
                        );
                      })}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </>
      )}
      <PremblyCredentialSettings principal={principal} onGuardChange={reportCredentialGuard} />
    </main>
  );
};
