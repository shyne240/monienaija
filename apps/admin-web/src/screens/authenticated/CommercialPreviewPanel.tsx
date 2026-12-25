import React, { useRef, useState } from 'react';

import { LIMIT_WORDS } from '../../components/approval-words';
import { CodeSelect } from '../../components/CodeSelect';
import { RecordPicker } from '../../components/RecordPicker';
import { Button, StatusBadge } from '../../design-system/primitives';
import { ApiClient } from '../../services/api-client';
import { useAuthStore } from '../../store/auth-store';
import { formatFinancialAmount } from '../../utils/financial-display';
import { nairaInputToMinor } from '../../utils/operator-display';
import { plainWords } from '../../utils/plain-words';

import { previewQuery, type PreviewCall } from './commercial-authoring-contract';
import {
  assertAdvisoryPreview,
  type EffectiveConfigurationPreview,
  type PreviewLimitDecision,
} from './commercial-preview-contract';
import './commercial-authoring.css';

const money = (minor: string | null | undefined) =>
  minor == null ? null : formatFinancialAmount(minor, 'NGN');

/** Server finding codes, said as something a person can act on. */
const FINDINGS: Record<string, string> = {
  PREVIEW_KYC_INELIGIBLE: 'They have not finished KYC, so the payment would be refused.',
  LIMIT_PROFILE_MISSING: 'No limits are set for them.',
  LIMIT_RULE_MISSING: 'Their limits do not cover this service.',
  TIER_ENFORCEMENT_INACTIVE: 'Limits by KYC level are switched off, so they were not used.',
  TIER_POLICY_UNAVAILABLE: 'The limits for their KYC level could not be read.',
  TIER_POLICY_EXPLICIT_NON_APPLICABILITY: 'Their KYC level has no limit of its own here.',
  FEE_RESOLUTION_UNAVAILABLE: 'The fee could not be read.',
  COMMISSION_RESOLUTION_UNAVAILABLE: 'The commission could not be read.',
  REWARD_RESOLUTION_UNAVAILABLE: 'The reward could not be read.',
};

function findings(result: EffectiveConfigurationPreview): string[] {
  const list = result.explanation
    .filter((item) => item.severity !== 'INFO')
    .map((item) => {
      if (FINDINGS[item.code]) return FINDINGS[item.code]!;
      if (item.code === 'PREVIEW_SECTION_RESTRICTED')
        return 'Your role cannot see part of this answer.';
      if (item.code.includes('AMBIGUOUS'))
        return 'Two rules clash, so neither is used. Give one of them a higher priority.';
      if (item.code.startsWith('FEE') && item.code.includes('MISSING'))
        return 'No fee is set for this service.';
      return plainWords(item.code) + '.';
    });
  if (result.product && !result.product.enabled) list.unshift('This service is switched off.');
  return [...new Set(list)];
}

function verdict(decision: PreviewLimitDecision): {
  tone: 'success' | 'danger' | 'neutral';
  title: string;
  detail: string;
} {
  if (decision.outcome === 'WITHIN_LIMIT')
    return { tone: 'success', title: 'Allowed', detail: 'This amount is within their limits.' };
  if (decision.outcome === 'WOULD_REFUSE') {
    const which = LIMIT_WORDS[decision.dimension] ?? plainWords(decision.dimension);
    const limit =
      decision.limitMinor !== null ? money(decision.limitMinor) : String(decision.limitCount ?? '');
    const total =
      decision.observedMinor !== null
        ? money(decision.observedMinor)
        : String(decision.observedCount ?? '');
    return {
      tone: 'danger',
      title: 'Refused',
      detail: `${which}: ${limit}. With this payment they would be at ${total}.`,
    };
  }
  if (decision.outcome === 'NOT_EVALUATED')
    return {
      tone: 'neutral',
      title: 'Limits not checked',
      detail: 'Choose the person and type an amount to check their limits.',
    };
  return decision.requirementActive
    ? { tone: 'danger', title: 'Refused', detail: 'No limits are set for them yet.' }
    : { tone: 'neutral', title: 'No limits set', detail: 'No limits are set for them yet.' };
}

