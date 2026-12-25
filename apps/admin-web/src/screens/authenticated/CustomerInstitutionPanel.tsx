import React, { useCallback, useEffect, useRef, useState } from 'react';

import './customer-institution.css';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';
import { InstitutionAdminApi, type CustomerEnrolment } from '../../services/institution-admin-api';
import { lagosDateTime } from '../../utils/display-time';

/**
 * ARENA 24 — C08 Customer institution relationships.
 *
 * The approved frame's operative rules, in the frame's own words:
 *   - "An active enrolment does not itself make the customer financially eligible." — so the
 *     enrolement STATUS and the FINANCIAL ELIGIBILITY are shown as two independent columns and
 *     never merged into one verdict badge.
 *   - "Institution relationships attach to the existing customer. Never register a duplicate to add
 *     a relationship." — carried as the standing note, so an operator opening this tab is told the
 *     relationship belongs to THIS customer record.
 *
 * Read-only. The enrolment request/execute writes require a maker-checker approval and are owned
 * by the institution workspace; they are not offered here because this tab is a customer record
 * view, not an approval surface.
 */
interface CustomerInstitutionPanelProps {
  customerId: string;
  /**
   * C08 — the frame's "Manage enrolment" action hands off to the institution workspace's
   * Customer enrolments tab. Optional: without a navigation handler the action is omitted rather
   * than rendered as a dead button.
   */
  onManageEnrolment?: (institutionId: string) => void;
}

function loadErrorText(error: unknown): string {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = Number((error as { status?: unknown }).status);
    if (status === 401) return 'Your session has expired. Sign in again to continue.';
    if (status === 403)
      return 'Reading this customer’s institution relationships requires the institution enrolment view grant.';
    if (status === 404)
      return 'No institution relationships are available in your institution scope.';
  }
  return 'The customer’s institution relationships could not be loaded. Try again.';
}

function label(value: string): string {
  return value
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function relationshipChipClass(status: string): string {
  if (status === 'ACTIVE') return 'cm-status cm-status-active';
  if (status === 'SUSPENDED' || status === 'CLOSED') return 'cm-status cm-status-suspended';
  return 'cm-status cm-status-draft';
}

function eligibilityChipClass(eligibility: string): string {
  if (eligibility === 'ELIGIBLE') return 'cm-status cm-status-active';
  if (eligibility === 'RESTRICTED') return 'cm-status cm-status-suspended';
  return 'cm-status cm-status-draft';
}

export const CustomerInstitutionPanel: React.FC<CustomerInstitutionPanelProps> = ({
  customerId,
  onManageEnrolment,
}) => {
  const generation = useRef(0);
  const [enrolments, setEnrolments] = useState<CustomerEnrolment[] | null>(null);
  const [institutionNames, setInstitutionNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError('');
    setErrorStatus(null);
    // Never let a previous customer's rows or institution names label this read.
    setEnrolments(null);
    setInstitutionNames({});
    try {
      const rows = await InstitutionAdminApi.customerEnrolments(customerId);
      if (current !== generation.current) return;
      if (
        !Array.isArray(rows) ||
        rows.some(
          (row) =>
            !row ||
            typeof row.id !== 'string' ||
            !row.id ||
            row.customerId !== customerId ||
            typeof row.institutionId !== 'string' ||
            !row.institutionId ||
            typeof row.status !== 'string' ||
            !row.status ||
            typeof row.financialEligibility !== 'string' ||
            !row.financialEligibility,
        )
      ) {
        throw new Error('The institution relationship read was not in the expected shape.');
      }
      setEnrolments(rows);
      // Institution display names are a separate, optional read: the enrolment contract carries
      // only the institution id. A refusal (e.g. a viewer without institution.view) falls back to
      // the id rather than hiding the relationship.
      if (rows.length > 0 && typeof InstitutionAdminApi.listInstitutions === 'function') {
        try {
          const institutions = await InstitutionAdminApi.listInstitutions();
          if (current !== generation.current) return;
          if (!Array.isArray(institutions)) throw new Error('Institution list unavailable.');
          const names: Record<string, string> = {};
          for (const institution of institutions) {
            names[institution.id] =
              institution.displayName?.trim() || institution.legalName?.trim() || institution.code;
          }
          setInstitutionNames(names);
        } catch {
          if (current === generation.current) setInstitutionNames({});
        }
      }
    } catch (loadError) {
      if (current === generation.current) {
        setError(loadErrorText(loadError));
        const status =
          loadError && typeof loadError === 'object' && 'status' in loadError
            ? Number((loadError as { status?: unknown }).status)
            : NaN;
        setErrorStatus(Number.isFinite(status) ? status : null);
      }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [customerId]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  return (
    <section
      className="cm-card cm-card-wide cm-institution-panel"
      aria-label="Customer institution relationships"
      data-testid="customer-institution-panel"
    >
      <div className="cm-card-heading">
        <div>
          <p className="cm-eyebrow">INSTITUTIONS</p>
          <h2>Institution enrolments</h2>
        </div>
        <button
          type="button"
          className="cm-button cm-button-secondary"
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <p className="cm-muted">
        An active enrolment does not itself make the customer financially eligible.
      </p>

      {loading ? (
        <LoadingState label="Loading institution relationships…" rows={3} />
      ) : error ? (
        errorStatus === 403 ? (
          <DeniedState title="Institution relationships are not available" description={error} />
        ) : (
          <ErrorState
            title="Institution relationships could not be loaded"
            description={error}
            onRetry={() => void load()}
            retryLabel="Reload institution relationships"
          />
        )
      ) : !enrolments || enrolments.length === 0 ? (
        <EmptyState
          title="No institution enrolments are recorded for this customer"
          description="The institution relationship read completed successfully. Institution relationships attach to the existing customer — never register a duplicate to add one."
        />
      ) : (
        <table className="cm-institution-panel__table">
          <thead>
            <tr>
              <th scope="col">Institution</th>
              <th scope="col">Relationship</th>
              <th scope="col">Financial eligibility</th>
              {onManageEnrolment && (
                <th scope="col">
                  <span className="cm-visually-hidden">Action</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {enrolments.map((item) => (
              <tr key={item.id}>
                <td>
                  <strong className="cm-institution-panel__name">
                    {institutionNames[item.institutionId] ?? 'Institution name not loaded'}
                  </strong>
                  <code>{item.institutionId}</code>
                  {item.statusReason && (
                    <span className="cm-secondary-line">Reason: {item.statusReason}</span>
                  )}
                  <span className="cm-secondary-line">
                    Effective from{' '}
                    {item.effectiveFrom ? lagosDateTime(item.effectiveFrom) : 'not recorded'}
                  </span>
                </td>
                <td>
                  <span className={relationshipChipClass(item.status)}>{label(item.status)}</span>
                </td>
                <td>
                  <span className={eligibilityChipClass(item.financialEligibility)}>
                    {label(item.financialEligibility)}
                  </span>
                </td>
                {onManageEnrolment && (
                  <td className="cm-institution-panel__action">
                    <button
                      type="button"
                      className="cm-button cm-button-secondary"
                      onClick={() => onManageEnrolment(item.institutionId)}
                    >
                      Manage enrolment
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="cm-policy-note" role="note">
        <strong>One customer identity.</strong> Institution relationships attach to the existing
        customer. Never register a duplicate to add a relationship.
      </p>
    </section>
  );
};
