import React, { useEffect, useState } from 'react';
import { useAuthStore } from '../store/auth-store';
import { ApiClient } from '../services/api-client';
import { FeeTerms, feeRef } from './FeeTerms';
import { CommercialApprovalInbox } from './CommercialApprovalInbox';
import { canAccessAdminView } from '../screens/authenticated/navigation-access';
import { RULE_ID } from '../screens/authenticated/commercial-registry-contract';

/** A bookmark reads one authoritative record after login. No cached terms or new decision path: checkers use the existing inbox card. */
export function FeeReferenceBoundary({ children }: { children: React.ReactNode }) {
  const [hash, setHash] = useState(window.location.hash);
  const principal = useAuthStore((s) => s.principal);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  const [ref, query] = hash.split('?');
  const match = /^#fee\/(proposal|rule)\/([^/]+)$/.exec(ref);
  const proposal = new URLSearchParams(query).get('proposal');
  if (!match || !RULE_ID.test(match[2])) return <>{children}</>;
  const rule = match[1] === 'rule';
  const allowed =
    principal &&
    canAccessAdminView(rule ? 'feeRules' : 'approvalsInbox', principal.scopes, principal.roles) &&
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
      <h1>{match[1] === 'rule' ? 'Saved fee rule' : 'Fee proposal'}</h1>
      <p className="fee-reference">
        Reference: <code>{match[2]}</code>
      </p>
      {allowed ? (
        match[1] === 'rule' ? (
          <ReadRule key={contextKey} id={match[2]} />
        ) : (
          <CommercialApprovalInbox
            key={contextKey}
            focusFeeId={match[2]}
            currentPrincipalId={principal?.principalId}
            scopes={principal?.scopes}
            canApprove={true}
            canWrite={!principal.readOnlyPrincipal}
          />
        )
      ) : (
        <p role="alert">
          {match[1] === 'rule'
            ? 'Fee rule read access is required.'
            : 'This reference is for an authorized independent checker. The maker receipt does not give checker access.'}
        </p>
      )}
      {allowed && match[1] === 'rule' && proposal && RULE_ID.test(proposal) && (
        <p>
          <a href={feeRef('proposal', proposal)}>Open proposal reference</a>
        </p>
      )}
      <a href="#">Return to the console</a>
    </main>
  );
}
function ReadRule({ id }: { id: string }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    ApiClient.get<Record<string, unknown>>(`/internal/fee-rules/${encodeURIComponent(id)}`)
      .then((row) => {
        if (row?.id !== id || !Number.isSafeInteger(row.version))
          throw new Error('Not a fee reference');
        if (active) setData(row);
      })
      .catch(() => {
        if (active)
          setError(
            'This fee reference could not be loaded in your current session. Check access and refresh.',
          );
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (!data) return <p role={error ? 'alert' : 'status'}>{error || 'Reading saved record…'}</p>;
  return (
    <section aria-label="Authoritative fee reference">
      <h2>Rule version {String(data.version)}</h2>
      <FeeTerms terms={data} />
    </section>
  );
}
