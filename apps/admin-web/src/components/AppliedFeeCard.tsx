import React from 'react';
import { FeeClocks, feeRef } from './FeeTerms';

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

export function AppliedFeeCard({ item }: { item: AppliedFeeItem }) {
  const t = item.terms;
  const unavailable = 'Name unavailable with your current access';
  return (
    <article
      className="fee-applied-card"
      aria-label="Applied fee proposal"
      data-approval-id={item.id}
    >
      <header>
        <strong>Create fee rule</strong>
        <span>Applied · proposal v{item.version}</span>
      </header>
      {t ? (
        <dl aria-label="Applied fee terms">
          <div>
            <dt>Product</dt>
            <dd>{t.product || unavailable}</dd>
          </div>
          <div>
            <dt>Customer class</dt>
            <dd>
              {t.allCustomerClasses ? 'All customer classes' : t.customerClass || unavailable}
            </dd>
          </div>
          <div>
            <dt>Institution</dt>
            <dd>{t.allInstitutions ? 'All institutions' : t.institution || unavailable}</dd>
          </div>
          <div>
            <dt>Effective from · inclusive</dt>
            <dd>
              {t.effectiveFrom ? <FeeClocks instant={t.effectiveFrom} /> : 'Start date unavailable'}
            </dd>
          </div>
        </dl>
      ) : (
        <p>Fee terms are unavailable for review in this session.</p>
      )}
      {item.reason && <p>{item.reason}</p>}
      <footer>
        <a href={feeRef('proposal', item.id)} target="_blank" rel="noreferrer">
          Open fee proposal
        </a>
        {item.consumedAt && <small>Applied {new Date(item.consumedAt).toLocaleString()}</small>}
      </footer>
    </article>
  );
}
