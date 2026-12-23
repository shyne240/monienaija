import React, { useEffect, useRef, useState } from 'react';

import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { PageHeader } from '../../design-system/primitives';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import { maskCustomerReference } from './customer-masking';
import './customer-management.css';

/**
 * Approved frame U03 — "Find a record or workspace".
 *
 * A scoped lookup over records the session may already see. It deliberately searches ONLY the
 * existing, independently authorized customer directory endpoint (`GET /internal/customers`)
 * and never invents an unscoped global search contract. Names, references and permitted exact
 * identifiers are matched server-side; the result carries the record's lifecycle context, and
 * opening a result uses the ordinary Customer 360 route (no bypass of the usual guard).
 */
interface ScopedCustomerMatch {
  id: string;
  reference: string;
  displayName?: string | null;
  legalName?: string | null;
  status?: string | null;
  type?: string | null;
}

interface SearchState {
  query: string;
  status: 'loading' | 'ready' | 'error';
  results: ScopedCustomerMatch[];
}

const MIN_QUERY = 2;

function statusLabel(status?: string | null): string {
  if (!status) return 'Status unavailable';
  return status.charAt(0) + status.slice(1).toLowerCase();
}

function matchesValid(value: unknown, query: string): value is { data: ScopedCustomerMatch[] } {
  if (!value || typeof value !== 'object') return false;
  const response = value as { data?: unknown; page?: unknown; limit?: unknown };
  if (!Array.isArray(response.data)) return false;
  if (response.page !== 1 || response.limit !== 5) return false;
  return (
    response.data.every(
      (item: any) =>
        item &&
        typeof item.id === 'string' &&
        Boolean(item.id.trim()) &&
        typeof item.reference === 'string' &&
        (item.displayName == null || typeof item.displayName === 'string') &&
        (item.legalName == null || typeof item.legalName === 'string') &&
        (item.status == null || typeof item.status === 'string') &&
        (item.type == null || typeof item.type === 'string'),
    ) && query.length > 0
  );
}

export interface CustomerRecordSearchScreenProps {
  /** Opens the matched customer through the normal guarded navigation. */
  onOpenCustomer?: (customerId: string) => void;
}

export const CustomerRecordSearchScreen: React.FC<CustomerRecordSearchScreenProps> = ({
  onOpenCustomer,
}) => {
  const { principal } = useAuthStore();
  const canUse = Boolean(principal && (principal.scopes ?? []).includes('customer.view'));
  const [query, setQuery] = useState('');
  const [state, setState] = useState<SearchState | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const requestSequence = useRef(0);
  const normalized = query.trim().slice(0, 120);

  useEffect(() => {
    requestSequence.current += 1;
    const sequence = requestSequence.current;
    if (!canUse || normalized.length < MIN_QUERY) {
      setState(null);
      return;
    }
    setState({ query: normalized, status: 'loading', results: [] });
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ page: '1', limit: '5', search: normalized });
      ApiClient.get<unknown>(`/internal/customers?${params}`)
        .then((value) => {
          if (requestSequence.current !== sequence) return;
          if (!matchesValid(value, normalized)) throw new Error('Invalid search response');
          setState({ query: normalized, status: 'ready', results: value.data });
        })
        .catch(() => {
          if (requestSequence.current === sequence)
            setState({ query: normalized, status: 'error', results: [] });
        });
    }, 300);
    return () => {
      window.clearTimeout(timer);
    };
  }, [normalized, canUse, retryNonce]);

  return (
    <main className="customer-management cm-record-search">
      <PageHeader
        breadcrumb={['Customers', 'Find a record or workspace']}
        title="Find a record or workspace"
        description="Search only within the records and destinations your access permits."
      />
      <section className="cm-card" aria-label="Scoped record search">
        <div className="cm-card-heading">
          <div>
            <p className="cm-eyebrow">SEARCH</p>
            <h2>Search</h2>
          </div>
        </div>
        {!canUse ? (
          <DeniedState
            description="Scoped record search is not available to this workforce role. Use a permitted destination instead."
            requiredFunction="customer.view"
          />
        ) : (
          <>
            <label htmlFor="cm-record-search-input" className="cm-record-search__label">
              Name, business reference or permitted exact identifier
              <input
                id="cm-record-search-input"
                className="cm-input cm-input--search"
                type="search"
                autoComplete="off"
                maxLength={120}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setQuery('');
                }}
              />
            </label>
            <div className="cm-record-search__results" aria-live="polite">
              {normalized.length === 0 ? (
                <p className="cm-muted">
                  Enter at least {MIN_QUERY} characters from a name or reference. Search stays
                  inside the customers this session is authorized to view.
                </p>
              ) : normalized.length < MIN_QUERY ? (
                <p className="cm-muted">Enter at least {MIN_QUERY} characters.</p>
              ) : !state || state.query !== normalized || state.status === 'loading' ? (
                <LoadingState label="Searching authorized records…" rows={3} />
              ) : state.status === 'error' ? (
                <ErrorState
                  title="Search is unavailable right now"
                  description="Retry, or use the customer directory, which is the scoped fallback when search cannot be completed. No result is claimed for this search."
                  onRetry={() => setRetryNonce((value) => value + 1)}
                  retryLabel="Retry search"
                />
              ) : state.results.length === 0 ? (
                <EmptyState
                  title={`No permitted record matches “${normalized}”.`}
                  description="The search completed and returned no customers."
                  appliedFilters={[`Search: ${normalized}`]}
                />
              ) : (
                <table className="cm-table">
                  <thead>
                    <tr>
                      <th scope="col">Result</th>
                      <th scope="col">Context</th>
                      <th scope="col">
                        <span className="cm-visually-hidden">Action</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.results.map((match) => (
                      <tr key={match.id}>
                        <td>
                          <strong>
                            {match.displayName?.trim() ||
                              match.legalName?.trim() ||
                              'Name not recorded'}
                          </strong>
                          <div className="cm-secondary-line">
                            {maskCustomerReference(match.reference)}
                          </div>
                        </td>
                        <td>
                          Customer · {statusLabel(match.status)}
                          {match.type ? ` · ${match.type}` : ''}
                        </td>
                        <td>
                          {onOpenCustomer ? (
                            <button
                              type="button"
                              className="cm-button cm-button-secondary"
                              onClick={() => onOpenCustomer(match.id)}
                            >
                              Open Customer 360
                            </button>
                          ) : (
                            <span className="cm-muted">Open from the customer directory.</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <p className="cm-policy-note" role="note" aria-label="Search integration required">
              <strong>Search integration required.</strong> Federated search is a navigation
              proposal. Use the existing scoped directory when a source cannot support search.
            </p>
          </>
        )}
      </section>
    </main>
  );
};
