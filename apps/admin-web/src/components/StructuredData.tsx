import React from 'react';
import { ScrollRegion } from '../design-system/primitives';
import { lagosDateTime } from '../utils/display-time';
import { plainWords } from '../utils/plain-words';
import { shortReference } from '../utils/short-reference';

export type DataRecord = Record<string, unknown>;

export interface StructuredColumn {
  key: string;
  label: string;
  render?: (value: unknown, row: DataRecord) => React.ReactNode;
}

const emptyValue = '—';

export function extractRecords(payload: unknown): DataRecord[] {
  if (Array.isArray(payload)) return payload.map(asRecord);
  if (!payload || typeof payload !== 'object') return [];

  const value = payload as DataRecord;
  for (const key of ['data', 'items', 'rows', 'records', 'results']) {
    if (Array.isArray(value[key])) return (value[key] as unknown[]).map(asRecord);
  }

  // A summary object such as metrics/diagnostics is not a list. Callers that need to show
  // summaries should use StructuredKeyValueList rather than turning the envelope into one row.
  return [];
}

function asRecord(value: unknown): DataRecord {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as DataRecord;
  return { value };
}

export function humanizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\bids?\b/gi, 'number')
    .toLowerCase()
    .replace(/^\w/, (letter) => letter.toUpperCase())
    .replace(/\b(kyc|vat|sms|ngn|nip|bvn|nin)\b/gi, (word) => word.toUpperCase());
}

function formatScalar(key: string, value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === '') return emptyValue;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number')
    return Number.isFinite(value) ? value.toLocaleString() : String(value);

  if (/(?:At|Date|Timestamp)$/i.test(key)) {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return lagosDateTime(date);
  }
  if (/local-admin-credential:/.test(value)) return 'Staff member';
  return shortReference(plainWords(value));
}

function StructuredValue({
  field,
  value,
  depth = 0,
}: {
  field: string;
  value: unknown;
  depth?: number;
}) {
  if (value === null || value === undefined || value === '') return <span>{emptyValue}</span>;
  if (typeof value !== 'object')
    return <span>{formatScalar(field, value as string | number | boolean)}</span>;
  if (depth >= 3) return <span>More details</span>;

  if (Array.isArray(value)) {
    if (value.length === 0) return <span>{emptyValue}</span>;
    return (
      <details>
        <summary>
          {value.length} item{value.length === 1 ? '' : 's'}
        </summary>
        <ul style={styles.valueList}>
          {value.map((item, index) => (
            <li key={index}>
              <StructuredValue field={field} value={item} depth={depth + 1} />
            </li>
          ))}
        </ul>
      </details>
    );
  }

  const record = value as DataRecord;
  return (
    <details>
      <summary>
        {Object.keys(record).length} field{Object.keys(record).length === 1 ? '' : 's'}
      </summary>
      <StructuredKeyValueList data={record} depth={depth + 1} />
    </details>
  );
}

export function StructuredKeyValueList({
  data,
  depth = 0,
}: {
  data: DataRecord | null | undefined;
  depth?: number;
}) {
  const entries = Object.entries(data ?? {});
  if (entries.length === 0) return <p style={styles.empty}>No details available.</p>;
  return (
    <dl style={styles.definitionList}>
      {entries.map(([key, value]) => (
        <React.Fragment key={key}>
          <dt style={styles.term}>{humanizeKey(key)}</dt>
          <dd style={styles.description}>
            <StructuredValue field={key} value={value} depth={depth} />
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

export function StructuredRecordTable({
  rows,
  columns,
  emptyMessage = 'Nothing here.',
  showDetails = true,
  onViewDetails,
  fitWidth = false,
  rowActions,
}: {
  rows: DataRecord[];
  columns: StructuredColumn[];
  emptyMessage?: string;
  showDetails?: boolean;
  onViewDetails?: (row: DataRecord) => void;
  /** Fit the table to its container and wrap long values instead of scrolling horizontally. */
  fitWidth?: boolean;
  /** Extra per-row actions rendered beside View details. */
  rowActions?: (
    row: DataRecord,
  ) => Array<{ label: string; ariaLabel: string; onAction: () => void }>;
}) {
  const wrapStyle: React.CSSProperties = fitWidth
    ? { ...styles.tableWrap, width: '100%' }
    : styles.tableWrap;
  const cellStyle: React.CSSProperties = fitWidth
    ? { ...styles.cell, overflowWrap: 'anywhere', whiteSpace: 'normal' }
    : styles.cell;
  if (rows.length === 0) return <p style={styles.empty}>{emptyMessage}</p>;

  return (
    <ScrollRegion label="Records table" hint="Scroll sideways to see everything.">
      <div style={wrapStyle}>
        <table className="mn-data-table" style={styles.table}>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" style={styles.headerCell}>
                  {column.label}
                </th>
              ))}
              {showDetails && (
                <th scope="col" style={styles.headerCell}>
                  Details
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const rowId = row.id ?? row.code ?? row.reference ?? row.eventKey ?? index;
              return (
                <tr key={String(rowId)}>
                  {columns.map((column) => (
                    <td key={column.key} style={cellStyle}>
                      {column.render ? (
                        column.render(row[column.key], row)
                      ) : (
                        <StructuredValue field={column.key} value={row[column.key]} />
                      )}
                    </td>
                  ))}
                  {showDetails && (
                    <td style={cellStyle}>
                      {onViewDetails ? (
                        <div
                          style={
                            rowActions
                              ? { display: 'grid', gap: 6, justifyItems: 'start' }
                              : undefined
                          }
                        >
                          <button
                            type="button"
                            className="commercial-detail-trigger"
                            onClick={() => onViewDetails(row)}
                          >
                            View details
                          </button>
                          {rowActions?.(row).map((action) => (
                            <button
                              key={action.ariaLabel}
                              type="button"
                              className="commercial-detail-trigger"
                              aria-label={action.ariaLabel}
                              onClick={action.onAction}
                            >
                              {action.label}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <details>
                          <summary>View details</summary>
                          <StructuredKeyValueList data={row} />
                        </details>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </ScrollRegion>
  );
}

const styles: Record<string, React.CSSProperties> = {
  tableWrap: {
    minWidth: '100%',
    width: 'max-content',
    boxSizing: 'border-box',
    background: '#fff',
    border: '1px solid var(--mn-border-subtle, #dde7e2)',
    borderRadius: 8,
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
  headerCell: {
    padding: '10px 12px',
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    textAlign: 'left',
    color: 'var(--mn-text-secondary, #52655f)',
    whiteSpace: 'nowrap',
  },
  cell: {
    padding: '10px 12px',
    borderBottom: '1px solid var(--mn-surface-sunken, #eef3f0)',
    verticalAlign: 'top',
    color: 'var(--mn-text-primary, #132b25)',
  },
  definitionList: {
    display: 'grid',
    gridTemplateColumns: 'minmax(120px, max-content) minmax(0, 1fr)',
    gap: '6px 12px',
    margin: '10px 0 0',
    fontSize: 12,
  },
  term: { fontWeight: 600, color: 'var(--mn-text-secondary, #52655f)' },
  description: { margin: 0, overflowWrap: 'anywhere', color: 'var(--mn-text-primary, #132b25)' },
  valueList: { margin: '6px 0 6px 18px', padding: 0 },
  empty: {
    padding: 16,
    margin: 0,
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 13,
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    borderRadius: 6,
  },
};
