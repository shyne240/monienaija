import { plainWords } from '../utils/plain-words';
import './servicing-target-picker.css';
import React, { useEffect, useState } from 'react';
import { ApiClient } from '../services/api-client';

export interface ServicingTarget {
  id: string;
  reference: string;
  name?: string | null;
  phoneEnding?: string | null;
}

const lookups = {
  compliance: '/internal/compliance-cases/customer-options?scope=COMPLIANCE',
  fraud: '/internal/compliance-cases/customer-options?scope=FRAUD',
  support: '/internal/support/agent-options',
} as const;
const describe = (target: ServicingTarget) =>
  [
    target.name || target.reference,
    target.phoneEnding ? `phone ending ${target.phoneEnding}` : null,
    target.name ? target.reference : null,
  ]
    .filter(Boolean)
    .join(' · ');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function contextualTarget(id?: string): ServicingTarget | null {
  return id && uuid.test(id) ? { id, reference: 'the one you were viewing' } : null;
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
            error: `The ${plainWords(kind)} search did not work. Try again.`,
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
        <strong>Selected {plainWords(kind)}</strong>
        <span>{describe(value)}</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setSearch('');
            setResult(null);
            onChange(null);
          }}
        >
          Change {plainWords(kind)}
        </button>
      </div>
    );
  return (
    <div className="servicing-picker">
      <label>
        Find the {plainWords(kind)} by name or phone number
        <input
          type="search"
          maxLength={160}
          placeholder="For example 0803 123 4567"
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
                  ? `No ${plainWords(kind)} found. Check the spelling or number.`
                  : result.hasMore
                    ? 'Showing the first 20. Type more to narrow it down.'
                    : 'Select a match.')}
          </span>
          {result && result.items.length > 0 && (
            <ul aria-label={`Authorized ${plainWords(kind)} matches`}>
              {result.items.map((row) => (
                <li key={row.id}>
                  <button type="button" disabled={disabled} onClick={() => onChange(row)}>
                    {describe(row)}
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
