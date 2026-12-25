import './record-picker.css';
import React, { useEffect, useId, useRef, useState } from 'react';

import { ApiClient } from '../services/api-client';
import { plainWords } from '../utils/plain-words';

/**
 * How staff choose a record: by the name, phone number or code they already know. The internal ID
 * is carried to the server but never has to be typed, copied or read.
 *
 * Every kind reads an existing directory with its own permission and scope checks, so a picker can
 * only offer records this person may already see.
 */
export type RecordKind =
  | 'customer'
  | 'agent'
  | 'agentClass'
  | 'aggregator'
  | 'institution'
  | 'staff'
  | 'ledgerAccount'
  | 'limitProfile';

export interface RecordOption {
  id: string;
  title: string;
  detail: string;
}

type Row = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const rowsOf = (response: unknown): Row[] => {
  if (Array.isArray(response)) return response as Row[];
  const wrapped = response as { data?: unknown; items?: unknown } | null;
  const rows = wrapped?.data ?? wrapped?.items;
  return Array.isArray(rows) ? (rows as Row[]) : [];
};
const join = (...parts: string[]) => parts.filter(Boolean).join(' · ');

interface KindDefinition {
  noun: string;
  label: string;
  placeholder: string;
  /** Directories with a server search are asked for matches; short lists are filtered here. */
  search: (term: string) => string;
  local?: boolean;
  one?: (id: string) => string;
  option: (row: Row) => RecordOption;
}

const KINDS: Record<RecordKind, KindDefinition> = {
  customer: {
    noun: 'customer',
    label: 'Customer',
    placeholder: 'Phone number or name',
    search: (term) => `/internal/customers?page=1&limit=8&search=${encodeURIComponent(term)}`,
    one: (id) => `/internal/customers/${encodeURIComponent(id)}`,
    option: (row) => ({
      id: text(row.id),
      title: text(row.displayName) || text(row.legalName) || 'Customer without a name yet',
      detail: join(
        text((row.primaryContact as Row | null)?.maskedValue),
        plainWords(text(row.status)),
      ),
    }),
  },
  agent: {
    noun: 'agent',
    label: 'Agent',
    placeholder: 'Business name, phone number or agent code',
    search: (term) => `/internal/agents?page=1&limit=8&search=${encodeURIComponent(term)}`,
    one: (id) => `/internal/agents/${encodeURIComponent(id)}`,
    option: (row) => ({
      id: text(row.id),
      title: text(row.businessName) || text(row.reference) || 'Agent without a name',
      detail: join(text(row.businessName) ? text(row.reference) : '', plainWords(text(row.status))),
    }),
  },
  agentClass: {
    noun: 'agent class',
    label: 'Agent class',
    placeholder: 'Class name',
    search: () => '/internal/agents/classes',
    local: true,
    option: (row) => ({
      id: text(row.id),
      title: text(row.displayName) || text(row.name) || text(row.code),
      detail: plainWords(text(row.status)),
    }),
  },
  aggregator: {
    noun: 'group head',
    label: 'Group head',
    placeholder: 'Group head’s name',
    search: () => '/internal/aggregators',
    local: true,
    one: (id) => `/internal/aggregators/${encodeURIComponent(id)}`,
    option: (row) => ({
      id: text(row.id),
      title: text(row.businessName) || text(row.name) || text(row.reference),
      detail: join(text(row.reference), plainWords(text(row.status))),
    }),
  },
  institution: {
    noun: 'institution',
    label: 'Institution',
    placeholder: 'Institution name',
    search: () => '/internal/institutions',
    local: true,
    option: (row) => ({
      id: text(row.id),
      title: text(row.displayName) || text(row.legalName) || text(row.name) || text(row.code),
      detail: plainWords(text(row.status)),
    }),
  },
  staff: {
    noun: 'staff member',
    label: 'Staff member',
    placeholder: 'Staff name or email',
    search: (term) =>
      `/internal/workforce/directory?page=1&limit=8&search=${encodeURIComponent(term)}`,
    option: (row) => ({
      id: text(row.principalId),
      title: text(row.displayName) || 'Unnamed staff member',
      detail: (Array.isArray(row.roles) ? (row.roles as Row[]) : [])
        .filter((role) => role.status === 'ACTIVE')
        .map((role) => plainWords(text(role.roleKey)))
        .join(', '),
    }),
  },
  limitProfile: {
    noun: 'set of limits',
    label: 'Set of limits',
    placeholder: 'Name of the limits',
    search: () => '/internal/limit-profiles?page=1&limit=100',
    local: true,
    option: (row) => ({
      id: text(row.code),
      title: text(row.name) || plainWords(text(row.code)),
      detail: row.isActive === false ? 'Not active' : '',
    }),
  },
  ledgerAccount: {
    noun: 'account',
    label: 'Account',
    placeholder: 'Account name or code',
    search: () => '/ledger/accounts',
    local: true,
    option: (row) => ({
      id: text(row.id),
      title: text(row.name) || text(row.code),
      detail: join(text(row.code), text(row.currency)),
    }),
  },
};

const INTERNAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RecordPickerProps {
  kind: RecordKind;
  /** Internal ID of the chosen record, or an empty string. */
  value: string;
  onChange: (id: string, option: RecordOption | null) => void;
  label?: string;
  disabled?: boolean;
  required?: boolean;
  /** Set when the caller already knows the name, so it is shown without another read. */
  selectedLabel?: string;
  id?: string;
}

export const RecordPicker: React.FC<RecordPickerProps> = ({
  kind,
  value,
  onChange,
  label,
  disabled = false,
  required = false,
  selectedLabel,
  id,
}) => {
  const definition = KINDS[kind];
  const generated = useId();
  const inputId = id ?? `record-picker-${generated}`;
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<RecordOption | null>(null);
  const [state, setState] = useState<{ status: 'idle' | 'busy' | 'error'; items: RecordOption[] }>({
    status: 'idle',
    items: [],
  });
  const list = useRef<HTMLUListElement>(null);
  const query = term.trim();
  // Short lists open as soon as the box is pressed; long directories wait for two letters.
  const ready = query.length >= 2 || (definition.local === true && open);

  // A record handed over by another page arrives as an ID; read its name so staff see who it is.
  useEffect(() => {
    if (!value || selectedLabel || chosen?.id === value || !definition.one) return;
    let live = true;
    void Promise.resolve(ApiClient.get<Row>(definition.one(value)))
      .then((row) => {
        if (live && row && text(row.id) === value) setChosen(definition.option(row));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [value, selectedLabel, chosen, definition]);

  useEffect(() => {
    if (value || !ready) {
      setState({ status: 'idle', items: [] });
      return;
    }
    let live = true;
    setState((current) => ({ ...current, status: 'busy' }));
    const timer = window.setTimeout(() => {
      void Promise.resolve(ApiClient.get<unknown>(definition.search(query)))
        .then((response) => {
          if (!live) return;
          let items = rowsOf(response)
            .map(definition.option)
            .filter((item) => item.id && item.title);
          if (definition.local) {
            const wanted = query.toLowerCase();
            items = items.filter((item) =>
              `${item.title} ${item.detail}`.toLowerCase().includes(wanted),
            );
          }
          setState({ status: 'idle', items: items.slice(0, 8) });
        })
        .catch(() => {
          if (live) setState({ status: 'error', items: [] });
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [query, ready, value, definition]);

  const choose = (option: RecordOption) => {
    setOpen(false);
    setChosen(option);
    setTerm('');
    onChange(option.id, option);
  };

  const heading = label ?? definition.label;
  if (value) {
    const known = chosen?.id === value ? chosen : null;
    return (
      <div className="record-picker">
        <span className="record-picker__label">{heading}</span>
        <div className="record-picker__chosen">
          <span>
            <strong>{selectedLabel ?? known?.title ?? `Selected ${definition.noun}`}</strong>
            {known?.detail ? <small>{known.detail}</small> : null}
          </span>
          <button
            type="button"
            disabled={disabled}
            aria-label={`Change ${heading.toLowerCase()}`}
            onClick={() => {
              setChosen(null);
              onChange('', null);
            }}
          >
            Change
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="record-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <label className="record-picker__label" htmlFor={inputId}>
        {heading}
      </label>
      <input
        id={inputId}
        type="search"
        autoComplete="off"
        maxLength={160}
        placeholder={definition.placeholder}
        disabled={disabled}
        required={required}
        value={term}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          const next = event.target.value;
          // Links and older notes may still carry an ID; accept it quietly.
          if (INTERNAL_ID.test(next.trim())) {
            setTerm('');
            onChange(next.trim(), null);
          } else setTerm(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            const [only, another] = state.items;
            if (ready) event.preventDefault();
            if (only && !another) choose(only);
          }
          if (event.key === 'Escape') setOpen(false);
          if (event.key === 'ArrowDown' && state.items.length > 0) {
            event.preventDefault();
            list.current?.querySelector('button')?.focus();
          }
        }}
      />
      {ready ? (
        <div className="record-picker__results">
          {state.status === 'busy' ? (
            <p role="status">Searching…</p>
          ) : state.status === 'error' ? (
            <p role="alert">The search did not work. Try again.</p>
          ) : state.items.length === 0 ? (
            <p role="status">No {definition.noun} found. Check the spelling or number.</p>
          ) : (
            <ul ref={list} aria-label={`Matching ${definition.noun}s`}>
              {state.items.map((item) => (
                <li key={item.id}>
                  <button type="button" disabled={disabled} onClick={() => choose(item)}>
                    <strong>{item.title}</strong>
                    {item.detail ? <small>{item.detail}</small> : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
};
