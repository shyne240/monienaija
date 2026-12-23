import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Field, StatusBadge } from '../design-system/primitives';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  UnavailableState,
} from '../design-system/workflow-states';
import type { WorkforcePrincipal } from '../store/auth-store';
import {
  bankingCredentialRequestId,
  BankingCredentialProfileApi,
  type BankingCredentialEnvironmentName,
  type BankingCredentialProfileStatus,
  type BankingCredentialProfiles,
  type BankingCredentialProposal,
  type BankingCredentialProposeInput,
} from '../services/banking-credential-api';
import './banking-credential-settings.css';
import '../screens/authenticated/commercial-config.css';

/**
 * Monnify Banking credential profiles — Sandbox and Live, side by side.
 *
 * Design decisions that are deliberately visible in the UI rather than hidden in code:
 *
 * - **Both environments are always shown**, even when Live cannot be dialled. Hiding Live would make
 *   it impossible to prepare and review a Live profile, and would obscure *why* Live is inactive.
 * - **Every saved secret is rendered as a masked fingerprint** (`****7f3a`). The screen never holds a
 *   saved secret and there is no reveal control, because the server has no endpoint that returns one.
 * - **The API host is displayed but not editable.** It is derived from the environment server-side, so
 *   "Sandbox dials Live" is not a mistake this screen can make.
 * - **A secret field is cleared after submission.** A secret left in component state is a secret in a
 *   heap dump, a React DevTools panel and a bug report screenshot.
 */

interface Props {
  principal: WorkforcePrincipal | null;
  onGuardChange?: (guarded: boolean, busy: boolean) => void;
}

interface DraftState {
  apiKey: string;
  secretKey: string;
  clientSecret: string;
  contractCode: string;
  disbursementSourceAccountNumber: string;
  reason: string;
}

const EMPTY_DRAFT: DraftState = {
  apiKey: '',
  secretKey: '',
  clientSecret: '',
  contractCode: '',
  disbursementSourceAccountNumber: '',
  reason: '',
};

const ENVIRONMENTS: readonly BankingCredentialEnvironmentName[] = ['sandbox', 'production'];

function label(environment: BankingCredentialEnvironmentName): string {
  return environment === 'sandbox' ? 'Sandbox' : 'Live';
}

function describeProposal(proposal: BankingCredentialProposal): string {
  const target = label(proposal.environment);
  const action = proposal.operation === 'SET' ? 'credential replacement' : 'credential removal';
  const tail = proposal.apiKeyFingerprint ? ` · ${proposal.apiKeyFingerprint}` : '';
  return `${target} ${action}${tail}`;
}

