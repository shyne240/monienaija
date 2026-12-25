/**
 * Design-system gallery — a development-only route for reviewing shared components.
 *
 * This is not a product screen and is never reachable from the operator shell. It exists because
 * the shared foundation now has a contract that has to be *seen* to be reviewed: eight workflow
 * states, each of which must remain visually and semantically distinct, plus money that must
 * never imply a value it does not have.
 *
 * Reached at `?gallery=1` in a development build only. The guard below is checked at the entry
 * point rather than here, so a production bundle cannot serve it even if the chunk ships.
 */

import React, { useState } from 'react';

import '../design-system/tokens.css';
import './gallery.css';
import { Button, Field, StatusBadge } from '../design-system/primitives';
import { Amount, Instant, Percent } from '../design-system/amount';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
  ResultReceipt,
  StaleConflictState,
  UncertainWriteState,
  UnsavedState,
  UnavailableState,
  ValidationState,
} from '../design-system/workflow-states';

const Frame: React.FC<{ id: string; title: string; note: string; children: React.ReactNode }> = ({
  id,
  title,
  note,
  children,
}) => (
  <section className="gallery-frame" id={id} aria-labelledby={`${id}-title`}>
    <header className="gallery-frame__head">
      <p className="gallery-frame__id">{id}</p>
      <h2 className="gallery-frame__title" id={`${id}-title`}>
        {title}
      </h2>
      <p className="gallery-frame__note">{note}</p>
    </header>
    <div className="gallery-frame__body">{children}</div>
  </section>
);

