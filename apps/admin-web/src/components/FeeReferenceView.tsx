import { plainWords } from '../utils/plain-words';
import { RecordNumber } from './RecordNumber';
import React, { useEffect, useState } from 'react';
import { useAuthStore } from '../store/auth-store';
import { ApiClient } from '../services/api-client';
import { CommissionTerms, CommissionBoundary } from './CommissionTerms';
import { FeeTerms, feeRef } from './FeeTerms';
import { CommercialApprovalInbox } from './CommercialApprovalInbox';
import { canAccessAdminView } from '../screens/authenticated/navigation-access';
import { RULE_ID } from '../screens/authenticated/commercial-registry-contract';
import { DeniedState, ErrorState, LoadingState } from '../design-system/workflow-states';

/** A bookmark reads one authoritative record after login. No cached terms or new decision path: checkers use the existing inbox card. */
export function FeeReferenceBoundary({ children }: { children: React.ReactNode }) {
  const [hash, setHash] = useState(window.location.hash);
  const principal = useAuthStore((s) => s.principal);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const [ref] = hash.split('?');
  const match = /^#(fee|commission)\/(proposal|rule)\/([^/]+)$/.exec(ref);
  if (!match || !RULE_ID.test(match[3])) return <>{children}</>;
  const [, kind, type, id] = match;
  const commission = kind === 'commission';
  const rule = type === 'rule';
  const allowed =
    principal &&
    canAccessAdminView(
      rule ? (commission ? 'commissionRules' : 'feeRules') : 'approvalsInbox',
      principal.scopes,
      principal.roles,
    ) &&
    (rule || principal.assuranceLevel === 'MFA');
  const contextKey = JSON.stringify([
    hash,
    principal?.sessionId,
    principal?.principalId,
    principal?.scopes,
    principal?.roles,
    principal?.readOnlyPrincipal,
  ]);
  return (
    <main className="fee-ref-page">
      <p className="commercial-kicker">PRODUCTS &amp; PRICING · REFERENCE</p>
      <h1>
        {rule
          ? `Saved ${plainWords(kind)} rule`
          : commission
            ? 'Commission proposal'
            : 'Fee proposal'}
      </h1>

      {allowed ? (
        rule ? (
          <ReadRule key={contextKey} id={id} commission={commission} />
        ) : (
          <CommercialApprovalInbox
            key={contextKey}
            focusFeeId={commission ? undefined : id}
            focusCommissionId={commission ? id : undefined}
            currentPrincipalId={principal?.principalId}
            scopes={principal?.scopes}
            canApprove={true}
            canWrite={!principal.readOnlyPrincipal}
          />
        )
      ) : (
        <DeniedState
          title="You do not have access to this reference"
          description={
            rule
              ? `${commission ? 'Commission' : 'Fee'} rule read access is required.`
              : 'This number is for the approver. Having it does not let you approve.'
          }
        />
      )}
      <a href="#">Return to the console</a>
    </main>
  );
}
function ReadRule({ id, commission }: { id: string; commission: boolean }) {
  const kind = commission ? 'commission' : 'fee';
  const [data, setData] = useState<Record<string, unknown> | null>(null),
    [error, setError] = useState(''),
    [denied, setDenied] = useState(false),
    [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    setDenied(false);
    ApiClient.get<Record<string, unknown>>(`/internal/${kind}-rules/${encodeURIComponent(id)}`)
      .then((row) => {
        if (
          !row ||
          typeof row !== 'object' ||
          row.id !== id ||
          !Number.isSafeInteger(row.version) ||
          Number(row.version) < 1 ||
          typeof row.productCode !== 'string' ||
          !row.productCode ||
          typeof row.currency !== 'string' ||
          !row.currency ||
          typeof row.effectiveFrom !== 'string' ||
          typeof row.isActive !== 'boolean' ||
          !Number.isSafeInteger(row.priority) ||
          Number(row.priority) < 0 ||
          (row.createdByProposal !== undefined && typeof row.createdByProposal !== 'boolean') ||
          (row.creationProposalId !== undefined &&
            row.creationProposalId !== null &&
            typeof row.creationProposalId !== 'string')
        )
          throw new Error('Invalid saved-rule reference');
        if (active) setData(row);
      })
      .catch((caught: unknown) => {
        if (!active) return;
        const status =
          caught && typeof caught === 'object' && 'status' in caught
            ? Number((caught as { status?: unknown }).status)
            : undefined;
        setDenied(status === 403);
        setError(`This ${plainWords(kind)} request could not be opened. Refresh and try again.`);
      });
    return () => {
      active = false;
    };
  }, [id, kind, reload]);
  if (!data && denied)
    return <DeniedState title="You do not have access to this reference" description={error} />;
  if (!data && error)
    return (
      <ErrorState
        description={error}
        onRetry={() => setReload((value) => value + 1)}
        retryLabel="Reload saved record"
      />
    );
  if (!data) return <LoadingState label="Reading saved record…" rows={3} />;
  return (
    <section aria-label={`${plainWords(kind)} request number`}>
      {!commission && data.createdByProposal === true && (
        <p className="commercial-kicker">Create fee rule</p>
      )}
      <h2>Rule version {String(data.version)}</h2>
      {commission ? (
        <>
          <CommissionTerms terms={data} />
          <CommissionBoundary />
        </>
      ) : (
        <FeeTerms terms={data} />
      )}
      {!commission &&
      typeof data.creationProposalId === 'string' &&
      RULE_ID.test(data.creationProposalId) ? (
        <p>
          <a href={feeRef('proposal', data.creationProposalId)}>Open proposal reference</a>
        </p>
      ) : !commission && data.createdByProposal === true ? (
        <p>Only an approver can open the request.</p>
      ) : null}
      <details className="fee-technical">
        <summary>Rule reference</summary>
        <code>{<RecordNumber value={id} />}</code>
      </details>
    </section>
  );
}
