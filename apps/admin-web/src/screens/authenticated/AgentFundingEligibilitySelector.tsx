import './agent-funding-eligibility.css';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClient } from '../../services/api-client';

/**
 * Approved frame B1 — "Who are you funding?"
 *
 * The screen the funding workflow starts from. Its whole argument is stated in the frame: staff
 * identify an Agent by its recorded BUSINESS NAME, and the internal identifier stays behind the
 * screen. The previous implementation asked for a raw Agent UUID, which is exactly the burden this
 * frame removes — an operator had to know or paste an identifier nobody can recognise, and the
 * platform then refused the request after submission rather than before it.
 *
 * Eligibility is checked HERE, before an amount is typed, and it is checked from real server state.
 * Three rules the frame is explicit about, all of which are enforced by the backend as well:
 *
 *   - an Agency/aggregator-attributed wallet cannot be funded from the platform float pool;
 *   - an Agent without the funding capability cannot be funded from that pool;
 *   - an Agent that is not ACTIVE cannot be funded at all.
 *
 * This component decides nothing by itself. It reads what the server says and refuses to offer a
 * row it cannot verify — a row whose eligibility is unknown is shown as unknown, never as eligible.
 */

export interface FundingCandidate {
  id: string;
  reference: string;
  businessName: string | null;
  status: string;
}

/** What the server said about this Agent's fundability. `unknown` is a real outcome, not a default. */
export type FundingEligibility =
  | { kind: 'eligible'; reason: string }
  | { kind: 'ineligible'; reason: string }
  | { kind: 'unknown'; reason: string };

/**
 * Exactly the projection `GET /internal/agents/:id/financial-position` returns.
 *
 * It carries no wallet-attribution and no capability field, and this screen does not invent either.
 * Those two remaining pool rules are enforced by the API at submission; see POOL_RULES_NOT_READABLE.
 */
interface FinancialPosition {
  agentId: string;
  currency: string;
  balanceMinor: string;
  availableBalanceMinor: string;
  walletExists: boolean;
  walletId: string | null;
  status: string | null;
}

/**
 * The honest gap in this screen, stated once and rendered to the operator.
 *
 * Approved frame B1 shows four checks: status, funding capability, wallet attribution, and the
 * institutional float policy. Only the first is readable from a contract this build can call. The
 * Agent class exposes no funding-capability flag, and neither the Agent record nor its financial
 * position exposes wallet attribution — the only attribution read in the codebase requires the
 * customer-facing `institution.attribution.view` scope on a different resource.
 *
 * So this screen verifies what it can verify and refuses to render a green "eligible" tick over a
 * check it never performed. The two unverified rules still fail safe: the API rejects them at
 * submission, before any money moves. Pre-checking them here would need a new read contract.
 */
const POOL_RULES_NOT_READABLE =
  'Wallet attribution and class funding capability are enforced by the API at submission. No read contract exposes them to this screen, so they are not pre-checked here.';

const ELIGIBLE_STATUSES = new Set(['ACTIVE']);

