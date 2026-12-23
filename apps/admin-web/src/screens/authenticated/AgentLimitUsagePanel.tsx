import React, { useEffect, useRef, useState } from 'react';
import { ApiClient } from '../../services/api-client';
import {
  DeniedState,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../design-system/workflow-states';

/*
 * P12 — Limit usage & reservations for one Agent. Read-only.
 *
 * Read contracts (verified in src/limit-catalog/limit-operations.controller.ts and
 * limit-diagnostics.service.ts):
 *   GET /internal/limit-usages?principalType=AGENT&principalId=<id>&page&limit
 *   GET /internal/limit-reservations?principalType=AGENT&principalId=<id>&page&limit
 *   Both require limit.view. Reservations report `stale` (RESERVED older than the server threshold).
 *
 * Rules from the approved frame:
 *   - Read-only diagnostics. No remaining balance is derived, and no release action is offered here
 *     (release is PRIVILEGED-only and lives in the recovery boundary, not in this screen).
 *   - A failed read is never shown as an empty list. An absent amount is shown as "Not reported",
 *     never as 0.
 *   - A stale reservation is a diagnostic warning only; stale age is not proof of orphaning.
 */

const PAGE_SIZE = 25;

type Page<T> = { rows: T[]; total: number; totalPages: number; page: number };
type UsageRow = Record<string, any>;
type ReservationRow = Record<string, any>;

const errorText = (err: any) =>
  typeof err?.message === 'string' ? err.message : 'Request failed.';

const toPage = (value: any, page: number): Page<any> => {
  // A malformed page is an unverified read, never an empty/zero result.
  if (
    !value ||
    !Array.isArray(value.data) ||
    !Number.isSafeInteger(value.total) ||
    value.total < value.data.length ||
    !Number.isSafeInteger(value.totalPages) ||
    value.totalPages < 1 ||
    value.page !== page ||
    value.data.some((row: any) => !row || typeof row.id !== 'string' || !row.id) ||
    (value.total > 0 && value.data.length === 0)
  )
    throw new Error('Limit diagnostics returned an invalid or mismatched response.');
  return { rows: value.data, total: value.total, totalPages: value.totalPages, page: value.page };
};

const minor = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return 'Not reported';
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toLocaleString('en-NG')} minor units` : 'Not reported';
};

const text = (value: unknown): string =>
  value === null || value === undefined || value === '' ? 'Not reported' : String(value);

type LoadState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ok'; data: Page<T> };

export const AgentLimitUsagePanel: React.FC<{ agentId: string; canRead: boolean }> = ({
  agentId,
  canRead,
}) => {
  const [usage, setUsage] = useState<LoadState<UsageRow>>({ status: 'loading' });
  const [reservations, setReservations] = useState<LoadState<ReservationRow>>({
    status: 'loading',
  });
  const [staleThreshold, setStaleThreshold] = useState<number | null>(null);
  const [usagePage, setUsagePage] = useState(1);
  const [reservationPage, setReservationPage] = useState(1);
  const generation = useRef({ usage: 0, reservation: 0 });

  const loadUsage = async (page: number) => {
    const id = ++generation.current.usage;
    setUsage({ status: 'loading' });
    try {
      const response = await ApiClient.get(
        `/internal/limit-usages?principalType=AGENT&principalId=${encodeURIComponent(agentId)}&page=${page}&limit=${PAGE_SIZE}`,
      );
      if (id !== generation.current.usage) return;
      setUsage({ status: 'ok', data: toPage(response, page) });
      setUsagePage(page);
    } catch (err: any) {
      if (id !== generation.current.usage) return;
      setUsage({ status: 'error', message: errorText(err) });
    }
  };

  const loadReservations = async (page: number) => {
    const id = ++generation.current.reservation;
    setStaleThreshold(null);
    setReservations({ status: 'loading' });
    try {
      const response: any = await ApiClient.get(
        `/internal/limit-reservations?principalType=AGENT&principalId=${encodeURIComponent(agentId)}&page=${page}&limit=${PAGE_SIZE}`,
      );
      if (id !== generation.current.reservation) return;
      if (typeof response?.staleThresholdMinutes === 'number')
        setStaleThreshold(response.staleThresholdMinutes);
      setReservations({ status: 'ok', data: toPage(response, page) });
      setReservationPage(page);
    } catch (err: any) {
      if (id !== generation.current.reservation) return;
      setReservations({ status: 'error', message: errorText(err) });
    }
  };

  useEffect(() => {
    if (!canRead) return;
    void loadUsage(1);
    void loadReservations(1);
    // Reload when the Agent changes; the generation counters discard superseded responses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, canRead]);

  if (!canRead) {
    return (
      <section aria-label="Usage and reservations" style={panel}>
        <DeniedState
          title="Usage and reservations are not available"
          description="Reading usage and reservations requires limit.view. Nothing has been loaded."
          requiredFunction="limit.view"
        />
      </section>
    );
  }

  return (
    <section aria-label="Usage and reservations" style={panel} data-testid="agent-usage-panel">
      <p style={eyebrow}>READ-ONLY DIAGNOSTICS</p>
      <h3 style={heading}>Usage and reservations</h3>
      <p style={muted}>
        Recorded usage and reserved amounts for this Agent. These are diagnostics, not a remaining
        balance. No release action is offered here.
      </p>

      <h4 style={subheading}>Recorded usage</h4>
      {usage.status === 'loading' ? (
        <div data-testid="agent-usage-loading">
          <LoadingState label="Loading recorded usage…" rows={3} />
        </div>
      ) : usage.status === 'error' ? (
        <div data-testid="agent-usage-error">
          <ErrorState
            title="Usage could not be read"
            description={`${usage.message}. Missing values are not shown as zero.`}
            onRetry={() => void loadUsage(usagePage)}
            retryLabel="Reload usage"
          />
        </div>
      ) : usage.data.total === 0 ? (
        <div data-testid="agent-usage-empty">
          <EmptyState
            title="No usage rows are recorded for this Agent."
            description="This is a successful read with no records; it is not a zero balance."
            appliedFilters={[`Agent: ${agentId}`]}
          />
        </div>
      ) : (
        <>
          <div style={tableWrap}>
            <table style={table} aria-label="Recorded usage rows" data-testid="agent-usage-table">
              <thead>
                <tr>
                  <th>Profile</th>
                  <th>Product</th>
                  <th>Dimension</th>
                  <th>Window</th>
                  <th>Used</th>
                  <th>Reserved</th>
                </tr>
              </thead>
              <tbody>
                {usage.data.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{text(row.limitProfileCode)}</td>
                    <td>{text(row.product)}</td>
                    <td>{text(row.dimension)}</td>
                    <td>
                      {text(row.windowType)} {text(row.windowKey)}
                    </td>
                    <td>{minor(row.usedAmountMinor)}</td>
                    <td>{minor(row.reservedAmountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            label="usage"
            page={usagePage}
            totalPages={usage.data.totalPages}
            onPrev={() => loadUsage(usagePage - 1)}
            onNext={() => loadUsage(usagePage + 1)}
          />
        </>
      )}

      <h4 style={subheading}>Reservations</h4>
      {reservations.status === 'loading' ? (
        <div data-testid="agent-reservations-loading">
          <LoadingState label="Loading reservations…" rows={3} />
        </div>
      ) : reservations.status === 'error' ? (
        <div data-testid="agent-reservations-error">
          <ErrorState
            title="Reservations could not be read"
            description={`${reservations.message}. Missing values are not shown as zero.`}
            onRetry={() => void loadReservations(reservationPage)}
            retryLabel="Reload reservations"
          />
        </div>
      ) : reservations.data.total === 0 ? (
        <div data-testid="agent-reservations-empty">
          <EmptyState
            title="No reservations are recorded for this Agent."
            description="The reservations read completed successfully and returned no records."
            appliedFilters={[`Agent: ${agentId}`]}
          />
        </div>
      ) : (
        <>
          <div style={tableWrap}>
            <table style={table} aria-label="Reservations" data-testid="agent-reservations-table">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Product</th>
                  <th>Window</th>
                  <th>Amount</th>
                  <th>Reserved at</th>
                  <th>Diagnostic</th>
                </tr>
              </thead>
              <tbody>
                {reservations.data.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{text(row.status)}</td>
                    <td>{text(row.product)}</td>
                    <td>
                      {text(row.windowType)} {text(row.windowKey)}
                    </td>
                    <td>{minor(row.amountMinor)}</td>
                    <td>{text(row.reservedAt)}</td>
                    <td>
                      {row.stale === true ? (
                        <span role="note" data-testid="agent-reservation-stale">
                          Stale candidate: RESERVED for longer than {staleThreshold ?? 'the'}{' '}
                          minutes. Diagnostic only; age alone is not proof that the reservation is
                          orphaned. No action is taken here.
                        </span>
                      ) : (
                        'Not flagged'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            label="reservations"
            page={reservationPage}
            totalPages={reservations.data.totalPages}
            onPrev={() => loadReservations(reservationPage - 1)}
            onNext={() => loadReservations(reservationPage + 1)}
          />
        </>
      )}

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button
          type="button"
          style={btn}
          onClick={() => {
            void loadUsage(usagePage);
            void loadReservations(reservationPage);
          }}
        >
          Refresh diagnostics
        </button>
      </div>
    </section>
  );
};

const Pager: React.FC<{
  label: string;
  page: number;
  totalPages: number;
  onPrev: () => void;
  onNext: () => void;
}> = ({ label, page, totalPages, onPrev, onNext }) => (
  <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
    <button
      type="button"
      style={btn}
      disabled={page <= 1}
      onClick={onPrev}
      aria-label={`Previous ${label} page`}
    >
      Previous
    </button>
    <span style={muted}>
      Page {page} of {totalPages}
    </span>
    <button
      type="button"
      style={btn}
      disabled={page >= totalPages}
      onClick={onNext}
      aria-label={`Next ${label} page`}
    >
      Next
    </button>
  </div>
);

const panel: React.CSSProperties = {
  marginTop: 16,
  padding: 16,
  border: '1px solid #d6e3dc',
  borderRadius: 8,
  background: '#fff',
  display: 'grid',
  gap: 8,
};
const eyebrow: React.CSSProperties = {
  margin: 0,
  fontSize: 11,
  fontWeight: 700,
  color: '#5b7166',
  letterSpacing: 0.6,
};
const heading: React.CSSProperties = { margin: 0, fontSize: 18, color: '#16372b' };
const subheading: React.CSSProperties = { margin: '12px 0 4px', fontSize: 14, color: '#16372b' };
const muted: React.CSSProperties = { margin: 0, fontSize: 13, color: '#4f675c' };
const tableWrap: React.CSSProperties = { overflowX: 'auto' };
const table: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: 13 };
const btn: React.CSSProperties = {
  padding: '6px 12px',
  border: '1px solid #9bb3a7',
  borderRadius: 6,
  background: '#fff',
  color: '#16372b',
  cursor: 'pointer',
};
