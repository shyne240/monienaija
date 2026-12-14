import React from 'react';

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
}) => (
  <div className="cm-mobile-overview" data-testid="c360-mobile-overview">
    <article className="cm-card" aria-label="Next servicing task">
      <div className="cm-card-heading">
        <div>
          <h2>Next servicing task</h2>
        </div>
      </div>
      <p className="cm-policy-note cm-policy-note--warning" role="note">
        <strong>{nextServicingTitle}</strong>
        <br />
        {nextServicingDetail}
      </p>
      {showReviewEnrolment && (
        <button className="cm-button cm-button-secondary cm-mobile-block-button" type="button" onClick={onReviewEnrolment}>
          Review enrolment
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
          <dd>{customerType}</dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>{phoneLine}</dd>
        </div>
        <div>
          <dt>Readiness</dt>
          <dd>{readinessLine}</dd>
        </div>
      </dl>
    </article>

    <article className="cm-card" aria-label="NGN wallet">
      <div className="cm-card-heading">
        <div>
          <h2>{walletCurrency ? `${walletCurrency} wallet` : 'Wallet'}</h2>
        </div>
      </div>
      <dl className="cm-detail-grid cm-profile-rows">
        <div>
          <dt>Ledger balance</dt>
          <dd>{walletBalance}</dd>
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
      {latestTransaction ? (
        <dl className="cm-detail-grid cm-profile-rows">
          <div>
            <dt>Latest transfer</dt>
            <dd>{latestTransaction.amount}</dd>
          </div>
          <div>
            <dt>State</dt>
            <dd>
              {latestTransaction.state} · {latestTransaction.type}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="cm-muted">{transactionsNote ?? 'No recent transactions are available.'}</p>
      )}
    </article>
  </div>
);
