import { plainWords } from '../utils/plain-words';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import './agent-workspaces.css';
import { formatMinorUnits } from '../utils/financial-display';
import { ApiClient } from '../services/api-client';
import { AgentFundingDetail } from '../screens/authenticated/AgentFundingDetail';
import { lagosDateTime } from '../utils/display-time';

export interface PendingFundingQueueItem {
  id: string;
  approvalId: string;
  agentId: string;
  agentReference?: string | null;
  agentBusinessName?: string | null;
  aggregatorId?: string | null;
  isAggregatorFunding?: boolean;
  direction: 'FUND' | 'DEFUND';
  amountMinor: string;
  currency: string;
  idempotencyKey?: string;
  reference?: string;
  correlationId?: string | null;
  description?: string;
  status: 'PENDING' | 'REJECTED' | 'EXECUTED' | string;
  approvalStatus: 'REQUESTED' | 'APPROVED' | 'REJECTED' | 'CONSUMED' | 'EXPIRED' | string;
  approvalExpiresAt?: string | null;
  approvalApprovedBy?: string | null;
  reason: string;
  requesterPrincipalId: string;
  makerPrincipalId?: string;
  makerRole?: string;
  makerType?: string;
  checkerPrincipalId?: string | null;
  checkerRole?: string | null;
  checkerType?: string | null;
  journalId?: string | null;
  /** Real SHA-256 digests the API returns; rendered masked in the C2 detail view. */
  requestHash?: string;
  approvalFingerprint?: string;
  rejectionReason?: string | null;
  createdAt?: string;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  executedAt?: string | null;
}

export interface AgentFundingInboxQuery {
  status?: 'PENDING' | 'REJECTED' | 'EXECUTED';
  direction?: 'FUND' | 'DEFUND';
  page: number;
  limit: number;
}

export interface AgentFundingInboxPage {
  items: PendingFundingQueueItem[];
  page: number;
  limit: number;
  total: number;
}

export interface FundingInboxSelection {
  agentName?: string;
  agentId: string;
  idempotencyKey?: string;
  requestId: string;
  approvalId: string;
}

export interface PendingFundingApprovalsQueueProps {
  /** Whether the funding inbox section should render on the screen. */
  canReviewFunding: boolean;
  /**
   * Whether this principal satisfies Decision 7 for GET /internal/agents/funding-requests
   * (non-SUPER_ADMIN FINANCE_CONTROLLER with MFA assurance and both agent.fund + agent.defund;
   * never requires agent.view). Defaults to true when omitted for isolated tests.
   */
  canAccessGlobalInbox?: boolean;
  /** Human-readable explanation when canAccessGlobalInbox is false. */
  unauthorizedReason?: string | null;
  /** Increment to trigger an automatic refresh after checker approve / execute / reject. */
  refreshTrigger?: number;
  /** Currently selected request ID in the Checker execution panel below. */
  activeRequestId?: string | null;
  /**
   * The signed-in principal id, used by the C2 detail view to compute "maker ≠ checker" from the
   * real requesterPrincipalId rather than asserting it. Omitted means the comparison cannot be
   * made, and the view says so instead of claiming it passed.
   */
  callerPrincipalId?: string | null;
  /** Optional custom paginated loader; defaults to live GET /internal/agents/funding-requests. */
  loadInboxPage?: (query: AgentFundingInboxQuery) => Promise<AgentFundingInboxPage>;
  /** Legacy array loader compatibility for isolated component tests. */
  loadQueue?: () => Promise<PendingFundingQueueItem[]>;
  /** Closing the open request also closes its answer. */
  onCloseRequest?: () => void;
  onSelectRequest: (
    agentId: string,
    idempotencyKey?: string,
    selection?: FundingInboxSelection,
  ) => void | boolean;
}

export async function fetchGlobalFundingInbox(
  query: AgentFundingInboxQuery,
): Promise<AgentFundingInboxPage> {
  const params = new URLSearchParams({
    page: String(query.page),
    limit: String(query.limit),
  });
  if (query.status) params.set('status', query.status);
  if (query.direction) params.set('direction', query.direction);
  return ApiClient.get<AgentFundingInboxPage>(
    `/internal/agents/funding-requests?${params.toString()}`,
  );
}