export const BankingCredentialSettings: React.FC<Props> = ({ principal, onGuardChange }) => {
  const [status, setStatus] = useState<BankingCredentialProfiles | null>(null);
  const [proposals, setProposals] = useState<BankingCredentialProposal[]>([]);
  const [drafts, setDrafts] = useState<Record<BankingCredentialEnvironmentName, DraftState>>({
    sandbox: { ...EMPTY_DRAFT },
    production: { ...EMPTY_DRAFT },
  });
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  // A request id is minted once per submission attempt so a retry cannot create a duplicate proposal.
  const pendingRequestIds = useRef<Record<BankingCredentialEnvironmentName, string | null>>({
    sandbox: null,
    production: null,
  });

  const canPropose = Boolean(
    principal &&
      principal.assuranceLevel === 'MFA' &&
      !principal.readOnlyPrincipal &&
      principal.scopes.includes('banking.provider.propose') &&
      (principal.roles.includes('SUPER_ADMIN') || principal.roles.includes('FINANCE_PREPARER')),
  );
  const canApprove = Boolean(
    principal &&
      principal.assuranceLevel === 'MFA' &&
      !principal.readOnlyPrincipal &&
      principal.scopes.includes('banking.provider.approve') &&
      principal.roles.includes('FINANCE_CONTROLLER'),
  );
  const unsavedSecret = ENVIRONMENTS.some((environment) => {
    const draft = drafts[environment];
    return draft.apiKey.length > 0 || draft.secretKey.length > 0 || draft.clientSecret.length > 0;
  });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    onGuardChange?.(unsavedSecret, busy);
  }, [unsavedSecret, busy, onGuardChange]);

  const refresh = useCallback(async () => {
    try {
      const [nextStatus, nextProposals] = await Promise.all([
        BankingCredentialProfileApi.status(),
        BankingCredentialProfileApi.proposals(),
      ]);
      if (
        !nextStatus ||
        typeof nextStatus !== 'object' ||
        !nextStatus.sandbox ||
        !nextStatus.production ||
        !Array.isArray(nextProposals)
      )
        throw new Error('Credential profile response could not be verified.');
      if (!alive.current) return;
      setStatus(nextStatus);
      setProposals(nextProposals);
      setLoaded(true);
      setLoadError('');
    } catch (cause) {
      if (!alive.current) return;
      // A failed read is unknown, never "not configured": drop any stale
      // profiles/proposals so they are not presented as current. Drafts stay.
      setStatus(null);
      setProposals([]);
      setLoaded(false);
      setLoadError(cause instanceof Error ? cause.message : 'Unable to load credential profiles');
    } finally {
      if (alive.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const updateDraft = useCallback(
    (environment: BankingCredentialEnvironmentName, patch: Partial<DraftState>) => {
      setDrafts((current) => ({
        ...current,
        [environment]: { ...current[environment], ...patch },
      }));
    },
    [],
  );

  const submitSet = useCallback(
    async (environment: BankingCredentialEnvironmentName) => {
      if (!loaded) return;
      const draft = drafts[environment];
      if (
        !draft.apiKey.trim() ||
        !draft.secretKey.trim() ||
        !draft.clientSecret.trim() ||
        !draft.contractCode.trim()
      ) {
        setError('API key, secret key, client secret and contract code are all required.');
        return;
      }
      setBusy(true);
      setError('');
      setNotice('');
      try {
        pendingRequestIds.current[environment] ??= bankingCredentialRequestId();
        const input: BankingCredentialProposeInput = {
          requestId: pendingRequestIds.current[environment]!,
          environment,
          operation: 'SET',
          reason: draft.reason.trim() || `${label(environment)} profile set from Admin Web`,
          credentials: {
            apiKey: draft.apiKey.trim(),
            secretKey: draft.secretKey.trim(),
            clientSecret: draft.clientSecret.trim(),
            contractCode: draft.contractCode.trim(),
            ...(draft.disbursementSourceAccountNumber.trim()
              ? { disbursementSourceAccountNumber: draft.disbursementSourceAccountNumber.trim() }
              : {}),
          },
        };
        await BankingCredentialProfileApi.propose(input);
        pendingRequestIds.current[environment] = null;
        // Clear the plaintext from component state as soon as the server has it encrypted.
        setDrafts((current) => ({ ...current, [environment]: { ...EMPTY_DRAFT } }));
        setNotice(
          `${label(environment)} profile submitted for independent approval. The saved credentials are unchanged until it is approved.`,
        );
        await refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to submit credential profile');
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [drafts, loaded, refresh],
  );

  const submitClear = useCallback(
    async (environment: BankingCredentialEnvironmentName) => {
      if (!loaded) return;
      setBusy(true);
      setError('');
      setNotice('');
      try {
        pendingRequestIds.current[environment] ??= bankingCredentialRequestId();
        await BankingCredentialProfileApi.propose({
          requestId: pendingRequestIds.current[environment]!,
          environment,
          operation: 'CLEAR',
          reason: `Clear ${label(environment)} profile from Admin Web`,
        });
        pendingRequestIds.current[environment] = null;
        setNotice(`${label(environment)} credential removal submitted for independent approval.`);
        await refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to submit credential removal');
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [loaded, refresh],
  );

  const decide = useCallback(
    async (proposalId: string, approve: boolean) => {
      if (!loaded) return;
      setBusy(true);
      setError('');
      setNotice('');
      try {
        if (approve) await BankingCredentialProfileApi.approve(proposalId);
        else await BankingCredentialProfileApi.reject(proposalId);
        setNotice(
          approve
            ? 'Proposal approved. The adapter uses the new profile on its next provider call — no restart required.'
            : 'Proposal rejected. Nothing changed.',
        );
        await refresh();
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to record the decision');
      } finally {
        if (alive.current) setBusy(false);
      }
    },
    [loaded, refresh],
  );

  if (loading && !loaded && !loadError) {
    return <LoadingState label="Loading Monnify Banking credential profiles…" rows={3} />;
  }

  /*
  Read once, defensively. `adapter` is typed as required, but the type describes a complete
  response — not a guarantee that every response is complete. Dereferencing it unconditionally made
  this entire screen throw on a partial payload, which is worse than showing nothing: the operator
  loses the profile status too.
*/
  const adapterEvidence = status?.adapter;
  return (
    <div className="banking-credential-settings" data-testid="banking-credential-settings">
      <header className="banking-credential-settings__header">
        <div>
          {/*
            This screen's page title was an <h2>, so the destination had NO level-one heading —
            the same defect found on the agent network screen. Screen-reader heading navigation
            started at level two and the page never named itself. Nothing looked wrong, because
            the h2 was styled as the title.
          */}
          <nav className="mn-cfg__crumbs" aria-label="Breadcrumb">
            <span>Administration</span>
            <span className="mn-cfg__crumb-sep" aria-hidden="true">
              /
            </span>
            <span>Monnify credentials</span>
          </nav>
          <h1>Monnify Banking credentials</h1>
          <p className="banking-credential-settings__lede">
            Sandbox and Live profiles are governed separately. A change takes effect only after an
            independent approval, and only for the environment it was submitted against.
          </p>
        </div>
        <StatusBadge tone={status?.liveExecutionAvailable ? 'success' : 'neutral'}>
          {!loaded
            ? 'Live execution unknown'
            : status?.liveExecutionAvailable
              ? 'Live execution enabled'
              : 'Live execution disabled'}
        </StatusBadge>
      </header>

      {loadError ? (
        <ErrorState
          title="Monnify credential profiles could not be loaded"
          description={loadError}
          onRetry={() => void refresh()}
          retryLabel="Load credential profiles again"
        />
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      {status && !status.encryptionAvailable ? (
        <Alert tone="warning">
          Credential encryption is not configured on this deployment
          (`KYC_PROVIDER_ENCRYPTION_KEYRING_JSON`). No credential can be stored until it is.
        </Alert>
      ) : null}

      {status && !status.liveExecutionAvailable ? (
        <Alert tone="info">
          Live profiles can be entered and approved here, but this deployment will not place Live
          calls: <code>NODE_ENV</code> is not <code>production</code> or{' '}
          <code>BANK_TO_WALLET_PRODUCTION_ENABLED</code> is not on. Sandbox is the only environment
          this process can dial.
        </Alert>
      ) : null}

      {status ? (
        <section className="banking-credential-card" data-testid="banking-adapter-evidence">
          <div className="banking-credential-card__heading">
            <h3>Adapter configuration in use</h3>
            <StatusBadge
              tone={
                /*
                 * `adapter` is typed as required, but the type describes a complete response — not
                 * a guarantee that every response is complete. Dereferencing it unconditionally made
                 * this whole screen throw on a partial payload, which is worse than showing nothing:
                 * the operator loses the profile status too. Reading it defensively keeps the screen
                 * usable and reports the missing evidence as missing.
                 */
                adapterEvidence?.describeConfiguration?.credentialSource === 'APPROVED_PROFILE'
                  ? 'success'
                  : adapterEvidence?.describeConfiguration?.credentialSource === 'STATIC_ENV'
                    ? 'warning'
                    : 'neutral'
              }
            >
              {adapterEvidence?.describeConfiguration?.credentialSource ?? 'UNRESOLVED'}
            </StatusBadge>
          </div>
          <dl className="banking-credential-card__facts">
            <div>
              <dt>Adapter registered</dt>
              <dd>
                {adapterEvidence
                  ? adapterEvidence.adapterRegistered
                    ? 'yes'
                    : 'no'
                  : 'Not reported'}
              </dd>
            </div>
            <div>
              <dt>Environment</dt>
              <dd>
                <code>{adapterEvidence?.describeConfiguration?.environment ?? '—'}</code>
              </dd>
            </div>
            <div>
              <dt>Approved profile version</dt>
              <dd data-testid="banking-adapter-credential-version">
                {adapterEvidence?.describeConfiguration?.credentialVersion ?? '—'}
              </dd>
            </div>
            <div>
              <dt>Contract code present</dt>
              <dd>
                {adapterEvidence?.describeConfiguration
                  ? adapterEvidence.describeConfiguration.contractCodePresent
                    ? 'yes'
                    : 'no'
                  : 'Not reported'}
              </dd>
            </div>
          </dl>
          <p className="banking-credential-settings__muted">
            This is read from the running adapter, not from the form. When an approval lands, the
            version above advances on the next check — no restart and no redeployment.
          </p>
        </section>
      ) : null}

      {!loaded ? (
        <UnavailableState
          title="Monnify credential profiles are unavailable"
          description="Sandbox and Live configuration, live-execution availability and credential proposals are unknown until a successful read. Nothing here means a profile is not configured, and no credential change can be prepared from an unverified state."
        />
      ) : (
        <>
          <div className="banking-credential-settings__grid">
            {ENVIRONMENTS.map((environment) => {
              const profile = status?.[environment] ?? null;
              const draft = drafts[environment];
              const liveBlocked =
                environment === 'production' && status?.liveExecutionAvailable === false;
              return (
                <section
                  key={environment}
                  className="banking-credential-card"
                  data-testid={`banking-credential-card-${environment}`}
                >
                  <div className="banking-credential-card__heading">
                    <h3>{label(environment)}</h3>
                    <StatusBadge tone={profile?.configured ? 'success' : 'warning'}>
                      {profile?.configured ? `Configured · v${profile.version}` : 'Not configured'}
                    </StatusBadge>
                  </div>

                  <dl className="banking-credential-card__facts">
                    <div>
                      <dt>Endpoint</dt>
                      {/* Derived server-side. There is no control to change it, by design. */}
                      <dd>
                        <code>{profile?.apiHost ?? '—'}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>API key</dt>
                      <dd>
                        <code>{profile?.apiKeyFingerprint ?? 'not set'}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Secret key</dt>
                      <dd>
                        <code>{profile?.secretKeyFingerprint ?? 'not set'}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Client secret</dt>
                      <dd>
                        <code>{profile?.clientSecretFingerprint ?? 'not set'}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Contract code</dt>
                      <dd>
                        <code>{profile?.contractCodeMasked ?? 'not set'}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Disbursement source</dt>
                      <dd>
                        <code>{profile?.disbursementSourceAccountNumberMasked ?? 'not set'}</code>
                      </dd>
                    </div>
                    <div>
                      <dt>Last approved change</dt>
                      <dd>
                        {profile?.updatedAt
                          ? new Date(profile.updatedAt).toLocaleString()
                          : 'never'}
                      </dd>
                    </div>
                  </dl>

                  {liveBlocked ? (
                    <Alert tone="warning">
                      Live is not dialled from this deployment. Entering a Live profile here records
                      and governs it; it cannot be used for a transaction until Live execution is
                      enabled in a production deployment.
                    </Alert>
                  ) : null}

                  <fieldset
                    className="banking-credential-card__form"
                    disabled={!canPropose || busy}
                  >
                    <legend>
                      {profile?.configured ? 'Replace credentials' : 'Enter credentials'}
                    </legend>
                    <Field label="API key" htmlFor={`${environment}-api-key`}>
                      <input
                        id={`${environment}-api-key`}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        className="mn-input"
                        value={draft.apiKey}
                        onChange={(event) =>
                          updateDraft(environment, { apiKey: event.target.value })
                        }
                      />
                    </Field>
                    <Field label="Secret key" htmlFor={`${environment}-secret-key`}>
                      <input
                        id={`${environment}-secret-key`}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        className="mn-input"
                        value={draft.secretKey}
                        onChange={(event) =>
                          updateDraft(environment, { secretKey: event.target.value })
                        }
                      />
                    </Field>
                    <Field label="Client secret" htmlFor={`${environment}-client-secret`}>
                      <input
                        id={`${environment}-client-secret`}
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        className="mn-input"
                        value={draft.clientSecret}
                        onChange={(event) =>
                          updateDraft(environment, { clientSecret: event.target.value })
                        }
                      />
                    </Field>
                    <Field
                      label="Contract code"
                      htmlFor={`${environment}-contract-code`}
                      hint="Monnify contract code for this environment."
                    >
                      <input
                        id={`${environment}-contract-code`}
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        className="mn-input"
                        value={draft.contractCode}
                        onChange={(event) =>
                          updateDraft(environment, { contractCode: event.target.value })
                        }
                      />
                    </Field>
                    <Field
                      label="Disbursement source account number"
                      htmlFor={`${environment}-source-account`}
                      hint="Optional. The Monnify wallet account number used as the disbursement source."
                    >
                      <input
                        id={`${environment}-source-account`}
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        className="mn-input"
                        value={draft.disbursementSourceAccountNumber}
                        onChange={(event) =>
                          updateDraft(environment, {
                            disbursementSourceAccountNumber: event.target.value,
                          })
                        }
                      />
                    </Field>
                    <Field label="Reason for change" htmlFor={`${environment}-reason`}>
                      <input
                        id={`${environment}-reason`}
                        type="text"
                        className="mn-input"
                        value={draft.reason}
                        onChange={(event) =>
                          updateDraft(environment, { reason: event.target.value })
                        }
                      />
                    </Field>
                    <div className="banking-credential-card__actions">
                      <Button
                        type="button"
                        onClick={() => void submitSet(environment)}
                        disabled={!canPropose || busy}
                      >
                        Submit {label(environment)} profile for approval
                      </Button>
                      {profile?.configured ? (
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => void submitClear(environment)}
                          disabled={!canPropose || busy}
                        >
                          Propose removal
                        </Button>
                      ) : null}
                    </div>
                    {!canPropose ? (
                      <p className="banking-credential-settings__muted">
                        Submitting requires MFA, a non-read-only session and the{' '}
                        <code>banking.provider.propose</code> function (Super Admin or Finance
                        Preparer).
                      </p>
                    ) : null}
                  </fieldset>
                </section>
              );
            })}
          </div>

          <section className="banking-credential-card" data-testid="banking-credential-proposals">
            <div className="banking-credential-card__heading">
              <h3>Pending and recent proposals</h3>
              <span className="banking-credential-settings__muted">
                A proposer can never approve their own change.
              </span>
            </div>
            {proposals.length === 0 ? (
              <EmptyState
                title="No credential proposals yet."
                description="The credential proposal read succeeded and returned no pending or recent proposals."
              />
            ) : (
              <ul className="banking-credential-proposal-list">
                {proposals.map((proposal) => (
                  <li key={proposal.id} data-testid={`banking-credential-proposal-${proposal.id}`}>
                    <div className="banking-credential-proposal-list__heading">
                      <strong>{describeProposal(proposal)}</strong>
                      <StatusBadge
                        tone={
                          proposal.state === 'APPROVED'
                            ? 'success'
                            : proposal.state === 'REJECTED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {proposal.state}
                      </StatusBadge>
                    </div>
                    <p className="banking-credential-settings__muted">
                      {proposal.reason} · maker {proposal.makerId}
                      {proposal.checkerId ? ` · checker ${proposal.checkerId}` : ''} ·{' '}
                      {new Date(proposal.createdAt).toLocaleString()}
                    </p>
                    {proposal.state === 'REQUESTED' ? (
                      <div className="banking-credential-card__actions">
                        <Button
                          type="button"
                          onClick={() => void decide(proposal.id, true)}
                          disabled={!canApprove || busy}
                        >
                          Approve
                        </Button>
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => void decide(proposal.id, false)}
                          disabled={!canApprove || busy}
                        >
                          Reject
                        </Button>
                        {!canApprove ? (
                          <span className="banking-credential-settings__muted">
                            Approval requires MFA and <code>banking.provider.approve</code> (Finance
                            Controller).
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
};
