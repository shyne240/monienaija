import React from 'react';
import { FeeClocks, feeRef } from './FeeTerms';
import { lagosDateTime } from '../utils/display-time';

export interface AppliedFeeItem {
  id: string;
  version: number;
  reason?: string;
  consumedAt: string | null;
  terms: {
    product: string | null;
    customerClass: string | null;
    allCustomerClasses: boolean;
    institution: string | null;
    allInstitutions: boolean;
    effectiveFrom: string | null;
  } | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

export function AppliedFeeCard({ item }: { item: AppliedFeeItem }) {
  const safeItem: Record<string, unknown> = isRecord(item) ? item : {};
  const t = isRecord(safeItem.terms) ? safeItem.terms : null;
  const unavailable = 'Name unavailable with your current access';
  const id = text(safeItem.id);
  const version =
    Number.isSafeInteger(safeItem.version) && Number(safeItem.version) >= 1
      ? Number(safeItem.version)
      : null;
  const reason = text(safeItem.reason);
  const consumedAt = text(safeItem.consumedAt);
  const consumedValid = consumedAt !== null && Number.isFinite(Date.parse(consumedAt));
  const target = (all: unknown, name: unknown, wildcard: string): string => {
    if (all === true) return wildcard;
    if (all !== false && all != null) return 'Target could not be verified';
    return text(name) ?? unavailable;
  };
  const effectiveFrom = t ? text(t.effectiveFrom) : null;
  return (
    <article
      className="fee-applied-card"
      aria-label="Applied fee proposal"
      {...(id ? { 'data-approval-id': id } : {})}
    >
      <header>
        <strong>Create fee rule</strong>
        <span>
          {version === null
            ? 'Applied · proposal version unavailable'
            : `Applied · proposal v${version}`}
        </span>
      </header>
      {t ? (
        <dl aria-label="Applied fee terms">
          <div>
            <dt>Product</dt>
            <dd>{text(t.product) ?? unavailable}</dd>
          </div>
          <div>
            <dt>Customer class</dt>
            <dd>{target(t.allCustomerClasses, t.customerClass, 'All customer classes')}</dd>
          </div>
          <div>
            <dt>Institution</dt>
            <dd>{target(t.allInstitutions, t.institution, 'All institutions')}</dd>
          </div>
          <div>
            <dt>Effective from · inclusive</dt>
            <dd>
              {effectiveFrom ? (
                <FeeClocks instant={effectiveFrom} />
              ) : t.effectiveFrom == null || t.effectiveFrom === '' ? (
                'Start date unavailable'
              ) : (
                'Invalid schedule — check the stored value'
              )}
            </dd>
          </div>
        </dl>
      ) : (
        <p>Fee terms are unavailable for review in this session.</p>
      )}
      {reason && <p>{reason}</p>}
      <footer>
        {id ? (
          <a href={feeRef('proposal', id)} target="_blank" rel="noreferrer">
            Open fee proposal
          </a>
        ) : (
          <span>Fee proposal link unavailable</span>
        )}
        {consumedValid ? (
          <small>Applied {lagosDateTime(consumedAt)}</small>
        ) : safeItem.consumedAt != null && safeItem.consumedAt !== '' ? (
          <small>Applied time could not be verified</small>
        ) : null}
      </footer>
    </article>
  );
}