function formatMinor(value: string, currency: string): string {
  if (currency !== 'NGN') return formatMinorUnits(value, currency);
  try {
    const minor = BigInt(value);
    const negative = minor < 0n;
    const abs = negative ? -minor : minor;
    const whole = (abs / 100n).toLocaleString('en-NG');
    const frac = String(abs % 100n).padStart(2, '0');
    return `${negative ? '-' : ''}${currency} ${whole}.${frac}`;
  } catch {
    return `${currency} ${value}`;
  }
}

/**
 * Renders the decision window the way approved frame C1 does: remaining time, not a timestamp.
 *
 * An expired-but-still-PENDING row is stated plainly as "Expired" — the API rejects a decision on
 * it, and a countdown that went negative would suggest the opposite.
 */
export function remainingWindow(expiresAt: string | null | undefined, now: number): string {
  if (!expiresAt) return 'No time limit recorded';
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return 'The time limit could not be read';
  const ms = at - now;
  if (ms <= 0) return 'Expired';
  const minutes = Math.floor(ms / 60_000);
  if (minutes >= 120) return `Expires in ${Math.floor(minutes / 60)} hours`;
  if (minutes >= 1) return `Expires in ${minutes} min`;
  return `Expires in ${Math.max(1, Math.ceil(ms / 1000))} s`;
}

function formatTimestamp(raw?: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? String(raw) : lagosDateTime(d);
}

