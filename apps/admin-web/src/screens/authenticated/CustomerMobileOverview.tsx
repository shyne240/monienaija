import React from 'react';

import { ErrorState } from '../../design-system/workflow-states';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Approved frame M01 — Customer 360 · mobile (390px) adaptation.
 *
 * The frame is a mobile-specific composition of four cards: Next servicing task, Profile overview,
 * NGN wallet and Activity. It is rendered only below the mobile breakpoint (`.cm-mobile-overview`
 * is display:none above 720px, and the desktop Overview composition is hidden below 720px), and
 * it reuses the values the workspace already read — it never adds a request and never asserts a
 * value the workspace could not read (an unavailable read stays "Unavailable").
 */
export interface CustomerMobileOverviewProps {
  customerType: string;
  customerStatus: string;
  phoneLine: string;
  readinessLine: string;
  nextServicingTitle: string;
  nextServicingDetail: string;
  showReviewEnrolment: boolean;
  onReviewEnrolment: () => void;
  walletCurrency: string | null;
  walletBalance: string;
  latestTransaction: {
    reference: string;
    type: string;
    amount: string;
    state: string;
  } | null;
  transactionsNote: string | null;
  onOpenActivity: () => void;
}

export const CustomerMobileOverview: React.FC<CustomerMobileOverviewProps> = ({
  customerType,
  customerStatus,
  phoneLine,
  readinessLine,
  nextServicingTitle,
  nextServicingDetail,
  showReviewEnrolment,
  onReviewEnrolment,
  walletCurrency,
  walletBalance,
  latestTransaction,
  transactionsNote,
  onOpenActivity,
}) => {
  const currency = text(walletCurrency).toUpperCase();
  const verifiedCurrency = /^[A-Z]{3}$/.test(currency) ? currency : null;
  const transaction =
    latestTransaction &&
    text(latestTransaction.reference) &&
    text(latestTransaction.type) &&
    text(latestTransaction.amount) &&
    text(latestTransaction.state)
      ? latestTransaction
      : null;
  const transactionUnverified = Boolean(latestTransaction) && transaction === null;
  return (
    <div className="cm-mobile-overview" data-testid="c360-mobile-overview">
      <article className="cm-card" aria-label="Next servicing task">
        <div className="cm-card-heading">
          <div>
            <h2>Next servicing task</h2>
          </div>
        </div>
        <p className="cm-policy-note cm-policy-note--warning" role="note">
          <strong>{text(nextServicingTitle) || 'Next servicing task unavailable'}</strong>
          <br />
          {text(nextServicingDetail) || 'The next servicing task could not be verified.'}
        </p>
        {showReviewEnrolment && typeof onReviewEnrolment === 'function' && (
          <button
            className="cm-button cm-button-secondary cm-mobile-block-button"
            type="button"
            onClick={onReviewEnrolment}
          >
            See institution link
          </button>
        )}
      </article>

      <article className="cm-card" aria-label="Profile overview">
        <div className="cm-card-heading">
          <div>
            <h2>Profile overview</h2>
          </div>
        </div>
        <dl className="cm-detail-grid cm-profile-rows">
          <div>
            <dt>Customer type</dt>
            <dd>{text(customerType) || 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{text(customerStatus) || 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Phone</dt>
            <dd>{text(phoneLine) || 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Readiness</dt>
            <dd>{text(readinessLine) || 'Unavailable'}</dd>
          </div>
        </dl>
      </article>

      <article className="cm-card" aria-label="NGN wallet">
        <div className="cm-card-heading">
          <div>
            <h2>{verifiedCurrency ? `${verifiedCurrency} wallet` : 'Wallet'}</h2>
          </div>
        </div>
        <dl className="cm-detail-grid cm-profile-rows">
          <div>
            <dt>Balance in our records</dt>
            <dd>{text(walletBalance) || 'Unavailable'}</dd>
          </div>
        </dl>
      </article>

      <article className="cm-card" aria-label="Activity">
        <div className="cm-card-heading">
          <div>
            <h2>Activity</h2>
          </div>
          <button className="cm-text-button" type="button" onClick={onOpenActivity}>
            View all
          </button>
        </div>
        {transactionUnverified ? (
          <ErrorState description="The latest transaction could not be verified, so no amount or state is shown." />
        ) : transaction ? (
          <dl className="cm-detail-grid cm-profile-rows">
            <div>
              <dt>Latest transfer</dt>
              <dd>{text(transaction.amount)}</dd>
            </div>
            <div>
              <dt>Reference</dt>
              <dd>{text(transaction.reference)}</dd>
            </div>
            <div>
              <dt>State</dt>
              <dd>
                {text(transaction.state)} · {text(transaction.type)}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="cm-muted">
            {text(transactionsNote) || 'No recent transactions are available.'}
          </p>
        )}
      </article>
    </div>
  );
};
