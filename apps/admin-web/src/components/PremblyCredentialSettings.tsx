import { plainWords } from '../utils/plain-words';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Field, StatusBadge } from '../design-system/primitives';
import type { WorkforcePrincipal } from '../store/auth-store';
import {
  createKycRequestId,
  PremblyCredentialApi,
  type PremblyConnectionTestResult,
  type PremblyCredentialProposal,
  type PremblyCredentialStatus,
} from '../services/kyc-governance-api';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ValidationState,
} from '../design-system/workflow-states';
import { lagosDateTime } from '../utils/display-time';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isVersion = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

function verifiedStatus(value: unknown): PremblyCredentialStatus | null {
  if (!isRecord(value) || value.provider !== 'PREMBLY') return null;
  if (
    typeof value.encryptionAvailable !== 'boolean' ||
    typeof value.sandboxTestEnabled !== 'boolean' ||
    typeof value.productionReleased !== 'boolean'
  )
    return null;
  for (const environment of ['sandbox', 'production'] as const) {
    const entry = value[environment];
    if (
      !isRecord(entry) ||
      typeof entry.configured !== 'boolean' ||
      !isVersion(entry.version) ||
      (entry.fingerprint !== null && typeof entry.fingerprint !== 'string') ||
      (entry.keyVersion !== null && typeof entry.keyVersion !== 'string') ||
      (entry.updatedAt !== null && typeof entry.updatedAt !== 'string')
    )
      return null;
  }
  return value as unknown as PremblyCredentialStatus;
}

function verifiedProposals(value: unknown): PremblyCredentialProposal[] | null {
  if (!Array.isArray(value)) return null;
  const valid = value.every(
    (proposal) =>
      isRecord(proposal) &&
      typeof proposal.id === 'string' &&
      proposal.id.length > 0 &&
      isVersion(proposal.expectedRouteVersion) &&
      isVersion(proposal.expectedCredentialVersion) &&
      (proposal.environment === 'sandbox' || proposal.environment === 'production') &&
      (proposal.operation === 'SET' || proposal.operation === 'CLEAR') &&
      (proposal.fingerprint === null || typeof proposal.fingerprint === 'string') &&
      typeof proposal.makerId === 'string' &&
      (proposal.state === 'REQUESTED' ||
        proposal.state === 'APPROVED' ||
        proposal.state === 'REJECTED') &&
      typeof proposal.createdAt === 'string' &&
      typeof proposal.expiresAt === 'string',
  );
  return valid ? (value as PremblyCredentialProposal[]) : null;
}

function verifiedTestResult(value: unknown): PremblyConnectionTestResult | null {
  if (
    !isRecord(value) ||
    value.source !== 'ACTUAL_PREMBLY_SANDBOX' ||
    value.environment !== 'sandbox' ||
    value.operation !== 'BVN_BASIC_TEST_DATA' ||
    (value.outcome !== 'CONNECTED' &&
      value.outcome !== 'AUTH_FAILED' &&
      value.outcome !== 'INDETERMINATE') ||
    (value.httpStatus !== null && !Number.isSafeInteger(value.httpStatus)) ||
    (value.responseCode !== null && typeof value.responseCode !== 'string') ||
    typeof value.testedAt !== 'string'
  )
    return null;
  return value as unknown as PremblyConnectionTestResult;
}

const statusOf = (caught: unknown): number | undefined =>
  caught && typeof caught === 'object' && 'status' in caught
    ? Number((caught as { status?: unknown }).status)
    : undefined;

interface Props {
  principal: WorkforcePrincipal | null;
  onGuardChange?: (guarded: boolean, busy: boolean) => void;
}

type CredentialEnvironment = 'sandbox' | 'production';

function describeProposal(proposal: PremblyCredentialProposal): string {
  const target = proposal.environment === 'sandbox' ? 'Test' : 'Live';
  const action = proposal.operation === 'SET' ? 'key, new' : 'key, removed';
  return `${target} ${action}`;
}