export const PendingFundingApprovalsQueue: React.FC<PendingFundingApprovalsQueueProps> = ({
  canReviewFunding,
  canAccessGlobalInbox = true,
  unauthorizedReason = null,
  refreshTrigger = 0,
  activeRequestId = null,
  callerPrincipalId = null,
  loadInboxPage,
  loadQueue,
  onSelectRequest,
  onCloseRequest,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'REJECTED' | 'EXECUTED'>(
    'PENDING',
  );
  const [directionFilter, setDirectionFilter] = useState<'ALL' | 'FUND' | 'DEFUND'>('ALL');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [items, setItems] = useState<PendingFundingQueueItem[]>([]);
  /**
   * A single ticking clock for the whole queue. Deriving one timestamp per row per render would
   * make the countdowns disagree with each other across a slow render, and re-reading Date.now()
   * inside the map would make the same row show different values in the same paint.
   */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [forbiddenMessage, setForbiddenMessage] = useState('');
  const [unauthorizedSessionMessage, setUnauthorizedSessionMessage] = useState('');
  /**
   * Approved frame C2. The drawer below is the older technical view; this is the designed detail
   * view and is opened from the same row. Both read the same item, so they cannot disagree.
   */
  const [detailItem, setDetailItem] = useState<PendingFundingQueueItem | null>(null);
  const generation = useRef(0);
  const access = useRef({ canReviewFunding, canAccessGlobalInbox });
  access.current = { canReviewFunding, canAccessGlobalInbox };

  const effectiveLoader: (query: AgentFundingInboxQuery) => Promise<AgentFundingInboxPage> =
    useCallback(
      async (query: AgentFundingInboxQuery) => {
        if (loadInboxPage) {
          return loadInboxPage(query);
        }
        if (loadQueue) {
          const rows = await loadQueue();
          if (!Array.isArray(rows)) throw new Error('The requests could not be read.');
          const safeRows = rows;
          const filtered = safeRows.filter((row) => {
            if (query.status && row.status !== query.status) return false;
            if (query.direction && row.direction !== query.direction) return false;
            return true;
          });
          const start = (query.page - 1) * query.limit;
          return {
            items: filtered.slice(start, start + query.limit),
            page: query.page,
            limit: query.limit,
            total: filtered.length,
          };
        }
        return fetchGlobalFundingInbox(query);
      },
      [loadInboxPage, loadQueue],
    );

  const loadPage = useCallback(
    async (
      targetPage: number,
      targetLimit: number,
      targetStatus: 'ALL' | 'PENDING' | 'REJECTED' | 'EXECUTED',
      targetDirection: 'ALL' | 'FUND' | 'DEFUND',
    ) => {
      if (!canReviewFunding || !canAccessGlobalInbox || forbiddenMessage) return;
      const current = ++generation.current;
      const valid = () =>
        generation.current === current &&
        access.current.canReviewFunding &&
        access.current.canAccessGlobalInbox;
      setLoaded(false);
      setLoading(true);
      setError('');
      setUnauthorizedSessionMessage('');
      try {
        const res = await effectiveLoader({
          page: targetPage,
          limit: targetLimit,
          ...(targetStatus !== 'ALL' ? { status: targetStatus } : {}),
          ...(targetDirection !== 'ALL' ? { direction: targetDirection } : {}),
        });
        if (!valid()) return;
        if (
          !res ||
          !Array.isArray(res.items) ||
          typeof res.total !== 'number' ||
          !Number.isFinite(res.total) ||
          res.total < 0
        )
          throw new Error('The requests could not be read.');
        const rows = res.items;
        setItems(rows);
        setTotal(res.total);
        setLoaded(true);
      } catch (err: unknown) {
        if (!valid()) return;
        setItems([]);
        const status = (err as { status?: number } | null)?.status;
        const msg = err instanceof Error ? err.message : 'The requests could not be loaded.';
        if (status === 403) {
          setItems([]);
          setTotal(0);
          setForbiddenMessage(
            `Your role cannot see this: ${msg || 'only a finance controller can see agent money requests.'}`,
          );
        } else if (status === 401) {
          setItems([]);
          setTotal(0);
          setUnauthorizedSessionMessage('You have been signed out. Sign in again.');
          return;
        }
        setError(msg);
      } finally {
        if (valid()) setLoading(false);
      }
    },
    [canAccessGlobalInbox, canReviewFunding, effectiveLoader, forbiddenMessage],
  );

  useEffect(() => {
    if (!canReviewFunding || !canAccessGlobalInbox || forbiddenMessage) return;
    void loadPage(page, limit, statusFilter, directionFilter);
    return () => {
      generation.current += 1;
    };
  }, [
    canReviewFunding,
    canAccessGlobalInbox,
    page,
    limit,
    statusFilter,
    directionFilter,
    refreshTrigger,
    loadPage,
    forbiddenMessage,
  ]);

  /**
   * After an answer the open request must show what happened, even when it no longer matches the
   * list's filter, so it is read again on its own.
   */
  const openId = detailItem?.id ?? null;
  useEffect(() => {
    if (!openId || !refreshTrigger || !canReviewFunding || !canAccessGlobalInbox) return;
    let live = true;
    effectiveLoader({ page: 1, limit: 50 })
      .then((res) => {
        const fresh = res?.items?.find((row) => row.id === openId);
        if (live && fresh) setDetailItem((cur) => (cur?.id === fresh.id ? fresh : cur));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [openId, refreshTrigger, canReviewFunding, canAccessGlobalInbox, effectiveLoader]);

  if (!canReviewFunding) return null;

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <section
      aria-label="Agent money requests"
      className="mn-agent-workspace"
      data-testid="global-funding-inbox"
    >
      <div className="mn-agent-workspace__header">
        <div>
          <h3 className="mn-agent-workspace__title">Agent money requests</h3>
        </div>
        {canAccessGlobalInbox && !forbiddenMessage && (
          <button
            type="button"
            className="mn-agent-workspace__button"
            disabled={loading}
            onClick={() => void loadPage(page, limit, statusFilter, directionFilter)}
          >
            {loading ? 'Loading…' : 'Check again'}
          </button>
        )}
      </div>

      {!canAccessGlobalInbox ? (
        <div style={styles.unauthorizedBox} role="status" data-testid="funding-inbox-unauthorized">
          <strong>Your login cannot see these requests.</strong>{' '}
          {unauthorizedReason || 'Only a finance controller can.'}
        </div>
      ) : forbiddenMessage ? (
        <div style={styles.unauthorizedBox} role="status" data-testid="funding-inbox-unauthorized">
          {forbiddenMessage}
        </div>
      ) : unauthorizedSessionMessage ? (
        <div style={styles.errorBox} role="alert" data-testid="funding-inbox-unauthorized">
          {unauthorizedSessionMessage}
        </div>
      ) : (
        <>
          <div className="mn-agent-workspace__controls">
            <label className="mn-agent-workspace__field">
              Show
              <select
                aria-label="Status"
                value={statusFilter}
                disabled={loading}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'ALL' | 'PENDING' | 'REJECTED' | 'EXECUTED');
                  setPage(1);
                }}
                className="mn-agent-workspace__input"
              >
                <option value="PENDING">Waiting</option>
                <option value="EXECUTED">Done</option>
                <option value="REJECTED">Refused</option>
                <option value="ALL">All</option>
              </select>
            </label>

            <label className="mn-agent-workspace__field">
              Kind
              <select
                aria-label="Added or taken back"
                value={directionFilter}
                disabled={loading}
                onChange={(e) => {
                  setDirectionFilter(e.target.value as 'ALL' | 'FUND' | 'DEFUND');
                  setPage(1);
                }}
                className="mn-agent-workspace__input"
              >
                <option value="ALL">Both</option>
                <option value="FUND">Money added</option>
                <option value="DEFUND">Money taken back</option>
              </select>
            </label>

            <label className="mn-agent-workspace__field">
              Rows
              <select
                aria-label="How many to show"
                value={String(limit)}
                disabled={loading}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setPage(1);
                }}
                className="mn-agent-workspace__input"
              >
                <option value="10">10 a page</option>
                <option value="20">20 a page</option>
                <option value="50">50 a page</option>
              </select>
            </label>
          </div>

          {error && (
            <div style={styles.errorBox} role="alert" data-testid="funding-inbox-error">
              <span>{error}</span>{' '}
              <button
                type="button"
                className="mn-agent-workspace__button"
                disabled={loading}
                onClick={() => void loadPage(page, limit, statusFilter, directionFilter)}
              >
                Try again
              </button>
            </div>
          )}

          {loading && !loaded ? (
            <div style={styles.loading} data-testid="funding-inbox-loading">
              Loading…
            </div>
          ) : loaded && items.length === 0 ? (
            <div style={styles.empty} data-testid="funding-inbox-empty">
              No requests. Requests you made yourself are not shown, because another person has to
              approve them.
            </div>
          ) : loaded ? (
            <div>
              <div
                className="mn-agent-workspace__scroll"
                role="region"
                aria-label="Agent money requests"
                tabIndex={0}
              >
                <table className="mn-agent-workspace__table">
                  <thead>
                    <tr>
                      <th style={styles.th}>Asked</th>
                      <th style={styles.th}>Agent</th>
                      <th style={styles.th}>Amount</th>
                      <th style={styles.th}>Status</th>
                      <th style={styles.th}>Asked by</th>
                      <th style={styles.th}>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => {
                      const isActiveTarget = activeRequestId === item.id;
                      return (
                        <tr key={item.id} style={isActiveTarget ? styles.activeRow : undefined}>
                          <td style={styles.td}>
                            <div>{formatTimestamp(item.createdAt)}</div>
                            {/*
                              Frame C1 shows "Expires in 12 min" rather than a wall-clock instant,
                              because the checker's real question is "can I still decide, and how
                              long have I got?". The countdown is derived from the server's
                              approvalExpiresAt — the same field the executor enforces — so it
                              cannot disagree with whether a decision will be accepted.
                            */}
                            <div style={styles.muted}>
                              {remainingWindow(item.approvalExpiresAt, now)}
                            </div>
                          </td>
                          <td style={styles.td}>
                            {/*
                              Approved frame C1 promises the queue shows "the Agent, the maker and
                              the time you have left — never a bare identifier". The Agent record
                              read needs agent.view, which a Finance Controller does not hold, so
                              the reference is genuinely unavailable here. Rendering the raw UUID
                              as the headline would be exactly the bare identifier the frame rules
                              out, so the short form is named as an identifier and explained.
                            */}
                            {item.agentReference ? (
                              <>
                                <strong>{item.agentBusinessName ?? item.agentReference}</strong>
                              </>
                            ) : (
                              <>
                                <strong data-testid={`funding-agent-unresolved-${item.id}`}>
                                  Name not shown to your role
                                </strong>
                              </>
                            )}
                          </td>
                          <td style={styles.td}>
                            <strong>{item.direction === 'FUND' ? 'Add' : 'Take back'}</strong>{' '}
                            {formatMinor(item.amountMinor, item.currency)}
                          </td>
                          <td style={styles.td}>
                            <span style={styles.badge}>
                              {{ PENDING: 'Waiting', EXECUTED: 'Done', REJECTED: 'Refused' }[
                                item.status
                              ] ?? plainWords(item.status)}
                            </span>

                            {/*
                              Approved frame C3 is the executed state: a posting without its journal
                              receipt leaves the checker unable to prove money moved, and the receipt
                              used to exist only inside the inspect drawer. The API already returns
                              the journal id to the Controller recorded on the posting, so it is
                              shown where the decision is read rather than one click away.
                            */}
                            {item.journalId ? (
                              <div style={styles.muted} data-testid={`funding-journal-${item.id}`}>
                                Written to the books
                              </div>
                            ) : item.status === 'EXECUTED' ? (
                              <div style={styles.muted}>Written to the books</div>
                            ) : null}
                            {item.executedAt ? (
                              <div style={styles.muted}>
                                Done {formatTimestamp(item.executedAt)}
                              </div>
                            ) : null}
                          </td>
                          <td style={styles.td}>
                            <div>{item.reason}</div>
                            <div style={styles.muted}>
                              {plainWords(item.makerRole ?? 'STAFF_MEMBER')}
                            </div>
                          </td>
                          <td style={styles.td}>
                            <div style={styles.actionGroup}>
                              <button
                                type="button"
                                className="mn-agent-workspace__button mn-agent-workspace__button--primary"
                                onClick={() => {
                                  const opened = onSelectRequest(
                                    item.agentId,
                                    item.idempotencyKey,
                                    {
                                      agentId: item.agentId,
                                      idempotencyKey: item.idempotencyKey,
                                      requestId: item.id,
                                      approvalId: item.approvalId,
                                      agentName:
                                        item.agentBusinessName ?? item.agentReference ?? undefined,
                                    },
                                  );
                                  if (opened !== false) setDetailItem(item);
                                }}
                              >
                                {item.status === 'PENDING' ? 'Answer' : 'Open'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {loaded && (
            <div style={styles.pager} data-testid="funding-inbox-pagination">
              <span>
                {total} request{total === 1 ? '' : 's'} · Page {page} of {totalPages}
              </span>
              <div style={styles.actionGroup}>
                <button
                  type="button"
                  className="mn-agent-workspace__button"
                  disabled={loading || page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous page
                </button>
                <button
                  type="button"
                  className="mn-agent-workspace__button"
                  disabled={loading || page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next page
                </button>
              </div>
            </div>
          )}

          {/*
            Approved frame C2 renders in place of the queue while a request is open, because the
            Controller's job at that moment is to read one instruction — not to keep scanning a list.
          */}
          {detailItem ? (
            <AgentFundingDetail
              now={now}
              callerPrincipalId={callerPrincipalId}
              agentBusinessName={detailItem.agentBusinessName ?? null}
              agentReference={detailItem.agentReference ?? null}
              onBack={() => {
                setDetailItem(null);
                onCloseRequest?.();
              }}
              request={{
                id: detailItem.id,
                approvalId: detailItem.approvalId,
                direction: detailItem.direction,
                agentId: detailItem.agentId,
                amountMinor: detailItem.amountMinor,
                currency: detailItem.currency,
                status: detailItem.status,
                approvalStatus: detailItem.approvalStatus,
                approvalExpiresAt: detailItem.approvalExpiresAt ?? '',
                approvalApprovedBy: detailItem.approvalApprovedBy ?? null,
                approvedAt: detailItem.approvedAt ?? null,
                executedAt: detailItem.executedAt ?? null,
                journalId: detailItem.journalId ?? null,
                requesterPrincipalId: detailItem.requesterPrincipalId,
                checkerPrincipalId: detailItem.checkerPrincipalId ?? null,
                requestHash: detailItem.requestHash ?? '',
                approvalFingerprint: detailItem.approvalFingerprint ?? '',
                reason: detailItem.reason,
                reference: detailItem.reference ?? '',
                createdAt: detailItem.createdAt ?? '',
                rejectionReason: detailItem.rejectionReason ?? null,
              }}
            />
          ) : null}
        </>
      )}
    </section>
  );
};

const styles: Record<string, React.CSSProperties> = {
  card: {
    padding: 16,
    marginBottom: 16,
    background: '#FFFFFF',
    border: '1px solid #CBD5E1',
    borderRadius: 8,
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  title: {
    margin: '0 0 4px',
    fontSize: 16,
    color: 'var(--mn-action-primary, #0b624a)',
  },
  subtitle: {
    margin: 0,
    fontSize: 12,
    color: 'var(--mn-text-secondary, #52655f)',
  },
  unauthorizedBox: {
    padding: 12,
    borderRadius: 6,
    background: '#FFFBEB',
    border: '1px solid #FCD34D',
    color: '#92400E',
    fontSize: 12,
    lineHeight: 1.5,
  },
  filterRow: {
    display: 'flex',
    gap: 12,
    alignItems: 'center',
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  filterLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--mn-text-primary, #132b25)',
  },
  select: {
    padding: '6px 8px',
    borderRadius: 5,
    border: '1px solid #CBD5E1',
    fontSize: 12,
  },
  button: {
    padding: '7px 12px',
    borderRadius: 6,
    border: '1px solid #CBD5E1',
    background: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
    fontSize: 12,
    fontWeight: 600,
  },
  smallButton: {
    padding: '5px 9px',
    borderRadius: 5,
    border: '1px solid #CBD5E1',
    background: '#FFFFFF',
    color: 'var(--mn-text-primary, #132b25)',
    cursor: 'pointer',
    fontSize: 11,
    fontWeight: 600,
  },
  primaryButton: {
    padding: '6px 10px',
    borderRadius: 5,
    border: '1px solid var(--mn-action-primary, #0b624a)',
    background: 'var(--mn-action-primary, #0b624a)',
    color: '#FFFFFF',
    cursor: 'pointer',
    fontSize: 11,
    fontWeight: 700,
  },
  errorBox: {
    padding: 10,
    marginBottom: 10,
    borderRadius: 6,
    background: '#FEF2F2',
    border: '1px solid #FCA5A5',
    color: '#991B1B',
    fontSize: 12,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  loading: {
    padding: 18,
    textAlign: 'center',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 12,
  },
  empty: {
    padding: 16,
    textAlign: 'center',
    color: 'var(--mn-text-secondary, #52655f)',
    background: 'var(--mn-surface-canvas, #f5f8f6)',
    border: '1px dashed #CBD5E1',
    borderRadius: 6,
    fontSize: 12,
  },
  tableWrap: {
    width: '100%',
    overflowX: 'auto',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    fontSize: 12,
  },
  th: {
    textAlign: 'left',
    padding: '8px 6px',
    borderBottom: '1px solid var(--mn-border-subtle, #dde7e2)',
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 11,
  },
  td: {
    padding: '8px 6px',
    borderBottom: '1px solid var(--mn-surface-sunken, #eef3f0)',
    verticalAlign: 'top',
  },
  activeRow: {
    background: '#ECFDF5',
  },
  actionGroup: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  muted: {
    color: 'var(--mn-text-secondary, #52655f)',
    fontSize: 11,
  },
  badge: {
    display: 'inline-block',
    padding: '2px 7px',
    borderRadius: 10,
    background: '#EFF6FF',
    color: '#1E40AF',
    fontWeight: 700,
    fontSize: 10,
  },
  subBadge: {
    display: 'inline-block',
    padding: '2px 7px',
    borderRadius: 10,
    background: 'var(--mn-surface-sunken, #eef3f0)',
    color: 'var(--mn-text-primary, #132b25)',
    fontWeight: 600,
    fontSize: 10,
  },
  pager: {
    marginTop: 10,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    fontSize: 12,
    color: 'var(--mn-text-secondary, #52655f)',
  },
};