export const DesignGallery: React.FC = () => {
  const [validationIssues, setValidationIssues] = useState<
    ReadonlyArray<{ field: string; message: string; fieldId?: string }>
  >([]);

  return (
    <div className="gallery mn-gallery">
      <header className="gallery__masthead">
        <p className="gallery__eyebrow">MonieNaija One · internal reference</p>
        <h1 className="gallery__title">Shared foundation gallery</h1>
        <p className="gallery__lead">
          Development-only rendering of the shared workflow states and value primitives. This page
          is not part of the operator shell and is not reachable in a production build. It is here
          so the distinction between an empty read, a failed read and an unconfigured value can be
          inspected side by side rather than argued about in review.
        </p>
      </header>

      <Frame
        id="X01"
        title="Loading"
        note="Selected context is retained and protected actions wait. Skeleton rows reserve the final layout."
      >
        <LoadingState
          label="Loading the customer directory"
          retainedContext={<span>Institution: Irewole Microfinance Bank · Status: Active</span>}
          rows={4}
        />
      </Frame>

      <Frame
        id="X02"
        title="Empty — a successful read that returned nothing"
        note="Only ever rendered after a completed read. Filters are shown so a too-narrow search is not read as missing data."
      >
        <EmptyState
          title="No customers match this search"
          description="The search completed and found no matching records in the institutions you are assigned to."
          appliedFilters={['Status: Active', 'KYC: Verified', 'Search: “ada”']}
          action={
            <Button variant="secondary" size="sm">
              Clear filters
            </Button>
          }
        />
      </Frame>

      <Frame
        id="FAIL"
        title="Failed read — never rendered as empty"
        note="A separate component with its own wording, so an outage cannot be satisfied by an empty state."
      >
        <ErrorState
          description="The customer directory did not respond. No records have been hidden from you; the read did not complete."
          correlationId="req_01J8XK4M2Q"
          onRetry={() => undefined}
        />
      </Frame>

      <Frame
        id="X03"
        title="Denied"
        note="Rendered instead of the restricted content, never alongside it. Names the function so the request is actionable."
      >
        <DeniedState
          requiredFunction="customer.view"
          scopeContext="Your scope is limited to Irewole Microfinance Bank."
          onBack={() => undefined}
        />
      </Frame>

      <Frame
        id="X04"
        title="Validation"
        note="Exact invalid fields, each linking to its control, and confirmation that the draft survived."
      >
        <div className="gallery-stack">
          <Field label="Funding amount (₦)" htmlFor="g-amount" hint="At most two decimal places.">
            <input
              id="g-amount"
              className="mn-input"
              defaultValue="50,000.5"
              aria-describedby="g-amount-hint"
            />
          </Field>
          <Button
            variant="primary"
            size="sm"
            onClick={() =>
              setValidationIssues([
                {
                  field: 'Funding amount',
                  message: 'Enter a naira amount with at most two decimal places.',
                  fieldId: 'g-amount',
                },
                {
                  field: 'Approval reference',
                  message: 'This is required when the request exceeds the maker’s limit.',
                },
              ])
            }
          >
            Submit an invalid form
          </Button>
          <ValidationState issues={validationIssues} />
        </div>
      </Frame>

      <Frame
        id="X05"
        title="Dependency unavailable — not zero"
        note="The state that keeps an unprovisioned value from rendering as ₦0.00 or as unlimited."
      >
        <div className="gallery-stack">
          <UnavailableState
            title="No fee is configured for float funding"
            description="The fee rule registry has no active rule for this product, so no fee can be calculated or previewed."
            dependency="fee_rule: PRODUCT=AGENT_FLOAT_FUNDING → NOT_CONFIGURED"
            blockedAction={
              <Button variant="secondary" size="sm" disabled>
                Preview fee
              </Button>
            }
          />
          <div className="gallery-amounts">
            <p>
              Configured amount: <Amount minorUnits="5000000" currency="NGN" emphasis />
            </p>
            <p>
              Unconfigured amount: <Amount minorUnits={null} currency="NGN" />
            </p>
            <p>
              Rate in basis points: <Percent basisPoints={250} /> · unconfigured:{' '}
              <Percent basisPoints={null} />
            </p>
            <p>
              Effective from: <Instant iso="2026-12-13T14:32:07Z" />
            </p>
          </div>
        </div>
      </Frame>

      <Frame
        id="X06"
        title="Uncertain write"
        note="Offers reconcile only. Re-submitting here is how a single funding request becomes two."
      >
        <UncertainWriteState
          requestReference="fund_req_01J8XM4T7B9K"
          attemptedAction="Agent funding of ₦50,000.00"
          onReconcile={() => undefined}
        />
      </Frame>

      <Frame
        id="X07"
        title="Stale conflict"
        note="Draft retained; the operator must load the current version so any approval matches the stored payload."
      >
        <StaleConflictState
          yourVersion="4"
          currentVersion="5"
          changedFields={['daily_limit', 'effective_from']}
          onReload={() => undefined}
        />
      </Frame>

      <Frame
        id="X08"
        title="Unsaved changes"
        note="A quiet persistent marker beside the record identity, not a modal."
      >
        <div className="gallery-stack">
          <p className="gallery-record-id">
            Customer · MN-0041827 <UnsavedState description="Profile edits not yet saved." />
          </p>
          <p className="gallery-record-id">
            Customer · MN-0041828 <StatusBadge tone="success">Saved</StatusBadge>
          </p>
        </div>
      </Frame>

      <Frame
        id="RESULT"
        title="Saved result — the write receipt"
        note="Carries the durable identifiers needed to reopen the record and verify persistence."
      >
        <ResultReceipt
          title="Funding request submitted"
          description="The request is waiting for an independent checker. No money has moved yet."
          facts={[
            { label: 'Request reference', value: 'fund_req_01J8XM4T7B9K' },
            { label: 'Agent', value: 'Adaeze Okafor · AG-00231' },
            { label: 'Amount', value: <Amount minorUnits="5000000" currency="NGN" /> },
            { label: 'Submitted', value: <Instant iso="2026-12-13T14:32:07Z" /> },
            { label: 'Status', value: <StatusBadge tone="warning">Awaiting approval</StatusBadge> },
          ]}
          actions={
            <>
              <Button variant="primary" size="sm">
                Open the request
              </Button>
              <Button variant="quiet" size="sm">
                Return to the Agent
              </Button>
            </>
          }
        />
      </Frame>
    </div>
  );
};

export default DesignGallery;