export const PremblyCredentialSettings: React.FC<Props> = ({ principal, onGuardChange }) => {
  const [status, setStatus] = useState<PremblyCredentialStatus | null>(null);
  const [proposals, setProposals] = useState<PremblyCredentialProposal[] | null>(null);
  const [statusError, setStatusError] = useState('');
  const [statusDenied, setStatusDenied] = useState(false);
  const [proposalsError, setProposalsError] = useState('');
  const [proposalsDenied, setProposalsDenied] = useState(false);
  const [proposalsLoading, setProposalsLoading] = useState(true);
  const [validation, setValidation] = useState<{
    field: string;
    message: string;
    fieldId: string;
  } | null>(null);
  const [drafts, setDrafts] = useState<Record<CredentialEnvironment, string>>({
    sandbox: '',
    production: '',
  });
  const [testResult, setTestResult] = useState<PremblyConnectionTestResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const pendingRequestIds = useRef<Record<CredentialEnvironment, string | null>>({
    sandbox: null,
    production: null,
  });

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
  const unsavedSecret = Object.values(drafts).some((value) => value.length > 0);

  // Status and proposals are independent reads: one failing must neither discard the
  // other nor render as an empty proposal list, and a refresh failure after a recorded
  // write must not overwrite that write's outcome (action error/notice stay separate).
  const refresh = useCallback(async (section: 'both' | 'status' | 'proposals' = 'both') => {
    const reads: Array<Promise<void>> = [];
    if (section !== 'proposals') {
      setLoading(true);
      setStatus(null);
      setStatusError('');
      setStatusDenied(false);
      reads.push(
        (async () => {
          try {
            const next = verifiedStatus(await PremblyCredentialApi.status());
            if (!alive.current) return;
            if (!next) throw new Error('unverified');
            setStatus(next);
          } catch (caught) {
            if (!alive.current) return;
            setStatusDenied(statusOf(caught) === 403);
            setStatusError(
              'Prembly credential status is unavailable. No key values were returned.',
            );
          } finally {
            if (alive.current) setLoading(false);
          }
        })(),
      );
    }
    if (section !== 'status') {
      setProposalsLoading(true);
      setProposals(null);
      setProposalsError('');
      setProposalsDenied(false);
      reads.push(
        (async () => {
          try {
            const next = verifiedProposals(await PremblyCredentialApi.proposals());
            if (!alive.current) return;
            if (!next) throw new Error('unverified');
            setProposals(next);
          } catch (caught) {
            if (!alive.current) return;
            setProposalsDenied(statusOf(caught) === 403);
            setProposalsError(
              'Prembly credential proposals could not be loaded. A failed read is not an empty proposal list.',
            );
          } finally {
            if (alive.current) setProposalsLoading(false);
          }
        })(),
      );
    }
    await Promise.all(reads);
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  useEffect(() => {
    onGuardChange?.(unsavedSecret || busy || testBusy, busy || testBusy);
  }, [unsavedSecret, busy, testBusy, onGuardChange]);

  const principalId = principal?.principalId;
  useEffect(() => {
    // A typed key or a previous operator's outcome must not carry into a new session.
    setDrafts({ sandbox: '', production: '' });
    setTestResult(null);
    setError('');
    setNotice('');
    setValidation(null);
    pendingRequestIds.current = { sandbox: null, production: null };
  }, [principalId]);

  const propose = async (environment: CredentialEnvironment, operation: 'SET' | 'CLEAR') => {
    if (!canPropose || busy || !status) return;
    const apiKey = drafts[environment];
    if (operation === 'SET' && (!apiKey || !status.encryptionAvailable)) {
      setValidation({
        field: `New Prembly ${environment === 'sandbox' ? 'test' : 'live'} key`,
        fieldId: `prembly-${environment}-key`,
        message: !status.encryptionAvailable
          ? 'Keys cannot be saved safely yet. Ask your developer.'
          : 'Paste the new key first.',
      });
      return;
    }
    setValidation(null);
    setError('');
    setNotice('');
    setTestResult(null);
    setBusy(true);
    try {
      const requestId = pendingRequestIds.current[environment] ?? createKycRequestId();
      pendingRequestIds.current[environment] = requestId;
      const result = await PremblyCredentialApi.propose({
        requestId,
        environment,
        operation,
        ...(operation === 'SET' ? { apiKey } : {}),
      });
      if (!result || typeof result.id !== 'string' || typeof result.replay !== 'boolean')
        throw new Error('unverified proposal result');
      pendingRequestIds.current[environment] = null;
      setDrafts((current) => ({ ...current, [environment]: '' }));
      setNotice(
        result.replay
          ? 'This was already sent for approval.'
          : 'Sent for approval. Someone from compliance must approve it.',
      );
      await refresh();
    } catch {
      setError('We could not confirm it was sent. Refresh and look in the list below.');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (proposal: PremblyCredentialProposal, decision: 'approve' | 'reject') => {
    if (
      !canReview ||
      busy ||
      proposal.state !== 'REQUESTED' ||
      proposal.makerId === principal?.principalId ||
      Date.parse(proposal.expiresAt) <= Date.now()
    )
      return;
    setValidation(null);
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const result =
        decision === 'approve'
          ? await PremblyCredentialApi.approve(proposal.id)
          : await PremblyCredentialApi.reject(proposal.id);
      if (
        !result ||
        result.state !== (decision === 'approve' ? 'APPROVED' : 'REJECTED') ||
        !isVersion(result.credentialVersion)
      )
        throw new Error('unverified decision result');
      setNotice(
        `${describeProposal(proposal)}: ${result.state === 'APPROVED' ? 'approved' : 'refused'}.`,
      );
      await refresh();
    } catch {
      setError('We could not confirm your answer. Refresh and look in the list below.');
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const testSandbox = async () => {
    if (
      !canPropose ||
      !status?.sandbox.configured ||
      !status.sandboxTestEnabled ||
      testBusy ||
      busy
    )
      return;
    setValidation(null);
    setError('');
    setNotice('');
    setTestResult(null);
    setTestBusy(true);
    try {
      const result = verifiedTestResult(await PremblyCredentialApi.testSandboxConnection());
      if (!result) throw new Error('unverified test result');
      setTestResult(result);
      setNotice('Prembly answered.');
      await refresh();
    } catch {
      setError('We could not confirm the test. Wait a little before you try again.');
    } finally {
      setTestBusy(false);
    }
  };

  const statusFor = (environment: CredentialEnvironment) => {
    const value = status?.[environment];
    if (!value) return 'Not known';
    if (!value.configured) return 'No key yet';
    return 'Key saved';
  };

  return (
    <section className="kyc-governance-card" aria-labelledby="prembly-credentials-heading">
      <div className="kyc-governance-card__heading">
        <div>
          <h2 id="prembly-credentials-heading">Prembly keys</h2>
          <p>
            The owner adds a key, and someone from compliance approves it. A key is never shown
            again.
          </p>
        </div>
        <Button size="sm" disabled={busy || testBusy} onClick={() => void refresh()}>
          Refresh
        </Button>
      </div>

      <Alert tone="warning" title="About the test">
        Testing the key asks Prembly to check its own sample BVN. No customer details are sent. It
        may use up test credit.
      </Alert>

      {validation ? <ValidationState issues={[validation]} /> : null}
      {error ? (
        <Alert tone="danger" title="Something went wrong">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="info" title="Prembly">
          {notice}
        </Alert>
      ) : null}

      {loading && !status ? <LoadingState label="Loading…" rows={2} /> : null}
      {!loading && statusError && statusDenied ? (
        <DeniedState title="Your role cannot see this" description={statusError} />
      ) : null}
      {!loading && statusError && !statusDenied ? (
        <ErrorState
          description={statusError}
          onRetry={() => void refresh('status')}
          retryLabel="Try again"
        />
      ) : null}
      {status ? (
        <>
          <p>
            {status.encryptionAvailable ? 'Keys can be saved safely.' : 'Keys cannot be saved yet.'}{' '}
            {status.productionReleased
              ? 'Real checks are switched on.'
              : 'Real checks are switched off.'}
          </p>
          <div className="kyc-provider-form-grid">
            {(['sandbox', 'production'] as const).map((environment) => {
              const environmentStatus = status[environment];
              const label = environment === 'sandbox' ? 'Test' : 'Live';
              return (
                <fieldset className="kyc-provider-fieldset" key={environment}>
                  <legend>Prembly {label} key</legend>
                  <p>
                    <StatusBadge tone={environmentStatus.configured ? 'success' : 'warning'}>
                      {statusFor(environment)}
                    </StatusBadge>
                  </p>
                  {environment === 'production' ? (
                    <p className="kyc-governance-muted">
                      Used for real customers, once real checks are switched on.
                    </p>
                  ) : (
                    <p className="kyc-governance-muted">
                      For testing only. It never checks a real customer.
                    </p>
                  )}
                  <Field
                    label={`New Prembly ${environment === 'sandbox' ? 'test' : 'live'} key`}
                    htmlFor={`prembly-${environment}-key`}
                    hint="It is locked away when you save it and never shown again."
                  >
                    <input
                      id={`prembly-${environment}-key`}
                      className="mn-input"
                      type="password"
                      autoComplete="new-password"
                      maxLength={512}
                      value={drafts[environment]}
                      disabled={!canPropose || busy || testBusy}
                      onChange={(event) =>
                        setDrafts((current) => ({ ...current, [environment]: event.target.value }))
                      }
                    />
                  </Field>
                  <div className="kyc-governance-actions">
                    <Button
                      variant="primary"
                      disabled={
                        !canPropose ||
                        busy ||
                        testBusy ||
                        !drafts[environment] ||
                        !status.encryptionAvailable
                      }
                      onClick={() => void propose(environment, 'SET')}
                    >
                      Send for approval
                    </Button>
                    {environmentStatus.configured ? (
                      <Button
                        variant="danger"
                        disabled={!canPropose || busy || testBusy}
                        onClick={() => void propose(environment, 'CLEAR')}
                      >
                        Ask to remove the key
                      </Button>
                    ) : null}
                  </div>
                  {!canPropose ? (
                    <p className="kyc-governance-muted">Only the owner can change a key.</p>
                  ) : null}
                </fieldset>
              );
            })}
          </div>

          <div className="kyc-governance-actions">
            <Button
              variant="secondary"
              disabled={
                !canPropose ||
                !status.sandbox.configured ||
                !status.sandboxTestEnabled ||
                busy ||
                testBusy
              }
              onClick={() => void testSandbox()}
            >
              {testBusy ? 'Testing…' : 'Test the key'}
            </Button>
            {!status.sandboxTestEnabled ? (
              <span className="kyc-governance-muted">Testing is switched off on this server.</span>
            ) : null}
            {!status.sandbox.configured ? (
              <span className="kyc-governance-muted">Add a test key first.</span>
            ) : null}
          </div>
          {testResult ? (
            <Alert
              tone={testResult.outcome === 'CONNECTED' ? 'success' : 'warning'}
              title="Test result"
            >
              {testResult.outcome === 'CONNECTED'
                ? 'The key works.'
                : `The key did not work (${plainWords(testResult.outcome)}).`}{' '}
              {lagosDateTime(testResult.testedAt)}
            </Alert>
          ) : null}
        </>
      ) : null}

      <section aria-labelledby="prembly-credential-proposals-heading">
        <div className="kyc-governance-card__heading">
          <div>
            <h3 id="prembly-credential-proposals-heading">Changes to keys</h3>
            <p>The person who asked cannot approve it.</p>
          </div>
        </div>
        {proposalsLoading && proposals === null && !proposalsError ? (
          <LoadingState label="Loading…" rows={2} />
        ) : proposalsError && proposalsDenied ? (
          <DeniedState title="Your role cannot see this" description={proposalsError} />
        ) : proposalsError ? (
          <ErrorState
            description={proposalsError}
            onRetry={() => void refresh('proposals')}
            retryLabel="Try again"
          />
        ) : proposals !== null && proposals.length === 0 ? (
          <EmptyState title="No changes yet." description="" />
        ) : proposals === null ? null : (
          <div className="kyc-governance-list">
            {proposals.map((proposal) => (
              <article className="kyc-governance-list-item" key={proposal.id}>
                <div className="kyc-governance-list-item__heading">
                  <strong>{describeProposal(proposal)}</strong>
                  <StatusBadge
                    tone={
                      proposal.state === 'REQUESTED'
                        ? 'warning'
                        : proposal.state === 'APPROVED'
                          ? 'success'
                          : 'neutral'
                    }
                  >
                    {' '}
                    {plainWords(proposal.state)}{' '}
                  </StatusBadge>
                </div>
                <p>
                  Asked by{' '}
                  {proposal.makerId === principal?.principalId ? 'you' : 'another staff member'}.
                  Answer before {lagosDateTime(proposal.expiresAt)}.
                </p>
                {proposal.state === 'REQUESTED' && canReview ? (
                  <div className="kyc-governance-actions">
                    {proposal.makerId === principal?.principalId ? (
                      <span className="kyc-governance-muted">
                        You asked for this, so someone else must answer.
                      </span>
                    ) : null}
                    <Button
                      variant="primary"
                      disabled={
                        busy ||
                        testBusy ||
                        proposal.makerId === principal?.principalId ||
                        Date.parse(proposal.expiresAt) <= Date.now()
                      }
                      onClick={() => void decide(proposal, 'approve')}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="danger"
                      disabled={
                        busy ||
                        testBusy ||
                        proposal.makerId === principal?.principalId ||
                        Date.parse(proposal.expiresAt) <= Date.now()
                      }
                      onClick={() => void decide(proposal, 'reject')}
                    >
                      Refuse
                    </Button>
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
        {!canReview ? (
          <p className="kyc-governance-muted">Someone from compliance approves or refuses.</p>
        ) : null}
      </section>
    </section>
  );
};
