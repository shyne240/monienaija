import React, { useEffect, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';

interface Choice {
  name: string;
  reference: string;
  code: string;
}
interface Page {
  items: Choice[];
  hasMore: boolean;
}
const path = '/internal/fee-rules/target-options/customer-classes';
/** This is a fee proposal input, NOT a class-directory read or a free-text alternative. */
export function FeeClassTargetField({
  institutionId,
  value,
  disabled,
  needsChoice,
  onChange,
  onSelectName,
  selectedName,
}: {
  institutionId: string;
  value: string;
  disabled: boolean;
  needsChoice: boolean;
  onChange: (code: string) => void;
  onSelectName?: (name: string | null) => void;
  selectedName?: string | null;
}) {
  const principal = useAuthStore((s) => s.principal);
  const allowed =
    Array.isArray(principal?.scopes) &&
    principal.scopes.includes('fee_rule.create') &&
    !principal.readOnlyPrincipal &&
    principal.assuranceLevel === 'MFA';
  const [search, setSearch] = useState(''),
    [attempt, retry] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: Page; error?: boolean } | null>(null);
  const params = new URLSearchParams();
  if (institutionId) params.set('institutionId', institutionId);
  if (search.trim()) params.set('q', search.trim());
  const url = params.toString() ? `${path}?${params}` : path;
  const key = JSON.stringify([principal?.sessionId, principal?.principalId, url, allowed, attempt]);
  useEffect(() => {
    if (!allowed) return;
    let current = true;
    const timer = setTimeout(
      () => {
        ApiClient.get<Page>(url)
          .then((data) => {
            if (
              !Array.isArray(data?.items) ||
              typeof data.hasMore !== 'boolean' ||
              data.items.some(
                (o) =>
                  !o ||
                  typeof o.name !== 'string' ||
                  !o.name.trim() ||
                  typeof o.reference !== 'string' ||
                  !o.reference.trim() ||
                  typeof o.code !== 'string' ||
                  !o.code.trim(),
              ) ||
              new Set(data.items.map((o) => o.code)).size !== data.items.length
            )
              throw new Error('Invalid fee choices');
            if (current) setResult({ key, data });
          })
          .catch(() => {
            if (current) setResult({ key, error: true });
          });
      },
      search.trim() ? 180 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [allowed, url, key, search]);
  const data = allowed && result?.key === key ? result.data : undefined;
  return (
    <div className="commercial-authoring__field">
      <label htmlFor="authoring-customerClassCode">Customer class</label>
      <select
        id="authoring-customerClassCode"
        aria-describedby="fee-class-hint"
        value={value || (needsChoice ? '!choose' : '')}
        disabled={disabled || !data}
        onChange={(e) => {
          onSelectName?.(data?.items.find((o) => o.code === e.target.value)?.name ?? null);
          onChange(e.target.value);
        }}
      >
        {needsChoice && (
          <option value="!choose" disabled>
            Choose again for this institution
          </option>
        )}
        <option value="">Any (untargeted)</option>
        {value && data && !data.items.some((o) => o.code === value) && (
          <option disabled value={value}>
            {typeof selectedName === 'string' && selectedName.trim()
              ? selectedName.trim()
              : 'Previously selected class'}{' '}
            — unavailable, choose again
          </option>
        )}
        {data?.items.map((o) => (
          <option key={o.code} value={o.code}>
            {o.name}
          </option>
        ))}
      </select>
      <small id="fee-class-hint">
        Choose a class by name for this fee. Any means no customer-class restriction.
      </small>
      {allowed && (
        <label>
          Filter class choices{' '}
          <input
            type="search"
            value={search}
            maxLength={160}
            onChange={(e) => setSearch(e.target.value)}
            disabled={disabled}
            placeholder="Name or reference"
          />
        </label>
      )}
      {!allowed ? (
        <small>Fee proposal access is required to look up class targets.</small>
      ) : result?.key === key && result.error ? (
        <small role="alert">
          Class choices could not be loaded for this fee context.{' '}
          <button type="button" onClick={() => retry((n) => n + 1)}>
            Retry lookup
          </button>
        </small>
      ) : !data ? (
        <small>Loading class choices…</small>
      ) : data.hasMore ? (
        <small>More matches are available. Refine the filter.</small>
      ) : !data.items.length ? (
        <small>No matching fee class choices.</small>
      ) : null}
    </div>
  );
}
