import React, { useCallback, useEffect, useRef, useState } from 'react';

import './customer-institution.css';
import { InstitutionAdminApi, type CustomerEnrolment } from '../../services/institution-admin-api';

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
}

function loadErrorText(error: unknown): string {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = Number((error as { status?: unknown }).status);
    if (status === 401) return 'Your session has expired. Sign in again to continue.';
    if (status === 403) return 'Reading this customer’s institution relationships requires the institution enrolment view grant.';
    if (status === 404) return 'No institution relationships are available in your institution scope.';
  }
  return 'The customer’s institution relationships could not be loaded. Try again.';
}

function label(value: string): string {
  return value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export const CustomerInstitutionPanel: React.FC<CustomerInstitutionPanelProps> = ({ customerId }) => {
  const generation = useRef(0);
  const [enrolments, setEnrolments] = useState<CustomerEnrolment[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setError('');
    try {
      const rows = await InstitutionAdminApi.customerEnrolments(customerId);
      if (current !== generation.current) return;
      setEnrolments(rows);
    } catch (loadError) {
      if (current === generation.current) setError(loadErrorText(loadError));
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
          <h2>Institution relationships</h2>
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
      <p className="cm-muted">An active enrolment does not itself make the customer financially eligible.</p>

      {loading ? (
        <p className="cm-muted" role="status">
          Loading institution relationships…
        </p>
      ) : error ? (
        <div className="cm-error" role="alert">
          {error}
        </div>
      ) : !enrolments || enrolments.length === 0 ? (
        <p className="cm-empty-state">
          No institution enrolments are recorded for this customer. Institution relationships attach
          to the existing customer — never register a duplicate to add one.
        </p>
      ) : (
        <table className="cm-institution-panel__table">
          <thead>
            <tr>
              <th scope="col">Institution</th>
              <th scope="col">Relationship</th>
              <th scope="col">Financial eligibility</th>
              <th scope="col">Reason</th>
              <th scope="col">Effective from</th>
            </tr>
          </thead>
          <tbody>
            {enrolments.map((item) => (
              <tr key={item.id}>
                <td>
                  <code>{item.institutionId}</code>
                </td>
                <td>{label(item.status)}</td>
                <td>{label(item.financialEligibility)}</td>
                <td>{item.statusReason || '—'}</td>
                <td>{item.effectiveFrom ? new Date(item.effectiveFrom).toLocaleString() : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="cm-policy-note">
        <strong>One customer identity.</strong> Institution relationships attach to the existing
        customer. Never register a duplicate to add a relationship.
      </p>
    </section>
  );
};