/**
 * "What would happen if this person paid this amount?" Every answer comes from the server; this
 * page only says it in plain words. It never works out a fee or a limit itself.
 */
export const CommercialPreviewPanel: React.FC<{ defaultProduct?: string }> = ({
  defaultProduct,
}) => {
  const principal = useAuthStore((state) => state.principal);
  const canPreview = principal?.scopes.includes('limit.view') === true;
  const [call, setCall] = useState<PreviewCall>({
    productCode: defaultProduct ?? 'WALLET_TRANSFER',
    currency: 'NGN',
    principalType: 'CUSTOMER',
    direction: 'OUTGOING',
  });
  const [amount, setAmount] = useState('');
  const [result, setResult] = useState<EffectiveConfigurationPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);
  const set = (patch: Partial<PreviewCall>) => {
    setCall((previous) => ({ ...previous, ...patch }));
    setResult(null);
  };

  const run = async () => {
    const parsed = nairaInputToMinor(amount);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    const id = ++requestId.current;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await ApiClient.get<unknown>(
        previewQuery({ ...call, amountMinor: parsed.minorUnits }),
      );
      if (id !== requestId.current) return;
      assertAdvisoryPreview(response);
      setResult(response);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(
        (err as { status?: number } | null)?.status === 403
          ? 'Your role cannot see this.'
          : 'This could not be worked out. Try again.',
      );
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  };

  if (!canPreview)
    return (
      <div className="commercial-state commercial-state--error" role="alert">
        Your role cannot see limits, so it cannot test a payment.
      </div>
    );
  const answer = result?.limits.status === 'RESTRICTED' ? null : result?.limits.decision;
  const blocked = result?.explanation.find((item) => item.code === 'PREVIEW_KYC_INELIGIBLE');
  const said = blocked
    ? { tone: 'danger' as const, title: 'Refused', detail: FINDINGS.PREVIEW_KYC_INELIGIBLE! }
    : answer
      ? verdict(answer)
      : null;
  const problems = result ? findings(result) : [];
  return (
    <section className="commercial-preview" aria-labelledby="commercial-preview-heading">
      <div className="commercial-registry__heading">
        <div>
          <h2 id="commercial-preview-heading">Test a payment</h2>
          <p>See the fee, the limits and who earns what. No money moves.</p>
        </div>
      </div>
      <form
        className="commercial-filters"
        aria-label="Test a payment"
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <div className="commercial-filter-fields">
          <CodeSelect
            kind="service"
            label="Service"
            value={call.productCode}
            onChange={(productCode) => set({ productCode })}
          />
          <label className="commercial-filter-field">
            Who is paying
            <select
              aria-label="Who is paying"
              value={call.principalType}
              onChange={(event) =>
                set({
                  principalType: event.target.value as PreviewCall['principalType'],
                  principalId: undefined,
                })
              }
            >
              <option value="CUSTOMER">A customer</option>
              <option value="AGENT">An agent</option>
            </select>
          </label>
          <RecordPicker
            key={call.principalType}
            kind={call.principalType === 'AGENT' ? 'agent' : 'customer'}
            value={call.principalId ?? ''}
            onChange={(principalId) => set({ principalId })}
          />
          <label className="commercial-filter-field">
            Amount (₦)
            <input
              aria-label="Amount in naira"
              inputMode="decimal"
              placeholder="10,000"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setResult(null);
              }}
              required
            />
          </label>
          <div className="commercial-filter-actions">
            <Button type="submit" size="sm" disabled={loading}>
              {loading ? 'Checking…' : 'Check'}
            </Button>
          </div>
        </div>
        <details className="commercial-preview__more">
          <summary>More choices</summary>
          <div className="commercial-filter-fields">
            <RecordPicker
              kind="institution"
              value={call.institutionId ?? ''}
              onChange={(institutionId) => set({ institutionId })}
            />
            <RecordPicker
              kind="agentClass"
              value={call.agentClassId ?? ''}
              onChange={(agentClassId) => set({ agentClassId })}
            />
            <label className="commercial-filter-field">
              Money is
              <select
                aria-label="Money is"
                value={call.direction}
                onChange={(event) =>
                  set({ direction: event.target.value as PreviewCall['direction'] })
                }
              >
                <option value="OUTGOING">Going out</option>
                <option value="INCOMING">Coming in</option>
              </select>
            </label>
          </div>
        </details>
      </form>

      {error && (
        <div className="commercial-state commercial-state--error" role="alert">
          {error}
        </div>
      )}

      {result && (
        <div className="commercial-preview__result" aria-live="polite">
          {said && (
            <div className="commercial-preview__decision" role="status">
              <header>
                <h4>Would it go through?</h4>
                <StatusBadge tone={said.tone} shape="hollow">
                  {said.title}
                </StatusBadge>
              </header>
              <p>{said.detail}</p>
            </div>
          )}
          <section className="commercial-preview__section">
            <h3>What they pay</h3>
            {result.fee.status === 'RESTRICTED' ? (
              <p>Your role cannot see fees.</p>
            ) : result.fee.status === 'AMBIGUOUS' ? (
              <p>Two fees clash, so neither is used.</p>
            ) : !result.fee.rule ? (
              <p>No fee is set for this service.</p>
            ) : (
              <dl className="commercial-preview__kv">
                <div>
                  <dt>Amount</dt>
                  <dd>{money(result.request.amountMinor) ?? '—'}</dd>
                </div>
                <div>
                  <dt>Fee</dt>
                  <dd>{money(result.fee.computed?.feeMinor) ?? 'Not worked out'}</dd>
                </div>
                <div>
                  <dt>VAT</dt>
                  <dd>{money(result.fee.computed?.vatMinor) ?? 'None'}</dd>
                </div>
                <div>
                  <dt>Total</dt>
                  <dd>
                    <strong>{money(result.fee.computed?.totalMinor) ?? 'Not worked out'}</strong>
                  </dd>
                </div>
              </dl>
            )}
          </section>
          <section className="commercial-preview__section">
            <h3>Who earns from it</h3>
            {result.commission.status === 'RESTRICTED' ? (
              <p>Your role cannot see commissions.</p>
            ) : result.commission.allocations.length === 0 &&
              (result.reward.status === 'RESTRICTED' || result.reward.grants.length === 0) ? (
              <p>Nobody. No commission is set for this service.</p>
            ) : (
              <dl className="commercial-preview__kv">
                {result.commission.allocations.map((row) => (
                  <div key={`${row.ruleId}-${row.recipientType}`}>
                    <dt>
                      {row.recipientType === 'AGGREGATOR'
                        ? 'Group head'
                        : plainWords(row.recipientType)}
                    </dt>
                    <dd>{money(row.amountMinor)}</dd>
                  </div>
                ))}
                {result.reward.status !== 'RESTRICTED' &&
                  result.reward.grants.map((row) => (
                    <div key={`${row.ruleId}-${row.beneficiaryType}`}>
                      <dt>{plainWords(row.beneficiaryType)} reward</dt>
                      <dd>{money(row.amountMinor)}</dd>
                    </div>
                  ))}
              </dl>
            )}
          </section>
          {result.limits.status !== 'RESTRICTED' && result.limits.rules.length > 0 && (
            <section className="commercial-preview__section">
              <h3>Limits used</h3>
              <dl className="commercial-preview__kv">
                {result.limits.rules.map((rule) => (
                  <div key={rule.ruleId}>
                    <dt>{LIMIT_WORDS[rule.dimension] ?? plainWords(rule.dimension)}</dt>
                    <dd>
                      {rule.isUnlimited
                        ? 'No limit'
                        : rule.limitValueMinor !== null
                          ? money(rule.limitValueMinor)
                          : (rule.limitValueCount ?? '—')}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {problems.length > 0 && (
            <section className="commercial-preview__section">
              <h3>To look at</h3>
              <ul>
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </section>
  );
};
