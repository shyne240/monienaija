import React, { useEffect, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import { RULE_ID } from './commercial-registry-contract';
import { targetKeys, targetText, type CommissionNames } from './commission-operator-form';

type Key = (typeof targetKeys)[number] | '';
type Option = { id: string; name: string };
/** The scope choice is explicit: a failed or unfinished search is never a wildcard. */
export function CommissionTargetField({
  values,
  names,
  disabled,
  immutable,
  onChange,
}: {
  values: Record<string, unknown>;
  names: CommissionNames;
  disabled: boolean;
  immutable: boolean;
  onChange: (k: Key, id: string, name?: string) => void;
}) {
  const [key, setKey] = useState<Key>(targetKeys.find((k) => values[k]) ?? '');
  const [query, setQuery] = useState('');
  const term = query.trim();
  const [results, setResults] = useState<{
    term: string;
    items: Option[];
    more?: boolean;
    error?: boolean;
  }>();
  useEffect(() => {
    let current = true;
    if (key !== 'agentId' || term.length < 2 || immutable || disabled) return;
    const timer = setTimeout(
      () =>
        void ApiClient.get<{ items: Option[]; hasMore: boolean }>(
          `/internal/commission-rules/options/agents?q=${encodeURIComponent(term)}`,
        )
          .then((r) => {
            if (
              !Array.isArray(r.items) ||
              r.items.some((o) => !RULE_ID.test(o.id) || typeof o.name !== 'string' || !o.name)
            )
              throw Error();
            if (current) setResults({ term, items: r.items, more: r.hasMore });
          })
          .catch(() => {
            if (current) setResults({ term, items: [], error: true });
          }),
      200,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term, key, immutable, disabled]);
  if (immutable)
    return (
      <div className="commercial-authoring__field">
        <strong>Target (fixed at creation)</strong>
        <span>{targetText(values, names)}</span>
      </div>
    );
  const options = results?.term === term ? results : undefined;
  return (
    <div className="commercial-authoring__field">
      <label htmlFor="commission-target-type">Apply this rule to</label>
      <select
        id="commission-target-type"
        value={key}
        disabled={disabled}
        onChange={(e) => {
          setKey(e.target.value as Key);
          setQuery('');
          setResults(undefined);
          onChange(e.target.value as Key, '');
        }}
      >
        <option value="">No specific target</option>
        <option value="agentId">One agent</option>
        <option value="agentClassId">One agent class</option>
        <option value="aggregatorId">One aggregator</option>
      </select>
      {key === 'agentId' ? (
        <>
          <label htmlFor="commission-agent-search">Search agent businesses</label>
          <input
            id="commission-agent-search"
            disabled={disabled}
            value={query}
            maxLength={160}
            placeholder="Enter at least two letters"
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim() !== term) setResults(undefined);
              onChange(key, '');
            }}
          />
          <label htmlFor="authoring-agentId">Agent business *</label>
          <select
            id="authoring-agentId"
            value={String(values.agentId ?? '')}
            disabled={disabled}
            required
            onChange={(e) =>
              onChange(
                key,
                e.target.value,
                options?.items.find((o) => o.id === e.target.value)?.name,
              )
            }
          >
            <option value="">Choose an agent</option>
            {values.agentId && !options?.items.some((o) => o.id === values.agentId) ? (
              <option value={String(values.agentId)}>{names.agent || 'Selected agent'}</option>
            ) : null}
            {options?.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {options.items.filter((x) => x.name === o.name).length > 1 ? ` · ${o.id}` : ''}
              </option>
            ))}
          </select>
          {term.length >= 2 && (
            <small role="status">
              {!options
                ? 'Searching…'
                : options.error
                  ? 'Agent search unavailable. Change the search to retry.'
                  : options.more
                    ? 'More matches. Narrow the search.'
                    : `${options.items.length} matching businesses in scope.`}
            </small>
          )}
        </>
      ) : key ? (
        <>
          <label htmlFor={'authoring-' + key}>
            {key === 'agentClassId' ? 'Known agent class ID' : 'Known aggregator ID'} *
          </label>
          <input
            id={'authoring-' + key}
            required
            disabled={disabled}
            value={String(values[key] ?? '')}
            pattern="[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"
            onChange={(e) => onChange(key, e.target.value)}
          />
        </>
      ) : null}
    </div>
  );
}
