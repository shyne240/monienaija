import './servicing-target-picker.css';
import React, { useEffect, useState } from 'react';
import { ApiClient } from '../services/api-client';

export interface ServicingTarget {
  id: string;
  reference: string;
}

const lookups = {
  compliance: '/internal/compliance-cases/customer-options?scope=COMPLIANCE',
  fraud: '/internal/compliance-cases/customer-options?scope=FRAUD',
  support: '/internal/support/agent-options',
} as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function contextualTarget(id?: string): ServicingTarget | null {
  return id && uuid.test(id) ? { id, reference: 'From the current workspace' } : null;
}

export function ServicingTargetPicker({
  workflow,
  value,
  onChange,
  disabled,
}: {
  workflow: keyof typeof lookups;
  value: ServicingTarget | null;
  onChange: (target: ServicingTarget | null) => void;
  disabled: boolean;
}) {
  const kind = workflow === 'support' ? 'agent' : 'customer';
  const [search, setSearch] = useState('');
  const term = search.trim();
  const [result, setResult] = useState<{
    items: ServicingTarget[];
    hasMore: boolean;
    error?: string;
  } | null>(null);

  useEffect(() => {
    if (value || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await ApiClient.get<{ items: ServicingTarget[]; hasMore: boolean }>(
          `${lookups[workflow]}${workflow === 'support' ? '?' : '&'}search=${encodeURIComponent(term)}`,
          { signal: controller.signal },
        );
        if (
          !Array.isArray(response?.items) ||
          response.items.length > 20 ||
          !response.items.every(
            (row) =>
              row && uuid.test(row.id) && typeof row.reference === 'string' && row.reference.trim(),
          ) ||
          typeof response.hasMore !== 'boolean'
        )
          throw new Error('Unverified search results');
        if (!controller.signal.aborted) setResult(response);
      } catch {
        if (!controller.signal.aborted)
          setResult({
            items: [],
            hasMore: false,
            error: `Could not load authorized ${kind} matches. Try searching again.`,
          });
      }
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, value, workflow, kind]);

  if (value)
    return (
      <div className="servicing-picker">
        <strong>Selected {kind}</strong>
        <span>
          {value.reference} · <code>{value.id}</code>
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setSearch('');
            setResult(null);
            onChange(null);
          }}
        >
          Change {kind}
        </button>
      </div>
    );
  return (
    <div className="servicing-picker">
      <label>
        Search by {kind} reference
        <input
          type="search"
          maxLength={160}
          placeholder="Enter at least 2 characters"
          disabled={disabled}
          value={search}
          onChange={(e) => {
            if (e.target.value.trim() !== term) setResult(null);
            setSearch(e.target.value);
          }}
        />
      </label>
      {term.length >= 2 && (
        <>
          <span role={result?.error ? 'alert' : 'status'}>
            {!result
              ? 'Searching…'
              : result.error ||
                (result.items.length === 0
                  ? `No matching ${kind} in your scope.`
                  : result.hasMore
                    ? 'First 20 matches. Refine the reference or select a match.'
                    : 'Select a match.')}
          </span>
          {result && result.items.length > 0 && (
            <ul aria-label={`Authorized ${kind} matches`}>
              {result.items.map((row) => (
                <li key={row.id}>
                  <button type="button" disabled={disabled} onClick={() => onChange(row)}>
                    {row.reference} · {row.id.slice(-8)}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
