import React from 'react';
import './customer-tier3-readiness.css';

interface CustomerTier3ReadinessPanelProps {
  customerType: string;
  customerStatus: string;
  phoneVerified: boolean | null;
  kycLevel: string;
  kycStatus: string;
  financialEligibility: string | null;
  signalsLoading?: boolean;
}

const verifiedText = (value: unknown, fallback = 'Unavailable'): string =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback;

function labelForSignal(value: boolean | null): string {
  if (value === true) return 'Verified primary phone';
  if (value === false) return 'Not verified';
  return 'Unavailable';
}

interface Signal {
  label: string;
  value: string;
  explanation: string;
}
const SignalList: React.FC<{ signals: Signal[] }> = ({ signals }) => (
  <dl className="cm-tier3-signals">
    {signals.map((signal) => (
      <div className="cm-tier3-signal" key={signal.label}>
        <dt>{signal.label}</dt>
        <dd>
          {signal.value}
          <small>{signal.explanation}</small>
        </dd>
      </div>
    ))}
  </dl>
);

export const CustomerTier3ReadinessPanel: React.FC<CustomerTier3ReadinessPanelProps> = ({
  customerType,
  customerStatus,
  phoneVerified,
  kycLevel,
  kycStatus,
  financialEligibility,
  signalsLoading = false,
}) => {
  const accountSignals: Signal[] = [
    {
      label: 'Account',
      value: verifiedText(customerStatus),
      explanation: 'This is the account status. The phone is confirmed separately.',
    },
    {
      label: 'Phone',
      value: signalsLoading === true ? 'Loading…' : labelForSignal(phoneVerified),
      explanation: 'The customer confirms their phone with a code.',
    },
    {
      label: 'KYC level',
      value: `${verifiedText(kycLevel)} · ${verifiedText(kycStatus)}`,
      explanation: 'The level this customer has now.',
    },
    {
      label: 'Can send money',
      value: signalsLoading === true ? 'Loading…' : verifiedText(financialEligibility, 'Not known'),
      explanation: 'This is separate from the KYC level.',
    },
  ];
  const reviewSignals: Signal[] = [
    {
      label: 'BVN and NIN',
      value: 'Not checked yet',
      explanation: 'Saving an ID number does not prove it is correct.',
    },
    {
      label: 'Address papers',
      value: 'Not set up',
      explanation: 'Checking papers is not switched on yet.',
    },
    {
      label: 'Home visit',
      value: 'Not set up',
      explanation: 'Home visits are not switched on yet.',
    },
    {
      label: 'Change of level',
      value: 'No action',
      explanation: `Customer type: ${verifiedText(customerType)}. This does not change their level or open the account.`,
    },
  ];
  return (
    <article className="cm-card cm-card-wide cm-tier3" aria-labelledby="cm-tier3-readiness-title">
      <div className="cm-card-heading cm-tier3__heading">
        <div>
          <p className="cm-eyebrow">KYC LEVEL 3</p>
          <h2 id="cm-tier3-readiness-title">What Level 3 needs</h2>
        </div>
        <span className="cm-status cm-status-draft">Not decided</span>
      </div>
      <div className="cm-tier3__boundary" role="note">
        <strong>For information only</strong>
        <p>KYC levels cannot be changed from here.</p>
      </div>
      <div className="cm-tier3__groups">
        <section aria-labelledby="cm-tier3-account-title" className="cm-tier3__group">
          <div className="cm-tier3__group-heading">
            <div>
              <p className="cm-tier3__eyebrow">THIS CUSTOMER</p>
              <h3 id="cm-tier3-account-title">What we know now</h3>
            </div>
          </div>
          <p className="cm-tier3__description">These do not raise the level by themselves.</p>
          <SignalList signals={accountSignals} />
        </section>
        <section aria-labelledby="cm-tier3-review-title" className="cm-tier3__group">
          <div className="cm-tier3__group-heading">
            <div>
              <p className="cm-tier3__eyebrow">CHECKS</p>
              <h3 id="cm-tier3-review-title">Checks for Level 3</h3>
            </div>
            <span>Not switched on</span>
          </div>
          <p className="cm-tier3__description">Adding a paper does not mean it has been checked.</p>
          <SignalList signals={reviewSignals} />
        </section>
      </div>
      <p className="cm-tier3__footer">
        Level 3 starts working when address checks are switched on.
      </p>
    </article>
  );
};
