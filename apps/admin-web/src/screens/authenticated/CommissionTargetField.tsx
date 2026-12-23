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
              !r ||
              !Array.isArray(r.items) ||
              typeof r.hasMore !== 'boolean' ||
              r.items.some(
                (o) =>
                  !o ||
                  typeof o.id !== 'string' ||
                  !RULE_ID.test(o.id) ||
                  typeof o.name !== 'string' ||
                  !o.name.trim(),
              ) ||
              new Set(r.items.map((o) => o.id)).size !== r.items.length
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
  const safeValues: Record<string, unknown> =
    values && typeof values === 'object' && !Array.isArray(values) ? values : {};
  const safeNames: CommissionNames =
    names && typeof names === 'object' && !Array.isArray(names) ? names : {};
  const recordedTargets = targetKeys.filter(
    (targetKey) => safeValues[targetKey] != null && safeValues[targetKey] !== '',
  );
  const multipleTargets = recordedTargets.length > 1;
  if (immutable)
    return (
      <div className="commercial-authoring__field">
        <strong>Target (fixed at creation)</strong>
        <span>
          {multipleTargets ? 'Target could not be verified' : targetText(safeValues, safeNames)}
        </span>
        {multipleTargets ? (
          <small role="alert">
            More than one target is recorded; the target could not be verified.
          </small>
        ) : null}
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
          const next = (targetKeys as readonly string[]).includes(e.target.value)
            ? (e.target.value as Key)
            : '';
          setKey(next);
          setQuery('');
          setResults(undefined);
          onChange(next, '');
        }}
      >
        <option value="">No specific target</option>
        <option value="agentId">One agent</option>
        <option value="agentClassId">One agent class</option>
        <option value="aggregatorId">One aggregator</option>
      </select>
      {multipleTargets ? (
        <small role="alert">More than one target is recorded; choose one target again.</small>
      ) : null}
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
            value={typeof safeValues.agentId === 'string' ? safeValues.agentId : ''}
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
            {typeof safeValues.agentId === 'string' &&
            safeValues.agentId &&
            !options?.items.some((o) => o.id === safeValues.agentId) ? (
              <option value={safeValues.agentId as string}>
                {typeof safeNames.agent === 'string' && safeNames.agent.trim()
                  ? safeNames.agent
                  : 'Selected agent'}
              </option>
            ) : null}
            {options?.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
                {options.items.filter((x) => x.name === o.name).length > 1 ? ` · ${o.id}` : ''}
              </option>
            ))}
          </select>
          {term.length >= 2 && (
            <small role={options?.error ? 'alert' : 'status'}>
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
            value={typeof safeValues[key] === 'string' ? (safeValues[key] as string) : ''}
            pattern="[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"
            aria-invalid={
              typeof safeValues[key] === 'string' &&
              safeValues[key] !== '' &&
              !RULE_ID.test(safeValues[key] as string)
            }
            onChange={(e) => onChange(key, e.target.value.trim())}
          />
          {typeof safeValues[key] === 'string' &&
          safeValues[key] !== '' &&
          !RULE_ID.test(safeValues[key] as string) ? (
            <small role="alert">
              Enter a valid {key === 'agentClassId' ? 'agent class' : 'aggregator'} ID.
            </small>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
