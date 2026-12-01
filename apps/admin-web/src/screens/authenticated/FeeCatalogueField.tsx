import React, { useEffect, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';

const specs = {
  productCode: ['Product', 'product.view', '/internal/products'],
  customerClassCode: ['Customer class', 'customer.view', '/internal/customer-classes'],
  agentClassId: ['Agent class', 'agent.view', '/internal/agents/classes'],
  institutionId: ['Institution', 'institution.view', '/internal/institutions'],
} as const;
export type FeeLookup = keyof typeof specs;
export const isFeeLookup = (key: string): key is FeeLookup =>
  Object.prototype.hasOwnProperty.call(specs, key);
type Option = { value: string; label: string };
type Row = Record<string, unknown>;
async function choices(field: FeeLookup, active: () => boolean): Promise<Option[]> {
  const path = specs[field][2];
  let rows: Row[] = [];
  if (field === 'productCode') {
    for (let page = 1; active(); page++) {
      const result = await ApiClient.get<{ data: Row[]; page: number; hasNextPage: boolean }>(
        `${path}?page=${page}&limit=100`,
      );
      if (
        result.page !== page ||
        typeof result.hasNextPage !== 'boolean' ||
        !Array.isArray(result.data) ||
        (!result.data.length && result.hasNextPage)
      )
        throw new Error('Invalid product catalogue page.');
      rows.push(...result.data);
      if (!result.hasNextPage) break;
    }
  } else rows = await ApiClient.get<Row[]>(path);
  if (!Array.isArray(rows)) throw new Error('Invalid catalogue response.');
  return rows
    .filter((r) =>
      field === 'customerClassCode'
        ? r.enabled === true &&
          r.status === 'ACTIVE' &&
          r.configurationStatus === 'CONFIGURED' &&
          r.deletedAt == null
        : field !== 'agentClassId' || r.isActive === true,
    )
    .map((r) => {
      const value = field === 'productCode' || field === 'customerClassCode' ? r.code : r.id;
      const name = field === 'institutionId' ? r.displayName || r.legalName : r.name;
      if (typeof value !== 'string' || !value || typeof name !== 'string' || !name)
        throw new Error('Incomplete catalogue entry.');
      return { value, label: `${name} · ${r.reference || r.code || value}` };
    });
}

export function FeeCatalogueField({
  field,
  value,
  disabled,
  onChange,
}: {
  field: FeeLookup;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  const principal = useAuthStore((s) => s.principal);
  const [label, grant] = specs[field];
  const entitled = principal?.scopes.includes(grant) === true;
  const [options, setOptions] = useState<Option[] | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setOptions(null);
    setError('');
    if (entitled)
      choices(field, () => active)
        .then((result) => {
          if (active) setOptions(result);
        })
        .catch(() => {
          if (active) setError(`${label} choices could not be loaded for this session.`);
        });
    return () => {
      active = false;
    };
  }, [field, entitled, principal?.sessionId, attempt, label]);
  const id = `authoring-${field}`;
  const knownCode = !entitled && (field === 'customerClassCode' || field === 'productCode');
  return (
    <div className="commercial-authoring__field">
      <label htmlFor={id}>
        {label}
        {knownCode ? ' code' : ''}
        {field === 'productCode' ? ' *' : ''}
      </label>
      {knownCode ? (
        <input
          id={id}
          value={value}
          required={field === 'productCode'}
          disabled={disabled}
          maxLength={80}
          pattern="[A-Z0-9_]{3,80}"
          title="Business code: 3–80 letters, numbers or underscores"
          onChange={(e) => onChange(e.target.value.toUpperCase())}
        />
      ) : (
        <select
          id={id}
          value={value}
          required={field === 'productCode'}
          disabled={disabled || !entitled || options === null}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">
            {field === 'productCode' ? 'Choose a product' : 'Any (untargeted)'}
          </option>
          {options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
      {!entitled ? (
        <small>
          {knownCode
            ? `Name lookup needs ${grant}. Use a known business code.`
            : `No ${label.toLowerCase()} lookup grant. No target selected.`}
        </small>
      ) : error ? (
        <small role="alert">
          {error}{' '}
          <button type="button" onClick={() => retry((n) => n + 1)}>
            Retry lookup
          </button>
        </small>
      ) : options === null ? (
        <small>Loading choices…</small>
      ) : options.length === 0 ? (
        <small>No eligible choices in scope.</small>
      ) : null}
    </div>
  );
}