function initialsFor(candidate: FundingCandidate): string {
  const source = candidate.businessName?.trim() || candidate.reference;
  const words = source.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '—';
  return words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Derives fundability from the Agent record plus its financial position.
 *
 * Only facts this build can actually read are used, so every verdict below is defensible:
 *   - a non-ACTIVE Agent is refused outright — status is authoritative and directly readable;
 *   - a position that failed to load or is still loading is `unknown`, never `eligible`;
 *   - an ACTIVE Agent whose NGN wallet reads cleanly is `eligible`.
 *
 * The two pool rules that are not readable here (attribution, capability) are NOT guessed in either
 * direction. `eligible` therefore means "nothing observable blocks it", and the operator is told
 * explicitly that the API performs the remaining checks at submission.
 */
export function deriveEligibility(
  candidate: FundingCandidate,
  position: FinancialPosition | null,
  positionFailed: boolean,
): FundingEligibility {
  if (!ELIGIBLE_STATUSES.has(candidate.status)) {
    return {
      kind: 'ineligible',
      reason: `Agent status is ${candidate.status}. Only an ACTIVE Agent can be funded from the pool.`,
    };
  }
  if (positionFailed) {
    return {
      kind: 'unknown',
      reason: 'Financial position could not be read, so fundability is unconfirmed.',
    };
  }
  if (!position) {
    return { kind: 'unknown', reason: 'Financial position is still loading.' };
  }
  if (!position.walletExists) {
    return {
      kind: 'eligible',
      reason: 'Eligible — no NGN wallet yet, so funding would create the first one.',
    };
  }
  const walletStatus = position.status?.trim();
  if (walletStatus && !['ACTIVE', 'OPEN'].includes(walletStatus.toUpperCase())) {
    return {
      kind: 'ineligible',
      reason: `NGN wallet status is ${walletStatus}, so it cannot receive platform float.`,
    };
  }
  return { kind: 'eligible', reason: 'Eligible — ACTIVE Agent with an open platform float pool' };
}

const STATUS_FILTERS = [
  { value: 'ACTIVE', label: 'Active only' },
  { value: '', label: 'All statuses' },
] as const;

export function AgentFundingEligibilitySelector({
  onSelect,
  selectedAgentId,
  disabled,
}: {
  onSelect: (candidate: FundingCandidate) => void;
  selectedAgentId: string | null;
  disabled: boolean;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ACTIVE');
  const [candidates, setCandidates] = useState<FundingCandidate[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [positions, setPositions] = useState<Record<string, FinancialPosition | null>>({});
  const [positionErrors, setPositionErrors] = useState<Record<string, boolean>>({});
  const requestRef = useRef(0);

  const loadCandidates = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setListError(null);
    try {
      const params = new URLSearchParams({ page: '1', limit: '20' });
      if (statusFilter) params.set('status', statusFilter);
      const term = search.trim();
      if (term) params.set('search', term);
      const response = await ApiClient.get<{ data: FundingCandidate[]; total: number }>(
        `/internal/agents?${params.toString()}`,
      );
      if (request !== requestRef.current) return;
      if (!response || !Array.isArray(response.data)) {
        throw new Error('The Agent search response was not a list of Agents.');
      }
      setCandidates(response.data);
    } catch {
      if (request !== requestRef.current) return;
      // A failed search is not an empty search. The list is cleared so a stale row cannot be
      // selected as though it matched the new term.
      setCandidates(null);
      setListError('Agent records could not be loaded.');
    } finally {
      if (request === requestRef.current) setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCandidates();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [loadCandidates]);

  // Read each candidate's financial position so eligibility is decided from server state, not
  // assumed. Positions are fetched only for rows not already known.
  useEffect(() => {
    if (!candidates) return;
    let cancelled = false;
    const pending = candidates.filter(
      (candidate) =>
        positions[candidate.id] === undefined && positionErrors[candidate.id] === undefined,
    );
    if (pending.length === 0) return;
    void Promise.all(
      pending.map(async (candidate) => {
        try {
          const position = await ApiClient.get<FinancialPosition>(
            `/internal/agents/${encodeURIComponent(candidate.id)}/financial-position`,
          );
          if (!cancelled) setPositions((current) => ({ ...current, [candidate.id]: position }));
        } catch {
          if (!cancelled) setPositionErrors((current) => ({ ...current, [candidate.id]: true }));
        }
      }),
    );
    return () => {
      cancelled = true;
    };
    // `positions` is read but must not retrigger the fetch it writes to; the filter above keeps
    // this terminating because it only ever selects rows with no entry yet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidates, positionErrors]);

  const term = search.trim();

  return (
    <section className="mn-fund" aria-label="Agent funding — choose an Agent">
      <div className="mn-fund__intro">
        <h2 className="mn-fund__title">Who are you funding?</h2>
        <p className="mn-fund__lede">
          Search by business name or Agent reference. The identifier stays behind the screen — you
          choose the business, and the platform carries the identifier into the request.
        </p>
      </div>

      <div className="mn-fund__filters">
        <label className="mn-fund__field">
          <span className="mn-fund__label">Find an Agent</span>
          <input
            className="mn-fund__input"
            aria-label="Search Agents by business name or reference"
            placeholder="Business name or Agent reference"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            disabled={disabled}
          />
        </label>
        <label className="mn-fund__field mn-fund__field--narrow">
          <span className="mn-fund__label">Status</span>
          <select
            className="mn-fund__input"
            aria-label="Agent status filter"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            disabled={disabled}
          >
            {STATUS_FILTERS.map((option) => (
              <option key={option.label} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {listError ? (
        <div className="mn-fund__state" role="alert">
          <p className="mn-fund__state-title">Agent records could not be loaded</p>
          <p className="mn-fund__state-body">
            A failed search is not an empty one. No Agent can be selected until the search succeeds.
          </p>
          <button type="button" className="mn-fund__retry" onClick={() => void loadCandidates()}>
            Try again
          </button>
        </div>
      ) : loading && !candidates ? (
        <p className="mn-fund__hint" role="status">
          Searching Agent records…
        </p>
      ) : candidates && candidates.length === 0 ? (
        <div className="mn-fund__state">
          <p className="mn-fund__state-title">No Agent matches this search</p>
          <p className="mn-fund__state-body">
            The Agent read completed successfully and returned nothing for
            {term ? ` “${term}”` : ' this status filter'}. Widen the search or change the status.
          </p>
        </div>
      ) : null}

      {candidates && candidates.length > 0 ? (
        <ul className="mn-fund__candidates" aria-label="Funding candidates">
          {candidates.map((candidate) => {
            const eligibility = deriveEligibility(
              candidate,
              positions[candidate.id] ?? null,
              positionErrors[candidate.id] === true,
            );
            const selectable = eligibility.kind === 'eligible' && !disabled;
            const checked = selectedAgentId === candidate.id;
            const position = positions[candidate.id];
            return (
              <li key={candidate.id}>
                <label
                  className={[
                    'mn-fund__candidate',
                    checked ? 'mn-fund__candidate--selected' : '',
                    eligibility.kind === 'ineligible' ? 'mn-fund__candidate--blocked' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  data-testid={`funding-candidate-${candidate.reference}`}
                >
                  <input
                    type="radio"
                    name="funding-candidate"
                    className="mn-fund__radio"
                    checked={checked}
                    disabled={!selectable}
                    onChange={() => onSelect(candidate)}
                    aria-label={`Fund ${candidate.businessName || candidate.reference}`}
                  />
                  <span className="mn-fund__avatar" aria-hidden="true">
                    {initialsFor(candidate)}
                  </span>
                  <span className="mn-fund__identity">
                    <span className="mn-fund__name">
                      {candidate.businessName?.trim() ? (
                        candidate.businessName
                      ) : (
                        <em className="mn-fund__unnamed">Business name not recorded</em>
                      )}
                      <span className="mn-fund__ref">{candidate.reference}</span>
                    </span>
                    <span className="mn-fund__meta">Status: {candidate.status}</span>
                  </span>
                  <span className="mn-fund__float">
                    <span className="mn-fund__float-label">NGN float</span>
                    <span className="mn-fund__float-value">
                      {position
                        ? position.walletExists && position.balanceMinor
                          ? formatNaira(position.balanceMinor)
                          : 'No wallet yet'
                        : positionErrors[candidate.id]
                          ? 'Unavailable'
                          : 'Loading…'}
                    </span>
                  </span>
                  <span
                    className={`mn-fund__flag mn-fund__flag--${eligibility.kind}`}
                    data-testid={`funding-eligibility-${candidate.reference}`}
                  >
                    {eligibility.kind === 'eligible'
                      ? eligibility.reason
                      : eligibility.kind === 'ineligible'
                        ? `Ineligible — ${eligibility.reason}`
                        : `Unconfirmed — ${eligibility.reason}`}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      ) : null}

      {candidates && candidates.length > 0 ? (
        <div className="mn-fund__footer" role="status">
          <p className="mn-fund__footer-note">
            Eligibility is read from this Agent’s live funding position and is checked again when
            you submit. An Agent whose eligibility is unconfirmed cannot be selected.
          </p>
          <p className="mn-fund__footer-note mn-fund__footer-note--limit">
            {POOL_RULES_NOT_READABLE}
          </p>
        </div>
      ) : null}
    </section>
  );
}

/** Exact naira from minor units. Kept local so this file has no dependency on display helpers. */
function formatNaira(minor: string): string {
  const digits = minor.replace(/[^\d-]/g, '');
  if (!digits || !/^-?\d+$/.test(digits)) return 'Unreadable amount';
  const negative = digits.startsWith('-');
  const absolute = negative ? digits.slice(1) : digits;
  const padded = absolute.padStart(3, '0');
  const whole = padded.slice(0, -2);
  const fraction = padded.slice(-2);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}₦${grouped}.${fraction}`;
}
