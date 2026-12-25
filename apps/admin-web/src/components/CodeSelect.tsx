import { useEffect, useState } from 'react';
import { ApiClient } from '../services/api-client';
import { plainWords } from '../utils/plain-words';

interface Choice {
  id: string;
  name: string;
}
const SOURCES = {
  service: '/internal/products?page=1&limit=100',
  customerClass: '/internal/fee-rules/target-options/customer-classes',
} as const;

function choices(kind: keyof typeof SOURCES, response: unknown): Choice[] {
  const wrapped = response as { data?: unknown; items?: unknown } | null;
  const rows = Array.isArray(response) ? response : (wrapped?.data ?? wrapped?.items);
  return (Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [])
    .filter((row) => kind !== 'service' || row.enabled !== false)
    .map((row) => ({ id: String(row.code ?? ''), name: String(row.name ?? row.code ?? '') }))
    .filter((row) => row.id);
}

/** Choose a service or a customer class by its name. The code behind it is never typed. */
export function CodeSelect({
  kind,
  label,
  value,
  onChange,
  emptyLabel,
}: {
  kind: keyof typeof SOURCES;
  label: string;
  value: string;
  onChange: (code: string) => void;
  /** Words for "nothing chosen". Leave out when a choice is needed. */
  emptyLabel?: string;
}) {
  const [rows, setRows] = useState<Choice[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.resolve(ApiClient.get<unknown>(SOURCES[kind]))
      .then((response) => live && setRows(choices(kind, response)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [kind]);
  const known = rows?.some((row) => row.id === value);
  return (
    <label className="commercial-filter-field">
      {label}
      <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
        {emptyLabel ? <option value="">{emptyLabel}</option> : null}
        {value && !known ? <option value={value}>{plainWords(value)}</option> : null}
        {(rows ?? []).map((row) => (
          <option key={row.id} value={row.id}>
            {row.name}
          </option>
        ))}
      </select>
      {failed ? <small>Your role cannot see the full list.</small> : null}
    </label>
  );
}
